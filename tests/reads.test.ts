import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hub } from '../src/core/hub'
import { SnapshotReads } from '../src/core/reads'

test('内置读取严格校验每个路径，拒绝不完整或越界请求', () => {
  for (const compact of [true, false]) {
    const reads = new SnapshotReads(compact)
    for (const bad of [null, {}, 'a.ts', [], [false], [''], ['../a'], ['/a'], ['.env'], ['a', 'b/../c']])
      assert.throws(() => reads.next(bad, {}), /read/)
    assert.throws(() => reads.next([...Array(12).fill('safe'), 'secrets.json'], {}), /read/)
  }
})

test('先去重再分页，保留顺序、大小写与已经可见的关联文件', () => {
  const reads = new SnapshotReads(true)
  const names = ['A', 'a', 'src/配置 文件.ts', ...Array.from({ length: 11 }, (_, i) => 'part-' + i)]
  const request = Object.freeze(['A', 'a', ...names])
  assert.deepEqual(reads.next(request, { A: '已有定义' }), names.slice(0, 12))
  assert.match(reads.feedback!, /12/)
  assert.deepEqual(reads.next(names.slice(12), { A: '已有定义' }), names.slice(12))
  assert.equal(reads.feedback, undefined)
  assert.deepEqual(reads.next(['A', 'a'], { 'part-10': '最后一页' }), ['A', 'a'])
  assert.equal(reads.feedback, undefined)
})

test('请求已发送的内容时可补救一次，调换顺序或重复路径不能绕开停滞保护', () => {
  const reads = new SnapshotReads(true)
  const visible = { a: '', b: '正文', c: '摘要' }
  assert.deepEqual(reads.next(['a', 'b', 'c'], visible), ['a', 'b', 'c'])
  assert.match(reads.feedback!, /可见内容/)
  assert.throws(() => reads.next(['c', 'b', 'b', 'a'], visible), /没有新增内容/)
})

test('前面文件耗尽容量后，允许把被截断或挤出本轮的文件单独翻到下一页', () => {
  for (const file of ['b', 'c']) {
    const reads = new SnapshotReads(true)
    const page = ['a', 'b', 'c']
    const visible = { a: 'a'.repeat(20000), b: 'b'.repeat(17999) + '…' }
    reads.next(page, {})
    reads.next(page, visible)
    assert.ok(reads.feedback)
    assert.deepEqual(reads.next([file], visible), [file])
    assert.equal(reads.feedback, undefined)
  }
})

test('新提供的文件若被立即重复请求，先提示，再停下，不把请求当成成果', () => {
  const reads = new SnapshotReads(true)
  assert.deepEqual(reads.next(['a'], {}), ['a'])
  assert.equal(reads.feedback, undefined)
  reads.next(['a'], { a: '内容' })
  assert.match(reads.feedback!, /可见内容/)
  assert.throws(() => reads.next(['a'], { a: '内容', unrelated: '无关更新' }), /没有新增内容/)
})

test('缺失文件不能无限重试，首次请求不读取原型链属性', () => {
  const reads = new SnapshotReads(true)
  reads.next(['constructor', 'toString'], {})
  assert.equal(reads.feedback, undefined)
  reads.next(['constructor', 'toString'], {})
  assert.match(reads.feedback!, /缺失/)
  assert.throws(() => reads.next(['constructor'], {}), /没有新增内容/)
})

test('翻页、可见内容变化及迟到的文件解除停滞，状态只在本次任务内有效', () => {
  const reads = new SnapshotReads(true)
  reads.next(['a'], { a: '旧内容' })
  reads.next(['a'], { a: '新内容' })
  assert.equal(reads.feedback, undefined)
  reads.next(['a'], { a: '新内容' })
  assert.ok(reads.feedback)
  reads.next(['b'], { a: '新内容' })
  assert.equal(reads.feedback, undefined)
  reads.next(['b'], { a: '新内容' })
  assert.ok(reads.feedback)
  reads.next(['b'], { b: '现在可见' })
  assert.equal(reads.feedback, undefined)
  const other = new SnapshotReads(true)
  other.next(['b'], {})
  assert.equal(other.feedback, undefined)
})

test('关闭精简后保留原始前 12 项，重复读取交由原有轮数上限处理', () => {
  const reads = new SnapshotReads(false)
  const files = [...Array(12).fill('a'), 'b']
  for (let i = 0; i < 4; i++) assert.deepEqual(reads.next(files, { a: '正文' }), files.slice(0, 12))
  assert.equal(reads.feedback, undefined)
})

test('执行者依据提示完成节点，验收者独立重试后仍停滞则暂停且不产生验收结论', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'axis-reads-'))
  const h = new Hub(root)
  t.after(async () => {
    await h.close()
    rmSync(root, { recursive: true, force: true })
  })
  const pid = await h.create({ name: '文档核对', prefs: { watch: false, fileContext: true } })
  h.files.record(pid, [{ file: 'README.md', data: Buffer.from('文档正文') }], 'human')
  h.models.save({ model: 'fixture', grade: 'A', allowFiles: true, url: 'http://127.0.0.1:9000' })
  const d = h.f.saveDraft(pid, { title: '核对', standards: ['说明完整'], units: [{ title: '检查' }] })
  const reply = (out: unknown) => ({
    text: JSON.stringify(out),
    usage: { tin: 0, tout: 0, estimated: false, cost: 0 },
  })
  const attempts: string[] = []
  h.models.ask = async (_, _m, _actor, role, purpose, _sys, input) => {
    if (purpose === '制定节点计划') return reply({ nodes: ['核对说明'] })
    assert.equal(input.可见内容['README.md'], '文档正文')
    attempts.push(role + (input.读取提示 ? ' · 提示' : ''))
    if (role === 'worker' && input.读取提示) return reply({ result: '已按说明核对' })
    return reply({ read: ['README.md', 'README.md'] })
  }
  h.engine.start(pid, d.id, 'auto')
  await Promise.all(h.engine.jobs.values())
  const p = h.s.head(pid)
  assert.deepEqual(attempts, ['worker', 'worker · 提示', 'review', 'review · 提示'])
  assert.ok(p.paused)
  assert.match(p.chat.at(-1)!.text, /没有新增内容/)
  assert.equal(p.threads[0].nodes[0].state, 'done')
  assert.equal(p.audits.length, 0)
})
