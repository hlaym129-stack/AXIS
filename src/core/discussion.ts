import type { Room } from '../shared/types'
import { must, str } from './utils'

// Participants form an initial position before seeing any peer's answer or vote.
// The room remains public. Only the input to this particular request is masked.
export function discussionTurn(room: Room, actor: string, managed: string[]) {
  const viewed = (id: string) => room.messages.some((m) => m.from === id && m.discussion === 'view')
  if (!viewed(actor)) return '独立判断'
  if (
    room.invitees.length ||
    room.votes[actor] ||
    room.members.some((id) => managed.includes(id) && !viewed(id))
  )
    return
  if (room.proposal) return '审议方案'
  if (room.members.some((id) => id !== actor && !room.messages.some((m) => m.from === id))) return
  if (room.members.length < 2) return
  return '拟定方案'
}
export type Turn = NonNullable<ReturnType<typeof discussionTurn>>
export function perspective(r: Room, turn: Turn): Room {
  if (turn !== '独立判断') return r
  return {
    id: r.id,
    title: r.title,
    members: r.members,
    invitees: [],
    audience: [],
    threads: r.threads,
    private: false,
    messages: [],
    v: 0,
    proposal: '',
    votes: {},
    at: r.at,
    state: 'open',
  }
}
// Only the request is condensed. Quotes always resolve to a real message and
// cannot be attributed to somebody who merely quoted the original author.
export function discussionBrief(r: Room, turn: Turn) {
  if (turn === '独立判断') return { title: r.title }
  const proposal = r.messages.findLast(
    (m) => m.proposalVersion && m.text === '方案 V' + m.proposalVersion + ' · ' + r.proposal,
  )
  return {
    title: r.title,
    v: r.v,
    proposal: r.proposal || undefined,
    proposer: proposal?.from,
    members: r.members,
    messages: r.messages
      .filter((m) => !m.proposalVersion)
      .map((m) => ({
        from: m.from,
        objection:
          m.discussion === 'unresolved' ||
          m.text.startsWith('拟案异议 · ') ||
          (m.replyStart && m.text.startsWith('有异议 V'))
            ? true
            : undefined,
        text: m.text.slice(m.replyStart ?? 0),
      })),
    notes: r.notes,
  }
}
// Only return this participant's own public rationale on the ratified
// version. Never carry an old vote into a revision or a human override.
export function confirmedReply(room: Room, actor: string) {
  if (
    room.private ||
    room.state !== 'closed' ||
    !room.proposal ||
    room.conclusion !== room.proposal ||
    !room.members.includes(actor) ||
    room.members.some((id) => room.votes[id] !== 'yes') ||
    room.messages.at(-1)?.from === 'human'
  )
    return
  const index = room.messages.findLastIndex((m) => m.proposalVersion === room.v)
  if (index < 0) return
  const reply = room.messages.slice(index + 1).findLast((m) => m.from === actor && m.discussion === 'reply')
  if (reply?.replyStart && reply.text.startsWith('同意 V' + room.v + ' · ')) {
    return reply.text.slice(reply.replyStart)
  }
}
export function debatePrompt(turn: Turn, round: number) {
  const compact =
    '只谈议题中的待决点和冲突，独立核算关键事实。公开意见每项一句，尽量各15至35字，勿复述任务或已一致的步骤。'
  if (turn === '独立判断')
    return (
      compact +
      '按本方约束独立选出具体做法，说明取舍，不猜他人意见、不投票。' +
      '{"position":"我的选择","basis":"事实依据","risk":"代价或反例","check":"检验方法"}'
    )
  const reply =
    compact + 'quote逐字摘取另一正式成员的关键原文（建议6至20字）。回应其影响及取舍，不能附和或照抄。'
  if (turn === '拟定方案')
    return (
      reply +
      '综合各方给出待审草案，写明具体选择及分工，勿把待决选项原样留到会后。vote 仅代表你本人是否认可自己提出的草案，其他成员另行投票，无需猜测其意见。若自己有异议投 no 并说明，可附待全员审议的草案。' +
      '{"quote":"对方原文","response":"依据及代价","check":"检验方法","proposal":"统一做法及分工","vote":"yes|no"}'
    )
  return (
    reply +
    '只审V' +
    round +
    (round > 1 ? '，重点核对修订是否解决异议，仍可反对' : '') +
    '。风险未解投no，有修正则另附alternative写完整替代案。' +
    '{"quote":"对方原文","response":"依据及代价","check":"检验方法","vote":"yes|no"}'
  )
}
const key = (s: string) => s.toLowerCase().replace(/[\p{P}\p{S}\s]/gu, '')
function claim(raw: unknown, field: string) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const k = key(text)
  must(
    text.length <= 650 &&
      k.length >= 4 &&
      !/^(?:(?:我|完全|非常|十分|表示|也|都|没有|无|一致|坚决|非常好|原则上|基本|可以|好的|同意|支持|赞同|认可|接受|通过|意见|异议|方案|提议|对方|你的|你们|这个|建议|没问题|ok|yes|agree))+$/iu.test(
        k,
      ),
    '请用具体事实说明' + field,
  )
  return text
}
export function opinion(raw: any) {
  const items = [
    claim(raw?.position, '主张'),
    claim(raw?.basis, '本方依据'),
    claim(raw?.risk, '实际风险'),
    claim(raw?.check, '验证办法'),
  ]
  must(new Set(items.map(key)).size === 4, '请分别给出独立主张、依据、风险和验证办法')
  return '主张　' + items[0] + '\n依据　' + items[1] + '\n取舍　' + items[2] + '\n检验　' + items[3]
}
export function response(r: Room, actor: string, raw: any, focused = false) {
  const quote = str(raw?.quote, 100)
    .replace(/^[“「『"]|[”」』"]$/g, '')
    .trim()
  const peer = r.messages.findLast(
    (m) =>
      m.from !== actor &&
      r.members.includes(m.from) &&
      (focused && m.proposalVersion
        ? m.text === '方案 V' + m.proposalVersion + ' · ' + r.proposal && r.proposal.includes(quote)
        : m.text.slice(m.replyStart ?? 0).includes(quote)),
  )
  must(peer && key(quote).length >= 4, 'quote 必须逐字引用另一成员的发言原文，至少4个有效字')
  const reply = claim(raw.response, '对该意见的回应')
  const check = claim(raw.check, '验证办法')
  must(
    ![key(quote), key(check), key(r.proposal)].includes(key(reply)) &&
      !r.messages.some((m) => key(m.text).includes(key(reply))) &&
      !key(reply)
        .replace(key(quote), '')
        .match(/^(?:同意|赞同|认可|支持|yes|agree)*$/u),
    '请说明独立的取舍和依据，勿照抄或只表示同意',
  )
  const vote = raw.vote
  must(vote === 'yes' || vote === 'no', '明确投 yes 或 no')
  // A reservation can include a concrete draft for review. This is never
  // treated as assent, and cannot replace a vote on an existing version.
  const proposal = !r.proposal && vote === 'yes' ? claim(raw.proposal, '统一方案') : undefined
  let draft: string | undefined
  if (!r.proposal && vote === 'no' && raw.proposal) {
    try {
      draft = claim(raw.proposal, '待审草案')
    } catch {
      // An unusable suggestion must still preserve the objection, without retrying the vote.
    }
  }
  const alternative =
    r.proposal && vote === 'no' && raw.alternative ? claim(raw.alternative, '修订方案') : undefined
  if (alternative) must(alternative !== r.proposal.trim(), '修订必须解决具体异议')
  return {
    vote,
    proposal,
    draft,
    alternative,
    quote,
    peer: peer.id,
    text: '回应「' + quote + '」　' + reply + '\n检验　' + check,
  }
}
