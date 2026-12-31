import test from 'node:test'
import assert from 'node:assert/strict'
import { steps } from '../src/core/flow'
import { focusRequest } from '../src/core/focus'
import { checkedNodes, planPolicy, requestPlan, specifiedCount } from '../src/core/planning'
import { response } from '../src/core/discussion'
import type { Room } from '../src/shared/types'

const task = {
  goal: '服务端和调用方分别实现并交付。',
  constraints: ['两项工作各自先规划两个节点，首节点只梳理需求和依赖并报备，不写文件。第二节点完成交付。'],
}
const thread = { scope: '实现并提交接口', nodes: [] }
test('识别明确的单线程数量，不把文件数、可选建议或有冲突的要求当作节点数', () => {
  const count = (goal: string) => specifiedCount({ goal, constraints: [] }, '实现文档')
  assert.equal(specifiedCount(task, thread.scope), 2)
  assert.equal(count('请拆成３个执行节点'), 3)
  assert.equal(count('split into exactly 4 steps'), 4)
  assert.equal(count('请规划十二个节点'), 12)
  for (const goal of [
    '测试两个文件，至少规划3个节点',
    '请规划2个节点，改为规划3个节点',
    '建议分为2个节点',
    '图中有两个节点',
    '请规划一到三个节点',
    '计划分成2-3个节点',
    '不要分为两个节点',
  ])
    assert.equal(count(goal), undefined, goal)
})
test('报备节点禁用文件工具，末节点可以实际交付，重复步骤合并但保留同名不同产物', async () => {
  const policy = planPolicy(task, thread)
  const result = await requestPlan(policy, async () => ({
    nodes: ['分析依赖', '分析依赖', { name: '交付接口', desc: '提交代码' }],
  }))
  assert.equal(result.nodes?.length, 2)
  assert.ok(result.nodes?.[0].briefOnly)
  assert.equal(result.nodes?.[1].briefOnly, undefined)
  assert.match(result.reason, /合并/)
  const req = { tools: [{ type: 'function', function: { name: 'write' } }] }
  assert.equal(focusRequest('chat', req, 'brief').tools, undefined)
  assert.equal(focusRequest('chat', req, 'execute').tools.length, 1)
  assert.equal(
    checkedNodes(
      [
        { name: '生成', desc: 'a' },
        { name: '生成', desc: 'b' },
      ],
      policy,
    ).length,
    2,
  )
})
test('初次规划不能预排未获授权的返工，超限只要求修正一次', async () => {
  const policy = planPolicy(task, thread)
  const previous = ['需求', '拟定计划', '开会', '会后改计划', '交付', '按返工依据修复']
  let n = 0
  const result = await requestPlan(policy, async (feedback) => {
    if (!n++) return { nodes: previous }
    assert.match(feedback!, /返工|修复/)
    return { nodes: ['梳理', '实现'] }
  })
  assert.equal(n, 2)
  assert.equal(result.nodes?.length, 2)
  let calls = 0
  await assert.rejects(
    requestPlan(policy, async () => {
      calls++
      return { nodes: ['准备', '交付', '再部署'] }
    }),
    /原线程保留/,
  )
  assert.equal(calls, 2)
  assert.equal(checkedNodes(['修复错误'], planPolicy(task, { ...thread, reason: '正式退回' })).length, 1)
})
test('会后按已完成数量核定余量，没变化时保留原计划，新的实际返工不受首交节点数约束', async () => {
  const nodes = steps(['梳理', '初稿'])
  nodes[0].state = 'done'
  const policy = planPolicy(task, { ...thread, nodes }, true)
  assert.equal(policy.exact, 1)
  assert.equal(policy.firstBrief, false)
  assert.throws(() => checkedNodes(['记录决议', '交付接口'], policy))
  const res = await requestPlan(
    policy,
    async () => ({ reason: '已确认字段', remaining: ['按字段交付接口'] }),
    true,
  )
  assert.equal(res.nodes?.length, 1)
  assert.deepEqual(await requestPlan(policy, async () => ({ reason: '原计划相符' }), true), {
    reason: '原计划相符',
  })
  assert.equal(nodes[0].state, 'done')
  assert.equal(planPolicy(task, { ...thread, nodes, reason: '修复缺陷' }, true).exact, undefined)
})
test('拒绝引用自己、伪造引用、机械照抄或无明确投票的表态', () => {
  const room = {
    members: ['a', 'b'],
    messages: [
      { from: 'a', id: '1', text: '必须验证单个字段' },
      { from: 'b', id: '2', text: '客户端用旧名称读取' },
    ],
    proposal: '字段统一',
  } as Room
  const answer = {
    quote: '客户端用旧名称读取',
    response: '客户端必须同步改名，否则旧订单缺少运费',
    check: '比对两种订单返回字段',
    vote: 'yes',
  }
  assert.equal(response(room, 'a', answer).peer, '2')
  for (const patch of [
    { quote: '必须验证单个字段' },
    { quote: '不存在的说法' },
    { response: '完全同意你的方案' },
    { response: answer.quote },
    { vote: undefined },
  ]) {
    assert.throws(() => response(room, 'a', { ...answer, ...patch }))
  }
})
