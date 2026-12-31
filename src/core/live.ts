import type { Model } from '../shared/types'
import type { Dialogue, Reply } from './protocol'
import { must, uid } from './utils'

// Validate the entire batch before exposing a single executable call. Never
// include raw tool arguments or model output in stream errors.
export function checkedCalls(calls: Reply['calls'], tools: Dialogue['tools']) {
  const ids = new Set<string>()
  return calls.map(({ id, name, args }) => {
    const tool = tools.find((t) => t.name === name)
    must(tool && typeof name === 'string' && name.trim(), '回复包含未提供的工具')
    must(typeof id === 'string' && id.trim() && !ids.has(id), '工具调用标识缺失或重复')
    ids.add(id)
    let input
    try {
      input = JSON.parse(args)
    } catch {
      throw Error('工具参数不完整')
    }
    must(
      typeof args === 'string' && input && typeof input === 'object' && !Array.isArray(input),
      '工具调用参数不是有效的 JSON 对象',
    )
    if (tool.custom) must(typeof input.input === 'string', '自定义工具缺少文本输入')
    return { id, name, args, input, custom: tool.custom }
  })
}

export class LiveReply {
  private text = ''
  private ended = false
  private sequence = 0
  private readonly created = Math.floor(Date.now() / 1000)
  private readonly messageId = uid('msg_')
  private readonly id: string

  constructor(
    private kind: Model['kind'],
    private model: string,
    private tools: Dialogue['tools'],
    private send: (frame: string) => void,
  ) {
    this.id = uid(kind === 'responses' ? 'resp_' : 'chatcmpl-')
  }

  private event(type: string, fields: object = {}) {
    const sequence_number = this.kind === 'responses' ? this.sequence++ : undefined
    this.send('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields, sequence_number }) + '\n\n')
  }

  private get response() {
    return { id: this.id, object: 'response', created_at: this.created, model: this.model }
  }

  private chat(delta: object, finish_reason: string | null = null, usage?: object) {
    const data = {
      id: this.id,
      object: 'chat.completion.chunk',
      created: this.created,
      model: this.model,
      choices: [{ index: 0, delta, finish_reason }],
      usage,
    }
    this.send('data: ' + JSON.stringify(data) + '\n\n')
  }

  private ollama(message: object, usage?: object) {
    this.send(
      JSON.stringify({
        model: this.model,
        created_at: new Date().toISOString(),
        message: { role: 'assistant', content: '', ...message },
        done: !!usage,
        ...usage,
      }) + '\n',
    )
  }

  private start(tin = 0) {
    if (this.kind === 'responses') {
      this.event('response.created', { response: { ...this.response, status: 'in_progress', output: [] } })
    } else if (this.kind === 'anthropic') {
      this.event('message_start', {
        message: {
          id: this.messageId,
          type: 'message',
          role: 'assistant',
          model: this.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: tin, output_tokens: 0 },
        },
      })
    }
  }

  push(text: string) {
    this.append(text, 0)
  }

  private append(text: string, tin: number) {
    if (!text || this.ended) return
    if (!this.text) {
      this.start(tin)
      if (this.kind === 'responses')
        this.event('response.output_item.added', {
          output_index: 0,
          item: {
            type: 'message',
            id: this.messageId,
            role: 'assistant',
            status: 'in_progress',
            content: [],
          },
        })
      if (this.kind === 'anthropic')
        this.event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    }
    switch (this.kind) {
      case 'responses':
        this.event('response.output_text.delta', {
          output_index: 0,
          content_index: 0,
          item_id: this.messageId,
          delta: text,
        })
        break
      case 'anthropic':
        this.event('content_block_delta', { index: 0, delta: { type: 'text_delta', text } })
        break
      case 'chat':
        this.chat({ role: this.text ? undefined : 'assistant', content: text })
        break
      case 'ollama':
        this.ollama({ content: text })
    }
    this.text += text
  }

  finish(reply: Reply) {
    if (this.ended) return
    const { text, tin, tout } = reply
    must(text.startsWith(this.text), '已发送文本与完整回复不一致')
    must(text || reply.calls.length, '上游没有返回可用的文本或工具调用')
    must(
      [tin, tout].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e10),
      '上游用量无效',
    )
    const calls = checkedCalls(reply.calls, this.tools)
    this.append(text.slice(this.text.length), tin)
    if (!text) this.start(tin)
    const usage = { input_tokens: tin, output_tokens: tout }
    if (this.kind === 'anthropic') {
      if (text) this.event('content_block_stop', { index: 0 })
      calls.forEach(({ id, name, args }, i) => {
        const index = i + (text ? 1 : 0)
        this.event('content_block_start', { index, content_block: { type: 'tool_use', id, name, input: {} } })
        this.event('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: args } })
        this.event('content_block_stop', { index })
      })
      this.event('message_delta', {
        delta: { stop_reason: calls.length ? 'tool_use' : 'end_turn', stop_sequence: null },
        usage,
      })
      this.event('message_stop')
    } else if (this.kind === 'responses') {
      // Final item snapshots are required by Codex. Only delta events append
      // text, and all of them refer to the original in-progress message.
      const output: object[] = []
      if (text)
        output.push({
          type: 'message',
          id: this.messageId,
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text, annotations: [] }],
        })
      for (const c of calls) {
        const meta = { name: c.name, call_id: c.id, status: 'completed' }
        output.push(
          c.custom
            ? { ...meta, type: 'custom_tool_call', id: uid('ctc_'), input: c.input.input }
            : { ...meta, type: 'function_call', id: uid('fc_'), arguments: c.args },
        )
      }
      output.forEach((item, output_index) => this.event('response.output_item.done', { output_index, item }))
      this.event('response.completed', {
        response: {
          ...this.response,
          status: 'completed',
          output,
          usage: { ...usage, total_tokens: tin + tout },
        },
      })
    } else if (this.kind === 'chat') {
      if (calls.length)
        this.chat({
          role: text ? undefined : 'assistant',
          tool_calls: calls.map(({ id, name, args }, index) => ({
            id,
            index,
            type: 'function',
            function: { name, arguments: args },
          })),
        })
      this.chat({}, calls.length ? 'tool_calls' : 'stop', {
        prompt_tokens: tin,
        completion_tokens: tout,
        total_tokens: tin + tout,
      })
      this.send('data: [DONE]\n\n')
    } else {
      if (calls.length)
        this.ollama({
          tool_calls: calls.map(({ id, name, input }, index) => ({
            id,
            type: 'function',
            function: { index, name, arguments: input },
          })),
        })
      this.ollama({}, { done_reason: 'stop', prompt_eval_count: tin, eval_count: tout })
    }
    this.ended = true
  }

  fail() {
    if (this.ended) return
    this.ended = true
    const message = 'AXIS gateway request failed'
    if (this.kind === 'responses')
      this.event('response.failed', {
        response: {
          ...this.response,
          status: 'failed',
          output: [],
          error: { code: 'server_error', message },
        },
      })
    else if (this.kind === 'anthropic') this.event('error', { error: { type: 'api_error', message } })
    else if (this.kind === 'chat')
      this.send('data: ' + JSON.stringify({ error: { type: 'server_error', message } }) + '\n\n')
    else this.send(JSON.stringify({ error: message }) + '\n')
  }
}
