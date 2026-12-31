import { createServer, type Server, type IncomingMessage } from 'node:http'
import { writeFileSync, mkdirSync, lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hash, secret, must, uid, str, agent, room, thread, group, scrub, compact, open } from './utils'
import type { LogEntry, Project } from '../shared/types'
import { Flow, makeDraft, makeThread, remember, msg, objectiveStandards } from './flow'
import { recall, formatRecall } from './recall'
import { Store } from './store'
import { Files, validFile } from './files'
import { reportHead } from './git'
import { pack as packResult } from './utils'

export async function readBody(req: IncomingMessage, limit = 1024 * 1024) {
  const blocks: Buffer[] = []
  let n = 0
  for await (const block of req) {
    n += block.length
    must(n <= limit, '报文太长')
    blocks.push(block)
  }
  return JSON.parse(Buffer.concat(blocks).toString() || '{}')
}
export function brief(p: Project, actor: string, s: Store, after?: number) {
  const a = agent(p, actor),
    cursor = after ?? a.seen
  const since = s.row('SELECT recorded FROM events WHERE seq=? AND pid=?', cursor, p.id)?.recorded || 0
  const threads = p.threads.map((t) => ({
    id: t.id,
    task: t.group,
    title: t.title,
    stage: t.stage,
    agent: t.actor,
    updated: t.updated,
    revision: t.revision,
    nodes: t.nodes.map((n) => ({ id: n.id, name: n.name, desc: compact(n.desc, 100), state: n.state })),
  }))
  const own = p.threads.find((t) => t.actor === actor)
  const unit = p.threads.find((t) => t.reviewer === actor)
  const review = p.groups.find((g) => g.reviewer === actor || g.id === unit?.group)
  const available = p.rooms.filter(
    (r) => !r.private || r.members.includes(actor) || r.invitees.includes(actor),
  )
  const rooms = available.map((r) => ({
    id: r.id,
    title: r.title,
    threads: r.threads,
    state: r.state,
    version: r.v,
    invitation: r.invitees.includes(actor),
    participating: r.members.includes(actor),
    unread: r.messages.filter((x) => x.at > since).length,
  }))
  const marked = available.flatMap((r) =>
    r.messages
      .filter((m) => m.important)
      .map((m) => ({ room: r.id, title: r.title, state: r.state, conclusion: r.conclusion, message: m })),
  )
  const fetched = s.logs(p.id, { after: cursor, limit: 801 })
  const recent = fetched.filter((l) => l.actor !== actor && canRead(p, l, actor, s))
  const focus = recent.filter(
    (l) =>
      l.important ||
      l.thread === a.thread ||
      a.watches.some((w) =>
        [l.actor, l.title, l.thread, l.type].join(' ').toLowerCase().includes(w.toLowerCase()),
      ) ||
      rooms.some((r) => r.id === l.room && (r.invitation || r.participating)),
  )
  const visible = p.memory.filter(
    (m) => (m.status === 'valid' || m.status === 'candidate') && (!m.to || m.to === actor || m.by === actor),
  )
  const diffNotes = new Set(
    recent.filter((l) => l.type === 'memory').map((e) => s.entry(p.id, e.seq).detail?.id),
  )
  const pinned = visible.filter(
    (m) => m.pin || m.persist || (m.receipt && !m.ack.includes(actor)) || m.kind === 'rule',
  )
  return {
    project: { id: p.id, name: p.name, description: p.desc },
    yourId: actor,
    assignment: own
      ? {
          ...own,
          goal: group(p, own.group).goal,
          constraints: group(p, own.group).constraints,
          standards: group(p, own.group).standards,
        }
      : undefined,
    threads,
    rooms,
    refs: p.prefs.sync === 'git' ? p.refs : undefined,
    roster: p.agents
      .filter((a) => a.state !== 'archived')
      .map(({ id, name, role, expertise, state }) => ({ id, name, role, expertise, state })),
    review: review
      ? {
          group: review.id,
          title: review.title,
          thread: unit?.id,
          objectives: objectiveStandards(review, unit),
          threads: review.threads,
          stage: unit?.stage || review.stage,
          standards: unit?.criteria?.length ? unit.criteria : review.standards,
          version: unit?.output || Math.max(...review.threads.map((id) => thread(p, id).output || 0)),
          feedback: review.feedback,
        }
      : undefined,
    pinned,
    marked,
    notes: visible.filter((m) => !pinned.includes(m) && (!cursor || diffNotes.has(m.id))).slice(-20),
    important: focus.slice(0, 25),
    recent: recent.filter((l) => !focus.includes(l)).slice(0, 12),
    requests: p.requests.filter((q) => q.agent === actor),
    changeCount: recent.length,
    abridged: fetched.length > 800 || focus.length > 25 || recent.length - focus.length > 12,
    cursor: p.cursor,
    instruction:
      '在节点间隙处理协作消息。详情使用 thread, room, event。确认已读取后以 read 回传 cursor。处理交接前核实工作环境。',
  }
}
function canRead(p: Project, l: LogEntry, id: string, s: Store) {
  const r = l.room ? p.rooms.find((r) => r.id === l.room) : null
  if (r?.private && !r.members.includes(id) && !r.invitees.includes(id)) return false
  if (l.type === 'chat' || l.type === 'setting' || l.type === 'notice') return false
  if (l.type === 'memory' && p.memory.some((x) => x.to)) {
    const noteId = (l.detail || s.entry(p.id, l.seq).detail)?.id
    const m = p.memory.find((n) => n.id === noteId)
    if (m?.to && m.by !== id && m.to !== id) return false
  }
  if (l.type === 'model' && l.actor !== id) return false
  return true
}
type Access = {
  agent?: string
  pid: string
  created: number
  until: number
  name: string
  role: 'worker' | 'review'
  claim?: string
  native: boolean
  id: string
  active: boolean
  remote?: string
}
export type Route = { pid: string; peer: string; host: string }
export const agentCommands = [
  'git',
  'join',
  'inbox',
  'read',
  'info',
  'watch',
  'ask',
  'claim',
  'thread',
  'plan',
  'start',
  'finish',
  'hold',
  'reorder',
  'failed',
  'log',
  'note',
  'note.ack',
  'note.update',
  'note.close',
  'handoff',
  'resume',
  'help',
  'room',
  'room.create',
  'room.join',
  'room.invite',
  'room.say',
  'room.leave',
  'room.propose',
  'room.vote',
  'event',
  'files',
  'propose',
  'submit',
  'reviewer',
  'audit',
  'ping',
  'native',
]
export class Bridge {
  server?: Server
  port = 0
  forward?: (path: Route, token: string, data: any) => Promise<any>
  endpoint() {
    return 'http://127.0.0.1:' + this.port + '/v1/report'
  }
  constructor(
    public s: Store,
    public f: Flow,
    public files: Files,
  ) {}
  access(pid: string) {
    return this.s
      .all("SELECT v FROM kv WHERE k LIKE 'cap:%'")
      .map((r) => open<Access>(r.v))
      .filter((x) => x.pid === pid)
  }
  revoke(pid: string, id: string) {
    const ref = this.s.get<string>('cid:' + id)
    must(ref, '接入凭据不存在')
    const cap = this.s.get<Access>('cap:' + ref)
    must(cap && cap.pid === pid)
    this.s.set('cap:' + ref, { ...cap, active: false })
    this.s.commit(pid, { type: 'setting', actor: 'human', title: '撤销接入凭据 · ' + cap.name })
  }
  issue(pid: string, input: any = {}, remote?: string) {
    must(remote || this.port, '请先在设备设置里开启本地接入')
    const p = this.s.head(pid)
    must(!p.demo && !p.archive, '演示或归档项目不可接入外部成员')
    if (input.claim) thread(p, input.claim)
    const key = secret(),
      marker = hash(key),
      name = str(input.name || '原生 Agent', 60)
    const v: Access = {
      pid,
      id: uid('i'),
      name,
      created: Date.now(),
      until: Date.now() + 24 * 3600000,
      role: input.role === 'review' ? 'review' : 'worker',
      native: !!input.native,
      claim: input.claim || undefined,
      active: true,
    }
    if (remote) v.remote = remote
    this.s.set('cap:' + marker, v)
    this.s.set('cid:' + v.id, marker)
    this.s.commit(pid, {
      type: 'setting',
      actor: 'human',
      title: '生成本地接入配置 · ' + name,
      detail: { project: p.name, expires: v.until, native: v.native },
    })
    return { url: this.endpoint(), token: key, project: pid, id: v.id }
  }
  configFile(pid: string, input: any) {
    return this.writeConfig(this.issue(pid, input))
  }
  existingConfig(pid: string, id: string, route?: Route) {
    must(this.port && /^i[0-9a-f-]{13}$/.test(id), '请先开启本机接入服务')
    const path = join(this.s.dir, 'agents', id + '.json')
    let data: any
    try {
      const st = lstatSync(path)
      must(st.isFile() && st.size < 8192)
      data = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      throw Error('此设备没有保留原配置。请核实客户端并撤销无效的授权。')
    }
    must(
      data?.id === id &&
        data.project === pid &&
        data.url === this.endpoint() &&
        typeof data.token === 'string',
      '接入文件与当前项目或服务地址不符',
    )
    const key = hash(data.token)
    if (route) {
      const cached = this.s.get<Route>('forward:' + key)
      must(
        cached && cached.peer === route.peer && cached.host === route.host && cached.pid === pid,
        '配置属于另一台设备',
      )
    } else {
      const cap = this.s.get<Access>('cap:' + key)
      must(
        cap?.active &&
          cap.id === id &&
          cap.pid === pid &&
          !cap.remote &&
          (cap.agent || cap.until > Date.now()),
        '授权已过期或被撤销',
      )
      const p = this.s.head(pid)
      must(!p.archive && (!cap.agent || agent(p, cap.agent).state !== 'archived'), '此成员或项目已归档')
    }
    return path
  }
  writeConfig(x: { id: string; token: string; project: string; url: string }, route?: Route) {
    must(
      this.port && /^i[0-9a-f-]{13}$/.test(x.id) && /^[a-zA-Z0-9_-]{43}$/.test(x.token),
      '无法建立本机凭据',
    )
    if (route) this.s.set('forward:' + hash(x.token), route)
    const dir = join(this.s.dir, 'agents')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const path = join(dir, x.id + '.json')
    writeFileSync(path, JSON.stringify({ ...x, url: this.endpoint() }), { flag: 'wx', mode: 0o600 })
    return path
  }
  async listen(port?: number) {
    if (this.port) return this.port
    const server = (this.server = createServer(async (req, res) => {
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      try {
        if (
          req.method !== 'POST' ||
          req.url !== '/v1/report' ||
          req.headers.origin ||
          req.headers.host !== '127.0.0.1:' + this.port ||
          !req.headers.authorization?.startsWith('Bearer ')
        ) {
          res.writeHead(403)
          res.end('{"error":"access denied"}')
          return
        }
        const data = await readBody(req)
        const token = req.headers.authorization.slice(7)
        const route = this.s.get<Route>('forward:' + hash(token))
        const result =
          route && this.forward ? await this.forward(route, token, data) : this.handle(token, data)
        res.end(JSON.stringify({ ok: true, result }))
      } catch (e: any) {
        res.statusCode = e.network ? 503 : 400
        res.end(
          JSON.stringify({
            ok: false,
            offline: !!e.network,
            error: String(e.message || '报备失败').slice(0, 800),
          }),
        )
      }
    }))
    server.requestTimeout = 12000
    server.headersTimeout = 9000
    return new Promise<number>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port ?? this.s.config.port ?? 0, '127.0.0.1', () => {
        const addr = server.address()
        if (addr && typeof addr === 'object') {
          this.port = addr.port
          this.s.prefs({ port: this.port })
          resolve(this.port)
        }
      })
    })
  }
  close() {
    this.server?.closeAllConnections()
    this.server?.close()
    this.server = undefined
    this.port = 0
  }
  handle(token: string, data: any, remote?: string, scope?: string): any {
    const ref = 'cap:' + hash(token),
      cap = this.s.get<Access>(ref)
    must(cap && cap.active && (cap.agent || cap.until > Date.now()), '接入配置不可用或已过期')
    must(cap.remote === remote && (!scope || cap.pid === scope), '接入配置不适用于当前设备或项目')
    const pid = cap.pid,
      p = this.s.head(pid)
    must(!p.archive && !p.demo, '当前项目不接受报备')
    const v = scrub(data.args || {}),
      cmd = str(data.command, 48)
    must(agentCommands.includes(cmd), '不支持该操作')
    const nonce = data.id ? cap.id + ':' + str(data.id, 110) : undefined
    if (nonce) {
      const prior = this.s.dedup(pid, nonce)
      if (prior) return prior.result
    }
    const at = data.at && Number.isSafeInteger(data.at) ? Math.min(Date.now(), data.at) : Date.now()
    const opts = { at, nonce }
    if (cmd === 'join') {
      if (cap.agent) {
        must(agent(p, cap.agent).state !== 'archived', '此成员已结束工作，原凭据不能继续访问项目')
        return { agent: cap.agent, project: pid }
      }
      const a = this.f.register(
        pid,
        {
          name: v.name || cap.name,
          source: v.source || '原生接入',
          expertise: v.expertise,
          role: cap.role,
          device: v.device || this.s.config.device,
          claim: cap.role === 'worker' ? cap.claim : undefined,
        },
        opts,
      )
      this.s.set(ref, { ...cap, agent: a.agent })
      return a
    }
    must(cap.agent, '请先使用 join 报备身份')
    const id = cap.agent,
      a = agent(p, id)
    must(a.state !== 'archived', '此成员已结束工作，原凭据不能继续访问项目')
    if (cmd === 'git')
      return reportHead(this.s, pid, { id, name: a.name, origin: 'agent' }, v, { ...opts, thread: a.thread })
    if (cmd === 'inbox') return brief(p, id, this.s, Number.isSafeInteger(v.after) ? v.after : undefined)
    if (cmd === 'info')
      return {
        me: a,
        project: p.name,
        description: p.desc,
        commands: agentCommands,
        mayStart: cap.native,
        cursor: p.cursor,
      }
    const mention =
      cmd === 'room.say' &&
      typeof v.text === 'string' &&
      ['@小枢', '@中枢助手', '@' + this.s.config.assistant].some((name) =>
        v.text.trimStart().startsWith(name),
      )
    if (cmd === 'ask' || mention) {
      const target = v.room ? room(p, v.room) : undefined
      if (target)
        must(
          !target.private && target.members.includes(id) && target.state !== 'closed',
          '仅限未结束的公开会议正式成员邀请小枢',
        )
      const question = str(mention ? v.text : v.question, 1800)
      const refs = recall(p, question, target?.id)
      const response = { answer: formatRecall(refs), sources: refs, room: target?.id }
      return this.s.commit(
        pid,
        {
          type: target ? 'meeting' : 'chat',
          actor: id,
          thread: a.thread,
          room: target?.id,
          title: '请小枢查阅项目记录',
          detail: { question, ...response },
          ...opts,
        },
        (p) => {
          agent(p, id).last = Date.now()
          if (target) {
            const r = room(p, target.id)
            r.messages.push(
              msg(id, question, at, { important: !!v.pin }),
              msg('assistant', response.answer, Date.now(), { links: refs.map((x) => x.id) }),
            )
          }
          return response
        },
      )
    }
    if (cmd === 'thread') {
      const t = thread(p, v.thread || a.thread),
        g = group(p, t.group)
      return {
        ...t,
        goal: g.goal,
        constraints: g.constraints,
        standards: g.standards,
        feedback: g.feedback,
        audits: p.audits.filter((x) => x.thread === t.id || (!x.thread && x.group === t.group)),
        artifacts: this.files.latest(pid, t.group).filter((w) => w.thread === t.id),
        events: this.s.logs(pid, { thread: t.id, limit: 80 }).filter((l) => canRead(p, l, id, this.s)),
      }
    }
    if (cmd === 'room') {
      const r = room(p, v.room)
      must(!r.private || r.members.includes(id) || r.invitees.includes(id), '此对话为私聊')
      return r
    }
    if (cmd === 'event') {
      const e = this.s.entry(pid, Number(v.seq))
      must(canRead(p, e, id, this.s), '不可查看该记录')
      return e
    }
    if (cmd === 'files') {
      const list = this.files.visible(pid)
      if (a.role === 'review' && v.candidate) {
        const w = this.s.row('SELECT * FROM proposals WHERE pid=? AND id=?', pid, v.candidate)
        must(
          w &&
            this.files.permitted(p)(w.file) &&
            (a.thread === w.thread || p.groups.some((g) => g.id === w.grp && g.reviewer === id)),
          '不属于此验收范围',
        )
        return this.files.proposed(pid, w.id)
      }
      return v.file ? list.find((i) => i.file === v.file) : list.slice(0, 500)
    }
    if (cmd === 'native') {
      must(
        cap.native && !a.thread && a.role === 'worker' && a.state === 'ready',
        '需要人类从原生窗口授权一项新任务',
      )
      const d = makeDraft({
        title: v.title,
        goal: v.goal,
        standards: v.standards,
        units: [{ title: v.title, scope: v.goal }],
        constraints: v.constraints,
        important: true,
      })
      must(d.standards.length, '请附上验收标准')
      return this.s.commit(
        pid,
        {
          type: 'task',
          actor: id,
          title: '原生窗口人类委托 · ' + d.title,
          important: true,
          detail: d,
          ...opts,
        },
        (p, _n, m) => {
          const g = {
            ...d,
            id: uid('g'),
            threads: [],
            method: 'external' as const,
            created: at,
            version: 1,
            stage: 'running' as const,
          }
          p.groups.push(g)
          const t = makeThread(p, g, g.units[0], at, false, agent(p, id))
          d.constraints.forEach((c) =>
            remember(
              p,
              { kind: 'rule', body: c, scope: g.title, source: g.id, pin: true, persist: true },
              'human',
              at,
            ),
          )
          m.thread = t.id
          m.group = g.id
          return { thread: t.id, group: g.id }
        },
      )
    }
    if (cmd === 'propose') {
      must(a.thread)
      must(Array.isArray(v.files) && v.files.every((o: any) => validFile(o.file)), '请提供项目内文本文件')
      const writes = this.files.propose(pid, a.thread, id, v.files, Number(v.baseSeq) || undefined)
      if (nonce)
        this.s.run(
          'INSERT OR IGNORE INTO nonces VALUES(?,?,?,?)',
          pid + ':' + nonce,
          pid,
          this.s.head(pid).cursor,
          packResult(writes),
        )
      return writes
    }
    if (cmd === 'ping' && a.last && Date.now() - a.last < 60000 && a.state !== 'offline') return { ok: true }
    if (cmd === 'log' && Array.isArray(v.files)) {
      str(v.title, 230)
      const refs = !remote ? this.files.verifyWrites(pid, id, v.files, v.step) : []
      return this.f.command(pid, id, cmd, v, opts, refs)
    }
    if (cmd === 'claim' && cap.claim) must(v.thread === cap.claim, '接入配置绑定到其他任务')
    return this.f.command(pid, id, cmd, v, opts)
  }
}
