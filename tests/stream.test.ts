import assert from 'node:assert/strict'
import test from 'node:test'
import { StreamDecoder, StreamInterrupted } from '../src/core/stream'
import { render, reply } from '../src/core/protocol'
import type { Model } from '../src/shared/types'

function reader(kind: Model['kind'] = 'chat') {
  const text: string[] = [],
    reports: any[] = []
  let n = 0
  const d = new StreamDecoder(
    kind,
    (s) => text.push(s),
    () => n++,
    (data) => reports.push(data),
  )
  function push(chunk: string) {
    for (const byte of Buffer.from(chunk)) d.feed(Uint8Array.of(byte))
  }
  function send(data: unknown) {
    push(kind === 'ollama' ? JSON.stringify(data) + '\n' : 'data: ' + JSON.stringify(data) + '\r\n\r\n')
  }
  function read() {
    return reply(kind, d.finish(), 10)
  }
  return { d, push, send, read, text, reports, ticks: () => n }
}
const choice = (delta: unknown, finish_reason: string | null = null) => ({
  choices: [{ index: 0, delta, finish_reason }],
})
const tool = (index: number, args: string, id?: string) => ({
  index,
  id,
  function: { name: id ? 'read' : undefined, arguments: args },
})

test('Chat SSE 逐字节断行，推理只报进度，先送正文，后收取独立用量帧', () => {
  const { d, send, push, text, read, reports, ticks } = reader()
  push('\uFEFF: keepalive\r\nevent: ping\r\ndata: {}\r\n\r\n')
  send(choice({ role: 'assistant', content: '' }))
  send({ choices: [] })
  assert.equal(ticks(), 0)
  send(choice({ reasoning_content: 'hidden' }))
  assert.equal(ticks(), 1)
  assert.deepEqual(text, [])
  push('data: {"choices":\ndata: [{"delta":{"content":"独立🌳"}}]}\n\n')
  assert.deepEqual(text, ['独立🌳'])
  send(choice({ content: '评议' }, 'stop'))
  assert.equal(d.done, false)
  const usage = {
    prompt_tokens: 18,
    completion_tokens: 12,
    completion_tokens_details: { reasoning_tokens: 7 },
  }
  send({ choices: [], usage })
  assert.equal(d.done, true)
  assert.equal(ticks(), 3)
  assert.deepEqual(reports, [{ usage }])
  assert.deepEqual(read(), { text: '独立🌳评议', calls: [], tin: 18, tout: 12, estimated: false })
  assert.ok(!JSON.stringify(d.finish()).includes('hidden'))
})
test('Chat SSE 可在完整结束理由后直接 EOF，也可用 DONE 结束无用量回复', () => {
  const a = reader()
  a.push('data: ' + JSON.stringify(choice({ content: '完整' }, 'stop')))
  assert.equal(a.read().text, '完整')
  const b = reader()
  b.send(choice({ content: '确认' }, 'stop'))
  b.push('data: [DONE]\n\n')
  assert.equal(b.d.done, true)
  assert.equal(b.read().estimated, true)
})
test('同轮工具分片交错到达，按编号还原，参数不作为可见正文', () => {
  const r = reader()
  r.send(choice({ tool_calls: [tool(1, '{"b":', 'second'), tool(0, '{"a":', 'first')] }))
  r.send(choice({ tool_calls: [tool(0, '0}'), tool(1, '1}')] }, 'tool_calls'))
  assert.deepEqual(r.text, [])
  assert.deepEqual(r.read().calls, [
    { id: 'first', name: 'read', args: '{"a":0}' },
    { id: 'second', name: 'read', args: '{"b":1}' },
  ])
})
test('断线、无效字节、损坏帧、重复编号或未闭合参数不能放行工具，失败前的用量仍可见', () => {
  const r = reader()
  r.send({ ...choice({ tool_calls: [tool(0, '{}', 'one')] }), usage: { prompt_tokens: 5 } })
  assert.deepEqual(r.reports, [{ usage: { prompt_tokens: 5 } }])
  assert.throws(() => r.d.finish(), StreamInterrupted)
  assert.throws(() => reader().d.feed(Uint8Array.of(255)), StreamInterrupted)
  assert.throws(() => reader().push('data: {bad}\n\n'), StreamInterrupted)
  for (const tools of [
    [tool(0, '{', 'a')],
    [tool(0, '{}', 'a'), tool(1, '{}', 'a')],
    [tool(0, '[]', 'a')],
    [tool(0, '{}')],
    [],
  ]) {
    const bad = reader()
    bad.send(choice({ tool_calls: tools }, 'tool_calls'))
    assert.throws(() => bad.d.finish(), StreamInterrupted)
  }
  const capped = reader()
  capped.send(choice({ tool_calls: [tool(0, '{', 'a')] }, 'length'))
  const last = capped.d.finish().choices[0]
  assert.equal(last.finish_reason, 'length')
  assert.equal(last.message.tool_calls, undefined)
})
test('拒绝、过滤及服务错误不会被归为可重试断流或泄露原文', () => {
  for (const attempt of [
    () => reader().send(choice({ refusal: 'hidden' })),
    () => reader().send(choice({}, 'content_filter')),
    () => reader('responses').send({ type: 'response.refusal.delta', delta: 'hidden' }),
    () => reader('anthropic').send({ type: 'error', error: { message: 'hidden' } }),
    () => reader('ollama').send({ error: 'hidden' }),
  ]) {
    assert.throws(
      attempt,
      (e: any) => e instanceof Error && !(e instanceof StreamInterrupted) && !e.message.includes('hidden'),
    )
  }
})
test('Responses SSE 合并增量和最终快照，忽略思考内容，重建标准与自定义工具', () => {
  const r = reader('responses')
  r.send({ type: 'response.reasoning_summary_text.delta', delta: 'hidden' })
  r.send({ type: 'response.output_text.delta', output_index: 0, delta: '测' })
  assert.deepEqual(r.text, ['测'])
  const fn = { type: 'function_call', call_id: 'one', name: 'read', arguments: '' }
  r.send({ type: 'response.output_item.added', output_index: 1, item: fn })
  r.send({ type: 'response.function_call_arguments.delta', output_index: 1, delta: '{"x":' })
  r.send({ type: 'response.function_call_arguments.done', output_index: 1, arguments: '{"x":1}' })
  const output = [
    { type: 'message', content: [{ type: 'output_text', text: '测试' }] },
    { ...fn, arguments: '{"x":1}' },
    { type: 'custom_tool_call', call_id: 'two', name: 'apply_patch', input: 'patch' },
  ]
  r.send({
    type: 'response.completed',
    response: { status: 'completed', output, usage: { input_tokens: 4, output_tokens: 5 } },
  })
  assert.equal(r.d.done, true)
  assert.deepEqual(r.text, ['测', '试'])
  assert.deepEqual(r.read(), {
    text: '测试',
    tin: 4,
    tout: 5,
    estimated: false,
    calls: [
      { id: 'one', name: 'read', args: '{"x":1}' },
      { id: 'two', name: 'apply_patch', args: '{"input":"patch"}' },
    ],
  })
  assert.ok(!JSON.stringify(r.d.finish()).includes('hidden'))
})
test('Responses 最终快照不得丢弃工具或更换已完成的调用', () => {
  for (const output of [[], [{ type: 'function_call', call_id: 'other', name: 'read', arguments: '{}' }]]) {
    const r = reader('responses')
    r.send({
      type: 'response.output_item.done',
      output_index: 0,
      item: { type: 'function_call', call_id: 'one', name: 'read', arguments: '{}' },
    })
    assert.throws(
      () => r.send({ type: 'response.completed', response: { status: 'completed', output } }),
      StreamInterrupted,
    )
  }
  const refused = reader('responses')
  assert.throws(
    () =>
      refused.send({ type: 'response.incomplete', response: { incomplete_details: { reason: 'safety' } } }),
    (e) => e instanceof Error && !(e instanceof StreamInterrupted),
  )
})
test('Anthropic 按内容块复原工具，保留首帧缓存与累计输出，缺少结束事件时中止', () => {
  const r = reader('anthropic')
  r.send({
    type: 'message_start',
    message: { usage: { input_tokens: 5, cache_read_input_tokens: 2, output_tokens: 1 } },
  })
  r.send({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } })
  r.send({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hidden' } })
  r.send({ type: 'content_block_stop', index: 0 })
  r.send({
    type: 'content_block_start',
    index: 1,
    content_block: { type: 'tool_use', id: 'abc', name: 'read', input: {} },
  })
  for (const partial_json of ['{"x":', '1}'])
    r.send({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json } })
  r.send({ type: 'content_block_stop', index: 1 })
  r.send({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } })
  assert.deepEqual(r.reports.at(-1), {
    usage: { input_tokens: 5, cache_read_input_tokens: 2, output_tokens: 7 },
  })
  assert.equal(r.d.done, false)
  r.send({ type: 'message_stop' })
  assert.deepEqual(r.text, [])
  assert.deepEqual(r.read(), {
    text: '',
    tin: 7,
    tout: 7,
    estimated: false,
    calls: [{ id: 'abc', name: 'read', args: '{"x":1}' }],
  })
  const bad = reader('anthropic')
  bad.send({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })
  assert.throws(() => bad.d.finish(), StreamInterrupted)
})
test('Ollama NDJSON 逐行发送可见正文，保留对象参数，最后一行可无换行', () => {
  const r = reader('ollama')
  r.send({ message: { thinking: 'hidden' }, done: false })
  r.send({ message: { content: '进度' }, done: false })
  r.send({
    message: { tool_calls: [{ function: { name: 'read', arguments: { path: 'test' } } }] },
    done: false,
  })
  r.push(JSON.stringify({ done: true, prompt_eval_count: 9, eval_count: 5 }))
  assert.deepEqual(r.text, ['进度'])
  const result = r.read()
  assert.equal(result.calls[0].args, '{"path":"test"}')
  assert.equal(result.text, '进度')
  assert.deepEqual(r.reports, [{ prompt_eval_count: 9, eval_count: 5 }])
})
test('内置三种网关协议流式输出可重新解码，文本与调用不重复', () => {
  for (const kind of ['chat', 'responses', 'anthropic'] as const) {
    const r = reader(kind)
    const original = {
      text: '已核对',
      calls: [{ id: 'call1', name: 'read', args: '{"a":1}' }],
      tin: 11,
      tout: 9,
      estimated: false,
    }
    r.d.feed(Buffer.from(render(kind, original, 'stub', [], true)))
    assert.deepEqual(r.read(), original)
    assert.deepEqual(r.text, ['已核对'])
  }
})

