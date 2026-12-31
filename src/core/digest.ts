import {
  awaitingReviewer,
  type Briefing,
  type BriefItem,
  type Project,
  named,
  noteTypes,
  stageNames,
} from '../shared/types'
import { Store } from './store'
import { must } from './utils'

// Build the factual layer from original records. No inference, model call or votes here.
export function protectedText(p: Project) {
  return [
    ...p.memory
      .filter((m) => !m.to && ['valid', 'candidate'].includes(m.status) && (m.pin || m.kind === 'rule'))
      .map((m) => ({
        title:
          noteTypes[m.kind] +
          ' · V' +
          m.version +
          (m.scope
            ? ' · ' +
              m.scope
                .split(',')
                .map((id) => p.threads.find((t) => t.id === id)?.title || id)
                .join('、')
            : ''),
        text: m.body,
        id: m.id,
        kind: 'note' as const,
      })),
    ...p.rooms
      .filter((r) => !r.private)
      .flatMap((r) =>
        r.messages
          .filter((m) => m.important)
          .map((m) => ({
            title: '会议原话 · ' + r.title + ' · ' + named(p, m.from),
            text: m.text,
            id: r.id,
            kind: 'room' as const,
          })),
      ),
  ]
}
export function withRequired(text: string, p: Project) {
  const keep = protectedText(p).filter((item) => !text.includes(item.text))
  return keep.length
    ? text + '\n\n不可省略\n' + keep.map((item) => '◆ ' + item.title + '\n' + item.text).join('\n')
    : text
}

