import { noteTypes, stageNames, type Project } from '../shared/types'
import { compact, scrub } from './utils'

export type Reference = {
  kind: 'thread' | 'room' | 'note'
  id: string
  title: string
  excerpt: string
  at: number
}
const segmenter = new Intl.Segmenter('zh-Hans', { granularity: 'word' })
const common = new Set(
  '麻烦 请问 关于 可以 之前 以前 这个 那个 讨论 讨论过 之前 如何 怎么 已经 有没有 有关 类似 相关 内容 是否 帮我 一下 查查 看看 查阅 历史 记录 项目 小枢 中枢 助手 方案 我们 给出 建议 问题 当时 资料 记忆'.split(
    ' ',
  ),
)
export const historicalQuery = (q: string) =>
  /查阅|历史|之前|上次|以前|过去|原来|曾经|当时|类似|相关记录|讨论过|哪里提到|怎么定的|之前的结论/.test(q)

// Read only the public project state. In particular, do not search raw chat, private rooms,
// targeted notes, model input, tool output, deleted memory versions, or working directory contents.
export function recall(p: Project, query: string, omitRoom?: string, limit = 5) {
  const words = new Set<string>()
  for (const part of segmenter.segment(query.slice(0, 1000).toLowerCase())) {
    if (part.isWordLike && part.segment.length >= 2 && !common.has(part.segment)) words.add(part.segment)
    if (words.size === 20) break
  }
  const found: { ref: Reference; score: number }[] = []
  const consider = (ref: Reference, body: string, weight = 0) => {
    const name = ref.title.toLowerCase(),
      text = body.toLowerCase()
    let score = 0,
      start = -1
    for (const term of words) {
      if (name.includes(term)) score += 5
      const at = text.indexOf(term)
      if (at >= 0) {
        score += 3
        if (start === -1 || at < start) start = at
      }
    }
    if ((words.size && !score) || (!words.size && !weight)) return
    const excerpt = start > 200 ? '…' + body.slice(Math.max(0, start - 65)) : body
    found.push({ score: score + weight, ref: { ...ref, excerpt: compact(scrub(excerpt), 290) } })
  }
  const seen = new Set<string>()
  for (const m of p.memory) {
    if (m.to || m.status !== 'valid' || (m.source === omitRoom && !!omitRoom)) continue
    if (m.kind === 'decision' && m.source && p.rooms.some((r) => r.id === m.source)) continue
    if (seen.has(m.body)) continue
    seen.add(m.body)
    consider(
      { kind: 'note', id: m.id, title: noteTypes[m.kind] + ' · V' + m.version, excerpt: '', at: m.at },
      m.body,
      m.pin || m.kind === 'rule' ? 3 : 0,
    )
  }
  for (const r of p.rooms) {
    if (r.private || r.id === omitRoom) continue
    const settled = r.state === 'closed'
    const status = settled ? '已确认' : r.state === 'dispute' ? '有分歧' : '未决'
    const text = settled
      ? r.conclusion
      : r.proposal ||
        r.messages
          .filter((x) => x.from !== 'assistant')
          .slice(-8)
          .map((x) => x.text)
          .join('\n')
    consider(
      { kind: 'room', id: r.id, title: status + ' · ' + r.title, excerpt: '', at: r.ended || r.at },
      text || '暂无提案',
      settled ? 3 : 0,
    )
  }
  for (const t of p.threads) {
    consider(
      { kind: 'thread', id: t.id, title: stageNames[t.stage] + ' · ' + t.title, excerpt: '', at: t.updated },
      [t.digest, t.scope, ...t.nodes.map((n) => n.name + ' ' + n.desc)].filter(Boolean).join('\n'),
    )
  }
  return found
    .sort((a, b) => b.score - a.score || b.ref.at - a.ref.at)
    .slice(0, limit)
    .map((item) => item.ref)
}
export function formatRecall(refs: Reference[]) {
  return refs.length
    ? '找到 ' +
        refs.length +
        ' 条相关的公开记录。请按记录状态核对适用范围。\n\n' +
        refs.map((item, i) => i + 1 + '. ' + item.title + '\n' + item.excerpt).join('\n\n')
    : '没有找到相关的公开记录。可以试试具体字段名、任务名或关键词。'
}
