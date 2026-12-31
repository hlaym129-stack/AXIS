import test from 'node:test'
import assert from 'node:assert/strict'
import type { Model } from '../src/shared/types'
import { reply as decodeReply, type Reply, type Dialogue } from '../src/core/protocol'
import { LiveReply } from '../src/core/live'
import { StreamDecoder } from '../src/core/stream'

const tools: Dialogue['tools'] = [
  { name: 'lookup', description: '', schema: {} },
  { name: 'apply_patch', description: '', schema: {}, custom: true },
]
const call = { id: 'a', name: 'lookup', args: '{"key":"line\\n2"}' }
const patch = { id: 'b', name: 'apply_patch', args: '{"input":"update\\nfile"}' }
const reply: Reply = { text: '第一段\n第二段🙂', calls: [call, patch], tin: 12, tout: 7, estimated: false }

function setup(kind: Model['kind']) {
  const frames: string[] = []
  const live = new LiveReply(kind, 'fixture', tools, (frame) => frames.push(frame))
  const events = () =>
    frames.map((frame) => {
      if (kind === 'ollama') {
        assert.match(frame, /^[^\n]+\n$/)
        return JSON.parse(frame)
      }
      assert.match(frame, /^(?:event: [^\n]+\n)?data: [^\n]+\n\n$/)
      const data = frame.slice(frame.indexOf('data: ') + 6).trim()
      return data === '[DONE]' ? data : JSON.parse(data)
    })
  const deltas = () =>
    events()
      .map((e) => {
        if (kind === 'chat') return e.choices?.[0].delta.content
        if (kind === 'anthropic') return e.delta?.text
        if (kind === 'responses') return e.type === 'response.output_text.delta' ? e.delta : undefined
        return e.message?.content
      })
      .filter(Boolean)
  return { live, frames, events, deltas }
}

const success = /response\.completed|message_stop|\[DONE\]|"done":true/
for (const kind of ['chat', 'anthropic', 'responses', 'ollama'] as const) {
  test(kind + ' 随到随发，结尾只补缺少的正文并给出完整工具及用量', () => {
    const { live, frames, events, deltas } = setup(kind)
    live.push('')
    assert.equal(frames.length, 0)
    live.push('第一段')
    assert.deepEqual(deltas(), ['第一段'])
    live.push('\n第二段')
    assert.deepEqual(deltas(), ['第一段', '\n第二段'])
    assert.doesNotMatch(frames.join(''), success)
    assert.doesNotMatch(frames.join(''), /lookup|apply_patch/)
    live.finish(reply)
    assert.deepEqual(deltas(), ['第一段', '\n第二段', '🙂'])
    const seen: string[] = []
    const decoder = new StreamDecoder(
      kind,
      (chunk) => seen.push(chunk),
      () => {},
      () => {},
    )
    for (const frame of frames) decoder.feed(Buffer.from(frame))
    assert.deepEqual(decodeReply(kind, decoder.finish(), 0), reply)
    assert.deepEqual(seen, deltas())
    const all = events()
    const end = all.at(-1)
    if (kind === 'responses') {
      assert.deepEqual(
        all.map((x) => x.sequence_number),
        all.map((_, i) => i),
      )
      assert.equal(all[0].type, 'response.created')
      assert.equal(end.type, 'response.completed')
      assert.equal(end.response.id, all[0].response.id)
      const items = all.filter((x) => x.type === 'response.output_item.done')
      assert.deepEqual(
        items.map((x) => x.output_index),
        [0, 1, 2],
      )
      assert.deepEqual(
        items.map((x) => x.item),
        end.response.output,
      )
      assert.equal(items[0].item.id, all[1].item.id)
      assert.equal(items[0].item.content[0].text, reply.text)
      assert.equal(items[1].item.arguments, call.args)
      assert.equal(items[1].item.call_id, 'a')
      assert.equal(items[2].item.type, 'custom_tool_call')
      assert.equal(items[2].item.input, 'update\nfile')
      assert.deepEqual(end.response.usage, { input_tokens: 12, output_tokens: 7, total_tokens: 19 })
    } else if (kind === 'anthropic') {
      assert.equal(all[0].type, 'message_start')
      assert.equal(end.type, 'message_stop')
      assert.deepEqual(
        all.filter((x) => x.type === 'content_block_stop').map((x) => x.index),
        [0, 1, 2],
      )
      assert.deepEqual(
        all.filter((x) => x.delta?.partial_json).map((x) => x.delta.partial_json),
        [call.args, patch.args],
      )
      assert.deepEqual(all.at(-2).usage, { input_tokens: 12, output_tokens: 7 })
      assert.equal(all.at(-2).delta.stop_reason, 'tool_use')
    } else if (kind === 'chat') {
      assert.equal(end, '[DONE]')
      assert.ok(all.slice(0, -1).every((x) => x.id === all[0].id))
      assert.deepEqual(
        all.at(-3).choices[0].delta.tool_calls.map((x: any) => x.id),
        ['a', 'b'],
      )
      assert.equal(all.at(-2).choices[0].finish_reason, 'tool_calls')
      assert.deepEqual(all.at(-2).usage, { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19 })
    } else {
      assert.ok(all.slice(0, -1).every((x) => x.done === false))
      assert.deepEqual(all.at(-2).message.tool_calls[0].function.arguments, JSON.parse(call.args))
      assert.equal(end.done, true)
      assert.deepEqual([end.prompt_eval_count, end.eval_count], [12, 7])
    }
    live.push('多余')
    live.finish(reply)
    live.fail()
    assert.equal(frames.length, all.length)
  })

  test(kind + ' 纯工具、无增量正文、已发送完整正文均能独立结束', () => {
    const toolsOnly = setup(kind)
    toolsOnly.live.finish({ ...reply, text: '' })
    assert.deepEqual(toolsOnly.deltas(), [])
    assert.match(toolsOnly.frames.join(''), /apply_patch/)
    assert.match(toolsOnly.frames.join(''), success)
    for (const eager of [true, false]) {
      const { live, deltas, frames } = setup(kind)
      if (eager) live.push(reply.text)
      live.finish({ ...reply, calls: [] })
      assert.deepEqual(deltas(), [reply.text])
      assert.match(frames.join(''), success)
    }
  })

  test(kind + ' 错误只发一次失败信号，不泄漏半个工具批次，不伪造完成', () => {
    for (const invalid of [
      { ...reply, text: '被替换的前文' },
      { ...reply, tout: -1 },
      { ...reply, calls: [call, call] },
      { ...reply, calls: [call, { ...patch, args: '{"input":"not-logged' }] },
      { ...reply, calls: [call, { ...patch, args: '{}' }] },
      { ...reply, calls: [{ ...call, args: '[]' }] },
      { ...reply, calls: [{ ...call, name: 'unknown' }] },
    ]) {
      const { live, frames } = setup(kind)
      live.push('第一段')
      const count = frames.length
      assert.throws(() => live.finish(invalid))
      live.fail()
      live.fail()
      live.finish(reply)
      assert.equal(frames.length, count + 1)
      assert.match(frames.at(-1)!, /error|response\.failed/)
      assert.doesNotMatch(frames.join(''), success)
      assert.doesNotMatch(frames.join(''), /lookup|apply_patch|not-logged|第二段/)
    }
    const before = setup(kind)
    before.live.fail()
    assert.equal(before.frames.length, 1)
    assert.doesNotMatch(before.frames[0], success)
  })
}
