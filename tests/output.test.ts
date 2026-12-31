import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveReview, reviewFormat } from '../src/core/output'
import { mergeReadCalls } from '../src/core/focus'

const labels = ['返回单一运费字段', '门槛含等号']
const first = { index: 1, state: 'pass', detail: '对象仅含 freight' }
const second = { index: 2, state: 'pass', detail: '9900 分的运费为 0' }
test('验收编号按发送时的标准还原，逐条保留证据和失败归属', () => {
  const pass = resolveReview({ outcome: 'pass', checks: [second, first] }, labels)
  assert.equal(pass.outcome, 'pass')
  assert.deepEqual(pass.checks, [
    { label: labels[1], state: 'pass', detail: second.detail },
    { label: labels[0], state: 'pass', detail: first.detail },
  ])
  assert.equal(pass.evidence, second.detail + '\n' + first.detail)
  const fail = {
    outcome: 'fail',
    findings: [{ thread: 'service', kind: 'defect', text: '未包含等号', evidence: '9900 分返回 600' }],
    checks: [first, { ...second, state: 'fail', detail: '条件为 > 9900' }],
  }
  const result = resolveReview(fail, labels)
  assert.equal(result.outcome, 'fail')
  assert.deepEqual(result.findings, fail.findings)
  assert.equal(result.checks[1].state, 'fail')
  assert.equal(result.checks[1].label, labels[1])
})
test('缺项、重号、越界、错配、非整数、缺失证据均不能通过编号验收', () => {
  for (const checks of [
    [first],
    [first, first],
    [first, second, second],
    [first, { ...second, index: 0 }],
    [first, { ...second, index: 3 }],
    [first, { ...second, index: '2' }],
    [first, { ...second, label: labels[0] }],
    [first, { ...second, detail: '  ' }],
    [first, null],
    [first, { label: labels[1], detail: '文字', state: 'pass' }],
  ]) {
    assert.equal(resolveReview({ outcome: 'pass', checks, evidence: '通过' }, labels).outcome, 'unknown')
  }
})
test('未启用编号的验收仍可按原文协议提交', () => {
  const legacy = { outcome: 'pass', checks: [{ label: labels[0], state: 'pass' }], evidence: '逐条核对' }
  assert.equal(resolveReview(legacy, labels), legacy)
  assert.match(reviewFormat(false), /"label"/)
  assert.match(reviewFormat(true), /"index"/)
})
test('读取合并排除自定义工具、非文件参数、重复 ID、无效参数和跨批请求', () => {
  const call = { id: 'a', name: 'Read', args: '{"file_path":"a.txt"}' }
  const pair = [call, { ...call, id: 'b' }]
  const tool = { name: 'Read', description: '', schema: {} }
  const read = [tool]
  assert.deepEqual(mergeReadCalls(pair, read), [call])
  assert.equal(mergeReadCalls(pair, [{ ...tool, custom: true }]), pair)
  assert.equal(mergeReadCalls(pair, []), pair)
  for (const args of ['{}', '{"file_path":42}', '{', '{"file_path":""}']) {
    const invalid = pair.map((c) => ({ ...c, args }))
    assert.equal(mergeReadCalls(invalid, read), invalid)
  }
  const repeat = [call, call]
  assert.equal(mergeReadCalls(repeat, read), repeat)
  for (const c of pair) assert.deepEqual(mergeReadCalls([c], read), [c])
})
