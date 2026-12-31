import type { Model } from '../shared/types'

// A transport failure may be retried. A refusal or a provider error must not
// enter that path. Neither error includes the raw frame or argument text.
export class StreamInterrupted extends Error {
  constructor(message = '上游流式回复损坏或未完整结束') {
    super(message)
    this.name = 'StreamInterrupted'
  }
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new StreamInterrupted()
}
function object(v: any) {
  return v && typeof v === 'object' && !Array.isArray(v)
}
function parse(raw: string) {
  try {
    const data = JSON.parse(raw)
    if (object(data)) return data
  } catch {}
  throw new StreamInterrupted()
}
function refused(): never {
  throw Error('模型未接受本次请求，请核对权限和请求内容')
}
function slot(index: number) {
  check(Number.isSafeInteger(index) && index >= 0)
  return index
}
function string(value: unknown): string {
  check(typeof value === 'string')
  return value
}
type Tool = { id?: string; name?: string; args?: string; custom?: boolean; complete?: boolean }

export type StreamEnd = {
  usageTrailer?: boolean
  finishReason?: string
  complete?: boolean
}

// Assemble only public text, tool calls and token counters. In particular,
// thinking deltas indicate liveness but are never accumulated or forwarded.
export class StreamDecoder {
  private decoder = new TextDecoder('utf-8', { fatal: true })
  private line = ''
  private skipLF = false
  private event = ''
  private data: string[] = []
  private terminal = false
  private ticked = false
  private reason = ''
  private usage: Record<string, any> = {}
  private text = ''
  private tools = new Map<number, Tool>()
  private blocks = new Map<number, string>()
  private open = new Set<number>()
  private responseText = new Map<number, string>()

  constructor(
    private kind: Model['kind'],
    private emit: (text: string) => void,
    private progress: () => void,
    private report: (data: any) => void,
    private status?: StreamEnd,
  ) {}

  get done() {
    return this.terminal
  }

  private decode(chunk?: Uint8Array) {
    try {
      return this.decoder.decode(chunk, { stream: !!chunk })
    } catch {
      throw new StreamInterrupted()
    }
  }

  feed(chunk: Uint8Array) {
    if (this.terminal) return
    const text = this.decode(chunk)
    if (!text) return
    let start = this.skipLF && text[0] === '\n' ? 1 : 0
    this.skipLF = false
    for (let i = start; i < text.length && !this.terminal; i++) {
      if (text[i] !== '\r' && text[i] !== '\n') continue
      this.consume(this.line + text.slice(start, i))
      this.line = ''
      if (text[i] === '\r') {
        if (i === text.length - 1) this.skipLF = true
        else if (text[i + 1] === '\n') i++
      }
      start = i + 1
    }
    if (!this.terminal) this.line += text.slice(start)
  }

  private consume(line: string) {
    if (this.kind === 'ollama') {
      if (line.trim()) this.frame(parse(line))
      return
    }
    if (!line) {
      const payload = this.data.join('\n'),
        type = this.event
      this.event = ''
      this.data = []
      if (!payload.trim()) return
      if (payload.trim() === '[DONE]') {
        check(this.kind === 'chat' && (this.reason || !this.tools.size))
        this.terminal = true
        return
      }
      const event = parse(payload)
      this.frame(event, event.type || type)
      return
    }
    if (line.startsWith(':')) return
    const sep = line.indexOf(':')
    const field = sep < 0 ? line : line.slice(0, sep)
    const value = sep < 0 ? '' : line.slice(sep + 1).replace(/^ /, '')
    if (field === 'data') this.data.push(value)
    else if (field === 'event') this.event = value
    else check(field === 'id' || field === 'retry')
  }

