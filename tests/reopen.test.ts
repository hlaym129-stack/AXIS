import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hub } from '../src/core/hub'
import { awaitsDecision } from '../src/core/flow'

async function setup(t: TestContext, hold = true, privateRoom = false) {
  const root = mkdtempSync(join(tmpdir(), 'axis-reopen-'))
  const h = new Hub(root)
  t.after(async () => {
    await h.close()
    rmSync(root, { recursive: true, force: true })
  })
  const pid = await h.create({ name: '重新讨论', prefs: { watch: false } })
  const d = h.f.saveDraft(pid, {
    title: '字段协商',
    standards: ['字段一致'],
    units: [{ title: '接口' }, { title: '文档' }],
  })
  const { threads } = h.f.launch(pid, d.id, 'external')
  const [a, b] = threads.map((claim) => h.f.register(pid, { claim, internal: true }).agent)
  const { room } = h.f.command(pid, a, 'room.create', {
    title: '统一字段',
    members: [b],
    hold,
    private: privateRoom,
  })
  h.f.command(pid, b, 'room.join', { room })
  const command = (actor: string, action: string, data = {}) =>
    h.f.command(pid, actor, action, { room, ...data })
  const reopen = () => h.call('human', { pid, command: 'room.reopen', input: { room, version: 0 } })
  const current = () => h.s.head(pid).rooms[0]
  return { h, pid, a, b, current, command, reopen }
}

for (const hold of [true, false]) {
  test('人类可重新讨论一次，保留原异议、等待状态与历史，不写入决议 · hold=' + hold, async (t) => {
    const { h, pid, a, b, current, command, reopen } = await setup(t, hold)
    command(a, 'room.say', { discussion: 'view', text: '主张使用整数分' })
    command(b, 'room.stall', { text: '仍需核对旧接口' })
    const before = current()
    assert.throws(() => command(a, 'room.reopen', { version: 0 }), /人类/)
    assert.throws(() => command('human', 'room.reopen'))
    assert.throws(() => command('human', 'room.reopen', { version: 1 }))
    await reopen()
    const r = current()
    assert.equal(r.state, 'open')
    assert.equal(r.v, 0)
    assert.equal(r.proposal, '')
    assert.deepEqual(r.votes, {})
    assert.equal(r.conclusion, undefined)
    assert.ok([a, b].every((id) => awaitsDecision(r, id)))
    assert.deepEqual(r.messages.slice(0, -1), before.messages)
    assert.equal(r.messages.at(-1)?.from, 'human')
    assert.equal(h.s.head(pid).memory.length, 0)
    assert.equal(
      h.s
        .logs(pid)
        .filter((e) => e.type === 'meeting' && e.actor === 'human' && e.title.startsWith('重新讨论')).length,
      1,
    )
    command(a, 'room.stall', { text: '仍然不能决定' })
    await assert.rejects(reopen(), /一次/)
    assert.equal(current().state, 'dispute')
    command('human', 'room.resolve', { version: 0, text: '按整数分交付' })
    await assert.rejects(reopen(), /结束/)
    assert.equal(current().conclusion, '按整数分交付')
  })
}

test('普通讨论、私聊、已有正式表决的分歧均不可重新打开', async (t) => {
  const { a, b, command, reopen, current } = await setup(t)
  await assert.rejects(reopen())
  command(a, 'room.stall', { text: '缺少正式字段名' })
  command(a, 'room.propose', { text: '使用 freight' })
  command(b, 'room.vote', { version: 1, vote: 'no' })
  await assert.rejects(reopen())
  assert.equal(current().votes[b], 'no')
  const privateRoom = await setup(t, false, true)
  await assert.rejects(privateRoom.reopen(), /仅向参与成员|公共会议/)
})
