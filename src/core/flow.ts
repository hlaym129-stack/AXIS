import {
  abilities,
  colors,
  current,
  defaultPrefs,
  type Audit,
  type Participant,
  type Draft,
  type Group,
  type Requirement,
  type Step,
  type Thread,
  type Project,
  type Preferences,
  type WorkUnit,
  type Memory,
  type Msg,
  type Room,
  type Finding,
} from '../shared/types'
import { agent, group, thread, must, str, one, scrub, uid, compact, bounded, room } from './utils'
import { Store, type Meta } from './store'
import { noteTypes as noteLabels } from '../shared/types'

export const at = (m: Meta) => m.at || Date.now()
export function prefs(raw: Partial<Preferences>, base = defaultPrefs): Preferences {
  const o: Preferences = { ...defaultPrefs, ...base }
  for (const k of Object.keys(defaultPrefs) as (keyof Preferences)[]) {
    if (raw[k] !== undefined && typeof raw[k] === typeof o[k]) (o as any)[k] = raw[k]
  }
  must(
    ['hybrid', 'shared', 'isolated'].includes(o.workspace) &&
      ['git', 'info', 'files'].includes(o.sync) &&
      ['live', 'manual', 'node'].includes(o.syncWhen),
    '工作区或同步方式不正确',
  )
  must(
    ['auto', 'smart', 'confirm'].includes(o.launch) &&
      ['auto', 'important', 'human'].includes(o.review) &&
      ['local', 'quality', 'balanced', 'cost', 'speed'].includes(o.policy),
    '项目策略不正确',
  )
  must(Array.isArray(o.models) && o.models.every((x) => typeof x === 'string'), '请重新选择模型')
  o.retries = Math.floor(bounded(o.retries, 1, 25, 3))
  o.keepDays = bounded(o.keepDays, 0, 50000)
  o.storageMB = bounded(o.storageMB, 0, 1e8)
  o.limit = bounded(o.limit, 0, 1e8)
  o.daily = bounded(o.daily, 0, 1e8)
  return o
}
export function project(name: string, path: string, opt: Partial<Project> = {}): Project {
  return {
    id: uid('p'),
    name: str(name, 88),
    desc: '',
    color: colors[0],
    path,
    created: Date.now(),
    demo: false,
    agents: [],
    threads: [],
    groups: [],
    memory: [],
    rooms: [],
    chat: [],
    drafts: [],
    requests: [],
    audits: [],
    mode: 'discuss',
    expense: 0,
    tokens: 0,
    cursor: 0,
    ...opt,
    prefs: prefs(opt.prefs || {}),
  }
}
export function msg(from: string, text: string, now = Date.now(), extra: Partial<Msg> = {}): Msg {
  return { id: uid('c'), from, text: scrub(str(text, 80000)), at: now, ...extra }
}
function step(v: any): Step {
  if (typeof v === 'string') v = { name: v }
  return {
    id: uid('s'),
    name: str(v.name || v.title, 130),
    desc: str(v.desc || v.description, 1500, false),
    criteria: str(v.criteria, 1200, false),
    ...(v.independent === true ? { independent: true } : {}),
    ...(v.briefOnly === true ? { briefOnly: true } : {}),
    state: 'pending',
  }
}
export function steps(nodes: any): Step[] {
  must(Array.isArray(nodes) && nodes.length > 0 && nodes.length <= 60, '计划需要 1 至 60 个明确步骤')
  return nodes.map(step)
}
// Older rooms stored hold only on the creator. Invitees need to observe
// the same decision barrier, including after a restart or handoff.
function heldRoom(r: Room) {
  return r.hold ?? !!r.blocked?.includes(r.members[0])
}
export function awaitsDecision(r: Room, actor: string) {
  return (
    !r.private &&
    r.state !== 'closed' &&
    r.members.includes(actor) &&
    (r.state === 'dispute' || heldRoom(r) || !!r.blocked?.includes(actor))
  )
}
export function makeDraft(input: any, source?: Draft, now = Date.now()): Draft {
  const title = str(input.title, 120),
    goal = str(input.goal || input.title, 12000)
  const units: WorkUnit[] = (Array.isArray(input.units) ? input.units : []).slice(0, 16).map((u: any) => ({
    title: str(u.title, 150),
    scope: str(u.scope || u.title, 5000),
    skill: Object.hasOwn(abilities, u.skill) ? u.skill : 'logic',
    priority: ['S', 'A', 'B', 'C', 'D'].includes(u.priority) ? u.priority : 'B',
    criteria: Array.isArray(u.criteria) ? u.criteria.slice(0, 30).map((v: any) => str(v, 500)) : undefined,
  }))
  const standards: Requirement[] = (Array.isArray(input.standards) ? input.standards : [])
    .slice(0, 60)
    .map((c: any) => ({ id: uid('k'), text: str(c.text || c, 700), manual: !!c.manual }))
  const constraints: string[] = (Array.isArray(input.constraints) ? input.constraints : [])
    .slice(0, 40)
    .map((s: any) => str(s, 1300))
  const personal = Array.isArray(input.personal)
    ? input.personal.slice(0, 60).map((x: any) => str(x, 130))
    : undefined
  return scrub({
    id: source?.id || uid('d'),
    v: (source?.v || 0) + 1,
    title,
    at: now,
    goal,
    units,
    standards,
    constraints,
    important: !!input.important,
    source: source?.source,
    personal,
  })
}
export function person(p: Project, v: any, now: number): Participant {
  const a: Participant = {
    id: uid('a'),
    name: str(v.name || 'Agent ' + String(p.agents.length + 1).padStart(2, '0'), 60),
    role: v.role || 'worker',
    color: p.agents.length % colors.length,
    source: str(v.source || 'AXIS', 80),
    expertise: str(v.expertise, 300, false),
    connected: now,
    last: now,
    seen: 0,
    state: 'ready',
    watches: [],
    model: v.model,
    internal: !!v.internal,
    device: str(v.device, 110, false),
    skill: v.skill,
    controlled: v.controlled,
  }
  must(!p.agents.some((b) => b.name === a.name && b.state !== 'archived'), '已有同名成员，请换一个名称')
  p.agents.push(a)
  return a
}
export function makeThread(
  p: Project,
  g: Group,
  u: WorkUnit,
  now: number,
  managed = false,
  actor?: Participant,
) {
  const t: Thread = {
    id: uid('t'),
    group: g.id,
    title: u.title,
    scope: u.scope,
    stage: 'ready',
    nodes: [],
    past: [],
    revision: 0,
    skill: u.skill,
    handoffs: [],
    digest: '',
    updated: now,
    criteria: u.criteria,
    managed,
    priority: u.priority,
  }
  g.threads.push(t.id)
  p.threads.push(t)
  if (actor) bind(t, actor)
  return t
}
function bind(t: Thread, a: Participant) {
  must(!t.managed || a.internal, '自动委托线程只能由专属执行者接任')
  must(!t.actor && ['ready', 'handoff'].includes(t.stage), '任务已由其他成员接手')
  must(!a.thread && a.role === 'worker' && a.state === 'ready', '一个 Agent 的生命周期只能绑定一项工作')
  t.actor = a.id
  a.thread = t.id
  t.stage = 'running'
  a.state = 'active'
}
function owned(p: Project, id: string, allow = false) {
  const a = agent(p, id),
    t = thread(p, a.thread)
  must(a.role === 'worker' && t.actor === id, '你不是此线程的执行者')
  must(allow || ['running', 'rework', 'blocked'].includes(t.stage), '当前阶段不可更改任务进度')
  const g = group(p, t.group)
  must(!(g.stage === 'blocked' && t.stage === 'blocked' && t.output), '此版本还在等待验收决定')
  return { a, t, g }
}
function archive(p: Project, id?: string) {
  if (id) agent(p, id).state = 'archived'
}
function sleeping(p: Project, id?: string) {
  if (id) agent(p, id).state = 'sleeping'
}
function setContext(m: Meta, t: Thread) {
  m.group = t.group
  m.thread = t.id
}
export function remember(p: Project, v: Partial<Memory>, by: string, now: number): Memory {
  const category = v.kind && Object.hasOwn(noteLabels, v.kind) ? v.kind : 'note'
  const item: Memory = {
    id: uid('m'),
    kind: category,
    by,
    body: str(v.body, 8000),
    scope: str(v.scope, 300, false),
    source: v.source,
    at: now,
    ack: [],
    pin: !!v.pin,
    persist: !!v.persist,
    receipt: !!v.receipt,
    status: v.status || 'valid',
    version: v.version || 1,
    to: v.to,
    parent: v.parent,
  }
  p.memory.push(item)
  return item
}

