import test from 'node:test'
import assert from 'node:assert/strict'
import type { Room } from '../src/shared/types'
import { confirmedReply, discussionBrief, response } from '../src/core/discussion'
import { focusContext } from '../src/core/focus'
const lead = '有异议 V1 · 回应「只保留一个字段」　'
const before = '旧版收取运费的界限不明确'
const proposal = '当 totalCents > 9900 时免邮'
const alternative = '当 totalCents >= 9900 时免邮'
const room: Room = {
  id: 'r',
  title: '核实门槛',
  members: ['a', 'b'],
  invitees: [],
  threads: [],
  audience: [],
  private: false,
  messages: [
    { id: 'x', from: 'a', at: 1, discussion: 'view', text: '只保留一个字段' },
    { id: 'y', from: 'b', at: 2, discussion: 'view', text: '建议逐单检查边界值' },
    { id: 'z', from: 'a', at: 3, proposalVersion: 1, text: '方案 V1 · ' + before },
    {
      id: 'q',
      from: 'b',
      at: 4,
      discussion: 'reply',
      source: 'x',
      replyStart: lead.length,
      text: lead + '金额达到门槛应免邮',
    },
    { id: 'w', from: 'b', at: 5, proposalVersion: 2, text: '方案 V2 · ' + proposal },
    { id: 'u', from: 'human', at: 6, important: true, text: '请严格核实等号' },
  ],
  v: 2,
  at: 1,
  proposal,
  votes: { b: 'yes' },
  state: 'voting',
}
test('独立判断只见议题，精简表决保留依据、异议和人工原文，省去旧案、票数和重复引文', () => {
  const snapshot = structuredClone(room)
  assert.deepEqual(discussionBrief(room, '独立判断'), { title: room.title })
  const packet = focusContext({
    轮次: '审议方案',
    会议: room,
    目标: '原始目标',
    约束: ['禁止发布'],
    本方标准: ['核算等号'],
  })
  const sent = JSON.stringify(packet)
  assert.equal(sent.split(proposal).length, 2)
  assert.equal(sent.split('只保留一个字段').length, 2)
  assert.equal(packet.会议.proposer, 'b')
  assert.equal(packet.会议.v, 2)
  assert.ok(packet.会议.messages.some((m: any) => m.objection && m.text === '金额达到门槛应免邮'))
  for (const s of ['核算等号', '建议逐单检查边界值', '请严格核实等号', '原始目标', '禁止发布'])
    assert.ok(sent.includes(s))
  for (const s of [before, 'votes', '有异议 V1']) assert.ok(!sent.includes(s))
  assert.deepEqual(room, snapshot)
})
test('后续版本可质疑和修订单个运算符，拒绝伪造引文、借转引引用自己或原样重提', () => {
  const raw = {
    quote: '金额达到门槛应免邮',
    response: '只有严格大于会错收门槛订单的费用',
    check: '输入恰好9900分应返回零运费',
    vote: 'no',
    alternative,
  }
  const action = response(room, 'a', raw, true)
  assert.equal(action.alternative, alternative)
  assert.equal(action.peer, 'q')
  assert.equal(response(room, 'a', { ...raw, quote: proposal }, true).peer, 'w')
  assert.throws(() => response(room, 'a', { ...raw, alternative: proposal }, true))
  assert.throws(() => response(room, 'a', { ...raw, quote: '只保留一个字段' }, true))
  assert.throws(() => response(room, 'b', { ...raw, quote: before }, true))
})

test('初次明确反对可附草案但绝不计赞成票，正式表决后不能用 proposal 绕过异议', () => {
  const first = { ...room, v: 0, proposal: '', votes: {}, messages: room.messages.slice(0, 2) }
  const raw = {
    quote: '建议逐单检查边界值',
    response: '存在等号歧义，需要双方独立核算。',
    check: '验证门槛两侧金额及刚好相等的金额',
    vote: 'no',
    proposal: alternative,
  }
  const draft = response(first, 'a', raw, true)
  assert.equal(draft.vote, 'no')
  assert.equal(draft.proposal, undefined)
  assert.equal(draft.draft, alternative)
  for (const proposal of [undefined, '', '无', '同意'])
    assert.equal(response(first, 'a', { ...raw, proposal }, true).draft, undefined)
  assert.equal(response(room, 'a', raw, true).draft, undefined)
})

test('会后核对只带本人对最终版本的依据，不复用旧票、引文或被裁定覆盖的意见', () => {
  const r = structuredClone(room)
  const prefix = '同意 V2 · 回应「对方意见」　'
  const evidence = '采用 freight，五组期望按新字段交付。'
  r.messages.push({
    id: 'latest',
    from: 'a',
    at: 7,
    discussion: 'reply',
    replyStart: prefix.length,
    text: prefix + evidence,
  })
  r.votes.a = 'yes'
  assert.equal(confirmedReply(r, 'a'), undefined)
  r.state = 'closed'
  r.conclusion = r.proposal
  assert.equal(confirmedReply(r, 'a'), evidence)
  assert.equal(confirmedReply(r, 'b'), undefined)
  assert.equal(confirmedReply(r, 'outside'), undefined)
  assert.equal(confirmedReply({ ...r, private: true }, 'a'), undefined)
  assert.equal(confirmedReply({ ...r, v: 3 }, 'a'), undefined)
  assert.equal(confirmedReply({ ...r, conclusion: '人工选择其他字段' }, 'a'), undefined)
  r.messages.push({ id: 'decision', from: 'human', at: 8, text: '人类决策 · ' + r.conclusion })
  assert.equal(confirmedReply(r, 'a'), undefined)
})
