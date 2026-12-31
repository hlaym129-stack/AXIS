import { createServer, request, type Server } from 'node:https'
import { networkInterfaces } from 'node:os'
import { X509Certificate, randomInt } from 'node:crypto'
import { checkServerIdentity } from 'node:tls'
import { generate } from 'selfsigned'
import type { Hub } from './hub'
import type { Peer } from '../shared/types'
import { readBody } from './bridge'
import { must, str, hash, uid, secret, scrub } from './utils'
import type { Vault } from './models'
import { Mirror } from './mirror'
import { readHead, reportHead } from './git'

type Endpoint = { url: string; cert: string; authority: string; device: string; name: string }
type Invitation = Endpoint & { invite: string; until: number }
type Session = Endpoint & { id: string; token: string }
type Prior = Endpoint & { id: string; at: number }
type Approval = { allowed: string[]; permissions: string[]; until: number }
type Pending = Approval & { grant: string; id: string; name: string; device: string; pin: string }
type HostRecord = Peer & { device: string; grant: string }
type TLSConf = { cert: string; key: string; authority: string }
const service = 'axis.local'
const path = '/axis/v1'
const reads = new Set(['history', 'timeline', 'event', 'files', 'usage', 'proposals', 'node.files'])
const fileOps = new Set(['file', 'proposal'])
const edits = new Set([
  'mode',
  'chat',
  'draft.save',
  'draft.from',
  'draft.outline',
  'draft.remove',
  'launch',
  'personal',
  'personal.report',
  'pause',
  'human',
  'room.summary',
  'room.relay',
  'help.answer',
  'demo.next',
])
const messageMax = 40 * 1024 * 1024
const errorOf = (e: any) => String(e.message || '连接异常').slice(0, 400)
export class TransportError extends Error {
  network = true
}
export function endpoint(text: string) {
  let u: URL
  try {
    u = new URL('https://' + str(text, 300))
  } catch {
    throw Error('请填写主机名或 IP 地址，可附端口')
  }
  must(
    u.protocol === 'https:' && !u.search && !u.hash && u.pathname === '/' && !u.username && !u.password,
    '只需主机名和端口',
  )
  return u.origin
}
function decode(raw: string): Invitation {
  try {
    must(raw.startsWith('axis1.'))
    const x = JSON.parse(Buffer.from(str(raw.slice(6), 8000), 'base64url').toString('utf8'))
    must(x.url === endpoint(x.url.slice(8)) && x.invite.length > 22 && x.name && x.device && x.cert)
    const cert = new X509Certificate(x.cert),
      ca = new X509Certificate(x.authority)
    must(ca.ca && cert.checkHost(service) === service && cert.verify(ca.publicKey))
    return {
      url: x.url,
      cert: cert.toString(),
      authority: ca.toString(),
      invite: str(x.invite, 80),
      until: Number(x.until),
      device: str(x.device, 90),
      name: str(x.name, 120),
    }
  } catch {
    throw Error('请粘贴完整的 AXIS 配对邀请')
  }
}
export function post<T = any>(
  source: Endpoint,
  credential: string,
  method: string,
  data: any = {},
  timeout = 12500,
): Promise<T> {
  const body = Buffer.from(JSON.stringify({ method, data }))
  must(body.length <= 2 * 1024 * 1024, '本次传输内容过大，请拆分后再试')
  const fp = new X509Certificate(source.cert).fingerprint256
  return new Promise((resolve, reject) => {
    const r = request(
      source.url + path,
      {
        method: 'POST',
        minVersion: 'TLSv1.3',
        agent: false,
        ca: source.authority,
        servername: service,
        rejectUnauthorized: true,
        checkServerIdentity: (_s, cert) =>
          cert.fingerprint256 !== fp ? new Error('中枢证书不匹配') : checkServerIdentity(service, cert),
        headers: {
          authorization: 'Bearer ' + credential,
          'content-type': 'application/json',
          'content-length': body.length,
        },
        signal: AbortSignal.timeout(timeout),
      },
      (res) => {
        let length = 0
        const pieces: Buffer[] = []
        res.on('data', (b) => {
          length += b.length
          if (length > messageMax) {
            res.destroy()
            reject(Error('远程工作区数据过大，请在主设备整理历史'))
          } else pieces.push(b)
        })
        res.on('error', () => reject(new TransportError('连接意外中断')))
        res.on('end', () => {
          try {
            const result = JSON.parse(Buffer.concat(pieces).toString('utf8'))
            if (!result.ok) {
              reject(
                Object.assign(Error(result.error || '请求未获批准'), { revoked: res.statusCode === 403 }),
              )
              return
            }
            resolve(result.data)
          } catch {
            reject(new TransportError('中枢响应不完整'))
          }
        })
      },
    )
    r.on('error', (e) =>
      reject(new TransportError('未连接到中枢 · ' + (e.name === 'AbortError' ? '连接超时' : errorOf(e)))),
    )
    r.end(body)
  })
}
export class Host {
  server?: Server
  port = 0
  addresses: string[] = []
  cert = ''
  private authority = ''
  private starting = false
  private generation = 0
  private invitations = new Map<string, Approval>()
  private pending = new Map<string, Pending>()
  private authorized: HostRecord[]
  private claims = new Map<string, number>()
  private touched = new Map<string, number>()
  constructor(
    public hub: Hub,
    public vault: Vault,
  ) {
    this.authorized = hub.s.get<HostRecord[]>('peers') || []
  }
  get s() {
    return this.hub.s
  }
  info() {
    this.expire()
    return {
      port: this.port,
      addresses: this.addresses,
      defaultPort: this.s.get<number>('lan-port') || 0,
      cert: this.cert ? new X509Certificate(this.cert).fingerprint256.slice(0, 23) : '',
      pending: [...this.pending.values()].map(({ grant, ...p }) => p),
      peers: this.authorized.map(({ grant, ...p }) => ({ ...p, last: this.touched.get(p.id) || p.last })),
    }
  }
  private expire() {
    const now = Date.now()
    for (const [id, v] of this.invitations) if (v.until <= now) this.invitations.delete(id)
    for (const [id, v] of this.pending) if (v.until <= now) this.pending.delete(id)
    for (const [k, v] of this.claims) if (v < now) this.claims.delete(k)
  }
  private async credentials(): Promise<TLSConf> {
    const saved = this.vault.read('device-tls')
    if (saved)
      try {
        const pair = JSON.parse(saved)
        if (
          pair.authority &&
          new Date(new X509Certificate(pair.cert).validTo).getTime() > Date.now() + 3600000
        )
          return pair
      } catch {}
    // A per-host trust anchor is used only by this one connection. Its signing key is discarded.
    const ca = await generate([{ name: 'commonName', value: 'AXIS private pairing ' + uid() }], {
      keyType: 'ec',
      curve: 'P-256',
      algorithm: 'sha256',
      notBeforeDate: new Date(Date.now() - 60000),
      notAfterDate: new Date(Date.now() + 366 * 86400000),
      extensions: [
        { name: 'basicConstraints', cA: true, critical: true },
        { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
      ],
    })
    const fresh = await generate([{ name: 'commonName', value: service }], {
      keyType: 'ec',
      curve: 'P-256',
      algorithm: 'sha256',
      ca: { cert: ca.cert, key: ca.private },
      notBeforeDate: new Date(Date.now() - 20000),
      notAfterDate: new Date(Date.now() + 365 * 86400000),
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames: [{ type: 2, value: service }] },
      ],
    })
    const pair = { cert: fresh.cert, key: fresh.private, authority: ca.cert }
    this.vault.save('device-tls', JSON.stringify(pair))
    return pair
  }
  async listen(requested?: number, onlyLocal = false) {
    if (this.port) return this.port
    must(!this.starting, '共享服务正在启动')
    this.starting = true
    const generation = this.generation
    try {
      const tls = await this.credentials()
      must(generation === this.generation, '已取消开启共享')
      const server = (this.server = createServer(
        {
          cert: tls.cert,
          key: tls.key,
          minVersion: 'TLSv1.3',
          requestTimeout: 16000,
          headersTimeout: 8000,
          handshakeTimeout: 8000,
        },
        async (req, res) => {
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          try {
            const auth = req.headers.authorization?.match(/^Bearer ([0-9a-zA-Z_-]{32,64})$/)?.[1] || ''
            if (
              req.url !== path ||
              req.headers.origin ||
              req.method !== 'POST' ||
              req.headers['content-type'] !== 'application/json' ||
              !auth
            ) {
              res.writeHead(403)
              res.end('{"ok":false}')
              return
            }
            const key = hash(auth),
              peer = this.authorized.find((d) => d.grant === key)
            this.expire()
            if (!peer && !this.invitations.has(key) && !this.pending.has(key)) {
              res.writeHead(403)
              res.end('{"ok":false,"error":"已撤销授权或邀请已过期"}')
              return
            }
            const { method, data } = await readBody(req, 2 * 1024 * 1024)
            const value = await this.route(key, method, data || {})
            const result = JSON.stringify({ ok: true, data: value })
            must(Buffer.byteLength(result) < messageMax, '远程响应过大，请在主设备查看')
            res.end(result)
          } catch (e: any) {
            res.statusCode = 400
            res.end(JSON.stringify({ ok: false, error: scrub(errorOf(e)) }))
          }
        },
      ))
      const port = Number(requested ?? this.s.get<number>('lan-port') ?? 0)
      must(
        port === 0 || (Number.isInteger(port) && port >= 1024 && port <= 65535),
        '请输入 1024 至 65535 之间的端口',
      )
      server.maxConnections = 45
      await new Promise<void>((resolve, reject) => {
        const onError = (e: any) => {
          reject(
            Error(e.code === 'EADDRINUSE' ? '端口已被使用，请换一个端口' : '无法开启共享 · ' + errorOf(e)),
          )
        }
        server.once('error', onError)
        server.listen(port, onlyLocal ? '127.0.0.1' : '0.0.0.0', () => {
          server.off('error', onError)
          resolve()
        })
      })
      server.on('error', () => this.stop())
      if (generation !== this.generation) {
        server.close()
        throw Error('已取消开启共享')
      }
      const addr = server.address()
      must(addr && typeof addr !== 'string')
      this.port = addr.port
      this.cert = tls.cert
      this.authority = tls.authority
      this.addresses = onlyLocal
        ? ['127.0.0.1']
        : Object.values(networkInterfaces()).flatMap((iface) =>
            (iface || []).filter((x) => x.family === 'IPv4' && !x.internal).map((x) => x.address),
          )
      this.s.set('lan-port', this.port)
      this.s.notify('', -1)
      return this.port
    } finally {
      this.starting = false
    }
  }
  invite(v: { address: string; allowed: string[]; edit?: boolean; files?: boolean; agents?: boolean }) {
    must(this.port, '请先开启中枢共享')
    this.expire()
    must(this.invitations.size < 15, '有效邀请较多，请稍后再试')
    const url = endpoint(v.address.includes(':') ? v.address : v.address + ':' + this.port)
    must(!v.agents || (v.edit && v.files), '远程 Agent 接入需要协作与文件授权')
    const allowed = [...new Set(v.allowed)].filter(
      (id) => this.s.heads.has(id) && !this.s.heads.get(id)?.archive,
    )
    must(allowed.length, '请至少选择一个可用项目')
    const invite = secret(),
      until = Date.now() + 300000,
      permissions = [
        'read',
        ...(v.edit ? ['edit'] : []),
        ...(v.files ? ['files'] : []),
        ...(v.agents ? ['agents'] : []),
      ]
    const code: Invitation = {
      url,
      cert: this.cert,
      authority: this.authority,
      device: this.s.config.deviceID,
      name: this.s.config.hub,
      invite,
      until,
    }
    this.invitations.set(hash(invite), { until, allowed, permissions })
    return { text: 'axis1.' + Buffer.from(JSON.stringify(code)).toString('base64url'), until }
  }
  decide(id: string, allow: boolean) {
    this.expire()
    const p = [...this.pending.values()].find((q) => q.id === id)
    must(p, '配对请求已处理或失效')
    this.pending.delete(p.grant)
    if (allow) {
      const { pin, until, ...a } = p
      this.authorized.push({ ...a, since: Date.now() })
      this.s.set('peers', this.authorized)
    }
    this.s.notify('', -1)
  }
  revoke(id: string) {
    const old = this.authorized.find((x) => x.id === id)
    must(old, '找不到设备授权')
    for (const pid of old.allowed)
      if (this.s.heads.has(pid)) {
        for (const c of this.hub.bridge.access(pid))
          if (c.remote === old.id && c.active) this.hub.bridge.revoke(pid, c.id)
      }
    this.authorized = this.authorized.filter((x) => x.id !== id)
    this.s.set('peers', this.authorized)
    this.s.notify('', -1)
  }
  stop() {
    this.generation++
    this.server?.closeAllConnections()
    this.server?.close()
    this.server = undefined
    this.pending.clear()
    this.invitations.clear()
    this.addresses = []
    this.port = 0
    this.cert = ''
    this.s.notify('', -1)
  }

  private async route(grant: string, method: string, v: any) {
    const s = this.s
    if (method === 'pair') {
      const a = this.invitations.get(grant)
      must(a && a.until > Date.now(), '邀请已使用或过期')
      must(typeof v.client === 'string' && /^[a-f0-9]{64}$/.test(v.client), '缺少有效的设备标识')
      must(v.device !== s.config.deviceID, '无法与本机配对')
      must(!this.authorized.some((p) => p.grant === v.client) && !this.pending.has(v.client), '请勿重复配对')
      const p: Pending = {
        id: uid('dev'),
        device: str(v.device, 80),
        name: str(v.name, 60),
        pin: String(randomInt(100000, 1000000)),
        grant: v.client,
        ...a,
      }
      this.pending.set(v.client, p)
      this.invitations.delete(grant)
      s.notify('', -1)
      return { pin: p.pin, id: p.id, permissions: p.permissions, until: p.until }
    }
    const peer = this.authorized.find((q) => q.grant === grant)
    if (!peer) {
      must(method === 'check' && this.pending.has(grant), '尚未确认配对')
      return { waiting: true }
    }
    const ok = () => this.authorized.includes(peer) && !!this.port
    this.touched.set(peer.id, Date.now())
    if (method === 'check')
      return { approved: true, permissions: peer.permissions, name: s.config.hub, id: peer.id }
    const scope = (id: string) => peer.allowed.includes(id) && s.heads.has(id) && !s.heads.get(id)?.archive
    const ids = peer.allowed.filter(scope)
    const canSee = (k: string) => ids.some((id) => k.startsWith(id + ':'))
    const busy = Object.fromEntries(Object.entries(this.hub.engine.busy).filter(([k]) => canSee(k)))
    const update = () =>
      hash(
        JSON.stringify({
          list: ids.map((i) => s.head(i).cursor),
          busy,
          name: s.config.hub,
          assistant: s.config.assistant,
          models: s.config.models.map((m) => [m.id, m.enabled, m.grade]),
          catalogs: s.config.providers.map((p) => [p.id, p.version]),
        }),
      )
    if (method === 'change') return { version: update() }
    if (method === 'overview') {
      const projects = s.index().filter((m) => scope(m.id))
      return (
        projects
          .map(
            (x) =>
              '· ' +
              x.name +
              '   ' +
              x.running +
              ' 条进行中，' +
              x.pending +
              ' 项待决定，' +
              x.done +
              ' 项已交付',
          )
          .join('\n') || '暂时没有可见的项目。'
      )
    }
    if (method === 'state') {
      const pid = scope(v.pid) ? v.pid : undefined
      const sn = this.hub.snap(pid, v.seq)
      sn.project = sn.project ? { ...sn.project, path: '' } : undefined
      sn.projects = sn.projects.filter((p) => scope(p.id)).map((x) => ({ ...x, path: '' }))
      sn.busy = busy
      const { hub, name, assistant, device, deviceID, models, assistantModel } = s.config
      // The requesting human sees authorized project content only. Never send host paths, keys or global notes.
      return {
        projects: sn.projects,
        project: sn.project,
        logs: sn.logs,
        busy: sn.busy,
        historical: sn.historical,
        assistantSource: sn.assistantSource,
        config: {
          hub,
          name,
          assistant,
          device,
          deviceID,
          models: models.map((m) => ({ ...m, url: '', hasKey: undefined })),
          assistantModel,
        },
        version: update(),
        scope: peer.permissions,
      }
    }
    const pid = v.pid as string
    must(scope(pid), '此设备未获该项目的授权')
    const p = s.head(pid)
    const files = peer.permissions.includes('files')
    if (method === 'git.post') {
      must(peer.permissions.includes('edit'), '该设备没有版本报备权限')
      return reportHead(s, pid, { origin: 'peer', id: peer.id, name: peer.name }, v)
    }
    if (method === 'digest') return this.hub.digests.read(pid, v.seq, peer.id)
    if (method === 'digest.seen') return this.hub.digests.mark(pid, v.cursor, peer.id)
    if (['agent.issue', 'agent.relay', 'bridge.caps', 'bridge.remove'].includes(method)) {
      must(
        files && peer.permissions.includes('edit') && peer.permissions.includes('agents'),
        '该设备未获外部 Agent 接入权限',
      )
      const b = this.hub.bridge
      if (method === 'agent.relay') return b.handle(str(v.token, 80), v.data, peer.id, pid)
      const own = b.access(pid).filter((c) => c.remote === peer.id)
      if (method === 'bridge.caps') return own
      if (method === 'bridge.remove') {
        must(own.find((x) => x.id === v.id))
        return b.revoke(pid, v.id)
      }
      must(
        own.filter(
          (x) => x.active && (!x.agent || p.agents.find((a) => a.id === x.agent)?.state !== 'archived'),
        ).length < 80,
        '请先移除不用的接入凭据',
      )
      return b.issue(pid, v.input, peer.id)
    }
    if (method === 'mirror.offer') {
      must(files && peer.permissions.includes('edit'), '当前设备无法向主设备回传文件')
      return this.hub.files.receive(pid, peer.id, peer.name, v)
    }
    if (method === 'mirror.read') {
      must(files && p.prefs.sync === 'files', '主设备未启用项目文件同步')
      const item = s.version(pid, str(v.file, 1100))
      must(
        item && item.hash && item.hash === v.hash && this.hub.files.permitted(p)(item.file),
        '主设备已更改文件或排除该路径，请重新检查',
      )
      return s.blob(item.hash).toString('base64')
    }
    if (method === 'mirror.head') {
      must(files && p.prefs.sync === 'files', '主设备未启用项目文件同步')
      const last = s.logs(pid, { type: 'node', limit: 1 })[0]?.seq || 0
      return { cursor: p.cursor, files: this.hub.files.visible(pid, undefined, true), node: last }
    }
    if (fileOps.has(method)) {
      must(files, '主设备未授权文件内容访问')
      const file =
        method === 'file' ? v.file : s.row('SELECT file FROM proposals WHERE pid=? AND id=?', pid, v.id)?.file
      must(this.hub.files.permitted(p)(file), '该文件已被排除')
    } else if (!reads.has(method)) {
      must(edits.has(method) && peer.permissions.includes('edit'), '当前设备没有执行此操作的权限')
      if (method === 'pause' && !v.value && p.groups.some((g) => g.method === 'native' && g.stage !== 'done'))
        throw Error('请在主设备继续原生 Agent 任务')
      if (method === 'human') must(v.command !== 'handoff', '手动交接由主设备确认')
    }
    if (method === 'event' && !files) {
      const l = s.entry(pid, Number(v.seq))
      if (l.type === 'model') return { ...l, detail: '此设备无权查看可能包含文件的模型上下文' }
      if (l.type === 'file' || l.type === 'snapshot' || l.type === 'restore')
        return { ...l, detail: { changes: l.detail?.changes } }
    }
    const result = await this.hub.call(method, v)
    must(ok(), '授权已失效')
    return result
  }
}

