import { deadlines, outputMode, type Deadlines, type StreamStats, type Format } from './transport'
import { Store } from './store'
import { discussionBrief } from './discussion'
import { bounded, compact, jsonResult, must, scrub, str, uid } from './utils'
import type { Model, Ability, Project, Grade } from '../shared/types'
import { checkedAddress, local, serviceBase } from './upstream'
import { briefRetry, compactInput, infer, Retryable, waitForRetry, type Charge } from './recovery'
import { Catalog } from './catalog'
export { local } from './upstream'

export type Vault = {
  save: (id: string, value: string) => boolean
  read: (id: string) => string
  del: (id: string) => void
}
export class MemoryVault implements Vault {
  values = new Map<string, string>()
  save(id: string, v: string) {
    this.values.set(id, v)
    return false
  }
  read(id: string) {
    return this.values.get(id) || ''
  }
  del(id: string) {
    this.values.delete(id)
  }
}
const scale: Grade[] = ['S', 'A', 'B', 'C', 'D']
export const rank = (m: Model, skill: Ability) => scale.indexOf((m.skills[skill] || m.grade) as Grade)
export function modelConfig(v: any, old?: Model): Model {
  const base = checkedAddress(v.url)
  const skills: Model['skills'] = {}
  for (const k of ['logic', 'coding', 'writing', 'vision'] as Ability[])
    if ([...scale, 'off'].includes(v.skills?.[k])) skills[k] = v.skills[k]
  const roles: Model['roles'] = Array.from(new Set(v.roles || ['assistant', 'worker', 'review'])).filter(
    (x: any) => ['assistant', 'worker', 'review'].includes(x),
  ) as any
  must(roles.length, '请至少选择一项用途')
  must(scale.includes(v.grade), '请设置综合能力等级')
  return {
    id: old?.id || uid('llm'),
    name: str(v.name?.trim() || compact(str(v.model, 180), 70), 70),
    model: str(v.model, 180),
    url: base,
    kind: ['chat', 'ollama', 'anthropic', 'responses'].includes(v.kind) ? v.kind : 'chat',
    grade: v.grade,
    skills,
    roles,
    unitIn: bounded(v.unitIn, 0, 1e8),
    unitOut: bounded(v.unitOut, 0, 1e8),
    enabled: v.enabled !== false,
    hasKey: !!old?.hasKey,
    allowFiles: !!v.allowFiles,
  }
}
export function selectModel(
  models: Model[],
  p: Project,
  role: Model['roles'][number],
  skill: Ability = 'logic',
  priority: Grade = 'B',
  avoid?: string,
  needsFiles = false,
  speed: Record<string, number> = {},
): Model | undefined {
  const prefs = p.prefs
  const pool = models.filter(
    (m) =>
      m.enabled &&
      m.roles.includes(role) &&
      (!prefs.models.length || prefs.models.includes(m.id)) &&
      m.skills[skill] !== 'off' &&
      (!needsFiles || m.allowFiles) &&
      (!p.prefs.fileContext || m.allowFiles || role === 'assistant') &&
      (prefs.policy !== 'local' || local(m.url)),
  )
  const score = (m: Model) => {
    const level = rank(m, skill)
    const gap = level - scale.indexOf(priority),
      cost = (m.unitIn + m.unitOut) * 0.01
    const balance = gap > 0 ? -gap * 80 : gap * 5
    const pref = prefs.policy
    return (
      (pref === 'quality'
        ? -level * 100
        : pref === 'cost'
          ? -Math.max(gap, 0) * 15 - Math.log(1 + cost) * 50
          : pref === 'speed'
            ? -Math.max(gap, 0) * 30 - (speed[m.id] || 5000) * 0.004
            : balance - Math.log(1 + cost)) + (m.id === avoid ? -4 : 0)
    )
  }
  return pool.sort((a, b) => score(b) - score(a))[0]
}
type Chat = { role: 'system' | 'user' | 'assistant'; content: string }
function chatPayload(m: Model, messages: Chat[], limit: number) {
  const system = messages
    .filter((x) => x.role === 'system')
    .map((x) => x.content)
    .join('\n')
  const input = messages.filter((x) => x.role !== 'system')
  const model = m.model
  if (m.kind === 'ollama')
    return { model, messages, stream: false, options: { num_predict: limit, temperature: 0.2 } }
  if (m.kind === 'anthropic') return { model, system, messages: input, max_tokens: limit }
  if (m.kind === 'responses')
    return { model, instructions: system, input, max_output_tokens: limit, store: false }
  return { model, messages, stream: false, max_tokens: limit }
}
export async function exchange(m: Model, key: string, messages: Chat[], signal: AbortSignal, limit = 4000) {
  const payload = JSON.stringify(chatPayload(m, messages, limit))
  const usage: Charge = { tin: 0, tout: 0, cost: 0, estimated: false }
  const { text } = await infer(m, key, payload, signal, usage, false)
  delete usage.reported
  return { text, usage }
}