  private meter(data: any) {
    if (!object(data)) return
    const keys =
      this.kind === 'ollama'
        ? ['prompt_eval_count', 'eval_count']
        : [
            'prompt_tokens',
            'completion_tokens',
            'input_tokens',
            'output_tokens',
            'cache_read_input_tokens',
            'cache_creation_input_tokens',
          ]
    const next: Record<string, any> = {}
    for (const k of keys) if (data[k] != null) next[k] = data[k]
    for (const k of ['completion_tokens_details', 'output_tokens_details']) {
      if (data[k]?.reasoning_tokens != null) next[k] = { reasoning_tokens: data[k].reasoning_tokens }
    }
    if (!Object.keys(next).length) return
    // Each provider reports cumulative counts, sometimes split across frames.
    this.usage = { ...this.usage, ...next }
    this.report(this.kind === 'ollama' ? this.usage : { usage: this.usage })
  }

  // A heartbeat, role, usage frame or empty delta must not extend the idle
  // deadline. Multiple content fields still belong to one upstream frame.
  private tick() {
    if (!this.ticked) this.progress()
    this.ticked = true
  }

  private append(text: string) {
    if (!text) return
    this.tick()
    this.text += text
    this.emit(text)
  }

  private frame(e: any, type?: string) {
    check(type == null || typeof type === 'string')
    if (type === 'ping') return
    this.meter(this.kind === 'ollama' ? e : (e.usage ?? e.response?.usage ?? e.message?.usage))
    if (e.error || type === 'error' || type === 'response.failed' || e.response?.error) refused()
    this.ticked = false
    if (this.kind === 'chat') this.chat(e)
    else if (this.kind === 'ollama') this.ollama(e)
    else if (this.kind === 'anthropic') this.anthropic(e, type)
    else this.responses(e, type)
    if (['content_filter', 'refusal', 'safety'].includes(this.reason)) refused()
  }

  private chat(e: any) {
    check(Array.isArray(e.choices) || (e.choices == null && e.usage))
    const choice = e.choices?.find((x: any) => (x?.index ?? 0) === 0)
    if (choice) {
      const d = choice.delta ?? choice.message ?? {}
      if (d.refusal || ['content_filter', 'refusal', 'safety'].includes(choice.finish_reason)) refused()
      if (
        choice.finish_reason &&
        !['stop', 'length', 'max_tokens', 'max_output_tokens', 'tool_calls'].includes(choice.finish_reason)
      )
        throw Error('上游未正常结束本次生成')
      check(object(d) && !d.function_call)
      // Some relays keep a choice at index 0 in the final usage frame.
      // Permit an empty trailer only. Never accept a second payload, a new
      // tool argument or a changed finish reason after the stop marker.
      if (this.reason) {
        check(!choice.finish_reason || choice.finish_reason === this.reason)
        check(!d.content && !d.reasoning_content && !d.reasoning && !d.thinking)
        check(d.tool_calls == null || (Array.isArray(d.tool_calls) && !d.tool_calls.length))
        if (this.status && e.usage) this.status.usageTrailer = true
      }
      if (d.reasoning_content || d.reasoning || d.thinking) this.tick()
      if (d.content != null) this.append(string(d.content))
      if (d.tool_calls != null) {
        check(Array.isArray(d.tool_calls))
        for (const [i, c] of d.tool_calls.entries()) {
          check(object(c) && (!c.type || c.type === 'function'))
          const index = slot(c.index ?? i)
          const t: Tool = this.tools.get(index) ?? {}
          if (c.id) {
            check(!t.id || t.id === c.id)
            t.id = string(c.id)
          }
          const f = c.function
          if (c.id || f?.name || f?.arguments) this.tick()
          if (f?.name && t.name !== f.name) t.name = (t.name || '') + string(f.name)
          if (f?.arguments != null) t.args = (t.args || '') + string(f.arguments)
          this.tools.set(index, t)
        }
      }
      if (choice.finish_reason) {
        this.reason = string(choice.finish_reason)
        if (this.status) this.status.finishReason = this.reason
      }
    }
    // Do not stop just because the last choice arrived. include_usage may
    // deliver a separate final choices:[] frame before the [DONE] sentinel.
    if (this.reason && e.usage?.prompt_tokens != null && e.usage?.completion_tokens != null)
      this.terminal = true
  }