export function completeGroup(p: Project, g: Group, now: number) {
  g.stage = 'done'
  g.end = now
  g.summary = g.threads
    .map((id) => {
      const t = thread(p, id)
      return t.title + ' · ' + compact(t.result || t.digest || '验收通过', 220)
    })
    .join('\n')
  for (const id of g.threads) {
    const t = thread(p, id)
    t.stage = 'done'
    t.updated = now
    archive(p, t.actor)
    archive(p, t.reviewer)
  }
  archive(p, g.reviewer)
  p.chat.push(
    msg('assistant', '「' + g.title + '」已通过验收，交付报告和版本记录已归档。', now, { links: [g.id] }),
  )
}
export function needsHuman(p: Project, g: Group) {
  return (
    p.prefs.review === 'human' ||
    g.standards.some((r) => r.manual) ||
    (p.prefs.review === 'important' && g.important)
  )
}
export function objectiveStandards(g: Group, t?: Thread) {
  const labels = t?.criteria?.length ? t.criteria : g.standards.filter((r) => !r.manual).map((r) => r.text)
  return [...new Set(labels)]
}
function reopen(p: Project, g: Group, t: Thread, reason: string, now: number) {
  must(t.actor, '成员已离开，请转交任务')
  g.stage = 'running'
  g.end = undefined
  g.version++
  t.stage = 'rework'
  t.reason = reason
  t.revision++
  t.updated = now
  t.nodes.push({
    ...step({
      name:
        '返工 · 第 ' +
        (p.audits.filter((a) => a.thread === t.id && a.outcome === 'fail').length || 1) +
        ' 轮',
      desc: compact(reason, 1480),
    }),
    state: 'pending',
  })
  agent(p, t.actor).state = 'active'
  if (t.reviewer) agent(p, t.reviewer).state = 'waiting'
  if (g.reviewer) agent(p, g.reviewer).state = 'waiting'
}
function pendingSessions(p: Project, g: Group) {
  return p.rooms.filter((r) => r.state === 'dispute' && r.threads.some((id) => g.threads.includes(id)))
}
function requireCriteria(g: Draft) {
  must(g.standards.length > 0 && g.units.length > 0, '先补充工作范围和验收标准')
}
export class Flow {
  constructor(public store: Store) {}
  personal(pid: string, id: string, nodes: any[]) {
    const s = this.store
    return s.commit(
      pid,
      { type: 'task', actor: 'human', title: '开始个人任务', important: true },
      (p, _seq, m) => {
        const d = one(p.drafts, id, '草稿已发起或不存在')
        must(!p.demo && !p.archive, '当前项目不允许个人任务')
        must(
          !p.groups.some((g) => g.method === 'personal' && g.stage !== 'done'),
          '请先完成正在进行的个人线程',
        )
        const now = Date.now(),
          g: Group = {
            ...d,
            id: uid('g'),
            threads: [],
            stage: 'running',
            created: now,
            method: 'personal',
            version: 1,
            units: [{ title: d.title, scope: d.goal, skill: 'logic' }],
          }
        const a = person(
          p,
          { name: s.config.name + ' · 个人线程', role: 'human', source: '本人', internal: true },
          now,
        )
        const t = makeThread(p, g, g.units[0], now)
        t.nodes = steps(nodes)
        t.revision = 1
        t.stage = 'running'
        t.actor = a.id
        a.state = 'active'
        a.thread = t.id
        p.groups.push(g)
        p.drafts = p.drafts.filter((q) => q.id !== id)
        d.constraints.forEach((body) =>
          remember(
            p,
            { body, kind: 'rule', scope: g.title, source: g.id, pin: true, persist: true },
            'human',
            now,
          ),
        )
        m.title = '个人任务 · ' + g.title
        m.detail = { nodes: t.nodes }
        setContext(m, t)
        return { group: g.id, threads: g.threads }
      },
    )
  }
  personalReport(pid: string, v: any) {
    return this.store.commit(pid, { actor: 'human', type: 'node', title: '个人报备' }, (p, _seq, m) => {
      const t = thread(p, v.thread),
        g = group(p, t.group),
        a = agent(p, t.actor)
      must(
        !p.archive && g.method === 'personal' && t.stage === 'running' && a.role === 'human',
        '请核对个人线程',
      )
      const n = t.nodes.find((s) => s.state !== 'done')
      must(n && n.id === v.step, '当前节点已变化')
      const now = Date.now()
      setContext(m, t)
      m.step = n.id
      if (v.start) {
        must(n.state === 'pending')
        n.state = 'active'
        n.started = now
        n.by = 'human'
        m.title = '个人开始 · ' + n.name
      } else {
        must(n.state === 'active', '请先开始当前节点')
        n.state = 'done'
        n.finished = now
        n.result = scrub(str(v.text, 12000))
        t.digest = n.result!
        t.updated = now
        m.title = '个人完成 · ' + n.name
        m.detail = n.result
        if (t.nodes.every((s) => s.state === 'done')) {
          t.result = t.nodes.map((x) => x.name + ' · ' + x.result).join('\n')
          g.stage = t.stage = 'done'
          g.summary = t.result
          g.end = now
          a.state = 'archived'
          m.title = '个人交付 · ' + g.title
          m.type = 'deliver'
          m.important = true
        }
      }
      return t.stage
    })
  }
  saveDraft(pid: string, data: any, auto = false, base?: string) {
    return this.store.commit(
      pid,
      { type: 'plan', actor: auto ? 'assistant' : 'human', title: '保存任务草稿' },
      (p, _seq, m) => {
        const prev = data.id ? one(p.drafts, data.id) : undefined
        if (prev && data.v != null) must(data.v === prev.v, '草稿已变化，请重新打开')
        const d = makeDraft(data, prev)
        if (base || (data.source && p.chat.some((n) => n.id === data.source))) d.source = base || data.source
        if (prev) Object.assign(prev, d)
        else p.drafts.push(d)
        m.title = '保存草稿 · ' + d.title + ' · V' + d.v
        m.detail = d
        return d
      },
    )
  }
  launch(
    pid: string,
    did: string,
    method: Group['method'],
    opts: Partial<Meta> = {},
    native?: Group['native'],
  ) {
    return this.store.commit(
      pid,
      { type: 'task', actor: 'human', title: '发起任务', important: true, ...opts },
      (p, _seq, m) => {
        const d = one(p.drafts, did, '已发起或草稿不存在')
        requireCriteria(d)
        must((method === 'demo') === p.demo, '演示项目与真实任务相互隔离')
        must((method === 'native') === !!native, '请明确选择原生客户端')
        const now = at(m),
          g: Group = {
            ...d,
            id: uid('g'),
            threads: [],
            stage: 'running',
            created: now,
            method,
            native,
            version: 1,
          }
        p.drafts = p.drafts.filter((x) => x.id !== did)
        p.groups.push(g)
        for (const u of d.units) {
          const a =
            method === 'demo'
              ? person(p, { source: '演示', expertise: u.title, internal: true }, now)
              : undefined
          const t = makeThread(p, g, u, now, method === 'auto' || method === 'native', a)
          if (a) {
            t.nodes = steps(['理解需求', '准备方案', '完成工作', '提交验收'])
            t.nodes[0].state = 'active'
            t.nodes[0].started = now
            t.revision = 1
          }
        }
        d.constraints.forEach((v) =>
          remember(
            p,
            { body: v, kind: 'rule', scope: g.title, source: g.id, pin: true, persist: true },
            'human',
            now,
          ),
        )
        m.title = '发起任务 · ' + d.title
        m.detail = {
          原始需求: d.goal,
          验收标准: g.standards,
          分工: g.units,
          约束: d.constraints,
          原生客户端: native,
        }
        m.group = g.id
        return { group: g.id, threads: g.threads }
      },
    )
  }
  register(pid: string, v: any = {}, opts: Partial<Meta> = {}) {
    return this.store.commit(
      pid,
      { type: 'agent', actor: 'system', title: '成员加入', ...opts },
      (p, _seq, m) => {
        const a = person(p, v, at(m))
        m.actor = a.id
        m.title = a.name + ' 加入 · ' + a.source
        if (v.claim) {
          const t = thread(p, v.claim)
          must(t.stage === 'ready', '交接需要先核对最近进度')
          bind(t, a)
          setContext(m, t)
        }
        return { agent: a.id }
      },
    )
  }
  command(
    pid: string,
    actor: string,
    cmd: string,
    payload: any = {},
    opts: Partial<Meta> = {},
    refs: { file: string; seq: number; step: string; hash: string | null }[] = [],
  ): any {
    const v = scrub(payload ?? {})
    return this.store.commit<any>(pid, { type: 'operation', actor, title: cmd, ...opts }, (p, seq, m) => {
      const now = at(m),
        user = actor === 'human',
        bot = actor === 'assistant'
      must(!p.archive, '项目已归档，请先恢复')
      let a = user || bot ? undefined : agent(p, actor)
      if (a) {
        must(a.state !== 'archived' || ['ping', 'read'].includes(cmd), '此成员已完成生命周期')
        a.last = Date.now()
        if (a.state === 'offline') a.state = a.thread ? 'active' : 'ready'
        if (a.thread) setContext(m, thread(p, a.thread))
      }
      const mark = (type: Meta['type'], title: string, detail?: any, important = false) =>
        Object.assign(m, { type, title, detail, important })
      switch (cmd) {
        case 'ping':
        case 'read': {
          must(a)
          if (cmd === 'read') a.seen = Math.min(p.cursor - 1, Math.max(a.seen, Number(v.cursor) || 0))
          mark('agent', cmd === 'read' ? '获取节点间隙动态' : '重新连接')
          return true
        }
        case 'watch': {
          must(a)
          a.watches = (Array.isArray(v.topics) ? v.topics : []).slice(0, 30).map((x: string) => str(x, 100))
          mark('agent', '更新关注范围', a.watches)
          return a.watches
        }
        case 'claim': {
          must(a)
          const t = thread(p, v.thread)
          must(t.stage === 'ready', '请先查看交接摘要再接手')
          bind(t, a)
          setContext(m, t)
          t.updated = now
          mark('task', '接手任务 · ' + t.title, { scope: t.scope })
          return { thread: t.id }
        }
        case 'plan': {
          const { t, a } = owned(p, actor)
          const old = t.nodes
          if (old.length) must(v.revision === t.revision, '计划版本已变化，请获取最新线程并提交 revision')
          must(!old.some((n) => ['active', 'discussion', 'check'].includes(n.state)), '先完成或暂停当前节点')
          const done = old.filter((n) => ['done', 'handoff', 'failed'].includes(n.state))
          for (const n of done)
            if (n.state === 'failed' && !n.superseded) {
              must(str(v.reason, 1500, false), '请说明后续计划怎样处理失败节点')
              n.superseded = true
            }
          t.nodes = [...done, ...steps(v.nodes)]
          t.revision++
          t.updated = now
          a.state = 'active'
          t.stage = t.stage === 'rework' ? 'rework' : 'running'
          mark('plan', (old.length ? '调整计划' : '报备计划') + ' · ' + t.title + ' · V' + t.revision, {
            reason: str(v.reason || '初始拆分', 1600),
            previous: old,
            steps: t.nodes,
          })
          return { revision: t.revision, nodes: t.nodes }
        }
        case 'reorder': {
          const { t } = owned(p, actor)
          must(v.revision === t.revision, '线程已更新，请重新选择')
          const pending = t.nodes.filter((n) => ['pending', 'wait'].includes(n.state))
          const ids: string[] = v.ids || []
          must(ids.length === pending.length && new Set(ids).size === ids.length, '需要提供全部未完成节点')
          const ordered = ids.map((i) => one(pending, i))
          t.nodes = t.nodes.map((n) => (pending.includes(n) ? ordered.shift()! : n))
          t.revision++
          t.updated = now
          mark('plan', '调整后续节点顺序', { ids, reason: str(v.reason, 1500) })
          return { revision: t.revision }
        }
        case 'start':
        case 'finish':
        case 'hold':
        case 'failed': {
          const { t, a, g } = owned(p, actor)
          const n = v.step
            ? one(t.nodes, v.step)
            : cmd === 'start'
              ? t.nodes.find((s) => s.state === 'pending') || t.nodes.find((s) => s.state === 'wait')
              : t.nodes.find((s) => s.state === 'active')
          must(n, '找不到可用节点，请检查当前进度')
          m.step = n.id
          if (cmd === 'start') {
            must(n.state === 'pending' || n.state === 'wait', '该节点已经执行或完成')
            must(
              !t.nodes.some((s) => ['active', 'discussion', 'check'].includes(s.state)),
              '同一时间只能执行一个节点',
            )
            must(
              !p.rooms.some((r) => !r.private && r.state !== 'closed' && r.invitees.includes(actor)),
              '有待回应的会议邀请，请先加入、旁听或谢绝',
            )
            must(
              !p.rooms.some(
                (r) =>
                  (!n.independent && awaitsDecision(r, actor)) ||
                  (v.requires === r.id && !r.private && r.state !== 'closed' && r.members.includes(actor)),
              ),
              '该节点需要等待会议结论',
            )
            n.state = 'active'
            n.started = now
            n.by = actor
            t.stage = t.reason ? 'rework' : 'running'
            a.state = 'active'
            mark('node', '开始 · ' + n.name, { node: n })
          } else {
            must(['active', 'discussion', 'check'].includes(n.state), '需要先开始该节点')
            n.result = str(v.result || v.note, 12000)
            n.by = a.id
            n.state = cmd === 'hold' ? 'wait' : cmd === 'failed' ? 'failed' : 'done'
            if (cmd !== 'hold') n.finished = now
            if (cmd !== 'finish') {
              a.state = 'waiting'
              t.stage = 'blocked'
            }
            if (a.internal && Number.isSafeInteger(v.cursor) && v.cursor <= seq)
              a.seen = Math.max(a.seen, v.cursor)
            t.digest = str(v.digest || n.name + ' · ' + n.result, 16000)
            mark(
              'node',
              ({ finish: '完成', hold: '暂缓', failed: '失败' } as any)[cmd] + ' · ' + n.name,
              { 摘要: t.digest, 结果: n.result, 证据: v.evidence },
              cmd === 'failed',
            )
          }
          t.updated = now
          return { thread: t.id, group: g.id, step: n.id, state: n.state, digest: t.digest, cursor: seq }
        }
        case 'log': {
          must(a)
          const t = a.thread && thread(p, a.thread)
          if (t) m.step = v.step ? one(t.nodes, v.step).id : current(t)?.id
          for (const ref of refs)
            this.store.run(
              'INSERT OR IGNORE INTO file_refs VALUES(?,?,?,?,?,?,?)',
              pid,
              ref.file,
              ref.seq,
              seq,
              actor,
              m.thread!,
              ref.step,
            )
          mark(
            v.kind === 'model' ? 'model' : 'operation',
            str(v.title, 230),
            {
              kind: v.kind || '操作',
              detail: v.detail,
              files: v.files,
              result: v.result,
              received: Date.now(),
              linked: refs,
            },
            !!v.important,
          )
          return { seq }
        }
        case 'handoff': {
          const t = user ? thread(p, v.thread) : owned(p, actor).t
          must(t.actor, '该线程暂无执行者')
          const from = t.actor
          if (v.expected) must(from === v.expected, '执行者已更换，请重新核对')
          must(['running', 'rework', 'blocked'].includes(t.stage), '当前不可交接')
          if (user && !p.demo) must(agent(p, from).state === 'offline' || v.confirm, '先确认执行者已停止')
          if (!user) must(typeof v.note === 'string' && v.note.trim(), '请先留下交接事项')
          const note = str(v.note || t.digest || '意外中断，需核实最后操作', 16000)
          t.handoffs.push({ id: uid('h'), at: now, from, note, urgent: user })
          for (const n of t.nodes) if (['active', 'discussion', 'check'].includes(n.state)) n.state = 'wait'
          t.past.push(from)
          t.actor = undefined
          t.stage = 'handoff'
          t.digest = note
          t.updated = now
          archive(p, from)
          setContext(m, t)
          mark('handoff', '留下交接事项 · ' + t.title, { from, note, urgent: user }, true)
          return { thread: t.id }
        }
        case 'resume': {
          must(a)
          const t = thread(p, v.thread)
          must(t.stage === 'handoff' && v.verified, '先读取交接单并核实实际环境')
          const last = t.handoffs.at(-1)!
          bind(t, a)
          last.to = actor
          t.updated = now
          t.incoming = undefined
          t.nextModel = undefined
          t.waitingRequest = undefined
          t.waitFor = undefined
          if (a.internal) for (const n of t.nodes) if (n.state === 'wait') n.state = 'pending'
          const idx = t.nodes.findIndex((n) => n.state === 'pending' || n.state === 'wait')
          t.nodes.splice(idx === -1 ? t.nodes.length : idx, 0, {
            ...step('工作交接'),
            state: 'handoff',
            result: last.note,
            finished: now,
            by: actor,
          })
          t.revision++
          t.managed = !!a.internal && !p.demo
          for (const r of p.rooms.filter((r) => r.state !== 'closed' && !r.private)) {
            if (r.invitees.includes(last.from))
              r.invitees = r.invitees.map((id) => (id === last.from ? actor : id))
            if (!r.members.includes(last.from)) continue
            r.members = r.members.map((id) => (id === last.from ? actor : id))
            r.votes = {}
            r.v++
            if (r.proposal) r.state = 'voting'
            r.blocked = r.blocked?.map((id) => (id === last.from ? actor : id))
          }
          setContext(m, t)
          mark('handoff', '核实并接任 · ' + t.title, last, true)
          return { thread: t.id }
        }
        case 'submit': {
          const { t, a, g } = owned(p, actor)
          must(
            t.nodes.length &&
              t.nodes.every(
                (n) => ['done', 'handoff'].includes(n.state) || (n.state === 'failed' && n.superseded),
              ) &&
              t.nodes.some((n) => n.state === 'done'),
            '计划还有未完成节点，失败时请先报备调整后的计划',
          )
          must(
            !p.rooms.some(
              (r) =>
                !r.private &&
                r.state !== 'closed' &&
                (r.members.includes(actor) || r.invitees.includes(actor)),
            ),
            '请先结束参与的会议或回应邀请',
          )
          t.result = str(v.result || t.digest, 60000)
          t.stage = 'review'
          t.output = seq
          t.updated = now
          a.state = 'waiting'
          if (g.threads.every((id) => ['review', 'sleeping'].includes(thread(p, id).stage)))
            g.stage = 'review'
          if (t.reviewer) agent(p, t.reviewer).state = 'active'
          mark('review', '提交独立验收 · ' + t.title, { result: t.result, version: seq }, true)
          return { thread: t.id, version: seq }
        }
        case 'reviewer': {
          must(a && ['audit', 'review'].includes(a.role) && !a.thread, '验收者只能负责一项验收任务')
          const t = v.thread ? thread(p, v.thread) : undefined,
            g = group(p, t?.group || v.group)
          must(
            !(g.method === 'auto' || g.method === 'native' || g.managedReview || t?.managed) || a.internal,
            '自动委托由独立验收成员负责',
          )
          must(
            !p.threads.some((t) => t.actor === a!.id || t.reviewer === a!.id) &&
              !p.groups.some((g) => g.reviewer === a!.id),
            '验收者已分配',
          )
          if (t) {
            must(t.stage === 'review' && !t.reviewer && t.actor !== a.id, '此任务已有验收者或尚未提交')
            t.reviewer = a.id
            a.thread = t.id
            setContext(m, t)
          } else {
            must(
              g.threads.length > 1 &&
                g.stage === 'review' &&
                !g.reviewer &&
                g.threads.every((i) => thread(p, i).stage === 'sleeping'),
              '暂不可开始整体验收',
            )
            g.reviewer = a.id
            m.group = g.id
          }
          a.state = 'active'
          mark('review', t ? '独立验收就绪 · ' + t.title : '开始集成验收 · ' + g.title)
          return { thread: t?.id, group: g.id }
        }
        case 'audit': {
          must(a && a.role === 'review', '仅限独立验收成员')
          const t = a.thread ? thread(p, a.thread) : undefined
          const g = t ? group(p, t.group) : p.groups.find((g) => g.reviewer === actor)
          must(g && g.stage !== 'done', '此验收者未分配或验收已归档')
          must(
            t
              ? t.reviewer === actor && t.stage === 'review'
              : g.stage === 'review' &&
                  g.threads.length > 1 &&
                  g.threads.every((i) => thread(p, i).stage === 'sleeping'),
            '此版本当前不可验收',
          )
          const version = t?.output || Math.max(...g.threads.map((i) => thread(p, i).output || 0))
          must(Number(v.version) === version, '成果版本发生变化，请重新验收')
          must(['pass', 'fail', 'unknown'].includes(v.outcome), '验收结论无效')
          const findings: Finding[] = (v.findings || []).slice(0, 40).map((x: any) => ({
            kind: ['defect', 'missing', 'optimization', 'idea', 'unknown'].includes(x.kind)
              ? x.kind
              : 'unknown',
            text: str(x.text, 2400),
            evidence: str(x.evidence, 2800, false),
            thread: g.threads.includes(x.thread) ? x.thread : undefined,
          }))
          const faults = findings.filter((f) => ['defect', 'missing'].includes(f.kind))
          must(v.outcome !== 'fail' || faults.length, '只有缺陷和需求遗漏可以触发返工')
          must(
            v.outcome !== 'pass' || (!faults.length && !findings.some((f) => f.kind === 'unknown')),
            '存在未解决问题，不可标记通过',
          )
          const round = p.audits.filter((x) => x.by === actor && x.level !== 'second').length + 1
          const record: Audit = {
            id: uid('v'),
            by: actor,
            group: g.id,
            thread: t?.id,
            version: g.version,
            at: now,
            round,
            level: t ? 'unit' : 'integration',
            outcome: v.outcome,
            evidence: str(v.evidence, 16000),
            findings,
            standards: t?.criteria?.length ? t.criteria : g.standards.map((s) => s.text),
            checks: Array.isArray(v.checks)
              ? v.checks.slice(0, 60).map((c: any) => ({
                  label: str(c.label, 700),
                  state: ['pass', 'fail', 'unknown'].includes(c.state) ? c.state : 'unknown',
                  detail: str(c.detail, 3000, false),
                }))
              : undefined,
            output: version,
          }
          if (record.outcome === 'pass' && record.checks?.some((c) => c.state !== 'pass'))
            record.outcome = 'unknown'
          // A blanket success cannot close a multi-criterion review. Preserve the original evidence
          // and identify exactly which criteria still need an independent check.
          const objectives = objectiveStandards(g, t)
          if (record.outcome === 'pass' && objectives.length > 1) {
            const missing = objectives.filter(
              (label) => !record.checks?.some((c) => c.label === label && c.state === 'pass' && c.detail),
            )
            if (missing.length) {
              record.outcome = 'unknown'
              for (const label of missing)
                (record.checks ??= []).push({
                  label,
                  state: 'unknown',
                  detail: '缺少与此标准对应的验证证据。',
                })
              record.findings.push({
                kind: 'unknown',
                text: '有 ' + missing.length + ' 条标准未逐项提供依据，请补证后复验。',
                thread: t?.id,
              })
            }
          }
          p.audits.push(record)
          m.group = g.id
          const labels = { pass: '通过', fail: '未通过', unknown: '无法验证' }
          mark(
            'review',
            (t ? '独立验收' : '集成验收') + ' · ' + labels[record.outcome] + ' · ' + (t?.title || g.title),
            record,
            true,
          )
          sleeping(p, actor)
          if (record.outcome === 'pass') {
            if (t) {
              sleeping(p, t.actor)
              t.stage = 'sleeping'
              t.reason = undefined
              t.updated = now
            }
            if (g.threads.every((i) => thread(p, i).stage === 'sleeping')) {
              if (t && g.threads.length > 1) {
                g.stage = 'review'
                if (g.reviewer) agent(p, g.reviewer).state = 'active'
              } else if (needsHuman(p, g) || pendingSessions(p, g).length) {
                g.stage = 'human'
                p.chat.push(
                  msg('assistant', '「' + g.title + '」技术验收通过，等待你确认交付。', now, {
                    links: [g.id],
                    important: true,
                  }),
                )
              } else completeGroup(p, g, now)
            }
          } else {
            const bad = p.audits.filter((x) => x.by === actor && x.outcome === 'fail').length
            const targets = t
              ? [t.id]
              : ([...new Set(faults.map((f) => f.thread).filter(Boolean))] as string[])
            if (record.outcome === 'unknown' || bad >= p.prefs.retries || !targets.length) {
              g.stage = 'blocked'
              if (t) t.stage = 'blocked'
              p.chat.push(
                msg(
                  'assistant',
                  (record.outcome === 'unknown'
                    ? '缺少验收条件'
                    : !targets.length
                      ? '需要确认返工范围'
                      : '达到返工上限') +
                    ' · ' +
                    (t?.title || g.title) +
                    '。请查看证据并决定下一步。',
                  now,
                  { important: true, links: [g.id] },
                ),
              )
            } else
              for (const id of targets)
                reopen(
                  p,
                  g,
                  thread(p, id),
                  faults
                    .filter((x) => !x.thread || x.thread === id)
                    .map((f) => f.text + ' ' + (f.evidence || ''))
                    .join('\n'),
                  now,
                )
          }
          return { id: record.id, outcome: record.outcome, stage: g.stage }
        }
        case 'decision': {
          must(user, '需要人类决策')
          const g = group(p, v.group)
          m.group = g.id
          must(['human', 'blocked'].includes(g.stage), '此任务不等待确认')
          if (v.version != null) must(g.version === v.version, '已提交新版本，请核对最新验收记录')
          must(['approve', 'retry', 'rework'].includes(v.action), '未知的验收决定')
          const reason = str(v.note || (v.action === 'retry' ? '请重新核实当前版本' : '确认交付'), 8000)
          const prior = p.audits.findLast((a) => a.group === g.id)
          ;(g.feedback ??= []).push({
            at: now,
            version: g.version,
            text: reason,
            thread: v.action === 'rework' ? v.thread : prior?.thread,
            output: prior?.output || 0,
            action: v.action,
          })
          if (v.action === 'approve') {
            must(!pendingSessions(p, g).length, '关联会议尚未达成结论')
            must(g.stage === 'human', '请先补齐验收证据')
            completeGroup(p, g, now)
            mark('deliver', '人工确认交付 · ' + g.title, { reason }, true)
          } else if (v.action === 'retry') {
            must(g.stage === 'blocked', '只可重试未完成的验收')
            const ts = g.threads.map((i) => thread(p, i))
            for (const x of ts.filter((t) => t.stage === 'blocked' && t.output)) {
              x.stage = 'review'
              if (x.reviewer) agent(p, x.reviewer).state = 'active'
            }
            g.stage = ts.every((x) => ['review', 'sleeping'].includes(x.stage)) ? 'review' : 'running'
            if (g.reviewer) agent(p, g.reviewer).state = 'active'
            mark('review', '补齐环境后重新验收', { reason }, true)
          } else {
            const t = thread(p, v.thread)
            must(t.group === g.id && v.note, '请指定返工任务和原因')
            for (const sibling of p.threads.filter(
              (x) => x.group === g.id && x.id !== t.id && x.stage === 'blocked' && x.output,
            )) {
              sibling.stage = 'review'
              if (sibling.reviewer) agent(p, sibling.reviewer).state = 'active'
            }
            reopen(p, g, t, reason, now)
            setContext(m, t)
            mark('review', '人类要求返工 · ' + t.title, { reason }, true)
          }
          return g.stage
        }
        case 'room.create': {
          const members: string[] = Array.from(new Set<string>(v.members || [])).filter(
            (id) => id !== actor && id !== 'assistant' && id !== 'human',
          )
          for (const id of members) must(agent(p, id).state !== 'archived', '无法邀请已离开的成员')
          const links: string[] = [...new Set<string>(v.threads || [a?.thread].filter(Boolean))]
          links.forEach((id) => thread(p, id))
          const privateRoom = !!v.private
          if (privateRoom) must(a && members.length, '私聊需要成员')
          if (a?.thread && v.hold && !privateRoom) {
            must(!thread(p, a.thread).nodes.some((n) => n.state === 'active'), '请在节点间隙暂停工作')
            a.state = 'meeting'
          }
          const r: Room = {
            id: uid('r'),
            title: str(v.title, 150),
            threads: links,
            members: a ? [a.id] : [],
            invitees: members,
            audience: [],
            private: privateRoom,
            hold: !!v.hold && !privateRoom,
            blocked: a && v.hold && !privateRoom ? [a.id] : [],
            messages: v.text ? [msg(actor, v.text, now, { important: !!(v.pin || v.important) })] : [],
            v: 0,
            proposal: '',
            votes: {},
            at: now,
            state: 'open',
          }
          p.rooms.push(r)
          m.room = r.id
          mark('meeting', (privateRoom ? '私聊' : '发起会议') + ' · ' + r.title, {
            邀请: members,
            线程: links,
          })
          return { room: r.id }
        }
        case 'room.join':
        case 'room.stall':
        case 'room.say':
        case 'room.propose':
        case 'room.vote':
        case 'room.reopen':
        case 'room.resolve':
        case 'room.leave':
        case 'room.invite': {
          const r = room(p, v.room)
          m.room = r.id
          const member = r.members.includes(actor)
          must(!r.private || member || r.invitees.includes(actor), '此对话仅向参与成员和人类开放')
          must(r.state !== 'closed', '会议已结束')
          if (cmd === 'room.join') {
            must(a && !member, '无需重复加入')
            must(!r.private || !v.listen, '私聊仅支持正式加入')
            if (!r.private && a.thread && !v.listen)
              must(
                !thread(p, a.thread).nodes.some((n) => n.state === 'active'),
                '请等待当前节点结束，再加入正式讨论',
              )
            r.invitees = r.invitees.filter((id) => id !== actor)
            if (v.listen) {
              if (!r.audience.includes(actor)) r.audience.push(actor)
            } else {
              r.audience = r.audience.filter((id) => id !== actor)
              r.members.push(actor)
              if (a.thread && !r.threads.includes(a.thread)) r.threads.push(a.thread)
              if (r.proposal) {
                r.v++
                r.votes = {}
                r.state = 'voting'
              }
              if ((v.hold || heldRoom(r)) && a.thread && !r.private) {
                a.state = 'meeting'
                ;(r.blocked ??= []).push(actor)
              }
            }
            mark('meeting', (v.listen ? '旁听 · ' : '加入 · ') + r.title)
          } else if (cmd === 'room.invite') {
            must(user || member)
            must(agent(p, v.invitee).state !== 'archived', '无法邀请已离开的成员')
            must(!r.members.includes(v.invitee), '已经参与')
            if (!r.invitees.includes(v.invitee)) r.invitees.push(v.invitee)
            mark('meeting', '邀请成员 · ' + r.title, { member: v.invitee })
          } else if (cmd === 'room.leave') {
            must(a && (!member || !r.proposal), '确认阶段的成员变更需要人类裁决')
            r.members = r.members.filter((x) => x !== actor)
            r.audience = r.audience.filter((x) => x !== actor)
            r.invitees = r.invitees.filter((x) => x !== actor)
            r.blocked = r.blocked?.filter((x) => x !== actor)
            if (a.state === 'meeting' && !p.rooms.some((q) => awaitsDecision(q, actor))) a.state = 'active'
            mark('meeting', '离开 · ' + r.title)
          } else if (cmd === 'room.reopen') {
            must(user && !r.private, '仅人类可重新打开公共会议')
            const marker = '重新讨论 · 保留原有异议，由成员继续协商。'
            must(
              v.version === 0 &&
                r.v === 0 &&
                r.state === 'dispute' &&
                !r.proposal &&
                !Object.keys(r.votes).length &&
                r.messages.some((x) => x.discussion === 'unresolved'),
              '仅可重新讨论尚无方案和表决的未决会议',
            )
            must(!r.messages.some((x) => x.from === 'human' && x.text === marker), '每场会议只可重新讨论一次')
            // A dispute holds even asynchronous participants until a decision.
            if (!heldRoom(r)) r.blocked = [...new Set([...(r.blocked || []), ...r.members])]
            r.state = 'open'
            const message = msg('human', marker, now, { important: true })
            r.messages.push(message)
            mark('meeting', '重新讨论 · ' + r.title, { message }, true)
          } else if (cmd === 'room.stall') {
            must(a?.internal && member && !r.private, '仅受托参与者可以报告审议未决')
            const message = msg(actor, v.text, now, { discussion: 'unresolved', important: true })
            r.messages.push(message)
            r.state = 'dispute'
            mark('meeting', '需要裁定 · ' + r.title, { message }, true)
          } else if (cmd === 'room.say') {
            must(member || bot, '请先加入讨论')
            const message = msg(actor, v.text, now, {
              important: !!(v.pin || v.important),
              ...(a?.internal && v.discussion === 'view' ? { discussion: 'view' as const } : {}),
            })
            r.messages.push(message)
            mark('meeting', r.private ? '私聊消息' : '讨论 · ' + r.title, { message }, message.important)
          } else if (cmd === 'room.propose') {
            must(member && !r.private, '正式参与者可提交方案')
            r.proposal = str(v.text, 6000)
            r.v++
            r.votes = {}
            r.state = 'voting'
            r.messages.push(
              msg(actor, '方案 V' + r.v + ' · ' + r.proposal, now, { important: true, proposalVersion: r.v }),
            )
            mark('meeting', '提交方案 V' + r.v + ' · ' + r.title, { proposal: r.proposal }, true)
          } else if (cmd === 'room.vote') {
            must(
              member && !r.private && r.proposal && r.v === v.version,
              '请确认最新版本并以正式成员身份表态',
            )
            must(v.vote === 'yes' || v.vote === 'no', '仅接受明确同意或反对')
            r.votes[actor] = v.vote
            const prefix = (v.vote === 'yes' ? '同意' : '有异议') + ' V' + r.v + (v.text ? ' · ' : '')
            const message = msg(actor, prefix + (v.text ? str(v.text, a?.internal ? 2400 : 2000) : ''), now)
            if (a?.internal && v.source) {
              message.discussion = 'reply'
              message.source = v.source
              const lead = prefix + '回应「' + v.quote + '」　'
              if (v.quote && message.text.startsWith(lead)) message.replyStart = lead.length
            }
            r.messages.push(message)
            r.state = Object.values(r.votes).includes('no') ? 'dispute' : 'voting'
            if (r.members.every((i) => r.votes[i] === 'yes') && !r.invitees.length) {
              r.state = 'closed'
              r.conclusion = r.proposal
            }
            mark(
              'meeting',
              r.state === 'closed' ? '全员确认 · ' + r.title : '方案表态 · ' + r.title,
              { v: r.v, votes: r.votes, conclusion: r.conclusion },
              r.state !== 'voting',
            )
          } else {
            must(user && !r.private, '仅由人类作出最终决策')
            if (v.version != null) must(r.v === v.version, '方案版本已更新，请重新核对')
            r.conclusion = str(v.text, 6000)
            r.state = 'closed'
            r.messages.push(msg('human', '人类决策 · ' + r.conclusion, now, { important: true }))
            mark('meeting', '人类决策 · ' + r.title, { conclusion: r.conclusion }, true)
          }
          if (
            r.state === 'voting' &&
            r.proposal &&
            r.members.length &&
            !r.invitees.length &&
            r.members.every((i) => r.votes[i] === 'yes')
          ) {
            r.state = 'closed'
            r.conclusion = r.proposal
            m.title += ' · 全员已确认'
            m.important = true
          }
          if (r.state === 'closed') {
            r.ended = now
            remember(
              p,
              {
                kind: 'decision',
                body: r.title + ' · ' + r.conclusion,
                source: r.id,
                pin: true,
                scope: r.threads.join(','),
              },
              user ? 'human' : 'assistant',
              now,
            )
            for (const id of r.members) {
              const member = agent(p, id)
              if (member.state === 'meeting' && !p.rooms.some((q) => awaitsDecision(q, id)))
                member.state = 'active'
              if (member.thread && member.role === 'worker') {
                const t = thread(p, member.thread)
                for (const n of t.nodes) if (n.state === 'discussion') n.state = 'pending'
              }
            }
          }
          return { version: r.v, state: r.state }
        }
        case 'note': {
          const kind: Memory['kind'] = v.kind || 'note'
          must(Object.hasOwn(noteLabels, kind), '未知记忆类型')
          must(user || bot || !['rule', 'decision'].includes(kind), 'Agent 不能伪造约束或共识')
          if (v.to) agent(p, v.to)
          const it = remember(
            p,
            {
              body: v.body,
              scope: v.scope,
              pin: !!v.pin,
              persist: !!v.persist,
              receipt: !!v.receipt,
              kind,
              to: v.to,
              source: v.source ? str(v.source, 120) : undefined,
              status: kind === 'tentative' ? 'candidate' : 'valid',
            },
            actor,
            now,
          )
          mark('memory', noteLabels[it.kind] + ' · ' + compact(it.body, 58), it, it.pin)
          return it.id
        }
        case 'note.ack':
        case 'note.close':
        case 'note.update': {
          const it = one(p.memory, v.id)
          must(user || !it.to || actor === it.to || actor === it.by, '不能操作其他成员的定向传达')
          if (cmd === 'note.ack') {
            if (!it.ack.includes(actor)) it.ack.push(actor)
            mark('memory', '确认收到 · ' + compact(it.body), { id: it.id })
            return true
          }
          must(user || it.by === actor, '需要原作者或人类确认')
          must(!['obsolete', 'resolved'].includes(it.status), '已有更新版本')
          it.status = 'obsolete'
          if (cmd === 'note.close') {
            it.status = 'resolved'
            mark('memory', '结束生效 · ' + compact(it.body), it, true)
            return true
          }
          const flags = {
            pin: user && v.pin !== undefined ? !!v.pin : it.pin,
            persist: user && v.persist !== undefined ? !!v.persist : it.persist,
            receipt: user && v.receipt !== undefined ? !!v.receipt : it.receipt,
          }
          const update = remember(
            p,
            {
              ...it,
              ...flags,
              parent: it.id,
              kind: it.kind === 'tentative' && user ? 'fact' : it.kind,
              body: v.body,
              status: it.kind === 'tentative' && !user ? 'candidate' : 'valid',
              version: it.version + 1,
            },
            actor,
            now,
          )
          mark('memory', '更新为 V' + update.version + ' · ' + compact(update.body), update, true)
          return update.id
        }
        case 'help': {
          const { t, a } = owned(p, actor)
          const kind = ['assist', 'transfer', 'clarify', 'upgrade'].includes(v.kind) ? v.kind : 'assist'
          must(
            !p.requests.some((x) => x.agent === actor && x.kind === kind && !x.respond),
            '已有同类申请，等待处理',
          )
          const req = {
            id: uid('q'),
            agent: actor,
            thread: t.id,
            step: current(t)?.id,
            at: now,
            reason: str(v.reason, 2000),
            kind,
          }
          if (a.internal) {
            t.waitingRequest = req.id
            a.state = 'waiting'
          }
          p.requests.push(req)
          mark('request', '协作申请 · ' + compact(req.reason, 52), req, true)
          return req.id
        }
        default:
          throw new Error('未知操作 · ' + cmd)
      }
    })
  }
}
