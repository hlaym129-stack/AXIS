import test from 'node:test'
import assert from 'node:assert/strict'
import { focusContext, focusRequest } from '../src/core/focus'
import { Gateway, type Route } from '../src/core/gateway'
import type { Models } from '../src/core/models'
import { prefs } from '../src/core/flow'
import { defaultPrefs } from '../src/shared/types'
test('任务输入去重但保留约束、已确认的决议、私有回执与同事身份', () => {
  const rule = { id: 'r', kind: 'rule', body: '只改本方文件', scope: '工作' }
  const decision = { id: 'd', kind: 'decision', body: '返回值使用整数分', scope: '接口' }
  const step = {
    id: 's',
    name: '实现函数',
    desc: '交付单文件',
    state: 'active',
    criteria: '恰好达到门槛即免邮',
  }
  const input = {
    人类目标: '统一接口',
    约束: [rule.body],
    有效项目约束: [rule, decision],
    任务节点: [step],
    本次节点: step,
    返工依据: '缺少源码',
    消息: {
      yourId: 'me',
      threads: [
        { agent: 'me', nodes: [step] },
        { agent: 'p', nodes: [step] },
      ],
      roster: [{ id: 'p', role: 'worker' }],
      rooms: [],
      marked: [{ room: 'a', message: { from: 'p', text: '手动标记的要点' } }],
      pinned: [rule, decision, { id: 't', body: '仅本人接收', receipt: true }],
      notes: [rule],
      requests: [{ respond: '按新约定继续' }],
      important: [{ title: '必读' }],
      recent: [{ type: 'operation', title: '工具执行'.repeat(500) }],
    },
  }
  const d = focusContext(input),
    text = JSON.stringify(d)
  for (const part of [
    rule.body,
    decision.body,
    step.criteria,
    '仅本人接收',
    '缺少源码',
    '手动标记的要点',
    '按新约定继续',
    '必读',
  ])
    assert.equal(text.split(part).length, 2, part)
  assert.equal(d.消息.roster[0].id, 'p')
  assert.equal(d.消息.pinned[0].receipt, true)
  assert.ok(text.length < JSON.stringify(input).length / 2)
  assert.deepEqual(input.任务节点, [step])
})
test('会议投票只发一次提案并保留原作者、版本与其他发言', () => {
  const proposal = '一个字段',
    message = { text: '方案 V2 · ' + proposal, from: 'p' }
  const d = focusContext({
    会议: { proposal, v: 2, votes: { p: 'yes' }, messages: [message, { from: 'q', text: '需要考虑边界' }] },
  })
  assert.equal(d.会议.proposer, 'p')
  assert.equal(d.会议.v, 2)
  assert.equal(d.会议.votes.p, 'yes')
  assert.equal(d.会议.messages[0].text, '需要考虑边界')
  assert.equal(JSON.stringify(d).split(proposal).length, 2)
})
test('会后执行只引用有效决议，折叠历次表态，保留人工标注和未决事项', () => {
  const final = { id: 'd', kind: 'decision', status: 'valid', source: 'r', body: '字段 · 统一按分计算' }
  const event = { room: 'r', type: 'meeting', actor: 'a', title: '方案表态 · 字段' }
  const feed = {
    rooms: [
      { id: 'r', state: 'closed', version: 2, participating: true },
      { id: 'other', state: 'dispute' },
    ],
    pinned: [final],
    marked: [
      { room: 'r', message: { from: 'a', proposalVersion: 1, text: '方案 V1 · 按元计算' } },
      { room: 'r', message: { from: 'b', proposalVersion: 2, text: '方案 V2 · 统一按分计算' } },
      { room: 'r', message: { from: 'b', text: '方案 V1 · 旧订单另行处理' } },
      { room: 'r', message: { from: 'human', text: '测试后再发布' } },
      { room: 'other', message: { from: 'b', proposalVersion: 1, text: '方案 V1 · 汇率待定' } },
    ],
    important: [
      { ...event, seq: 14, actor: 'human', title: '补充决策' },
      { ...event, seq: 13 },
      { ...event, seq: 12, type: 'request', title: '待答复' },
    ],
    recent: [
      { ...event, seq: 11 },
      { ...event, seq: 10, room: 'other' },
    ],
    notes: [],
    threads: [],
  }
  const input = { 有效项目约束: [final], 消息: feed }
  const original = structuredClone(input)
  const d = focusContext(input)
  const text = JSON.stringify(d)
  assert.deepEqual(input, original)
  assert.equal(text.split('统一按分计算').length, 2)
  assert.ok(!text.includes('按元计算'))
  assert.deepEqual(
    d.消息.marked.map((x: any) => x.text),
    ['方案 V1 · 旧订单另行处理', '测试后再发布', '方案 V1 · 汇率待定'],
  )
  assert.deepEqual(d.消息.rooms[0], { ...feed.rooms[0], decision: 'd', events: [13, 11] })
  assert.deepEqual(
    d.消息.important.map((x: any) => x.seq),
    [14, 12],
  )
  assert.equal(d.消息.recent[0].seq, 10)
  for (const pinned of [[], [{ ...final, status: 'obsolete' }], [{ ...final, to: 'a' }]]) {
    const fallback = focusContext({ 消息: { ...feed, pinned } }).消息
    assert.equal(fallback.marked.length, feed.marked.length)
    assert.equal(fallback.important.length, feed.important.length)
    assert.equal(fallback.recent.length, feed.recent.length)
  }
})
test('纯讨论和完整文本验收不带工具，实际执行保留调用、参数及结果', () => {
  const request = {
    model: 'agent',
    messages: [
      { role: 'user', content: '核对' },
      { role: 'tool', content: '不可省略', tool_call_id: 'r' },
    ],
    tools: [
      {
        type: 'function',
        function: {
          name: 'Read',
          description: '长说明'.repeat(500),
          parameters: { type: 'object', required: ['file'] },
        },
      },
      { type: 'function', function: { name: 'Write' } },
      { type: 'function', function: { name: 'webfetch' } },
    ],
    tool_choice: 'auto',
    parallel_tool_calls: true,
  }
  for (const phase of ['plan', 'review', 'adjust', 'discuss']) {
    const d = focusRequest('chat', request, phase)
    assert.equal(d.tools, undefined)
    assert.equal(d.tool_choice, undefined)
    assert.equal(d.parallel_tool_calls, undefined)
    assert.deepEqual(d.messages, request.messages)
  }
  const w = focusRequest('chat', request, 'execute'),
    r = focusRequest('chat', request, 'read')
  assert.equal(w.tools.length, 2)
  assert.equal(r.tools.length, 1)
  assert.equal(request.tools.length, 3)
  assert.deepEqual(w.tools[0].function.parameters, request.tools[0].function.parameters)
  assert.ok(w.tools[0].function.description.length < 180)
  assert.equal(focusRequest('chat', request), request)
})
test('旧项目可切换精简模式，关闭设置保留到重启', () => {
  const prev = { ...defaultPrefs }
  Reflect.deleteProperty(prev, 'compactContext')
  assert.equal(prefs({}, prev).compactContext, true)
  assert.equal(prefs({}, prefs({ compactContext: false }, prev)).compactContext, false)
})