type Inference = {
  pid: string
  actor: string
  role: Model['roles'][number]
  skill: Ability
  files: boolean
  thread?: string
  group?: string
  step?: string
  model: Model
  purpose?: string
  cap: number
  gateway?: {
    protocol: Model['kind']
    jsonOnly?: boolean
    push?: (value: string) => void
    streams?: StreamStats[]
    usage: Charge & { requests: number; reportedReasoning?: boolean; missingReports?: number }
  }
  signal: AbortSignal
  controller: AbortController
  prepare: (model: Model, cap: number, concise: boolean) => { body: unknown; messages?: Chat[] }
}

export class Models {
  catalog: Catalog
  inflight = new Map<string, { pid: string; abort: AbortController; reserve: number }>()
  // Volatile status is only exposed in local UI snapshots. It is never part of
  // a meeting, a peer's prompt, or an agent's project history.
  private active = new Map<string, { pid: string; stats: StreamStats; preview?: string }>()
  streamStatus(pid: string) {
    const jobs = [...this.active.values()].filter((x) => x.pid === pid)
    if (!jobs.length) return
    return {
      count: jobs.length,
      generating: jobs.filter((j) => j.stats.deltas > 0).length,
      textChars: jobs.reduce((sum, j) => sum + j.stats.textChars, 0),
      preview: jobs.find((j) => j.preview)?.preview,
    }
  }
  constructor(
    public s: Store,
    public vault: Vault = new MemoryVault(),
    readonly limits: Deadlines = deadlines,
  ) {
    this.catalog = new Catalog(s, vault, modelConfig)
  }
  save(v: any) {
    const all = this.s.config.models,
      prev = all.find((m) => m.id === v.id)
    const m = modelConfig(v, prev)
    must(!v.id || prev, '模型配置已变化，请重新打开')
    must(!prev?.provider, '请在所属上游服务中编辑此模型')
    let persisted = true
    if (
      prev &&
      (prev.kind !== m.kind || serviceBase(prev.url, prev.kind) !== serviceBase(m.url, m.kind)) &&
      prev.hasKey &&
      !v.secret &&
      !v.clearKey
    )
      throw Error('更改服务地址或接口类型需要重新输入密钥，或先清除原密钥')
    const secret = v.secret ? str(v.secret, 4000) : ''
    m.hasKey = !!secret || (!v.clearKey && !!prev?.hasKey)
    this.s.prefs({ models: prev ? all.map((x) => (x.id === m.id ? m : x)) : [...all, m] }, () => {
      if (secret) persisted = this.vault.save(m.id, secret)
      else if (v.clearKey) this.vault.del(m.id)
    })
    return { id: m.id, persisted }
  }
  remove(id: string) {
    must(
      this.s.config.models.some((m) => m.id === id && !m.provider),
      '请在所属上游服务中管理此模型',
    )
    this.s.prefs({ models: this.s.config.models.filter((m) => m.id !== id) }, () => this.vault.del(id))
  }
  async test(v: any) {
    const old = this.s.config.models.find((m) => m.id === v.id),
      m = modelConfig(v, old)
    must(m.enabled, '请先启用此模型再测试')
    const key = this.catalog.key(
      { ...v, provider: v.provider || old?.provider, from: v.from || old?.id },
      m.kind,
    )
    const start = Date.now()
    await exchange(m, key, [{ role: 'user', content: 'Reply with OK.' }], AbortSignal.timeout(24000), 64)
    return Date.now() - start
  }
  stop(pid: string) {
    for (const k of this.inflight.values()) if (k.pid === pid) k.abort.abort()
  }
  stronger(p: Project, skill: Ability, base: string) {
    const pool = this.s.config.models
    const from = pool.find((m) => m.id === base)
    if (!from) return
    return selectModel(
      pool.filter((m) => rank(m, skill) < rank(from, skill)),
      p,
      'worker',
      skill,
      'S',
    )
  }
  preferred(p: Project, skill: Ability, id?: string) {
    return selectModel(
      this.s.config.models.filter((m) => m.id === id),
      p,
      'worker',
      skill,
    )
  }
  choose(p: Project, role: Model['roles'][number], skill: Ability, priority?: Grade, avoid?: string) {
    const { models, assistantModel } = this.s.config
    const allowed =
      role === 'assistant' && assistantModel ? models.filter((m) => m.id === assistantModel) : models
    const speed =
      p.prefs.policy === 'speed'
        ? Object.fromEntries(
            this.s
              .all('SELECT model,AVG(took) as speed FROM usage WHERE success=1 GROUP BY model')
              .map((r) => [r.model, r.speed]),
          )
        : {}
    return selectModel(allowed, p, role, skill, priority, avoid, false, speed)
  }
  async ask(
    pid: string,
    m: Model,
    who: string,
    role: string,
    purpose: string,
    system: string,
    input: any,
    limit = 4200,
    thread?: string,
    group?: string,
  ) {
    const p = this.s.head(pid)
    const t = p.threads.find((x) => x.id === thread)
    const step = t?.nodes.find((n) => n.state === 'active' && n.by === who)?.id
    const controller = new AbortController()
    const clean = scrub(
      input?.会议 && input?.轮次 && p.prefs.compactContext !== false
        ? { ...input, 会议: discussionBrief(input.会议, input.轮次) }
        : input,
    )
    const result = await this.request({
      model: m,
      pid,
      actor: who,
      role: role as Model['roles'][number],
      purpose,
      thread,
      group,
      step,
      skill: t?.skill || 'logic',
      files: role !== 'assistant' && p.prefs.fileContext,
      cap: limit,
      controller,
      signal: controller.signal,
      prepare: (current, cap, concise) => {
        const messages: Chat[] = [
          { role: 'system', content: concise ? system + '\n' + briefRetry : system },
          { role: 'user', content: JSON.stringify(concise ? compactInput(clean) : clean) },
        ]
        return { body: chatPayload(current, messages, cap), messages }
      },
    })
    return { text: result.text, usage: result.usage }
  }
  // No cross-provider fallback. A user must explicitly opt both models into
  // this project and both must pass the same capability and access checks.
  private backup(q: Inference) {
    const p = this.s.head(q.pid),
      m = q.model
    if (!p.prefs.models.includes(m.id) || (q.role === 'assistant' && this.s.config.assistantModel)) return
    const candidates = this.s.config.models.filter(
      (x) =>
        x.id !== m.id &&
        x.model !== m.model &&
        !x.missing &&
        x.provider === m.provider &&
        x.kind === m.kind &&
        serviceBase(x.url, x.kind) === serviceBase(m.url, m.kind) &&
        (!m.allowFiles || x.allowFiles) &&
        p.prefs.models.includes(x.id),
    )
    return selectModel(candidates, p, q.role, q.skill, m.grade, undefined, q.files)
  }
  private authorize(q: Inference, requested: Model) {
    const p = this.s.head(q.pid)
    const current = this.s.config.models.find((x) => x.id === requested.id)
    must(
      current &&
        current.kind === requested.kind &&
        current.model === requested.model &&
        current.url === requested.url &&
        current.provider === requested.provider &&
        !p.archive &&
        !p.demo &&
        (!p.paused || (!q.gateway && q.role === 'assistant')) &&
        (!q.files || p.prefs.fileContext) &&
        selectModel([current], p, q.role, q.skill, undefined, undefined, q.files),
      '模型、用途或项目权限已改变，请重新选择',
    )
    return current
  }
  async request(q: Inference) {
    const { pid, actor, role, step, thread, group, gateway, controller } = q
    const signal = AbortSignal.any([q.signal, AbortSignal.timeout(this.limits.total)])
    let format: Format = 'stream'
    // Once text has reached a client, a restart must reproduce that prefix
    // exactly. Only a matching suffix may be forwarded on the same response.
    let published = ''
    const id = uid('request')
    let model = q.model,
      cap = q.cap,
      concise = false
    let last: Retryable | undefined
    try {
      for (let attempt = 1; attempt <= 3; attempt++) {
        if (last) await waitForRetry(last, attempt - 1, signal)
        signal.throwIfAborted()
        const primary = this.authorize(q, q.model)
        if (attempt === 3 && last?.reason !== 'options' && last?.reason !== 'nonstream') {
          const alt = this.backup(q)
          if (alt) model = alt
          else if (last?.reason !== 'transient') throw last
        }
        const current = model.id === primary.id ? primary : this.authorize(q, model)
        const p = this.s.head(pid)
        const key = this.vault.read(current.provider || current.id)
        must(!current.hasKey || key, '请在「模型与资源」重新保存访问密钥')
        const { body, messages } = q.prepare(current, cap, concise)
        const payload = JSON.stringify(outputMode(current.kind, body, format)),
          size = Buffer.byteLength(payload)
        must(size <= 12 * 1024 * 1024, '模型请求过大')
        const { daily, limit } = p.prefs
        if ((daily || limit) && !local(current.url))
          must(current.unitIn || current.unitOut, '受预算限制的在线模型需要先配置单价')
        const reserve = (size * current.unitIn + cap * current.unitOut) / 1e6
        const held = [...this.inflight.values()].reduce((n, x) => n + (x.pid === pid ? x.reserve : 0), 0)
        must(!limit || p.expense + held + reserve <= limit, '预计超过项目预算，未发起请求')
        must(!daily || this.s.daily(pid) + held + reserve <= daily, '预计超过今日预算，未发起请求')
        if (gateway) must(gateway.usage.requests < 80, '单次节点的上游请求过多')
        const start = Date.now(),
          fallback = current.id !== primary.id
        const info = {
          id: uid('run'),
          request: id,
          attempt,
          retryReason: last?.message,
          fallback,
          model: current.model,
          service: current.name,
          role,
          cap,
          concise,
        }
        const label =
          (fallback ? '切换备用模型 · ' : last ? '自动重试 · ' : '') +
          (gateway ? (group ? '模型网关' : '工具兼容性测试') : q.purpose) +
          ' · ' +
          current.name
        const started = gateway
          ? undefined
          : this.s.commit(
              pid,
              { type: 'operation', actor, thread, step, group, title: '发起调用 · ' + label, detail: info },
              (_p, n) => n,
            )
        this.inflight.set(id, { pid, abort: controller, reserve })
        if (gateway) gateway.usage.requests++
        const usage: Charge = { tin: 0, tout: 0, cost: 0, estimated: false, reported: false }
        let text = '',
          error = '',
          partial = '',
          notified = 0
        const stats: StreamStats = { mode: 'pending', deltas: 0, textChars: 0 }
        const active: { pid: string; stats: StreamStats; preview?: string } = { pid, stats }
        this.active.set(id, active)
        const safePartial = () => compact(scrub(key ? partial.replaceAll(key, '[已隐藏]') : partial), 50000)
        const changed = () => {
          const now = Date.now()
          if (now - notified < 250) return
          notified = now
          if (q.purpose === '小枢对话' && partial) active.preview = safePartial()
          this.s.notify(pid, -1)
        }
        changed()
        const emit = (value: string) => {
          signal.throwIfAborted()
          const before = partial.length
          partial += value
          if (gateway?.push) {
            const match = Math.min(value.length, published.length - before)
            must(
              match <= 0 || value.slice(0, match) === published.slice(before, before + match),
              '断流恢复的正文与已发送片段不一致，未继续分发',
            )
            const fresh = value.slice(Math.max(0, match))
            if (fresh) {
              gateway.push(fresh)
              published += fresh
              stats.forwardedChars = (stats.forwardedChars || 0) + Array.from(fresh).length
            }
          }
          changed()
        }
        try {
          const r = await infer(current, key, payload, signal, usage, !!gateway, {
            stats,
            text: emit,
            changed,
            limits: this.limits,
          })
          signal.throwIfAborted()
          must(!published || r.text.startsWith(published), '断流恢复的正文与已发送片段不一致，未继续分发')
          text = r.text
          // Only check object-shaped replies on the structured, tool-free route.
          // A bad review must never become a verdict through local string repair.
          if (gateway?.jsonOnly && !r.calls.length && /^\s*(?:```(?:json)?\s*)?\{/i.test(text)) {
            try {
              jsonResult(text)
            } catch {
              throw new Retryable('结构化回复的 JSON 格式不完整', 'format')
            }
          }
          return { ...r, usage }
        } catch (e: any) {
          error = controller.signal.aborted
            ? '已暂停本次调用'
            : e.name === 'TimeoutError'
              ? '上游请求超时'
              : e.message === 'fetch failed'
                ? '无法连接已配置的上游服务'
                : compact(scrub(e.message || '模型调用失败'), 240)
          if (!(e instanceof Retryable) || attempt === 3 || signal.aborted || (gateway && !group))
            throw Error(error)
          if (e.reason === 'interrupted' || e.reason === 'format') {
            if (attempt > 1) throw Error(error)
          }
          if (e.reason === 'options') format = 'simple'
          else if (e.reason === 'nonstream') format = 'json'
          else if (e.reason !== 'interrupted' && e.reason !== 'transient') {
            if (attempt === 2 && !this.backup(q)) throw Error(error)
            concise = true
            if (e.reason === 'length' || usage.tout >= cap * 0.9) cap = Math.min(cap * 2, 16384)
          }
          last = e
        } finally {
          const elapsedMs = Date.now() - start
          this.active.delete(id)
          gateway?.streams?.push(stats)
          if (gateway) {
            gateway.usage.tin += usage.tin
            gateway.usage.tout += usage.tout
            gateway.usage.cost += usage.cost
            gateway.usage.estimated ||= usage.estimated
            const aggregate = gateway.usage
            if (!usage.reported && !usage.estimated)
              aggregate.missingReports = (aggregate.missingReports ?? 0) + 1
            if (usage.reasoningTokens !== undefined)
              aggregate.reasoningTokens = (aggregate.reasoningTokens ?? 0) + usage.reasoningTokens
            else aggregate.reportedReasoning = false
          }
          this.inflight.set(id, { pid, abort: controller, reserve: 0 })
          this.s.commit(
            pid,
            {
              type: gateway ? 'operation' : 'model',
              actor,
              step,
              thread,
              group,
              title: label + (error ? ' · 未完成' : ''),
              detail: {
                ...info,
                started,
                usage,
                error,
                elapsedMs,
                stream: stats,
                ...(error && partial
                  ? {
                      partialText: safePartial(),
                    }
                  : {}),
                ...(gateway
                  ? { protocol: gateway.protocol, upstream: current.kind }
                  : { messages, visibleOutput: text }),
              },
            },
            (project, seq) => {
              project.expense += usage.cost
              project.tokens += usage.tin + usage.tout
              this.s.run(
                'INSERT INTO usage VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                pid,
                seq,
                Date.now(),
                current.id,
                actor,
                role,
                usage.tin,
                usage.tout,
                usage.cost,
                elapsedMs,
                error ? 0 : 1,
              )
            },
          )
        }
      }
      throw last || Error('重试次数已用尽')
    } finally {
      this.inflight.delete(id)
    }
  }
}
