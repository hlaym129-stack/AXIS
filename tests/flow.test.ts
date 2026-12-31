import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Flow, project } from '../src/core/flow'
import { Store } from '../src/core/store'
function setup(t: any) {
  const path = mkdtempSync(join(tmpdir(), 'axis-spec-'))
  const s = new Store(path),
    f = new Flow(s)
  const base = project('流程测试', ''),
    pid = base.id
  s.add(base)
  const draft = f.saveDraft(pid, {
    title: '一项任务',
    units: [{ title: '页面' }, { title: '导出' }],
    standards: ['完整'],
    important: true,
  })
  const {
    threads: [x, y],
    group,
  } = f.launch(pid, draft.id, 'external')
  const a = f.register(pid, { claim: x }).agent,
    b = f.register(pid, { claim: y }).agent
  const call = (id: string, c: string, v: any = {}) => f.command(pid, id, c, v)
  t.after(() => {
    s.close()
    rmSync(path, { recursive: true, force: true })
  })
  return { s, f, pid, x, y, group, a, b, call }
}
test('一个执行者一条线程，单个活动节点；回放及幂等补交保持原有历史', (t) => {
  const { s, f, pid, x, y, a, b, call } = setup(t)
  assert.throws(() => call(a, 'claim', { thread: y }))
  const nodes = call(a, 'plan', { nodes: ['分析', '实施'] }).nodes
  const before = s.head(pid).cursor
  call(a, 'start')
  assert.throws(() => call(a, 'start', { step: nodes[1].id }))
  assert.throws(() => call(b, 'finish', { step: nodes[0].id, result: '串线' }))
  const f1 = f.command(pid, a, 'finish', { result: '已完成' }, { nonce: 'abc' })
  const f2 = f.command(pid, a, 'finish', { result: '已完成' }, { nonce: 'abc' })
  assert.deepEqual(f1, f2)
  assert.equal(s.history(pid, before).threads[0].nodes[0].state, 'pending')
  assert.equal(s.head(pid).threads[0].nodes[0].state, 'done')
  assert.equal(s.history(pid, s.head(pid).cursor).threads[0].id, x)
  assert.equal(s.logs(pid, { type: 'node' }).length, 2)
})
test('人类只需介入分歧，换版重新表态，旁听不计票', (t) => {
  const { s, f, pid, a, b, call } = setup(t)
  const c = f.register(pid).agent
  const id = call(a, 'room.create', { title: '接口设计', members: [b] }).room
  call(b, 'room.join', { room: id })
  call(c, 'room.join', { room: id, listen: true })
  call(b, 'room.propose', { room: id, text: '方案甲' })
  call(a, 'room.vote', { room: id, vote: 'yes', version: 1 })
  assert.throws(() => call(c, 'room.vote', { room: id, vote: 'yes', version: 1 }))
  call(b, 'room.vote', { room: id, vote: 'no', version: 1 })
  assert.equal(s.head(pid).rooms[0].state, 'dispute')
  call(a, 'room.propose', { room: id, text: '方案乙' })
  assert.throws(() => call(b, 'room.vote', { room: id, vote: 'yes', version: 1 }))
  call(b, 'room.vote', { room: id, vote: 'yes', version: 2 })
  assert.equal(s.head(pid).rooms[0].state, 'voting')
  call(a, 'room.vote', { room: id, vote: 'yes', version: 2 })
  assert.equal(s.head(pid).rooms[0].state, 'closed')
  assert.equal(s.head(pid).memory[0].source, id)
})
test('交接前核对，线程延续；离开的 Agent 不可继续推进', (t) => {
  const { s, f, pid, x, a, call } = setup(t)
  call(a, 'plan', { nodes: ['分析', '实施'] })
  call(a, 'start')
  call(a, 'handoff', { note: '检查现场' })
  const next = f.register(pid).agent
  assert.throws(() => call(next, 'resume', { thread: x }))
  call(next, 'resume', { thread: x, verified: true })
  assert.throws(() => call(a, 'start'))
  assert.equal(s.head(pid).threads[0].past[0], a)
  assert.equal(s.head(pid).threads[0].nodes[0].state, 'handoff')
})
test('不合格原人返工，单元休眠，集成复验及人工交付', (t) => {
  const { s, f, pid, x, y, group, a, b, call } = setup(t)
  function submit(id: string, first = true) {
    if (first) call(id, 'plan', { nodes: ['一'] })
    call(id, 'start')
    call(id, 'finish', { result: '完成' })
    return call(id, 'submit', { result: '作品' }).version
  }
  const vx = submit(a),
    vy = submit(b)
  function reviewer(v: any) {
    const review = f.register(pid, { role: 'review' }).agent
    call(review, 'reviewer', v)
    return review
  }
  const r = reviewer({ thread: x }),
    q = reviewer({ thread: y })
  const pass = { outcome: 'pass', evidence: '核对数量' }
  call(q, 'audit', { version: vy, ...pass })
  assert.throws(() =>
    call(r, 'audit', {
      outcome: 'fail',
      findings: [{ kind: 'idea', text: '新想法' }],
      version: vx,
      evidence: '不可扩大范围',
    }),
  )
  call(r, 'audit', {
    outcome: 'fail',
    findings: [{ kind: 'defect', text: '少一条' }],
    version: vx,
    evidence: '仅 19 条',
  })
  assert.equal(s.head(pid).threads[0].stage, 'rework')
  const v2 = submit(a, false)
  assert.throws(() => call(r, 'audit', { version: vx, ...pass }))
  call(r, 'audit', { version: v2, ...pass })
  assert.equal(s.head(pid).agents[0].state, 'sleeping')
  const z = reviewer({ group })
  call(z, 'audit', { version: v2, ...pass })
  assert.equal(s.head(pid).groups[0].stage, 'human')
  call('human', 'decision', { action: 'approve', group })
  assert.equal(s.head(pid).groups[0].stage, 'done')
  assert.ok(s.head(pid).agents.every((a) => a.state === 'archived'))
})