const createRequest = {
  messages: [{ role: 'user', content: '创建文件' }],
  tools: ['read', 'list', 'glob', 'grep', 'write', 'edit', 'apply_patch', 'exec_command'].map((name) => ({
    type: 'function',
    function: {
      name,
      description: 'long '.repeat(110),
      parameters: { type: 'object', properties: { filePath: { type: 'string' } } },
    },
  })),
  tool_choice: 'auto',
  parallel_tool_calls: true,
}
const toolNames = (body: typeof createRequest) => body.tools.map((t) => t.function.name)

test('空副本首轮只省略文件查询，保留写入、命令、参数和工具约束', () => {
  const original = structuredClone(createRequest)
  for (const tool_choice of [undefined, 'auto', { type: 'function', function: { name: 'write' } }]) {
    const body = { ...createRequest, tool_choice }
    const out = focusRequest('chat', body, 'execute', true)
    assert.deepEqual(toolNames(out), ['write', 'edit', 'apply_patch', 'exec_command'])
    assert.deepEqual(out.tools[0].function.parameters, body.tools[4].function.parameters)
    assert.doesNotMatch(out.tools[0].function.description, /read existing/i)
    assert.deepEqual(out.messages, body.messages)
    assert.deepEqual(out.tool_choice, tool_choice)
    assert.equal(out.parallel_tool_calls, true)
  }
  for (const change of [
    { tool_choice: { type: 'function', function: { name: 'read' } } },
    { tool_choice: { type: 'allowed_tools', tools: [{ name: 'read' }] } },
    { tool_choice: 'required' },
    { tool_choice: 'none' },
    { function_call: { name: 'read' } },
    { tools: createRequest.tools.filter((t) => t.function.name !== 'write') },
    ...[
      { role: 'assistant', tool_calls: [{ id: 'write1' }] },
      { role: 'tool', tool_call_id: 'write1', content: 'written' },
      { role: 'assistant', function_call: { name: 'write' } },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'write1' }] },
    ].map((turn) => ({ messages: [...createRequest.messages, turn] })),
  ]) {
    const request = { ...createRequest, ...change }
    assert.deepEqual(focusRequest('chat', request, 'execute', true), focusRequest('chat', request, 'execute'))
  }
  for (const kind of ['responses', 'anthropic'] as const)
    assert.deepEqual(
      focusRequest(kind, createRequest, 'execute', true),
      focusRequest(kind, createRequest, 'execute'),
    )
  assert.deepEqual(
    focusRequest('chat', createRequest, 'read', true),
    focusRequest('chat', createRequest, 'read'),
  )
  assert.deepEqual(createRequest, original)
})

