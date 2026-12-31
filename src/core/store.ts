import { DatabaseSync } from 'node:sqlite'
import { gzipSync, gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { mkdirSync, chmodSync } from 'node:fs'
import { hostname } from 'node:os'
import {
  initialSettings,
  decisions,
  type Settings,
  type LogEntry,
  type Project,
  type ProjectIndex,
  type FileEntry,
} from '../shared/types'
import { open, pack, uid, hash, verifyProject, scrub, must, dayStart } from './utils'

// Keep a materialized project head and immutable deltas. Replaying a cursor never runs a command.
type Change = [(string | number)[], unknown?, boolean?]
function diff(before: any, next: any, path: (string | number)[] = [], out: Change[] = []): Change[] {
  if (Object.is(before, next)) return out
  if (next === undefined) {
    out.push([path, null, true])
    return out
  }
  if (
    before &&
    next &&
    typeof before === 'object' &&
    typeof next === 'object' &&
    Array.isArray(before) === Array.isArray(next)
  ) {
    if (Array.isArray(before)) {
      if (next.length < before.length) out.push([path, next])
      else for (let i = 0; i < next.length; i++) diff(before[i], next[i], [...path, i], out)
    } else {
      for (const k of Object.keys(next)) diff(before[k], next[k], [...path, k], out)
      for (const k of Object.keys(before)) if (!Object.hasOwn(next, k)) out.push([[...path, k], null, true])
    }
  } else out.push([path, next])
  return out
}
function apply(root: any, patch: Change[]) {
  for (const [keys, value, remove] of patch) {
    if (!keys.length) {
      root = value
      continue
    }
    if (keys.some((k) => ['__proto__', 'constructor', 'prototype'].includes(String(k))))
      throw new Error('历史字段无效')
    const parent = keys.slice(0, -1).reduce<any>((o, k) => o[k], root),
      k = keys.at(-1)!
    if (remove) delete parent[k]
    else parent[k] = value
  }
  return root
}
export type Meta = Pick<LogEntry, 'actor' | 'type' | 'title'> &
  Partial<Omit<LogEntry, 'seq' | 'pid'>> & { nonce?: string }
const eventFields = 'seq,pid,at,type,actor,title,thread,step,room,grp AS "group",important,recorded'
export class Store {
  db: DatabaseSync
  heads = new Map<string, Project>()
  config: Settings
  listeners = new Set<(pid: string, seq: number) => void>()
  constructor(public dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, 'axis.db')
    this.db = new DatabaseSync(file)
    try {
      chmodSync(file, 0o600)
    } catch {}
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, data BLOB NOT NULL, count INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT,pid TEXT NOT NULL,at INTEGER,type TEXT,actor TEXT,title TEXT, detail BLOB,thread TEXT,step TEXT,room TEXT,grp TEXT,important INTEGER,recorded INTEGER, patch BLOB, frame INTEGER);
    CREATE INDEX IF NOT EXISTS event_pid ON events(pid,seq);
    CREATE INDEX IF NOT EXISTS event_type ON events(pid,type,seq);
    CREATE TABLE IF NOT EXISTS nonces(k TEXT PRIMARY KEY, pid TEXT, seq INTEGER, result BLOB);
    CREATE TABLE IF NOT EXISTS files (pid TEXT,file TEXT,seq INTEGER,hash TEXT,bytes INTEGER,kind TEXT,PRIMARY KEY(pid,file,seq));
    CREATE INDEX IF NOT EXISTS file_pid ON files(pid,seq);
    CREATE TABLE IF NOT EXISTS file_refs(pid TEXT,file TEXT,seq INTEGER,origin INTEGER,actor TEXT,thread TEXT,step TEXT,PRIMARY KEY(pid,file,seq));
    CREATE INDEX IF NOT EXISTS file_step ON file_refs(pid,step);
    CREATE TABLE IF NOT EXISTS blobs(hash TEXT PRIMARY KEY,data BLOB);
    CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY,pid TEXT,grp TEXT,thread TEXT,file TEXT,base TEXT,hash TEXT,seq INTEGER,applied INTEGER);
    CREATE INDEX IF NOT EXISTS prop_pid ON proposals(pid,grp,seq);
    CREATE TABLE IF NOT EXISTS transfers(id TEXT PRIMARY KEY,pid TEXT,seq INTEGER,device TEXT,name TEXT,file TEXT,base TEXT,hash TEXT,status TEXT,answer INTEGER);
    CREATE INDEX IF NOT EXISTS transfer_pid ON transfers(pid,seq);
    CREATE TABLE IF NOT EXISTS usage(pid TEXT,seq INTEGER,at INTEGER,model TEXT,agent TEXT,role TEXT,tin INTEGER,tout INTEGER,cost REAL,took INTEGER,success INTEGER);
    CREATE INDEX IF NOT EXISTS upid ON usage(pid,at);
    CREATE TABLE IF NOT EXISTS offs(k TEXT PRIMARY KEY,device TEXT,at INTEGER,data BLOB);
    PRAGMA user_version=1;`)
    const cfg = this.get<Settings>('settings')
    this.config = {
      ...structuredClone(initialSettings),
      device: hostname().replace(/\.local$/i, ''),
      deviceID: uid('d'),
      ...cfg,
      defaults: { ...initialSettings.defaults, ...cfg?.defaults },
    }
    this.set('settings', this.config)
    for (const r of this.all('SELECT data FROM projects')) {
      const p = open<Project>(r.data)
      this.heads.set(p.id, p)
    }
  }
  row(q: string, ...vals: any[]): any {
    return this.db.prepare(q).get(...vals)
  }
  all(q: string, ...vals: any[]): any[] {
    return this.db.prepare(q).all(...vals)
  }
  run(q: string, ...vals: any[]) {
    return this.db.prepare(q).run(...vals)
  }
  get<T = any>(k: string): T | undefined {
    const r = this.row('SELECT v FROM kv WHERE k=?', k)
    return r ? open<T>(r.v) : undefined
  }
  set(k: string, v: any) {
    if (v === undefined) this.run('DELETE FROM kv WHERE k=?', k)
    else this.run('INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)', k, pack(v))
  }
  prefs(changes: Partial<Settings>, privateChanges?: () => void) {
    const next = { ...this.config, ...changes }
    if (privateChanges) {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.set('settings', next)
        privateChanges()
        this.db.exec('COMMIT')
      } catch (e) {
        this.db.exec('ROLLBACK')
        throw e
      }
    } else this.set('settings', next)
    this.config = next
    this.notify('', 0)
    return this.config
  }
  notify(pid: string, seq: number) {
    for (const l of this.listeners)
      try {
        l(pid, seq)
      } catch (e) {
        console.error('notify', e)
      }
  }
  head(pid: string) {
    const p = this.heads.get(pid)
    must(p, '项目不存在或已移除')
    return p
  }
  index(): ProjectIndex[] {
    return [...this.heads.values()]
      .map((p) => {
        const row = this.row(
          'SELECT count, (SELECT recorded FROM events WHERE seq=?) AS at FROM projects WHERE id=?',
          p.cursor,
          p.id,
        )
        return {
          id: p.id,
          name: p.name,
          path: p.path,
          desc: p.desc,
          demo: p.demo,
          archive: p.archive,
          threads: p.threads.length,
          running: p.threads.filter((t) => ['running', 'review', 'rework'].includes(t.stage)).length,
          pending: decisions(p),
          done: p.groups.filter((g) => g.stage === 'done').length,
          active: p.agents.filter((a) => ['active', 'meeting', 'waiting'].includes(a.state)).length,
          events: row.count,
          at: row.at || p.created,
          cursor: p.cursor,
          expense: p.expense,
          tokens: p.tokens,
          color: p.color,
          branch: p.branch?.name,
        }
      })
      .sort((a, b) => b.at - a.at)
  }
  add(p: Project, title = '创建项目', fn?: (p: Project, seq: number) => void) {
    must(!this.heads.has(p.id), '项目已存在')
    return this.commit(
      p.id,
      { actor: 'human', type: 'project', title, important: true, at: p.created },
      (q) => {
        fn?.(q, q.cursor)
        return q.id
      },
      p,
    )
  }
  commit<T = void>(
    pid: string,
    m: Meta,
    change?: (p: Project, seq: number, meta: Meta) => T,
    seed?: Project,
  ): T {
    const before = seed || this.head(pid)
    if (m.nonce) {
      const found = this.dedup(pid, m.nonce)
      if (found) return found.result
    }
    const p = structuredClone(before)
    this.db.exec('BEGIN IMMEDIATE')
    let result: T
    try {
      const rec = this.run('INSERT INTO events(pid) VALUES (?)', pid)
      const seq = (p.cursor = Number(rec.lastInsertRowid))
      const now = Date.now(),
        at = m.at || now
      result = change ? change(p, seq, m) : (undefined as T)
      verifyProject(p)
      const count = seed ? 1 : this.row('SELECT count FROM projects WHERE id=?', pid).count + 1
      const frame = seed || count % 48 === 0 || m.type === 'snapshot' || m.type === 'restore' ? 1 : 0
      const stored = pack(p)
      this.run(
        'UPDATE events SET at=?,type=?,actor=?,title=?,detail=?,thread=?,step=?,room=?,grp=?,important=?,recorded=?,patch=?,frame=? WHERE seq=?',
        at,
        m.type,
        m.actor,
        scrub(m.title).slice(0, 500),
        pack(scrub(m.detail)),
        m.thread || null,
        m.step || null,
        m.room || null,
        m.group || null,
        m.important ? 1 : 0,
        m.recorded || now,
        frame ? stored : pack(diff(before, p)),
        frame,
        seq,
      )
      this.run('INSERT OR REPLACE INTO projects VALUES(?,?,?)', pid, stored, count)
      if (m.nonce) this.run('INSERT INTO nonces VALUES(?,?,?,?)', pid + ':' + m.nonce, pid, seq, pack(result))
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    this.heads.set(pid, p)
    this.notify(pid, p.cursor)
    return result
  }
  dedup(pid: string, nonce: string) {
    const r = this.row('SELECT result,seq FROM nonces WHERE k=?', pid + ':' + nonce)
    return r ? { result: open(r.result), seq: r.seq } : null
  }
  history(pid: string, cursor: number) {
    const f = this.row(
      'SELECT patch,seq FROM events WHERE pid=? AND seq<=? AND frame=1 ORDER BY seq DESC LIMIT 1',
      pid,
      cursor,
    )
    must(f, '此时间点不在保留的历史范围内')
    let p = open<Project>(f.patch)
    for (const r of this.all(
      'SELECT patch FROM events WHERE pid=? AND seq>? AND seq<=? ORDER BY seq',
      pid,
      f.seq,
      cursor,
    ))
      p = apply(p, open<Change[]>(r.patch))
    return p
  }
  logs(pid: string, options: any = {}): LogEntry[] {
    const clauses: string[] = ['pid=?'],
      args: any[] = [pid]
    for (const [k, col] of Object.entries({
      actor: 'actor',
      type: 'type',
      step: 'step',
      thread: 'thread',
      group: 'grp',
      room: 'room',
    }))
      if (options[k]) {
        clauses.push(col + '=?')
        args.push(options[k])
      }
    if (options.q) {
      clauses.push('instr(lower(title),lower(?))>0')
      args.push(options.q)
    }
    if (options.before) {
      clauses.push('seq<=?')
      args.push(options.before)
    }
    if (options.after) {
      clauses.push('seq>?')
      args.push(options.after)
    }
    if (options.important) clauses.push('important=1')
    if (options.skipFile) clauses.push("type<>'file'")
    return this.all(
      'SELECT ' +
        eventFields +
        ' FROM events WHERE ' +
        clauses.join(' AND ') +
        ' ORDER BY seq ' +
        (options.asc ? 'ASC' : 'DESC') +
        ' LIMIT ?',
      ...args,
      Math.min(options.limit || 300, 30000),
    )
  }
  entry(pid: string, seq: number): LogEntry {
    const r = this.row('SELECT ' + eventFields + ',detail FROM events WHERE pid=? AND seq=?', pid, seq)
    must(r, '事件不在当前项目记录中')
    return { ...r, detail: open(r.detail) }
  }
  putBlob(b: Buffer | string) {
    const key = hash(b)
    if (!this.row('SELECT hash FROM blobs WHERE hash=?', key))
      this.run('INSERT INTO blobs VALUES(?,?)', key, gzipSync(b))
    return key
  }
  blob(key: string | null) {
    if (!key) return Buffer.alloc(0)
    const r = this.row('SELECT data FROM blobs WHERE hash=?', key)
    must(r, '该版本只保留了元数据')
    return gunzipSync(r.data)
  }
  manifest(pid: string, seq = Number.MAX_SAFE_INTEGER, deleted = false): FileEntry[] {
    return this.all(
      `SELECT f.file,f.hash,f.bytes,f.seq,f.kind,e.at,e.actor FROM files f JOIN
      (SELECT file,MAX(seq) AS s FROM files WHERE pid=? AND seq<=? GROUP BY file) v ON f.file=v.file AND f.seq=v.s
      JOIN events e ON f.seq=e.seq WHERE f.pid=? ${deleted ? '' : 'AND f.hash IS NOT NULL'} ORDER BY f.file`,
      pid,
      seq,
      pid,
    )
  }
  version(pid: string, file: string, seq = Number.MAX_SAFE_INTEGER): FileEntry | undefined {
    return this.row(
      'SELECT * FROM files WHERE pid=? AND file=? AND seq<=? ORDER BY seq DESC LIMIT 1',
      pid,
      file,
      seq,
    )
  }
  writes(pid: string, gid: string, seq = Number.MAX_SAFE_INTEGER) {
    return this.all(
      'SELECT id,pid,grp AS "group",thread,file,base,hash,seq,applied FROM proposals WHERE pid=? AND grp=? AND seq<=? ORDER BY seq DESC',
      pid,
      gid,
      seq,
    )
  }
  daily(pid: string) {
    return this.row('SELECT IFNULL(SUM(cost),0) AS cost FROM usage WHERE pid=? AND at>=?', pid, dayStart())
      .cost as number
  }
  usage(pid?: string, seq = Number.MAX_SAFE_INTEGER) {
    return this.all(
      `SELECT model,role,COUNT(*) AS calls,SUM(success) AS succeeded,SUM(tin) AS tin,SUM(tout) AS tout,SUM(cost) AS cost, SUM(took) AS took FROM usage WHERE seq<=? ${pid ? 'AND pid=?' : ''} GROUP BY model,role ORDER BY cost DESC`,
      seq,
      ...(pid ? [pid] : []),
    )
  }
  gc() {
    this.db.exec(
      'DELETE FROM blobs WHERE hash NOT IN (SELECT hash FROM files WHERE hash IS NOT NULL UNION SELECT hash FROM proposals WHERE hash IS NOT NULL UNION SELECT base FROM proposals WHERE base IS NOT NULL UNION SELECT hash FROM transfers WHERE hash IS NOT NULL UNION SELECT base FROM transfers WHERE base IS NOT NULL)',
    )
  }
  truncateDemo(pid: string) {
    must(this.head(pid).demo, '仅限演示项目')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      for (const table of ['events', 'files', 'file_refs', 'proposals', 'nonces', 'usage', 'transfers'])
        this.run('DELETE FROM ' + table + ' WHERE pid=?', pid)
      this.run('DELETE FROM projects WHERE id=?', pid)
      this.gc()
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    this.heads.delete(pid)
    this.notify(pid, 0)
  }
  close() {
    this.db.close()
  }
}
