import assert from 'node:assert/strict'
import test from 'node:test'
import { Events } from '../src/core/clients'

function stream(client: 'codex' | 'claude' | 'opencode') {
  const reports: string[] = []
  const events = new Events(client, (text) => reports.push(text))
  const send = (e: unknown) => events.accept(JSON.stringify(e))
  return { events, reports, send }
}

test('Codex 的同一工具开始、完成和重播只计一次，原事件和写入状态照常报告', () => {
  const { events, reports, send } = stream('codex')
  const command = { id: 'item_1', type: 'command_execution', command: 'sensitive' }
  const patch = { id: 'item_2', type: 'file_change', changes: ['sensitive'] }
  send({ type: 'item.started', item: command })
  send({ type: 'item.started', item: patch })
  send({ type: 'item.completed', item: command })
  send({ type: 'item.completed', item: command })
  send({ type: 'item.completed', item: { ...patch, status: 'failed' } })
  send({ type: 'item.completed', item: { type: 'reasoning', text: 'sensitive' } })
  send({ type: 'item.completed', item: { type: 'web_search', id: 'item_3' } })
  assert.equal(events.toolCalls, 3)
  assert.equal(events.writeFailed, true)
  assert.equal(reports.length, 6)
  assert.doesNotMatch(JSON.stringify({ events, reports }), /sensitive|item_1/)
})

test('Codex 无编号的并发事件按工具类型配对，多个进程独立计数', () => {
  for (let i = 0; i < 2; i++) {
    const { events, send } = stream('codex')
    const item = { type: 'command_execution' }
    send({ type: 'item.started', item })
    send({ type: 'item.started', item })
    send({ type: 'item.completed', item: { type: 'file_change' } })
    send({ type: 'item.completed', item })
    send({ type: 'item.completed', item })
    send({ type: 'item.started', item: { ...item, id: 'item_1' } })
    assert.equal(events.toolCalls, 4)
  }
})

test('Claude Code 只按工具请求计数，返回、失败和重复块仍有原事件', () => {
  const { events, reports, send } = stream('claude')
  const read = { type: 'tool_use', id: 'r', name: 'Read', input: { path: 'sensitive' } }
  send({ type: 'assistant', message: { content: [read, { ...read, id: 'q' }, read] } })
  const result = { type: 'tool_result', tool_use_id: 'r', content: 'sensitive' }
  send({ type: 'user', message: { content: [result, { ...result, tool_use_id: 'q', is_error: true }] } })
  send({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write' }] } })
  assert.equal(events.toolCalls, 3)
  assert.equal(reports.length, 6)
  assert.ok(reports.includes('工具返回失败'))
  assert.doesNotMatch(JSON.stringify({ events, reports }), /sensitive/)
})

test('OpenCode 按调用编号识别状态更新，无调用编号时使用部件编号', () => {
  const { events, reports, send } = stream('opencode')
  const part = { tool: 'write', callID: 'a', id: 'p1', state: { status: 'running', input: 'sensitive' } }
  send({ type: 'tool_use', part })
  send({ type: 'tool_use', part: { ...part, id: 'p2', state: { status: 'error' } } })
  assert.equal(events.writeFailed, true)
  assert.equal(events.toolCalls, 1)
  send({ type: 'step_start' })
  send({ type: 'tool_use', part: { tool: 'read', id: 'p3' } })
  send({ type: 'tool_use', part: { tool: 'read', id: 'p3' } })
  send({ type: 'tool_use', part: { tool: 'read' } })
  send({ type: 'tool_use' })
  assert.equal(events.toolCalls, 3)
  assert.equal(reports.length, 5)
  assert.doesNotMatch(JSON.stringify({ events, reports }), /sensitive/)
})

test('长事件流中继续累计新调用并去重最近的事件', () => {
  const { events, send } = stream('codex')
  for (let id = 0; id < 5000; id++) {
    const item = { type: 'mcp_tool_call', id }
    send({ type: 'item.started', item })
    send({ type: 'item.completed', item })
  }
  assert.equal(events.toolCalls, 5000)
})
