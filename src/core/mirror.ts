import { readdirSync, realpathSync } from 'node:fs'
import { join, relative, sep, dirname } from 'node:path'
import type { Hub } from './hub'
import type { FileEntry, FileOp } from '../shared/types'
import { validFile, readSafe, ignoreFor, putChecked, patchText, textFile } from './files'
import { str, hash, must } from './utils'

type Source = (method: string, v: any) => Promise<any>
type Times = 'live' | 'node' | 'manual'
type Copy = {
  dir: string
  device: string
  pid: string
  name: string
  bases: [string, string][]
  mode: Times
  node: number
  cursor: number
  at: number
  lastError?: string
  deferred?: string[]
}
type Item = FileOp & { direction: 'send' | 'pull' | 'conflict'; local?: string | null }
type List = { items: Item[]; at: number; cursor: number; node: number }
const sizeLimit = 1250000
const digest = (b: Buffer | null) => (b ? hash(b) : null)
const isTime = (s: string) => ['manual', 'node', 'live'].includes(s)
export class Mirror {
  private pending = new Set<string>()
  private previews = new Map<string, List>()
  private halted = false
  constructor(
    public hub: Hub,
    public device: string,
    public source: Source,
  ) {}
  get s() {
    return this.hub.s
  }
  private key(pid: string) {
    return 'copies:' + hash(this.device + ':' + pid)
  }
  private copies() {
    const ids = this.s.get<string[]>('copies-index') || []
    return ids.map((k) => this.s.get<Copy>(k)).filter((x): x is Copy => !!x && x.device === this.device)
  }
  private read(pid: string) {
    const rec = this.s.get<Copy>(this.key(pid))
    must(rec && rec.pid === pid && rec.device === this.device, '请先在当前设备创建工作副本')
    must(
      dirname(rec.dir) === realpathSync(join(this.s.dir, 'mirrors')) && realpathSync(rec.dir) === rec.dir,
      '工作副本路径已失效',
    )
    return rec
  }
  status(pid: string) {
    const value = this.s.get<Copy>(this.key(pid))
    return value
      ? { ...value, bases: undefined, count: value.bases.length, busy: this.pending.has(pid) }
      : null
  }
  path(pid: string) {
    return this.read(pid).dir
  }
  async create(pid: string, name: string, mode: Times) {
    must(isTime(mode), '未知同步方式')
    await this.source('mirror.head', { pid })
    this.ok()
    const key = this.key(pid)
    if (this.s.get(key)) {
      const r = this.read(pid)
      r.mode = mode
      this.s.set(key, r)
    } else {
      const dir = this.hub.files.allocate(str(name, 88), 'mirrors')
      const r: Copy = { dir, pid, device: this.device, bases: [], name, mode, at: 0, cursor: 0, node: 0 }
      this.s.set(key, r)
      this.s.set('copies-index', [...new Set([...(this.s.get<string[]>('copies-index') || []), key])])
    }
    this.s.notify('', -1)
    return this.status(pid)
  }
  private ok() {
    must(!this.halted, '连接已更换，请重新检查')
  }
  stop() {
    this.halted = true
  }
  async plan(pid: string, remote?: any) {
    const r = this.read(pid)
    const { cursor, node, files } = remote || (await this.source('mirror.head', { pid }))
    this.ok()
    const bases = new Map(r.bases)
    const skip = ignoreFor(r.dir)
    const paths = new Map<string, string | null>()
    for (const f of files as FileEntry[]) {
      if (validFile(f.file) && !skip(f.file)) paths.set(f.file, f.hash)
    }
    for (const [name] of bases) if (!paths.has(name) && !skip(name)) paths.set(name, null)
    function addLocal(dir: string) {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isSymbolicLink()) continue
        const file = join(dir, e.name),
          name = relative(r.dir, file).split(sep).join('/')
        if (skip(name, e.isDirectory())) continue
        must(paths.size <= 15000, '工作副本文件过多')
        if (e.isDirectory()) addLocal(file)
        else if (e.isFile() && !paths.has(name)) paths.set(name, null)
      }
    }
    addLocal(r.dir)
    const items: Item[] = []
    for (const [file, want] of paths) {
      let b: Buffer | null = null
      const base = bases.get(file) || null
      try {
        b = readSafe(r.dir, file)
      } catch {
        items.push({
          file,
          mode: 'skip',
          direction: 'conflict',
          why: '跳过超限文件或链接',
          size: 0,
          from: null,
          to: want,
        })
        continue
      }
      const have = digest(b)
      if (have === want) {
        if (have) bases.set(file, have)
        else bases.delete(file)
        continue
      }
      const size = b?.length || 0
      if (have === base) {
        items.push({
          file,
          mode: !have ? 'add' : !want ? 'remove' : 'edit',
          direction: 'pull',
          size,
          from: have,
          to: want,
        })
      } else if (want === base && b && b.length <= sizeLimit && textFile(b)) {
        items.push({
          file,
          mode: want ? 'edit' : 'add',
          direction: 'send',
          size,
          from: want,
          to: have,
          local: have,
        })
      } else {
        items.push({
          file,
          mode: 'conflict',
          direction: 'conflict',
          size,
          from: have,
          to: want,
          why:
            want !== base
              ? '两端都有修改，请手动对比'
              : !have
                ? '副本文件已移除，不向主设备传播删除'
                : '仅支持回传 1.2 MiB 内的文本文件',
        })
      }
    }
    r.bases = [...bases]
    // Keep the selected mode if the preference was edited while waiting for the host.
    r.mode = this.read(pid).mode
    this.s.set(this.key(pid), r)
    const result = { items, at: Date.now(), cursor, node }
    this.previews.set(pid, result)
    return result
  }
  async body(pid: string, file: string, key: string | null) {
    if (!key) return null
    const result = await this.source('mirror.read', { pid, file, hash: key })
    this.ok()
    const b = Buffer.from(result, 'base64')
    must(b.length <= 8388608 && hash(b) === key, '文件与主机版本不一致')
    return b
  }
  async diff(pid: string, file: string) {
    const r = this.read(pid),
      x = this.previews.get(pid)?.items.find((x) => x.file === file)
    must(x, '请先对比文件')
    const b = readSafe(r.dir, file),
      send = x.direction === 'send'
    const other = await this.body(pid, file, send ? x.from : x.to)
    return send
      ? patchText(file, other || Buffer.alloc(0), b || Buffer.alloc(0))
      : patchText(file, b || Buffer.alloc(0), other || Buffer.alloc(0))
  }
  async submit(pid: string, file: string) {
    const item = this.previews.get(pid)?.items.find((t) => t.file === file && t.direction === 'send')
    must(item, '请先检查待回传的文件')
    const b = readSafe(this.read(pid).dir, file)
    must(b && digest(b) === item.local, '文件已变化，请重新检查')
    return this.source('mirror.offer', { pid, file, data: b.toString('base64'), base: item.from })
  }
  async pull(pid: string, selected: string[], automatic = false) {
    must(!this.pending.has(pid), '正在同步工作副本')
    const r = this.read(pid),
      v = this.previews.get(pid)
    must(v && Date.now() - v.at < 300000, '请先重新对比')
    const included = new Set(selected)
    const deferred = new Set(r.deferred || [])
    const items = v.items.filter(
      (x) =>
        x.direction === 'pull' &&
        included.has(x.file) &&
        (!automatic || (x.mode !== 'remove' && !deferred.has(x.file))),
    )
    if (!automatic)
      for (const x of v.items) if (x.direction === 'pull' && !included.has(x.file)) deferred.add(x.file)
    this.pending.add(pid)
    const bases = new Map(r.bases)
    const store = () => {
      r.bases = [...bases]
      r.deferred = [...deferred]
      r.mode = this.read(pid).mode
      this.s.set(this.key(pid), r)
    }
    let count = 0
    try {
      for (const x of items) {
        this.ok()
        if (automatic && this.read(pid).mode === 'manual') break
        const b = await this.body(pid, x.file, x.to)
        // Only our dedicated copy is writable. Never overwrite a local change.
        must(digest(readSafe(r.dir, x.file)) === x.from, '目录已有新改动 · ' + x.file)
        putChecked(r.dir, x.file, x.from, b)
        deferred.delete(x.file)
        if (x.to) bases.set(x.file, x.to)
        else bases.delete(x.file)
        count++
      }
      r.cursor = v.cursor
      r.node = v.node
      r.at = Date.now()
      r.lastError = undefined
    } catch (e: any) {
      r.lastError = String(e.message)
      throw e
    } finally {
      this.pending.delete(pid)
      if (!this.halted) {
        store()
        this.s.notify('', -1)
      }
    }
    return count
  }
  async update() {
    for (const c of this.copies()) {
      if (this.halted) return
      if (c.mode === 'manual' || this.pending.has(c.pid) || !c.at) continue
      try {
        const remote = await this.source('mirror.head', { pid: c.pid })
        if (remote.cursor === c.cursor || (c.mode === 'node' && remote.node === c.node)) continue
        const view = await this.plan(c.pid, remote)
        await this.pull(
          c.pid,
          view.items.filter((t) => t.direction === 'pull' && t.mode !== 'remove').map((t) => t.file),
          true,
        )
      } catch (e: any) {
        if (this.halted) return
        const old = this.s.get<Copy>(this.key(c.pid))
        if (old && old.lastError !== e.message) {
          old.lastError = String(e.message)
          this.s.set(this.key(c.pid), old)
          this.s.notify('', -1)
        }
      }
    }
  }
  async call(method: string, v: any) {
    const pid = str(v.pid, 90)
    switch (method) {
      case 'mirror.status':
        return this.status(pid)
      case 'mirror.start':
        return this.create(pid, v.name, v.mode)
      case 'mirror.plan':
        return this.plan(pid)
      case 'mirror.diff':
        return this.diff(pid, v.file)
      case 'mirror.send':
        return this.submit(pid, v.file)
      case 'mirror.pull':
        return this.pull(pid, v.selected)
    }
    throw Error('此同步操作不可用')
  }
}
