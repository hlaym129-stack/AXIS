import { Store } from './store'
import { hash, must, pack, bounded } from './utils'

type EventRow = {
  seq: number
  at: number
  size: number
  important: number
  type: string
  recorded: number
  title: string
}
export class Retention {
  cache = new Map<string, { cursor: number; v: any }>()
  private warnings = new Map<string, { key: string; at: number; removable: boolean }>()
  constructor(public s: Store) {}
  shouldPrompt(pid: string) {
    const { keepDays, storageMB, pinnedHistory } = this.s.head(pid).prefs
    if (!keepDays && !storageMB) return false
    const now = Date.now(),
      key = JSON.stringify([keepDays, storageMB, pinnedHistory])
    const prev = this.warnings.get(pid)
    if (prev && prev.key === key && now - prev.at < 15000) return prev.removable
    const u = this.usage(pid)
    const exceeded =
      (keepDays && u.oldest < now - keepDays * 86400000) || (storageMB && u.bytes > storageMB * 1048576)
    const removable = !!exceeded && this.plan(pid).plan.count > 0
    this.warnings.set(pid, { key, at: now, removable })
    return removable
  }
  usage(pid: string) {
    const p = this.s.head(pid)
    if (this.cache.get(pid)?.cursor === p.cursor) return this.cache.get(pid)!.v
    const db = this.s.row(
      'SELECT count(*) n,MIN(recorded) oldest,SUM(length(patch)+length(detail)+length(title)+128) size FROM events WHERE pid=?',
      pid,
    )
    const blobs = this.s.row(
      `SELECT SUM(length(data)) size,COUNT(*) n FROM blobs WHERE hash IN (
      SELECT hash FROM files WHERE pid=? UNION SELECT hash FROM proposals WHERE pid=? UNION SELECT base FROM proposals WHERE pid=?
      UNION SELECT hash FROM transfers WHERE pid=? UNION SELECT base FROM transfers WHERE pid=?)`,
      pid,
      pid,
      pid,
      pid,
      pid,
    )
    const result = {
      count: db.n,
      bytes: db.size + (blobs.size || 0),
      oldest: db.oldest,
      blobs: blobs.n,
      fileBytes: blobs.size || 0,
    }
    this.cache.set(pid, { cursor: p.cursor, v: result })
    return result
  }
  plan(pid: string, days?: number, storageMB?: number, marked?: boolean, now = Date.now()) {
    const s = this.s,
      p = s.head(pid)
    days = bounded(days ?? p.prefs.keepDays, 0, 50000)
    storageMB = bounded(storageMB ?? p.prefs.storageMB, 0, 1e8)
    const protect = marked ?? p.prefs.pinnedHistory,
      usage = this.usage(pid)
    const cut = days ? now - days * 86400000 : 0,
      cap = storageMB ? storageMB * 1048576 : Infinity
    const rows = s.all(
      'SELECT seq,recorded,at,important,type,title,length(patch)+length(detail)+length(title)+128 AS size FROM events WHERE pid=? ORDER BY seq DESC',
      pid,
    ) as EventRow[]
    const versions = s.all(
      `SELECT f.seq,f.file,f.hash,length(b.data) size FROM files f LEFT JOIN blobs b ON b.hash=f.hash WHERE f.pid=? ORDER BY seq DESC`,
      pid,
    )
    const files = new Map<number, any[]>()
    for (const r of versions) {
      if (!files.has(r.seq)) files.set(r.seq, [])
      files.get(r.seq)!.push(r)
    }
    const refs = new Set<number>([p.cursor, rows.at(-1)!.seq])
    for (const e of s.all('SELECT seq,answer FROM transfers WHERE pid=?', pid)) {
      refs.add(e.seq)
      if (e.answer) refs.add(e.answer)
    }
    const seen = new Set<string>()
    let amount = 0
    for (const item of s.all(
      'SELECT hash,length(data) size FROM blobs WHERE hash IN (SELECT hash FROM transfers WHERE pid=? UNION SELECT base FROM transfers WHERE pid=?)',
      pid,
      pid,
    )) {
      seen.add(item.hash)
      amount += item.size
    }
    for (const it of s.all(
      `SELECT p.seq,p.hash,p.base,length(h.data) a,length(b.data) b FROM proposals p
      LEFT JOIN blobs h ON p.hash=h.hash LEFT JOIN blobs b ON p.base=b.hash WHERE p.pid=?`,
      pid,
    )) {
      refs.add(it.seq)
      for (const [key, n] of [
        [it.hash, it.a],
        [it.base, it.b],
      ])
        if (key && !seen.has(key)) {
          seen.add(key)
          amount += n || 0
        }
    }
    for (const m of p.memory) if (m.source && /^\d+$/.test(m.source)) refs.add(+m.source)
    for (const t of p.threads) {
      if (t.output) refs.add(t.output)
      if (t.baseSeq) refs.add(t.baseSeq)
    }
    // Walk backwards. Each retained point needs the latest preceding version of every path.
    // File events can become anchors themselves. Keep their ancestors when other files depend on them.
    const next = new Map<string, number>(),
      removed = new Set<number>(),
      gaps = new Set<number>()
    const old = this.s.get<number[]>('cuts:' + pid) || []
    let nearest = Infinity,
      affected = 0,
      expired = 0,
      markedCount = 0
    for (const e of rows) {
      const changes = files.get(e.seq) || []
      const extra = changes.reduce((n, x) => n + (x.hash && !seen.has(x.hash) ? x.size || 0 : 0), 0)
      const candidate = e.recorded < cut || amount + extra + e.size > cap
      if (candidate) expired++
      const protectImportant = e.important && protect
      const keep =
        !candidate ||
        refs.has(e.seq) ||
        protectImportant ||
        ['snapshot', 'restore', 'deliver', 'handoff'].includes(e.type) ||
        changes.some((x) => !next.has(x.file) || next.get(x.file)! > nearest)
      if (keep) {
        if (candidate) markedCount++
        nearest = e.seq
        amount += e.size
        for (const x of changes) {
          if (x.hash && !seen.has(x.hash)) {
            seen.add(x.hash)
            amount += x.size || 0
          }
          next.set(x.file, e.seq)
        }
      } else {
        removed.add(e.seq)
        affected += changes.length
        for (const x of changes) {
          const n = next.get(x.file)
          if (n) gaps.add(n)
        }
      }
    }
    for (const n of old) if (!removed.has(n)) gaps.add(n)
    const plan = {
      pid,
      days,
      storageMB,
      protect,
      head: p.cursor,
      now,
      expired,
      markedCount,
      usage,
      count: removed.size,
      affected,
      approx: Math.max(0, usage.bytes - amount),
      key: hash(JSON.stringify([pid, p.cursor, ...removed])),
    }
    return { plan, removed, gaps, rows }
  }
  apply(pid: string, v: any) {
    const { plan, removed, gaps, rows } = this.plan(
      pid,
      v.days,
      v.storageMB,
      v.protect,
      Math.min(Date.now(), +v.now || Date.now()),
    )
    must(v.key === plan.key && plan.count > 0, '项目记录已更新，请重新预览')
    const s = this.s
    const changes: { seq: number; frame: Buffer }[] = []
    let prev = false
    // Only the surviving event after a removed range needs a new base.
    for (const e of rows.reverse()) {
      if (removed.has(e.seq)) {
        prev = true
        continue
      }
      if (prev) {
        changes.push({ seq: e.seq, frame: pack(s.history(pid, e.seq)) })
        prev = false
      }
    }
    s.db.exec('BEGIN IMMEDIATE')
    try {
      const erase = s.db.prepare('DELETE FROM events WHERE pid=? AND seq=?')
      const del = s.db.prepare('DELETE FROM files WHERE pid=? AND seq=?')
      const rel = s.db.prepare('DELETE FROM file_refs WHERE pid=? AND (seq=? OR origin=?)')
      for (const n of removed) {
        erase.run(pid, n)
        del.run(pid, n)
        rel.run(pid, n, n)
      }
      for (const e of changes)
        s.run('UPDATE events SET patch=?,frame=1 WHERE pid=? AND seq=?', e.frame, pid, e.seq)
      s.run('UPDATE projects SET count=(SELECT count(*) FROM events WHERE pid=?) WHERE id=?', pid, pid)
      s.set('cuts:' + pid, [...gaps])
      s.gc()
      s.db.exec('COMMIT')
    } catch (e) {
      s.db.exec('ROLLBACK')
      throw e
    }
    this.cache.delete(pid)
    this.warnings.delete(pid)
    s.commit(pid, {
      type: 'setting',
      title: '整理历史 · 移除 ' + plan.count + ' 条事件',
      actor: 'human',
      important: true,
      detail: { count: plan.count, files: plan.affected },
    })
    return { count: plan.count, usage: this.usage(pid) }
  }
}