export class Devices {
  host: Host
  mirror?: Mirror
  connected?: Session
  awaiting?: Session & { pin: string; until: number }
  offline = false
  readOnly = false
  scopes: string[] = []
  private active = ''
  private revision = ''
  private mirrorRevision = ''
  private mirrorChecked = 0
  private cache = new Map<string, any>()
  private tick?: NodeJS.Timeout
  private checking = false
  private shutting = false
  private mode = 0
  private recent: Prior[]
  private saved = false
  constructor(
    public hub: Hub,
    public vault: Vault,
  ) {
    this.host = new Host(hub, vault)
    this.recent = hub.s.get<Prior[]>('recent-servers') || []
    this.hub.bridge.forward = async (path, token, data) => {
      const c = this.connected
      if (!c || path.peer !== c.id || path.host !== c.device || this.offline)
        throw Object.assign(new Error('配对中枢暂时离线'), { network: true })
      return post(c, c.token, 'agent.relay', { pid: path.pid, token, data }, 6000)
    }
  }
  get s() {
    return this.hub.s
  }
  async agentConfig(pid: string, input: any) {
    const c = this.connected
    if (input.existing) {
      if (!c) return this.hub.bridge.existingConfig(pid, input.existing)
      const caps = await this.remote('bridge.caps', { pid })
      must(
        c === this.connected &&
          caps.some((x: any) => x.id === input.existing && x.active && (x.agent || x.until > Date.now())),
        '配置已失效或中枢已切换',
      )
      return this.hub.bridge.existingConfig(pid, input.existing, { pid, peer: c.id, host: c.device })
    }
    if (!c) return this.hub.bridge.configFile(pid, input)
    must(this.hub.bridge.port && this.scopes.includes('agents'), '请先开启这台设备的 Agent 接入')
    const record = await post(c, c.token, 'agent.issue', { pid, input })
    must(c === this.connected && record.project === pid, '连接已切换或授权项目不符')
    return this.hub.bridge.writeConfig(record, { pid, peer: c.id, host: c.device })
  }
  info() {
    const c = this.connected
    return {
      remote: !!c,
      readOnly: this.readOnly,
      offline: this.offline,
      host: this.host.info(),
      connection: c
        ? { id: c.id, name: c.name, url: c.url, scopes: this.scopes, persistent: this.saved }
        : undefined,
      pending: this.awaiting
        ? {
            name: this.awaiting.name,
            id: this.awaiting.id,
            pin: this.awaiting.pin,
            until: this.awaiting.until,
          }
        : undefined,
      recent: this.recent.map(({ id, url, name, at }) => ({ id, url, name, at })),
    }
  }
  async begin(code: string) {
    must(!this.connected && !this.awaiting, '请先结束当前连接或等待中的配对')
    const { invite, until, ...base } = decode(str(code, 8100))
    must(until > Date.now() - 30000, '邀请已过期')
    const token = secret()
    const r = await post(base, invite, 'pair', {
      client: hash(token),
      name: this.s.config.device,
      device: this.s.config.deviceID,
    })
    this.awaiting = { ...base, id: r.id, token, pin: r.pin, until: r.until }
    this.s.notify('', -1)
    return this.info().pending
  }
  async check() {
    const a = this.awaiting
    must(a, '没有待确认的配对')
    if (a.until <= Date.now()) {
      this.awaiting = undefined
      this.s.notify('', -1)
      throw Error('邀请已过期')
    }
    const ans = await post(a, a.token, 'check').catch((e) => {
      if (e.revoked) {
        this.awaiting = undefined
        this.s.notify('', -1)
      }
      throw e
    })
    if (ans.waiting) return false
    must(ans.approved && a === this.awaiting, '没有可用的授权')
    const { pin, until, token, ...base } = a
    this.saved = this.vault.save('remote-' + a.id, token)
    this.recent = [{ ...base, at: Date.now() }, ...this.recent.filter((m) => m.id !== base.id)]
    if (this.saved) this.s.set('recent-servers', this.recent)
    this.activate({ ...base, token }, ans.permissions)
    return true
  }
  async reconnect(id: string, address?: string) {
    must(!this.connected && !this.awaiting, '请先关闭当前远程连接')
    const rec = this.recent.find((x) => x.id === id)
    must(rec, '此设备还没有配对过')
    const { at, ...base } = rec
    if (address) base.url = endpoint(address)
    const token = this.vault.read('remote-' + id)
    must(token, '本机未保存连接凭据，请重新配对')
    const ans = await post(base, token, 'check')
    must(ans.approved, '主设备尚未授权')
    this.saved = true
    this.activate({ ...base, token }, ans.permissions)
    return true
  }
  forget(id: string) {
    if (id === this.connected?.id) this.disconnect()
    this.vault.del('remote-' + id)
    this.recent = this.recent.filter((r) => r.id !== id)
    this.s.set('recent-servers', this.recent)
    this.s.notify('', -1)
  }
  private activate(server: Session, permissions: string[]) {
    this.mode++
    this.connected = server
    this.awaiting = undefined
    this.offline = false
    this.scopes = permissions
    this.readOnly = !permissions.includes('edit')
    if (permissions.includes('files'))
      this.mirror = new Mirror(this.hub, server.device, (method, v) => this.remote(method, v))
    this.active = ''
    this.cache.clear()
    this.revision = ''
    this.tick = setInterval(() => void this.poll(), 1600)
    this.tick.unref()
    this.s.notify('', -1)
  }
  async poll() {
    if (this.checking || !this.connected || this.shutting) return
    this.checking = true
    const c = this.connected
    try {
      const r = await post(c, c.token, 'change', {}, 5200)
      if (c !== this.connected) return
      const sync =
        this.offline || this.mirrorRevision !== r.version || Date.now() - this.mirrorChecked > 60000
      if (this.revision !== r.version || this.offline) {
        this.revision = r.version
        this.offline = false
        this.s.notify('', -1)
      }
      if (this.mirror && sync) {
        this.mirrorRevision = r.version
        this.mirrorChecked = Date.now()
        await this.mirror.update()
      }
    } catch (e: any) {
      if (c !== this.connected) return
      if (e.revoked) {
        this.disconnect()
        return
      }
      if (!this.offline) {
        this.offline = true
        this.s.notify('', -1)
      }
    } finally {
      this.checking = false
    }
  }
  disconnect() {
    this.mode++
    this.mirror?.stop()
    this.mirror = undefined
    if (this.tick) clearInterval(this.tick)
    this.connected = undefined
    this.awaiting = undefined
    this.scopes = []
    this.readOnly = false
    this.offline = false
    this.active = ''
    this.cache.clear()
    this.revision = ''
    this.mirrorRevision = ''
    this.s.notify('', -1)
  }
  close() {
    this.shutting = true
    this.disconnect()
    this.host.stop()
  }
  async remote(method: string, v: any = {}) {
    const c = this.connected
    must(c, '没有连接到远程中枢')
    const mode = this.mode
    if (method === 'settings') {
      must(
        v.changes && Object.keys(v.changes).every((k) => k === 'activeProject' || k === 'started'),
        '请在主设备管理偏好设置',
      )
      this.active = v.changes.activeProject || ''
      return
    }
    if (method === 'state') {
      const key = String(v.pid || '') + '#' + (v.seq || '')
      let r = this.cache.get(key)
      if (!this.offline || !r) {
        try {
          r = await post(c, c.token, 'state', v)
          if (mode !== this.mode) return this.hub.snap()
          this.offline = false
          this.revision = r.version
          this.cache.set(key, r)
          if (this.cache.size > 15) this.cache.delete(this.cache.keys().next().value!)
        } catch (e: any) {
          if (e.revoked) {
            this.disconnect()
            return this.hub.snap()
          }
          if (!(e instanceof TransportError)) throw e
          this.offline = true
          if (!r) {
            const cached = [...this.cache.values()].at(-1)
            if (cached) r = { ...cached, project: undefined, logs: [] }
            else {
              this.disconnect()
              throw e
            }
          }
        }
      }
      const base = this.hub.snap()
      return {
        ...base,
        ...r,
        config: {
          ...base.config,
          ...r.config,
          providers: [],
          theme: base.config.theme,
          fontFamily: base.config.fontFamily,
          started: true,
          mode: 'peer',
          activeProject: this.active,
          globalNotes: [],
        },
        deviceInfo: { ...base.deviceInfo, dataPath: '' },
        network: this.info(),
        warnings: this.offline ? ['远程连接中断 · 正在显示最近收到的项目状态'] : [],
        lastError: '',
      }
    }
    must(!this.offline, '连接中断，暂时无法访问远程详情')
    const cost =
      edits.has(method) && ['room.summary', 'chat', 'draft.outline', 'help.answer'].includes(method)
    const ans = await post(c, c.token, method, v, cost ? 180000 : 15000).catch((e) => {
      if (e.revoked) this.disconnect()
      else if (e instanceof TransportError) {
        this.offline = true
        this.s.notify('', -1)
      }
      throw e
    })
    must(mode === this.mode, '连接已切换')
    return ans
  }
  async call(method: string, v: any = {}) {
    if (method === 'git.post') {
      must(this.connected && this.scopes.includes('edit'), '请连接到允许协作的主设备')
      const dir = this.s.get<string>('checkout:' + this.connected.device + ':' + str(v.pid, 90))
      must(dir, '请先在这台设备选择仓库')
      return this.remote(method, { pid: v.pid, ...readHead(dir) })
    }
    if (method === 'git.local') {
      must(this.connected, '尚未连接到远程项目')
      const dir = this.s.get<string>('checkout:' + this.connected.device + ':' + str(v.pid, 90))
      return dir ? { dir, ...readHead(dir) } : null
    }
    if (method.startsWith('mirror.')) {
      must(this.connected && this.mirror, '此连接未启用文件同步')
      return this.mirror.call(method, v)
    }
    switch (method) {
      case 'devices.info':
        return this.info()
      case 'devices.listen':
        return this.host.listen(v.port)
      case 'devices.stop':
        this.host.stop()
        return
      case 'devices.invite':
        return this.host.invite(v)
      case 'devices.accept':
        return this.host.decide(v.id, !!v.allow)
      case 'devices.revoke':
        return this.host.revoke(v.id)
      case 'devices.begin':
        return this.begin(v.code)
      case 'devices.check':
        return this.check()
      case 'devices.reconnect':
        return this.reconnect(v.id, v.address)
      case 'devices.forget':
        return this.forget(v.id)
      case 'devices.back':
        return this.disconnect()
    }
    if (this.connected) return this.remote(method, v)
    if (method === 'state') return { ...this.hub.snap(v.pid, v.seq), network: this.info() }
    throw Error('找不到对应的设备操作')
  }
}