  private ollama(e: any) {
    check(e.message || e.done === true)
    if (e.message?.thinking) this.tick()
    if (e.message?.content != null) this.append(string(e.message.content))
    const calls = e.message?.tool_calls ?? []
    check(Array.isArray(calls))
    for (const c of calls) {
      const f = c?.function
      check(f && object(f.arguments))
      this.tick()
      this.tools.set(this.tools.size, { id: c.id, name: f.name, args: JSON.stringify(f.arguments) })
    }
    if (e.done === true) {
      this.reason = e.done_reason || 'stop'
      this.terminal = true
    }
  }

  private anthropic(e: any, type?: string) {
    if (type === 'message_delta') {
      if (e.delta?.stop_reason) this.reason = string(e.delta.stop_reason)
    } else if (type === 'message_stop') {
      this.terminal = true
    } else if (type === 'content_block_start') {
      const i = slot(e.index),
        b = e.content_block
      check(!this.blocks.has(i) && b?.type)
      if (b.type === 'refusal') refused()
      this.open.add(i)
      this.blocks.set(i, b.type)
      if (b.type === 'text') this.append(string(b.text ?? ''))
      if (b.type === 'tool_use') {
        check(b.input == null || object(b.input))
        this.tick()
        this.tools.set(i, {
          id: b.id,
          name: b.name,
          args: b.input == null ? undefined : JSON.stringify(b.input),
        })
      }
    } else if (type === 'content_block_delta') {
      const i = slot(e.index),
        d = e.delta
      check(this.open.has(i) && d?.type)
      if (d.type === 'text_delta') {
        check(this.blocks.get(i) === 'text')
        this.append(string(d.text))
      } else if (d.type === 'input_json_delta') {
        const t = this.tools.get(i)
        check(t)
        if (d.partial_json) this.tick()
        if (!t.complete) {
          // Initial input:{} is a placeholder, not an argument fragment.
          check(t.args === undefined || t.args === '{}')
          t.args = ''
          t.complete = true
        }
        t.args += string(d.partial_json)
      } else if (d.thinking || d.signature) this.tick()
    } else if (type === 'content_block_stop') {
      check(this.open.delete(slot(e.index)))
    }
  }

  private responses(e: any, type?: string) {
    if (type?.startsWith('response.refusal.')) refused()
    if (type?.startsWith('response.reasoning') && e.delta) this.tick()
    if (type === 'response.output_text.delta') {
      const i = slot(e.output_index ?? 0),
        delta = string(e.delta)
      this.responseText.set(i, (this.responseText.get(i) || '') + delta)
      this.append(delta)
    } else if (type === 'response.output_item.added' || type === 'response.output_item.done') {
      this.item(slot(e.output_index ?? 0), e.item, type.endsWith('.done'))
    } else if (
      type?.startsWith('response.function_call_arguments.') ||
      type?.startsWith('response.custom_tool_call_input.')
    ) {
      const t = this.tools.get(slot(e.output_index ?? 0))
      check(t && !t.complete)
      if (e.delta) this.tick()
      if (type.endsWith('.delta')) t.args = (t.args || '') + string(e.delta)
      else if (type.endsWith('.done')) {
        const full = string(t.custom ? e.input : e.arguments)
        check(full.startsWith(t.args || ''))
        t.args = full
        t.complete = true
      }
    } else if (type === 'response.completed' || type === 'response.incomplete') {
      const r = e.response
      check(object(r))
      if (r.status === 'failed') refused()
      this.reason = r.incomplete_details?.reason || ''
      if (type === 'response.incomplete' || r.status === 'incomplete') {
        if (['content_filter', 'refusal', 'safety'].includes(this.reason)) refused()
        check(this.reason === 'max_output_tokens')
      } else {
        check(!r.status || r.status === 'completed')
        if (r.output != null) {
          check(Array.isArray(r.output))
          for (const index of this.tools.keys())
            check(['function_call', 'custom_tool_call'].includes(r.output[index]?.type))
          r.output.forEach((item: any, i: number) => this.item(i, item, true))
        }
        if (r.output_text != null) {
          const full = string(r.output_text)
          check(full.startsWith(this.text))
          this.append(full.slice(this.text.length))
        }
      }
      this.terminal = true
    }
  }

