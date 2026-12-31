import {
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  existsSync,
  renameSync,
  unlinkSync,
  mkdirSync,
  writeFileSync,
  statSync,
  openSync,
  closeSync,
  fstatSync,
  constants,
} from 'node:fs'
import { relative, join, dirname, sep, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { watch, type FSWatcher } from 'chokidar'
import ignore from 'ignore'
import { createTwoFilesPatch } from 'diff'
import type { FileOp, Project, Proposal } from '../shared/types'
import { cleanName } from '../shared/types'
import { Store } from './store'
import { hash, must, str, uid, group, thread, agent, compact, scrub } from './utils'
import { project } from './flow'

const MAX_FILE = 8 * 1024 * 1024,
  MAX_COUNT = 12000,
  MAX_IMPORT = 512 * 1024 * 1024
export class ProposalCollision extends Error {
  constructor(
    public file: string,
    public owner: string,
  ) {
    super('另一个成员已修改此文件，请先核对并协商 · ' + file)
  }
}
const unsafe =
  /(^|\/)(?:\.[^/]*|node_modules|target|dist|out|build|venv|__pycache__|coverage|vendor|release|Pods|DerivedData|Library|Thumbs\.db|desktop\.ini|credentials(?:\..*)?|secrets?(?:\..*)?|auth\.json|id_(?:rsa|dsa|ed25519)|[^/]+\.(?:key|pem|jks|p12|pfx|keystore|mobileprovision|kdbx|sqlite3?|db(?:-shm|-wal)?|lockb|dmg|app|exe|dll|dylib|class|o|so|log))($|\/)/i
export const validFile = (f: string) =>
  typeof f === 'string' &&
  !!f &&
  f.length <= 1100 &&
  !unsafe.test(f) &&
  !isAbsolute(f) &&
  !f.includes('//') &&
  !/[\\:\x00-\x1f]/.test(f) &&
  f
    .split('/')
    .every(
      (part) =>
        part !== '' &&
        !part.endsWith(' ') &&
        !part.endsWith('.') &&
        !/^(?:CON|NUL|PRN|AUX|LPT[1-9]|COM[1-9])(?:\.|$)/i.test(part),
    )
const rules = new Set(['.gitignore', '.axisignore'])
function checkRoot(root: string) {
  const real = realpathSync(root)
  must(
    real === root && statSync(real).isDirectory() && dirname(real) !== real && real !== homedir(),
    '请选择明确的项目文件夹，不支持根目录、主目录或链接',
  )
}
export function inRoot(root: string, file: string) {
  checkRoot(root)
  must(validFile(file), '路径不在项目可记录范围或包含敏感文件')
  let dest = root
  const parts = file.split('/')
  for (let i = 0; i < parts.length; i++) {
    dest = join(dest, parts[i])
    try {
      const st = lstatSync(dest)
      must(
        !st.isSymbolicLink() && (i === parts.length - 1 ? st.isFile() : st.isDirectory()),
        '跳过链接或非普通文件 ' + file,
      )
    } catch (e: any) {
      if (e.code !== 'ENOENT') throw e
    }
  }
  must(dest.startsWith(root + sep), '超出工作区')
  return dest
}
export function ignoreFor(root: string) {
  const ig = ignore()
  for (const name of rules) {
    try {
      const path = join(root, name),
        s = lstatSync(path)
      must(s.isFile() && s.size <= 1024 * 1024, '忽略文件过大或为链接')
      ig.add(readFileSync(path, 'utf8'))
    } catch (e: any) {
      if (e.code !== 'ENOENT') throw new Error('无法读取 ' + name + '，请检查文件大小与权限')
    }
  }
  return (file: string, dir = false) => !validFile(file) || ig.ignores(file + (dir ? '/' : ''))
}
export function readSafe(root: string, file: string): Buffer | null {
  const path = inRoot(root, file)
  let fd: number | undefined
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    const s = fstatSync(fd)
    must(s.isFile() && s.size <= MAX_FILE, '单文件超出 8 MiB 记录范围')
    return readFileSync(fd)
  } catch (e: any) {
    if (e.code === 'ENOENT') return null
    throw e
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
const same = (b: Buffer | null, key: string | null) => (b === null ? null : hash(b)) === key
export const textFile = (b: Buffer) =>
  !b.subarray(0, 8192).includes(0) && Buffer.from(b.toString('utf8')).equals(b)
export function patchText(name: string, a: Buffer, b: Buffer) {
  if (!textFile(a) || !textFile(b)) return '二进制版本 · ' + a.length + ' → ' + b.length + ' 字节'
  if (a.length + b.length > 600000)
    return '文件较大，仅显示版本信息 · ' + a.length + ' → ' + b.length + ' 字节'
  try {
    return compact(
      scrub(
        createTwoFilesPatch('a/' + name, 'b/' + name, a.toString(), b.toString(), '', '', {
          context: 3,
          timeout: 450,
        }) || '差异计算超时，请导出后对比',
      ),
      200000,
    )
  } catch {
    return '文件较复杂，请导出后对比'
  }
}
export function putChecked(root: string, file: string, from: string | null, data: Buffer | null) {
  must(!ignoreFor(root)(file), '该文件已被排除')
  const path = inRoot(root, file)
  must(same(readSafe(root, file), from), '文件已变化，请重新预览 · ' + file)
  if (data === null) {
    if (from !== null) unlinkSync(path)
    return
  }
  mkdirSync(dirname(path), { recursive: true })
  inRoot(root, file)
  const tmp = join(dirname(path), '.axis-' + uid() + '.tmp')
  try {
    writeFileSync(tmp, data, { flag: 'wx', mode: from ? lstatSync(path).mode & 0o777 : 0o644 })
    must(same(readSafe(root, file), from), '文件发生并发修改，保存中止')
    if (from === null) writeFileSync(path, data, { flag: 'wx', mode: 0o644 })
    else renameSync(tmp, path)
  } finally {
    try {
      unlinkSync(tmp)
    } catch {}
  }
}

type Mutation = { file: string; data: Buffer | null; prev?: string | null }
type Plan = {
  pid: string
  time: number
  changes: FileOp[]
  label: string
  group?: string
  seq: number
  transfer?: string
}
export class Files {
  watchers = new Map<string, FSWatcher>()
  plans = new Map<string, Plan>()
  warnings = new Map<string, string>()
  constructor(public s: Store) {}
  validateRoot(raw: string, except?: string) {
    const root = realpathSync(raw)
    checkRoot(root)
    const home = realpathSync(this.s.dir)
    must(
      !home.startsWith(root + sep) && home !== root && !root.startsWith(home + sep),
      '不能将星枢内部数据目录纳入工作区',
    )
    for (const p of this.s.heads.values())
      if (p.id !== except && p.path && !p.archive) {
        must(
          !(p.path === root || root.startsWith(p.path + sep) || p.path.startsWith(root + sep)),
          '与现有项目目录重叠 · ' + p.name,
        )
      }
    return root
  }
  permitted(p: Project) {
    if (!p.path || p.demo) return (file: string) => validFile(file)
    try {
      checkRoot(p.path)
      const ignore = ignoreFor(p.path)
      return (file: string) => !ignore(file)
    } catch {
      return (_file: string) => false
    }
  }
  visible(pid: string, seq?: number, deleted = false) {
    const allow = this.permitted(this.s.head(pid))
    return this.s.manifest(pid, seq, deleted).filter((v) => allow(v.file))
  }
  allocate(title: string, parent = 'workspaces') {
    const path = join(this.s.dir, parent, cleanName(title) + '-' + uid().slice(-6))
    mkdirSync(path, { recursive: true, mode: 0o700 })
    return realpathSync(path)
  }
  record(pid: string, changes: Mutation[], actor: string, label?: string, ctx: any = {}): number {
    if (!changes.length && !label) return this.s.head(pid).cursor
    const title =
      label ||
      (changes.length === 1
        ? (changes[0].data === null ? '移除' : changes[0].prev ? '修改' : '新增') + ' · ' + changes[0].file
        : changes.length + ' 个文件变化')
    return this.s.commit(pid, { type: 'file', actor, title, ...ctx }, (_p, seq, m) => {
      const report: any[] = []
      const st = this.s.db.prepare('INSERT INTO files(pid,file,seq,hash,bytes,kind) VALUES (?,?,?,?,?,?)')
      for (const { file, data, prev } of changes) {
        const key = data === null ? null : this.s.putBlob(data)
        st.run(
          pid,
          file,
          seq,
          key,
          data?.length || 0,
          data === null ? 'deleted' : textFile(data) ? 'text' : 'binary',
        )
        report.push({ file, before: prev || null, after: key, size: data?.length || 0 })
      }
      m.detail = { changes: report, ...ctx.detail }
      return seq
    })
  }
  scan(pid: string, initial = false, strict = false) {
    const p = this.s.head(pid)
    if (!p.path) return 0
    checkRoot(p.path)
    const skip = ignoreFor(p.path),
      base = new Map(this.s.manifest(pid).map((f) => [f.file, f]))
    let total = 0,
      omitted = 0,
      count = 0,
      partial = false,
      changed = 0,
      bytes = 0
    const walk = (dir: string) => {
      for (const item of readdirSync(dir, { withFileTypes: true })) {
        if (partial) break
        const path = join(dir, item.name),
          name = relative(p.path, path).split(sep).join('/')
        if (skip(name, item.isDirectory()) || item.isSymbolicLink()) continue
        if (item.isDirectory()) {
          walk(path)
          continue
        }
        if (!item.isFile()) continue
        const st = lstatSync(path)
        if (st.size > MAX_FILE) {
          omitted++
          base.delete(name)
          continue
        }
        total += st.size
        if (total > MAX_IMPORT || ++count > MAX_COUNT) {
          partial = true
          break
        }
        const prev = base.get(name)?.hash
        const data = readSafe(p.path, name)
        base.delete(name)
        if (data && (!prev || hash(data) !== prev)) {
          changes.push({ file: name, data, prev })
          bytes += data.length
          if (bytes > 24 * 1024 * 1024 || changes.length >= 500) flush()
        }
      }
    }
    let changes: Mutation[] = []
    const flush = () => {
      if (changes.length)
        this.record(
          pid,
          changes,
          initial ? 'system' : 'external',
          initial ? '初始快照 · ' + changes.length + ' 个文件' : undefined,
          { type: initial ? 'snapshot' : 'file' },
        )
      changed += changes.length
      changes = []
      bytes = 0
    }
    walk(p.path)
    if (!partial)
      for (const [file, old] of base)
        if (!skip(file) && !existsSync(join(p.path, file))) changes.push({ file, data: null, prev: old.hash })
    flush()
    if (!partial && !this.s.get('baseline:' + pid)) this.s.set('baseline:' + pid, this.s.head(pid).cursor)
    const warning =
      (partial ? '目录超过 12,000 个文件或 512 MiB。请缩小范围或配置 .axisignore。' : '') +
      (omitted ? '有 ' + omitted + ' 个超过 8 MiB 的文件仅留在本地。' : '')
    if (warning) this.warnings.set(pid, warning)
    else this.warnings.delete(pid)
    if (strict && partial) throw new Error(warning)
    return changed
  }
  attach(pid: string, scan = true) {
    this.detach(pid)
    const p = this.s.head(pid)
    if (!p.path || p.archive || p.demo || !p.prefs.watch) return
    try {
      checkRoot(p.path)
      if (scan) this.scan(pid)
      const skip = ignoreFor(p.path)
      const watcher = watch(p.path, {
        ignoreInitial: true,
        followSymlinks: false,
        persistent: false,
        atomic: true,
        ignored: (path, st) => {
          const file = relative(p.path, path).split(sep).join('/')
          return !!file && !rules.has(file) && skip(file, st?.isDirectory())
        },
      })
      this.watchers.set(pid, watcher)
      watcher.on('ready', () => {
        if (this.watchers.get(pid) === watcher)
          try {
            this.scan(pid)
          } catch (e: any) {
            this.warn(pid, e.message)
          }
      })
      watcher.on('error', (e) => this.warn(pid, '目录监测中断 · ' + String(e)))
      watcher.on('all', (event, path) => {
        if (!['add', 'change', 'unlink'].includes(event) || this.watchers.get(pid) !== watcher) return
        const file = relative(p.path, path).split(sep).join('/')
        try {
          if (rules.has(file)) {
            this.s.commit(pid, {
              type: 'setting',
              actor: 'external',
              title: '更新文件排除规则 · ' + file,
              important: true,
            })
            this.attach(pid)
            return
          }
          if (skip(file) || ignoreFor(p.path)(file)) return
          const data = readSafe(p.path, file),
            prev = this.s.version(pid, file)?.hash || null
          if (!same(data, prev)) {
            this.record(pid, [{ file, data, prev }], 'external')
          }
        } catch (e: any) {
          this.warn(pid, e.message)
        }
      })
    } catch (e: any) {
      this.warn(pid, e.message)
    }
  }
  warn(pid: string, message: string) {
    this.warnings.set(pid, message)
    this.s.notify(pid, -1)
  }
  verifyWrites(pid: string, actor: string, requested: any[], step?: string) {
    const p = this.s.head(pid),
      a = agent(p, actor)
    if (!a.thread || a.role !== 'worker' || !p.path || !p.prefs.watch || p.demo || a.state !== 'active')
      return []
    const t = thread(p, a.thread),
      n = t.nodes.find((s) => s.state === 'active' && (!step || s.id === step))
    if (!n) return []
    const refs: { file: string; seq: number; step: string; hash: string | null }[] = []
    const skip = ignoreFor(p.path)
    for (const item of requested.slice(0, 25)) {
      const file = item?.file || item?.path
      if (
        typeof file !== 'string' ||
        skip(file) ||
        !(/^[a-f0-9]{64}$/.test(item.sha256) || item.deleted === true)
      )
        continue
      const target = item.deleted ? null : item.sha256
      let data: Buffer | null
      try {
        data = readSafe(p.path, file)
      } catch {
        continue
      }
      if (!same(data, target)) continue
      const prev = this.s.version(pid, file)
      if ((prev?.hash || null) !== target) {
        const seq = this.record(
          pid,
          [{ file, data, prev: prev?.hash || null }],
          actor,
          '成员报备并核对 · ' + file,
          {
            thread: t.id,
            group: t.group,
            step: n.id,
            detail: { verified: '内容摘要一致，执行归属由成员报备' },
          },
        )
        refs.push({ file, seq, step: n.id, hash: target })
      } else if (prev) {
        const origin = this.s.entry(pid, prev.seq)
        if (
          origin.actor === 'external' &&
          origin.type === 'file' &&
          origin.at >= (n.started || 0) &&
          origin.detail?.changes?.length === 1 &&
          !this.s.row('SELECT 1 FROM file_refs WHERE pid=? AND file=? AND seq=?', pid, file, prev.seq)
        )
          refs.push({ file, seq: prev.seq, step: n.id, hash: target })
      }
    }
    return refs
  }
  detach(pid: string) {
    const w = this.watchers.get(pid)
    this.watchers.delete(pid)
    if (w) void w.close()
  }
  detail(pid: string, file: string, seq: number) {
    const cur = this.s.version(pid, file, seq)
    must(cur, '找不到该文件版本')
    const prev = this.s.version(pid, file, cur.seq - 1)
    const before = this.s.blob(prev?.hash || null),
      after = this.s.blob(cur.hash)
    const gap = this.s.get<number[]>('cuts:' + pid)?.includes(cur.seq)
    return {
      diff: (gap ? '部分版本已整理，以下与上一保留版本比较。\n' : '') + patchText(file, before, after),
      body: textFile(after) ? compact(scrub(after.toString()), 150000) : '二进制文件',
      cur,
      history: this.s.all(
        'SELECT f.seq,f.bytes,f.hash,e.actor,e.at FROM files f JOIN events e ON f.seq=e.seq WHERE f.pid=? AND f.file=? AND f.seq<=? ORDER BY f.seq DESC LIMIT 300',
        pid,
        file,
        seq,
      ),
    }
  }
  snapshot(pid: string, title: string) {
    this.scan(pid, false, true)
    return this.s.commit(
      pid,
      { type: 'snapshot', actor: 'human', title: '保存快照 · ' + str(title, 100), important: true },
      (_p, seq, m) => {
        m.detail = { count: this.s.manifest(pid).length }
        return seq
      },
    )
  }

  latest(pid: string, gid: string, seq?: number) {
    const seen = new Set<string>()
    return (this.s.writes(pid, gid, seq) as Proposal[]).filter((x) => {
      if (seen.has(x.file)) return false
      seen.add(x.file)
      return true
    })
  }
  proposed(pid: string, id: string) {
    const w = this.s.row('SELECT * FROM proposals WHERE pid=? AND id=?', pid, id)
    must(w, '不存在此候选版本')
    return {
      ...w,
      diff: patchText(w.file, this.s.blob(w.base), this.s.blob(w.hash)),
      body: compact(scrub(this.s.blob(w.hash).toString()), 150000),
    }
  }
  propose(
    pid: string,
    tid: string,
    who: string,
    files: { file: string; content: string }[],
    baseSeq?: number,
  ) {
    const p = this.s.head(pid),
      t = thread(p, tid),
      g = group(p, t.group)
    must(t.actor === who && ['running', 'rework'].includes(t.stage), '当前无法提交文件')
    const existing = this.latest(pid, g.id)
    const baseline = baseSeq ?? t.baseSeq ?? p.cursor
    must(Number.isSafeInteger(baseline) && baseline >= 0 && baseline <= p.cursor, '无效的候选文件基准')
    must(files.length <= 40, '请拆分文件写入')
    const used = new Set<string>()
    const ready = files.map((f) => {
      const file = str(f.file, 1024),
        key = file.normalize().toLowerCase()
      must(!used.has(key), '请为每个文件提供一个版本')
      used.add(key)
      must(validFile(file) && (!p.path || !ignoreFor(p.path)(file)), '文件不属于可写范围 · ' + file)
      must(
        typeof f.content === 'string' && Buffer.byteLength(f.content) <= MAX_FILE,
        '文件必须是 8 MiB 内的文本',
      )
      if (p.path) inRoot(p.path, file)
      const prev = existing.find((w) => w.file.normalize().toLowerCase() === key)
      const base = this.s.version(pid, file, baseline)?.hash || null
      if (prev) {
        must(prev.file === file, '文件名大小写冲突')
        if (prev.thread !== tid && (prev.seq > baseline || p.prefs.workspace === 'isolated'))
          throw new ProposalCollision(file, prev.thread)
      }
      return { file, content: f.content, base: prev ? prev.base : base }
    })
    const step = t.nodes.find((n) => n.state === 'active')?.id
    return this.s.commit(
      pid,
      {
        type: 'operation',
        actor: who,
        thread: tid,
        step,
        group: g.id,
        title: '提交候选文件 · ' + ready.length + ' 项',
      },
      (_p, seq, m) => {
        const data = ready.map(({ file, content, base }) => {
          const id = uid('w'),
            key = this.s.putBlob(content)
          this.s.run(
            'INSERT INTO proposals VALUES(?,?,?,?,?,?,?,?,NULL)',
            id,
            pid,
            g.id,
            tid,
            file,
            base,
            key,
            seq,
          )
          return { id, file, bytes: Buffer.byteLength(content), hash: key, base }
        })
        m.detail = data
        return data
      },
    )
  }
  transfers(pid: string, seq = Number.MAX_SAFE_INTEGER) {
    return this.s
      .all(
        'SELECT t.*,e.at FROM transfers t JOIN events e ON e.seq=t.seq WHERE t.pid=? AND t.seq<=? ORDER BY t.seq DESC LIMIT 250',
        pid,
        seq,
      )
      .map((x) => (x.answer && x.answer > seq ? { ...x, status: 'waiting', answer: null } : x))
  }
  pending(pid: string, id: string) {
    const t = this.s.row("SELECT * FROM transfers WHERE pid=? AND id=? AND status='waiting'", pid, id)
    must(t, '这份文件已经处理或不存在')
    return t
  }
  receive(pid: string, device: string, name: string, v: any) {
    const p = this.s.head(pid)
    must(!p.demo && !p.archive && p.path && p.prefs.sync === 'files', '当前项目没有开启文件接收')
    must(validFile(v.file) && !ignoreFor(p.path)(v.file), '路径不属于可写范围')
    const path = str(v.file, 1024)
    const base = this.s.version(pid, path)?.hash || null
    must(base === v.base, '主设备版本已变化，请先重新对比')
    must(typeof v.data === 'string' && v.data.length <= 1700000, '单次回传最多约 1.2 MiB')
    const content = Buffer.from(v.data, 'base64')
    must(
      content.length <= 1250000 && content.toString('base64') === v.data && textFile(content),
      '目前可回传 1.2 MiB 内的文本文件',
    )
    const key = hash(content)
    must(key !== base, '主设备已有相同版本')
    const prior = this.s.row(
      "SELECT id FROM transfers WHERE pid=? AND device=? AND file=? AND hash=? AND status='waiting'",
      pid,
      device,
      path,
      key,
    )
    if (prior) return prior.id
    must(
      this.s.row("SELECT COUNT(*) AS n FROM transfers WHERE pid=? AND status='waiting'", pid).n < 100,
      '待处理的文件较多，请先在主设备确认',
    )
    const id = uid('transfer')
    return this.s.commit(
      pid,
      {
        type: 'notice',
        title: name + ' 提交文件 · ' + path,
        actor: 'system',
        important: true,
        detail: { id, name, path, base, hash: key },
      },
      (_p, seq) => {
        this.s.run(
          "INSERT INTO transfers VALUES(?,?,?,?,?,?,?,?,'waiting',NULL)",
          id,
          pid,
          seq,
          device,
          name,
          path,
          base,
          this.s.putBlob(content),
        )
        return id
      },
    )
  }
  dismiss(pid: string, id: string) {
    const t = this.pending(pid, id)
    this.s.commit(
      pid,
      { type: 'notice', title: '未采纳文件 · ' + t.file, actor: 'human', detail: { id } },
      (_p, seq) => {
        this.s.run("UPDATE transfers SET status='rejected',answer=? WHERE pid=? AND id=?", seq, pid, id)
      },
    )
  }
  preview(
    pid: string,
    opt: { seq?: number; files?: string[]; undo?: boolean; group?: string; step?: string; transfer?: string },
  ) {
    const p = this.s.head(pid)
    must(p.path && !p.demo && !p.archive, '只能写入当前真实项目的工作目录')
    this.scan(pid, false, true)
    const live = new Map(this.visible(pid).map((x) => [x.file, x]))
    const changes: FileOp[] = []
    let label = '恢复至事件 #' + opt.seq
    const add = (file: string, to: string | null, expected?: string | null) => {
      const from = live.get(file)?.hash || null
      if (from === to || (opt.files && !opt.files.includes(file))) return
      let mode: FileOp['mode'] = to === null ? 'remove' : from === null ? 'add' : 'edit',
        why = ''
      if (expected !== undefined && from !== expected) {
        mode = 'conflict'
        why = '此后有其他修改，请单独对比'
      }
      try {
        if (ignoreFor(p.path)(file) || !same(readSafe(p.path, file), from)) {
          mode = 'conflict'
          why = '路径被排除或磁盘内容已改变'
        }
      } catch (e: any) {
        mode = 'conflict'
        why = e.message
      }
      changes.push({ file, mode, to, from, size: to ? this.s.blob(to).length : 0, why })
    }
    if (opt.transfer) {
      const t = this.pending(pid, opt.transfer)
      label = '接收 ' + t.name + ' 提交的文件'
      add(t.file, t.hash, t.base)
    } else if (opt.group) {
      const g = group(p, opt.group)
      must(g.stage === 'done', '通过验收后才能合入工作目录')
      label = '合入成果 · ' + g.title
      for (const w of this.latest(pid, opt.group)) add(w.file, w.hash, w.base)
    } else if (opt.step) {
      const rows = this.s.all(
        'SELECT f.file,MIN(f.seq) AS lo,MAX(f.seq) AS hi FROM files f JOIN events e ON e.seq=f.seq LEFT JOIN file_refs r ON f.seq=r.seq AND f.file=r.file WHERE f.pid=? AND (e.step=? OR r.step=?) GROUP BY f.file',
        pid,
        opt.step,
        opt.step,
      )
      label = '撤销节点关联文件变化'
      must(
        !this.s.get<number[]>('cuts:' + pid)?.length,
        '这个项目已经整理过文件版本。请对比具体的文件版本后恢复。',
      )
      for (const r of rows) {
        const other = this.s.row(
          'SELECT COUNT(*) AS n FROM files f JOIN events e ON e.seq=f.seq LEFT JOIN file_refs u ON u.seq=f.seq AND u.file=f.file WHERE f.pid=? AND f.file=? AND f.seq BETWEEN ? AND ? AND COALESCE(e.step,u.step,?)!=?',
          pid,
          r.file,
          r.lo,
          r.hi,
          '',
          opt.step,
        ).n
        add(
          r.file,
          this.s.version(pid, r.file, r.lo - 1)?.hash || null,
          other ? 'conflict' : this.s.version(pid, r.file, r.hi)?.hash || null,
        )
      }
    } else {
      must(opt.seq)
      this.s.entry(pid, opt.seq)
      const baseline = this.s.get<number>('baseline:' + pid)
      if (opt.undo) {
        must(!baseline || opt.seq > baseline, '初次记录是已有文件的基准，不能作为新增操作撤销。')
        must(
          !this.s.get<number[]>('cuts:' + pid)?.includes(opt.seq),
          '之前的部分版本已整理，请明确选择目标版本后恢复。',
        )
        label = '撤销事件 #' + opt.seq
        for (const r of this.s.all('SELECT * FROM files WHERE pid=? AND seq=?', pid, opt.seq))
          add(r.file, this.s.version(pid, r.file, opt.seq - 1)?.hash || null, r.hash)
      } else {
        must(
          opt.files?.length || (baseline && opt.seq >= baseline),
          '此时还没有完整的目录基准，请先选择具体的文件版本。',
        )
        const old = new Map(this.visible(pid, opt.seq).map((x) => [x.file, x]))
        for (const file of new Set([...live.keys(), ...old.keys()])) add(file, old.get(file)?.hash || null)
      }
    }
    const key = uid('plan')
    for (const [k, v] of this.plans) if (Date.now() - v.time > 300000) this.plans.delete(k)
    this.plans.set(key, {
      time: Date.now(),
      pid,
      changes,
      label,
      group: opt.group,
      transfer: opt.transfer,
      seq: this.s.head(pid).cursor,
    })
    return { key, label, changes }
  }
  previewDiff(pid: string, key: string, file: string) {
    const plan = this.plans.get(key)
    must(plan && plan.pid === pid)
    const c = plan.changes.find((x) => x.file === file)
    must(c, '无法预览此文件')
    return patchText(file, this.s.blob(c.from), this.s.blob(c.to))
  }
  apply(pid: string, key: string, selected: string[]) {
    const plan = this.plans.get(key)
    must(plan && plan.pid === pid && Date.now() - plan.time < 300000, '预览已过期，请重新确认')
    this.plans.delete(key)
    const p = this.s.head(pid)
    must(!p.demo && !p.archive && p.path, '当前项目不可写')
    if (plan.transfer) this.pending(pid, plan.transfer)
    const list = plan.changes.filter((x) => selected.includes(x.file))
    must(list.length && list.every((x) => x.mode !== 'conflict' && x.mode !== 'skip'), '请选择没有冲突的文件')
    for (const x of list) must(same(readSafe(p.path, x.file), x.from), '文件已变化，请重新预览 · ' + x.file)
    const backup = this.snapshot(pid, '写入前 · ' + compact(plan.label, 60))
    const done: FileOp[] = []
    try {
      for (const x of list) {
        putChecked(p.path, x.file, x.from, x.to ? this.s.blob(x.to) : null)
        done.push(x)
      }
      const seq = this.record(
        pid,
        list.map((x) => ({ file: x.file, data: x.to ? this.s.blob(x.to) : null, prev: x.from })),
        'human',
        plan.label,
        { type: 'restore', group: plan.group, important: true, detail: { backup } },
      )
      if (plan.group)
        for (const item of list)
          this.s.run(
            'UPDATE proposals SET applied=? WHERE pid=? AND grp=? AND file=? AND hash=?',
            seq,
            pid,
            plan.group,
            item.file,
            item.to,
          )
      if (plan.transfer)
        this.s.run(
          "UPDATE transfers SET status='applied',answer=? WHERE pid=? AND id=?",
          seq,
          pid,
          plan.transfer,
        )
      return { count: list.length, backup, seq }
    } catch (e: any) {
      const failures: string[] = []
      for (const c of done.reverse())
        try {
          putChecked(p.path, c.file, c.to, c.from ? this.s.blob(c.from) : null)
        } catch {
          failures.push(c.file)
        }
      this.s.commit(pid, {
        type: 'restore',
        title: '批量写入未完成',
        actor: 'system',
        important: true,
        detail: { error: e.message, backup, check: failures },
      })
      throw new Error(
        e.message + ' · 变更前快照 #' + backup + (failures.length ? '，需核查 ' + failures.join('、') : ''),
      )
    }
  }
  branch(pid: string, seq: number, name: string, inherit: boolean) {
    this.s.entry(pid, seq)
    const before = this.s.history(pid, seq),
      live = this.s.head(pid)
    const path = this.allocate(name, 'branches')
    const manifest = this.visible(pid, seq)
    for (const f of manifest) putChecked(path, f.file, null, this.s.blob(f.hash))
    const ref = project(name, path, {
      desc: '从 ' + live.name + ' · #' + seq + ' 创建',
      branch: { id: pid, name: live.name, seq, inherit },
      prefs: live.prefs,
      demo: live.demo,
    })
    ref.memory = structuredClone(
      (inherit ? live : before).memory.filter((m) => !m.to && !['rule', 'help', 'request'].includes(m.kind)),
    )
    ref.memory.push(...structuredClone(live.memory.filter((x) => x.kind === 'rule' && x.status === 'valid')))
    ref.drafts = structuredClone(before.drafts)
    ref.groups = structuredClone(before.groups)
    ref.threads = structuredClone(before.threads)
    ref.agents = structuredClone(before.agents)
    ref.audits = structuredClone(before.audits)
    ref.rooms = structuredClone(before.rooms.filter((r) => !r.private))
    if (!live.demo) for (const a of ref.agents) a.state = 'archived'
    for (const g of ref.groups) {
      if (live.demo) continue
      g.method = 'external'
      g.native = undefined
      g.reviewer = undefined
      g.managedReview = undefined
      if (g.stage !== 'done') g.stage = 'running'
    }
    for (const t of ref.threads) {
      if (t.stage === 'done' || live.demo) continue
      t.waitFor = undefined
      t.waitingRequest = undefined
      t.nextModel = undefined
      t.incoming = undefined
      if (t.actor) {
        t.handoffs.push({
          id: uid('h'),
          from: t.actor,
          at: Date.now(),
          note: t.digest || '历史分支 · 请先核实文件及交付状态',
        })
        t.past.push(t.actor)
        t.stage = 'handoff'
      } else if (t.stage !== 'handoff') t.stage = 'ready'
      t.actor = undefined
      t.reviewer = undefined
      t.managed = false
      t.baseSeq = undefined
      t.output = undefined
      t.nodes.forEach((n) => {
        if (n.state === 'active') n.state = 'wait'
      })
    }
    const id = this.s.add(ref, '历史分支 · ' + live.name, (p, n) => {
      for (const f of manifest)
        this.s.run(
          'INSERT INTO files VALUES(?,?,?,?,?,?)',
          p.id,
          f.file,
          n,
          f.hash,
          f.bytes,
          f.kind || 'text',
        )
      const props = this.s.all('SELECT * FROM proposals WHERE pid=? AND seq<=? ORDER BY seq DESC', pid, seq)
      const used = new Set<string>()
      for (const w of props) {
        const key = w.grp + ':' + w.file
        if (used.has(key)) continue
        used.add(key)
        this.s.run(
          'INSERT INTO proposals VALUES(?,?,?,?,?,?,?,?,?)',
          uid('w'),
          p.id,
          w.grp,
          w.thread,
          w.file,
          w.base,
          w.hash,
          n,
          w.applied && w.applied <= seq ? n : null,
        )
      }
    })
    this.s.set('baseline:' + id, this.s.head(id).cursor)
    this.attach(id, false)
    return id
  }
  close() {
    for (const k of [...this.watchers.keys()]) this.detach(k)
  }
}