export class Digests {
  private cache = new Map<string, Briefing>()
  private pending = new Map<string, NodeJS.Timeout>()
  private timer: NodeJS.Timeout
  constructor(private s: Store) {
    s.listeners.add(this.changed)
    this.timer = setInterval(() => {
      for (const p of s.heads.values())
        if (!p.archive && p.prefs.aiNotes && p.cursor !== this.cache.get(p.id)?.cursor) this.read(p.id)
    }, 60000)
    this.timer.unref()
  }
  private changed = (pid: string, seq: number) => {
    if (!pid) return
    const p = this.s.heads.get(pid)
    if (!p || !p.prefs.aiNotes || !seq || p.archive) {
      this.cache.delete(pid)
      if (!p) this.s.set('seen:' + pid, undefined)
      clearTimeout(this.pending.get(pid))
      this.pending.delete(pid)
      return
    }
    if (this.pending.has(pid) || seq < 0) return
    const l = this.s.row('SELECT type,important FROM events WHERE pid=? AND seq=?', pid, seq)
    if (
      l?.important ||
      ['meeting', 'node', 'handoff', 'request', 'review', 'deliver', 'memory'].includes(l?.type)
    ) {
      this.pending.set(
        pid,
        setTimeout(() => {
          this.pending.delete(pid)
          if (this.s.heads.has(pid)) this.read(pid)
        }, 600).unref(),
      )
    }
  }
  close() {
    clearInterval(this.timer)
    this.s.listeners.delete(this.changed)
    for (const h of this.pending.values()) clearTimeout(h)
    this.pending.clear()
    this.cache.clear()
  }
  private key(pid: string, reader = '') {
    return 'seen:' + pid + (reader ? ':' + reader : '')
  }
  mark(pid: string, cursor: number, reader = '') {
    must(Number.isSafeInteger(cursor) && cursor > 0 && cursor <= this.s.head(pid).cursor, '请先刷新简报')
    const key = this.key(pid, reader)
    this.s.set(key, Math.max(cursor, this.s.get(key) || 0))
    if (!reader) this.cache.delete(pid)
  }
  read(pid: string, seq?: number, reader = ''): Briefing {
    const s = this.s,
      p = seq ? s.history(pid, seq) : s.head(pid)
    const seen = seq ? 0 : s.get<number>(this.key(pid, reader)) || 0
    const old = this.cache.get(pid)
    if (!seq && !reader && old && old.seen === seen && old.cursor === p.cursor) return old
    const actions: BriefItem[] = [],
      risks: BriefItem[] = []
    for (const g of p.groups) {
      if (awaitingReviewer(p, g))
        actions.push({
          id: g.id,
          kind: 'group',
          title: '待安排验收 · ' + g.title,
          text: '成果已提交，可以请小枢安排验收或接入独立验收者。',
        })
      if (g.stage === 'human' || g.stage === 'blocked')
        actions.push({
          id: g.id,
          kind: 'group',
          title: stageNames[g.stage] + ' · ' + g.title,
          text: g.summary || '请查看验收意见并决定下一步。',
        })
    }
    for (const r of p.rooms)
      if (r.state === 'dispute' && !r.private)
        actions.push({
          kind: 'room',
          id: r.id,
          title: '会议分歧 · ' + r.title,
          text: '方案 V' + r.v + ' · ' + r.proposal,
        })
    for (const q of p.requests)
      if (!q.respond)
        actions.push({
          kind: 'help',
          id: q.id,
          title: named(p, q.agent, s.config) + ' 提出申请',
          text: q.reason,
        })
    for (const m of p.memory) {
      if (m.to || !['valid', 'candidate'].includes(m.status)) continue
      const item: BriefItem = {
        kind: 'note',
        id: m.id,
        title: noteTypes[m.kind] + ' · V' + m.version,
        text: m.body,
      }
      if (m.receipt && !m.ack.includes('human')) actions.push({ ...item, title: '待回执 · ' + item.title })
      else if (m.status === 'candidate' || m.kind === 'alert' || m.kind === 'request') risks.push(item)
    }
    for (const t of p.threads) {
      const a = p.agents.find((a) => a.id === t.actor)
      if (
        t.stage === 'handoff' ||
        t.stage === 'rework' ||
        (a && ['offline', 'error'].includes(a.state) && !['done', 'archived'].includes(t.stage))
      ) {
        risks.push({
          kind: 'thread',
          id: t.id,
          title: stageNames[t.stage] + ' · ' + t.title,
          text: t.reason || t.handoffs.at(-1)?.note || t.digest || '请核实成员是否在线。',
        })
      }
    }
    // Only compare each author's latest outstanding proposal, never superseded copies.
    const paths = new Map<string, Map<string, string>>()
    for (const w of s.all(
      'SELECT file,thread,hash,applied FROM proposals WHERE pid=? AND seq<=? ORDER BY seq DESC',
      pid,
      p.cursor,
    )) {
      if (!paths.has(w.file)) paths.set(w.file, new Map())
      const versions = paths.get(w.file)!
      if (!versions.has(w.thread)) versions.set(w.thread, w.applied && w.applied <= p.cursor ? '' : w.hash)
    }
    for (const [file, versions] of paths) {
      const entries = [...versions].filter(([, v]) => v)
      if (new Set(entries.map(([, v]) => v)).size < 2) continue
      const copies = entries.map(([id]) => p.threads.find((t) => t.id === id)).filter((t) => !!t)
      if (copies.length > 1)
        risks.push({
          kind: 'thread',
          id: copies[0].id,
          title: '候选版本不同 · ' + file,
          text: copies.map((t) => t.title).join('、') + ' 为同一文件提交了不同版本，请对照确认。',
        })
    }
    const activity = s.row(
      "SELECT count(*) n,sum(type='file') files FROM events WHERE pid=? AND seq>? AND seq<=?",
      pid,
      seen,
      p.cursor,
    )
    const recent = s
      .logs(pid, { after: seen, before: p.cursor, skipFile: true, limit: 120 })
      .filter(
        (l) =>
          !['chat', 'model', 'setting', 'operation'].includes(l.type) &&
          !p.rooms.some((r) => r.id === l.room && r.private),
      )
      .slice(0, 10)
    const active = p.threads.filter((t) => !['done', 'archived'].includes(t.stage)).length
    const result: Briefing = {
      cursor: p.cursor,
      at: Date.now(),
      seen,
      changes: activity.n,
      files: activity.files || 0,
      actions,
      risks,
      pins: protectedText(p),
      recent,
      headline:
        active +
        ' 条线程未结束，' +
        p.groups.filter((g) => g.stage === 'done').length +
        ' 项已交付。' +
        (actions.length ? '有 ' + actions.length + ' 项等你处理。' : '当前没有待决定的事项。'),
    }
    if (!reader && !seq && p.prefs.aiNotes) this.cache.set(pid, result)
    return result
  }
}