test('Chat 异常终帧不能把同帧正文分发或算作完成，整包回复同样拦截', () => {
  for (const reason of ['insufficient_system_resource', 'error', 'content_filter']) {
    const r = reader()
    assert.throws(() => r.send(choice({ content: '不应发送' }, reason)))
    assert.deepEqual(r.text, [])
    assert.throws(() =>
      reply('chat', { choices: [{ finish_reason: reason, message: { content: '不应接收' } }] }, 5),
    )
  }
})
test('Chat 整包工具调用缺少编号或参数不补写默认值', () => {
  for (const call of [
    { id: 'id', function: { name: 'write' } },
    { function: { name: 'write', arguments: '{}' } },
  ]) {
    assert.throws(
      () => reply('chat', { choices: [{ message: { tool_calls: [call] }, finish_reason: 'tool_calls' }] }, 1),
      /未返回完整工具/,
    )
  }
})

test('Chat 用量尾帧可重复空选项及相同结束原因，不得追加内容或更改状态', () => {
  const usage = { prompt_tokens: 12, completion_tokens: 4 }
  for (const flag of [null, 'stop']) {
    const r = reader()
    r.send(choice({ content: '完整' }, 'stop'))
    r.send({ ...choice({ content: '' }, flag), usage })
    assert.deepEqual(r.text, ['完整'])
    assert.equal(r.read().tout, 4)
  }
  for (const invalid of [
    choice({ content: '额外' }),
    choice({}, 'length'),
    choice({ tool_calls: [tool(0, '{}', 'x')] }),
  ]) {
    const r = reader()
    r.send(choice({ content: '完整' }, 'stop'))
    assert.throws(() => r.send({ ...invalid, usage }), StreamInterrupted)
    assert.deepEqual(r.text, ['完整'])
  }
  const r = reader()
  r.send(choice({ tool_calls: [tool(0, '{}', 'read1')] }, 'tool_calls'))
  r.send({ ...choice({}, 'tool_calls'), usage })
  assert.equal(r.read().calls.length, 1)
})