test('OpenCode 网关仅在空副本的第一个请求收窄工具，后续核对与未授权优化的任务不变', async () => {
  const run = async (options: Partial<Route>, constrained = false) => {
    const sent: any[] = []
    const models = {
      async request(q: Parameters<Models['request']>[0]) {
        sent.push(q.prepare(q.model, q.cap, false).body)
        return { text: 'ok', calls: [], tin: 1, tout: 1, estimated: false }
      },
    } as unknown as Models
    const route: Route = {
      pid: 'test',
      actor: 'worker',
      group: 'g',
      model: { kind: 'chat', model: 'local' } as Route['model'],
      client: 'opencode',
      files: false,
      role: 'worker',
      skill: 'coding',
      phase: 'execute',
      compact: true,
      emptyOpenCodeCopy: () => true,
      ...options,
    }
    const gateway = new Gateway(models, route, new AbortController().signal)
    try {
      const { url, token } = await gateway.open()
      for (const body of [
        constrained ? { ...createRequest, tool_choice: 'required' } : createRequest,
        createRequest,
      ]) {
        const response = await fetch(url + '/v1/chat/completions', {
          method: 'POST',
          headers: { authorization: 'Bearer ' + token },
          body: JSON.stringify(body),
        })
        await response.text()
        assert.equal(response.status, 200, gateway.error)
      }
      return sent.map((body) => toolNames(body).includes('read'))
    } finally {
      await gateway.close()
    }
  }
  assert.deepEqual(await run({}), [false, true])
  assert.deepEqual(await run({}, true), [true, true])
  for (const options of [
    { files: true },
    { compact: false },
    { emptyOpenCodeCopy: undefined },
    { emptyOpenCodeCopy: () => false },
    { phase: 'read' as const },
  ])
    assert.deepEqual(await run(options), [true, true])
})