  private item(index: number, item: any, complete: boolean) {
    check(object(item))
    if (item.type === 'refusal') refused()
    if (item.type === 'message' && complete) {
      check(Array.isArray(item.content))
      let text = ''
      for (const part of item.content) {
        if (part?.type === 'refusal') refused()
        if (part?.type === 'output_text') text += string(part.text)
      }
      const prev = this.responseText.get(index) || ''
      check(text.startsWith(prev))
      this.append(text.slice(prev.length))
      this.responseText.set(index, text)
    }
    if (!['function_call', 'custom_tool_call'].includes(item.type)) return
    const t = this.tools.get(index),
      custom = item.type === 'custom_tool_call'
    if (!t) this.tick()
    if (t)
      check(
        t.custom === custom &&
          (!item.name || t.name === item.name) &&
          (!item.call_id || item.call_id === t.id),
      )
    const args = (custom ? item.input : item.arguments) ?? t?.args
    if (args != null) check(t?.complete ? args === t.args : string(args).startsWith(t?.args || ''))
    if (complete) check(!item.status || item.status === 'completed')
    this.tools.set(index, { id: item.call_id ?? t?.id, name: item.name ?? t?.name, custom, args, complete })
  }

  finish(): any {
    if (!this.terminal) {
      this.line += this.decode()
      if (this.line) this.consume(this.line)
      this.line = ''
      if (!this.terminal) this.consume('')
    }
    check(this.terminal || (this.kind === 'chat' && this.reason))
    const length = ['length', 'max_tokens', 'max_output_tokens'].includes(this.reason)
    if (!length) {
      check(!this.open.size)
      if (this.kind === 'anthropic') check(this.reason)
      if (['tool_calls', 'tool_use'].includes(this.reason)) check(this.tools.size)
    }
    const content = this.text,
      usage = this.usage
    const ids = new Set<string>()
    const calls = length
      ? []
      : [...this.tools.entries()]
          .sort(([a], [b]) => a - b)
          .map(([index, t], offset) => {
            const { id, name, args, custom } = t
            if (this.kind === 'chat') check(index === offset && ['stop', 'tool_calls'].includes(this.reason))
            if (this.kind === 'responses') check(t.complete)
            if (this.kind !== 'ollama' || id != null) {
              check(id && string(id).trim() && !ids.has(id))
              ids.add(id)
            }
            check(name && string(name).trim() && args && string(args).trim())
            const input = custom ? args : parse(args)
            if (this.kind === 'responses')
              return custom
                ? { type: 'custom_tool_call', call_id: id, name, input }
                : { type: 'function_call', call_id: id, name, arguments: args }
            if (this.kind === 'anthropic') return { type: 'tool_use', id, name, input }
            return {
              id,
              type: 'function',
              function: { name, arguments: this.kind === 'ollama' ? input : args },
            }
          })
    const message = { role: 'assistant', content, tool_calls: calls.length ? calls : undefined }
    if (this.kind === 'chat') return { choices: [{ message, finish_reason: this.reason || 'stop' }], usage }
    if (this.kind === 'ollama')
      return { message, done: true, done_reason: this.reason, stop_reason: this.reason, ...usage }
    const text = content ? [{ type: 'text', text: content }] : []
    if (this.kind === 'anthropic') return { content: [...text, ...calls], stop_reason: this.reason, usage }
    return {
      output_text: content,
      output: calls,
      status: length ? 'incomplete' : 'completed',
      incomplete_details: length ? { reason: this.reason } : undefined,
      usage,
    }
  }
}