test('个人线程保留人的署名，与自动验收明确区分', (t) => {
  const { s, f, pid } = setup(t)
  const d = f.saveDraft(pid, { title: '亲自试用', personal: ['观察', '反馈'] })
  const {
    threads: [thread],
  } = f.personal(pid, d.id, d.personal!)
  const [x, y] = s.head(pid).threads.at(-1)!.nodes
  assert.throws(() => f.personalReport(pid, { thread, step: y.id, start: true }))
  for (const n of [x, y]) {
    f.personalReport(pid, { thread, step: n.id, start: true })
    f.personalReport(pid, { thread, step: n.id, text: n.name + '已完成' })
  }
  const p = s.head(pid)
  assert.equal(p.groups.at(-1)?.method, 'personal')
  assert.equal(p.groups.at(-1)?.stage, 'done')
  assert.equal(p.agents.at(-1)?.state, 'archived')
  assert.equal(p.audits.length, 0)
})
test('待核实信息不会因自行修订变成事实，每个版本独立回执', (t) => {
  const { s, a, b, pid, call } = setup(t)
  const id = call(a, 'note', { kind: 'tentative', body: '猜想', pin: true, receipt: true })
  call(b, 'note.ack', { id })
  const updated = call(a, 'note.update', { id, body: '再猜想' })
  assert.equal(s.head(pid).memory.at(-1)?.status, 'candidate')
  assert.deepEqual(s.head(pid).memory.at(-1)?.ack, [])
  const next = call('human', 'note.update', { id: updated, body: '已核对', persist: true })
  const p = s.head(pid)
  assert.equal(p.memory[0].ack[0], b)
  assert.equal(p.memory.at(-1)?.id, next)
  assert.equal(p.memory.at(-1)?.kind, 'fact')
  assert.equal(p.memory.at(-1)?.persist, true)
})

test('邀请在节点间隙处理，旁听不阻止共识，正式等待不会继续下一节点', (t) => {
  const { s, f, pid, a, b, call } = setup(t)
  const c = f.register(pid).agent
  call(b, 'plan', { nodes: ['第一步', '下一步'] })
  call(b, 'start')
  const id = call(a, 'room.create', { title: '接口变更', members: [b, c] }).room
  assert.throws(() => call(b, 'room.join', { room: id }))
  call(b, 'finish', { result: '节点完成' })
  assert.throws(() => call(b, 'start'))
  call(b, 'room.join', { room: id, hold: true })
  call(a, 'room.propose', { room: id, text: '统一时间格式' })
  for (const actor of [a, b]) call(actor, 'room.vote', { room: id, vote: 'yes', version: 1 })
  assert.throws(() => call(b, 'start'))
  call(c, 'room.join', { room: id, listen: true })
  assert.equal(s.head(pid).rooms[0].state, 'closed')
  assert.equal(call(b, 'start').state, 'active')
})

import { Digests, withRequired } from '../src/core/digest'
test('项目简报保留不可省略原文、修订链和会议标记，按设备增量且能回放旧版', (t) => {
  const { s, pid, call, a, b } = setup(t)
  const digests = new Digests(s)
  t.after(() => digests.close())
  const id = call('human', 'note', { body: '旧范围 1', kind: 'rule', receipt: true, pin: true })
  const before = digests.read(pid)
  digests.mark(pid, before.cursor)
  assert.equal(digests.read(pid).changes, 0)
  assert.equal(digests.read(pid).actions.length, 1)
  assert.ok(digests.read(pid, undefined, '访客').changes > 0)
  call('human', 'note.update', { id, body: '新范围 2' })
  for (let i = 0; i < 15; i++) call(a, 'note', { body: '普通消息 ' + i })
  const r = call(a, 'room.create', { title: '协作', members: [b] }).room
  call(a, 'room.say', { room: r, text: '保留格式和时间', important: true })
  const pr = call(a, 'room.create', { title: '私信', private: true, members: [b] }).room
  call(a, 'room.say', { room: pr, text: '私信不要外发', important: true })
  const latest = digests.read(pid)
  assert.deepEqual(
    latest.pins.map((x) => x.text),
    ['新范围 2', '保留格式和时间'],
  )
  assert.ok(latest.recent.every((e) => e.room !== pr))
  assert.equal(digests.read(pid, before.cursor).pins[0].text, '旧范围 1')
  assert.match(withRequired('简报', s.head(pid)), /新范围 2/)
  assert.doesNotMatch(withRequired('简报', s.head(pid)), /旧范围 1|私信不要外发/)
  assert.equal(s.head(pid).cursor, latest.cursor)
})

test('失败节点不能直接提交。修订计划保留原记录和补救原因', (t) => {
  const { s, pid, call, a } = setup(t)
  call(a, 'plan', { nodes: ['核对', '补全'] })
  call(a, 'start')
  call(a, 'finish', { result: '核实' })
  call(a, 'start')
  call(a, 'failed', { result: '缺少证据' })
  const seq = s.head(pid).cursor
  assert.throws(() => call(a, 'submit', { result: '不完整' }))
  assert.throws(() => call(a, 'plan', { revision: 1, nodes: ['重查'] }))
  call(a, 'plan', { revision: 1, reason: '补查证据', nodes: ['重查'] })
  call(a, 'start')
  call(a, 'finish', { result: '已完成' })
  call(a, 'submit', { result: '核实通过' })
  assert.equal(s.head(pid).threads[0].nodes[1].superseded, true)
  assert.equal(s.history(pid, seq).threads[0].nodes[1].superseded, undefined)
})

test('多项验收缺证据时逐项列出待补项目，技术自动交付不覆盖人工勾选', (t) => {
  const { s, f, pid, call } = setup(t)
  s.commit(pid, { actor: 'human', type: 'setting', title: '自动交付' }, (p) => {
    p.prefs.review = 'auto'
  })
  const draft = f.saveDraft(pid, {
    title: '发布指南',
    standards: ['有标题', '有摘要', { text: '确认插图风格', manual: true }],
    units: [{ title: '说明书' }],
  })
  const task = f.launch(pid, draft.id, 'external')
  const tid = task.threads[0],
    w = f.register(pid, { claim: tid }).agent,
    r = f.register(pid, { role: 'review' }).agent
  call(w, 'plan', { nodes: ['生成'] })
  call(w, 'start')
  call(w, 'finish', { result: '已提交' })
  const { version } = call(w, 'submit', { result: '正文' })
  call(r, 'reviewer', { thread: tid })
  const first = call(r, 'audit', {
    version,
    outcome: 'pass',
    evidence: '看过了',
    checks: [{ label: '有标题', state: 'pass', detail: '第一页' }],
  })
  assert.equal(first.outcome, 'unknown')
  assert.equal(first.stage, 'blocked')
  assert.equal(
    s
      .head(pid)
      .audits.at(-1)
      ?.checks?.find((c) => c.state === 'unknown')?.label,
    '有摘要',
  )
  assert.throws(() => call(w, 'plan', { nodes: ['跳过人工确认'], revision: 1 }))
  assert.throws(() => call('human', 'decision', { group: task.group, action: 'approve' }))
  call('human', 'decision', { group: task.group, action: 'retry', note: '第二页附摘要' })
  const pass = call(r, 'audit', {
    version,
    outcome: 'pass',
    evidence: '逐项核对',
    checks: ['有标题', '有摘要'].map((label, i) => ({ label, state: 'pass', detail: '第' + (i + 1) + '页' })),
  })
  assert.equal(pass.stage, 'human')
  call('human', 'decision', { group: task.group, action: 'approve' })
  assert.equal(s.head(pid).groups.at(-1)?.stage, 'done')
})
