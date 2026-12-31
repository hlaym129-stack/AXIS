import type { Model } from '../shared/types'
import type { Client } from '../shared/native'
import { must, uid } from './utils'
type Kind = Model['kind']
export const wire: Record<Client, Kind> = { codex: 'responses', claude: 'anthropic', opencode: 'chat' }
type Call = { id: string; name: string; args: string }
type Turn = { role: 'system' | 'user' | 'assistant' | 'tool'; text: string; calls?: Call[]; id?: string }
type Tool = { name: string; description: string; schema: any; custom?: boolean }
export type Dialogue = { turns: Turn[]; tools: Tool[] }
const array = (v: any): any[] => (Array.isArray(v) ? v : [])
const stringify = (v: any) => (typeof v === 'string' ? v : JSON.stringify(v ?? {}))
function text(v: any): string {
  if (typeof v === 'string') return v
  if (!Array.isArray(v)) return v?.text || ''
  return v
    .map((x) => {
      must(
        [
          'text',
          'input_text',
          'output_text',
          'thinking',
          'redacted_thinking',
          'tool_use',
          'tool_result',
        ].includes(x.type),
        '此组合只支持文本与标准工具调用',
      )
      return x.text || ''
    })
    .filter(Boolean)
    .join('\n')
}
function call(x: any): Call {
  const f = x.function || x
  return {
    id: x.call_id || x.id || uid('call_'),
    name: f.name,
    args: stringify(f.arguments ?? (x.type === 'custom_tool_call' ? { input: x.input } : x.input)),
  }
}
export function decode(kind: Kind, b: any): Dialogue {
  const turns: Turn[] = []
  const sys = text(b.instructions || b.system)
  if (sys) turns.push({ role: 'system', text: sys })
  if (kind === 'responses' && typeof b.input === 'string') turns.push({ role: 'user', text: b.input })
  for (const x of array(kind === 'responses' ? b.input : b.messages)) {
    if (x.type === 'reasoning') continue
    if (x.type === 'function_call' || x.type === 'custom_tool_call') {
      const last = turns.at(-1)
      if (last?.role === 'assistant' && last.calls) last.calls.push(call(x))
      else turns.push({ role: 'assistant', text: '', calls: [call(x)] })
    } else if (x.type === 'function_call_output' || x.type === 'custom_tool_call_output') {
      turns.push({
        role: 'tool',
        text: Array.isArray(x.output) ? text(x.output) : stringify(x.output),
        id: x.call_id,
      })
    } else if (x.role === 'tool') turns.push({ role: 'tool', text: text(x.content), id: x.tool_call_id })
    else if (x.role) {
      for (const part of array(x.content))
        if (part.type === 'tool_result')
          turns.push({ role: 'tool', id: part.tool_use_id, text: text(part.content) })
      const calls = [...array(x.tool_calls), ...array(x.content).filter((c) => c.type === 'tool_use')].map(
        call,
      )
      const value = text(x.content)
      if (value || calls.length)
        turns.push({
          role: x.role === 'developer' ? 'system' : x.role,
          text: value,
          calls: calls.length ? calls : undefined,
        })
    } else throw Error('框架发送了无法转换的消息类型')
  }
  const tools: Tool[] = []
  for (const x of array(b.tools)) {
    const f = x.function || x
    if (!f.name || (x.type && !['function', 'custom', 'custom_tool'].includes(x.type))) continue
    const custom = x.type === 'custom'
    tools.push({
      name: f.name,
      description: f.description || '',
      custom,
      schema: custom
        ? { type: 'object', properties: { input: { type: 'string' } }, required: ['input'] }
        : f.parameters || f.input_schema || { type: 'object', properties: {} },
    })
  }
  return { turns, tools }
}
function parseArgs(args: string) {
  try {
    const v = JSON.parse(args || '{}')
    must(v && typeof v === 'object' && !Array.isArray(v))
    return v
  } catch {
    throw Error('工具调用参数不是有效的 JSON 对象')
  }
}
function chatCall(c: Call, ollama = false) {
  return {
    id: c.id,
    type: 'function',
    function: { name: c.name, arguments: ollama ? parseArgs(c.args) : c.args },
  }
}
const toolSpec = (t: Tool) => ({ name: t.name, description: t.description, parameters: t.schema })
export function encode(kind: Kind, d: Dialogue, model: string, limit: number) {
  const { turns, tools } = d
  const base = { model, stream: false }
  const system = turns
    .filter((x) => x.role === 'system')
    .map((t) => t.text)
    .join('\n')
  const conversation = turns.filter((x) => x.role !== 'system')
  if (kind === 'responses') {
    const input: any[] = []
    for (const t of conversation) {
      if (t.role === 'tool') input.push({ type: 'function_call_output', call_id: t.id, output: t.text })
      else if (t.text) input.push({ role: t.role, content: t.text })
      for (const c of t.calls || [])
        input.push({ type: 'function_call', call_id: c.id, name: c.name, arguments: c.args })
    }
    return {
      ...base,
      store: false,
      instructions: system,
      input,
      max_output_tokens: limit,
      tools: tools.map((t) => ({ type: 'function', ...toolSpec(t) })),
    }
  }
  if (kind === 'anthropic') {
    const messages: any[] = []
    for (const t of conversation) {
      const role = t.role === 'tool' ? 'user' : t.role
      if (messages.at(-1)?.role !== role) messages.push({ role, content: [] })
      const parts = messages.at(-1).content
      if (t.role === 'tool')
        parts.push({ type: 'tool_result', tool_use_id: t.id, content: t.text || '(empty)' })
      else if (t.text) parts.push({ type: 'text', text: t.text })
      for (const c of t.calls || [])
        parts.push({ type: 'tool_use', id: c.id, name: c.name, input: parseArgs(c.args) })
    }
    return {
      ...base,
      system,
      messages,
      max_tokens: limit,
      tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })),
    }
  }
  const ollama = kind === 'ollama'
  const names = new Map(turns.flatMap((t) => (t.calls || []).map((c) => [c.id, c.name] as const)))
  return {
    ...base,
    messages: turns.map((t) => ({
      role: t.role,
      content: t.text,
      tool_call_id: ollama ? undefined : t.id,
      tool_name: ollama && t.id ? names.get(t.id) : undefined,
      tool_calls: t.calls?.map((c) => chatCall(c, ollama)),
    })),
    tools: tools.length ? tools.map((t) => ({ type: 'function', function: toolSpec(t) })) : undefined,
    ...(ollama ? { options: { num_predict: limit } } : { max_tokens: limit }),
  }
}
export type Reply = { text: string; calls: Call[]; tin: number; tout: number; estimated: boolean }
export function reply(kind: Kind, b: any, inputBytes: number): Reply {
  const m = b.choices?.[0]?.message || b.message
  if (kind === 'chat') {
    const reason = b.choices?.[0]?.finish_reason
    must(!reason || reason === 'stop' || reason === 'tool_calls', '上游未正常结束本次生成')
    const batch = m?.tool_calls
    if (reason === 'tool_calls') must(Array.isArray(batch) && batch.length, '上游未返回完整工具调用')
    // Preserve permissive *history* decoding, but never invent an ID or
    // empty arguments for a newly issued call on the JSON fallback path.
    if (batch != null) {
      must(Array.isArray(batch), '上游工具列表无效')
      for (const c of batch) {
        must(
          typeof c?.id === 'string' &&
            c.id.trim() &&
            typeof c.function?.name === 'string' &&
            c.function.name.trim() &&
            typeof c.function.arguments === 'string' &&
            c.function.arguments.trim(),
          '上游未返回完整工具调用',
        )
      }
    }
  }
  const blocks = array(kind === 'responses' ? b.output : b.content)
  const value = m
    ? text(m.content)
    : kind === 'responses'
      ? b.output_text ||
        blocks
          .filter((x) => x.type === 'message')
          .map((x) => text(x.content))
          .join('\n')
      : text(blocks)
  const calls: Call[] = (
    m
      ? array(m.tool_calls)
      : blocks.filter((x) => ['tool_use', 'function_call', 'custom_tool_call'].includes(x.type))
  ).map(call)
  must(!b.error && (value || calls.length), '上游没有返回可用的文本或工具调用')
  must(
    !['length', 'content_filter'].includes(b.choices?.[0]?.finish_reason) &&
      b.stop_reason !== 'max_tokens' &&
      b.status !== 'incomplete',
    '上游输出不完整，已停止本次执行',
  )
  const u = b.usage || {}
  const input = u.prompt_tokens ?? u.input_tokens ?? b.prompt_eval_count,
    output = u.completion_tokens ?? u.output_tokens ?? b.eval_count
  const tin =
    Number(input ?? Math.ceil(inputBytes / 3)) +
    Number(u.cache_read_input_tokens || 0) +
    Number(u.cache_creation_input_tokens || 0)
  const tout = Number(output ?? Math.ceil(Buffer.byteLength(JSON.stringify([value, calls])) / 3))
  must(
    [tin, tout].every((x) => Number.isSafeInteger(x) && x >= 0 && x <= 1e10),
    '上游用量无效',
  )
  return { text: value, calls, tin, tout, estimated: input == null || output == null }
}

// Clients expect different event sequences, even for the same text or tool call.
export function render(kind: Kind, r: Reply, model: string, tools: Tool[], stream: boolean) {
  const { tin, tout, calls, text: value } = r
  const usage = { input_tokens: tin, output_tokens: tout }
  const events: string[] = []
  let sequence = 0
  const event = (e: any) =>
    events.push(
      'event: ' +
        e.type +
        '\ndata: ' +
        JSON.stringify(kind === 'responses' ? { ...e, sequence_number: sequence++ } : e) +
        '\n\n',
    )
  const delta = (e: any) => events.push('data: ' + JSON.stringify(e) + '\n\n')
  let result: any
  if (kind === 'anthropic') {
    const content: any[] = []
    if (value) content.push({ type: 'text', text: value })
    for (const c of calls)
      content.push({ type: 'tool_use', name: c.name, id: c.id, input: parseArgs(c.args) })
    const msg = {
      id: uid('msg_'),
      type: 'message',
      model,
      role: 'assistant',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { ...usage, output_tokens: 0 },
    }
    const stop_reason = calls.length ? 'tool_use' : 'end_turn'
    result = { ...msg, content, stop_reason, usage }
    event({ type: 'message_start', message: msg })
    content.forEach((part, index) => {
      const tool = part.type === 'tool_use'
      event({
        type: 'content_block_start',
        index,
        content_block: tool ? { ...part, input: {} } : { type: 'text', text: '' },
      })
      event({
        type: 'content_block_delta',
        index,
        delta: tool
          ? { type: 'input_json_delta', partial_json: stringify(part.input) }
          : { type: 'text_delta', text: part.text },
      })
      event({ type: 'content_block_stop', index })
    })
    event({
      type: 'message_delta',
      delta: { stop_reason, stop_sequence: null },
      usage: { output_tokens: tout },
    })
    event({ type: 'message_stop' })
  } else if (kind === 'responses') {
    const output: any[] = []
    if (value)
      output.push({
        type: 'message',
        id: uid('msg_'),
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: value, annotations: [] }],
      })
    for (const c of calls) {
      const meta = { name: c.name, call_id: c.id, status: 'completed' }
      if (tools.some((t) => t.custom && t.name === c.name))
        output.push({ ...meta, type: 'custom_tool_call', id: uid('ctc_'), input: parseArgs(c.args).input })
      else output.push({ ...meta, type: 'function_call', id: uid('fc_'), arguments: c.args })
    }
    const base = {
      id: uid('resp_'),
      object: 'response',
      created_at: Math.floor(Date.now() / 1000),
      model,
      status: 'in_progress',
      output: [],
    }
    result = { ...base, status: 'completed', output, usage: { ...usage, total_tokens: tin + tout } }
    event({ type: 'response.created', response: base })
    output.forEach((item, output_index) => {
      if (item.type === 'message') {
        event({
          type: 'response.output_item.added',
          output_index,
          item: { ...item, status: 'in_progress', content: [] },
        })
        event({
          type: 'response.output_text.delta',
          output_index,
          content_index: 0,
          item_id: item.id,
          delta: value,
        })
      }
      event({ type: 'response.output_item.done', output_index, item })
    })
    event({ type: 'response.completed', response: result })
  } else {
    const base = {
      id: uid('chatcmpl-'),
      created: Math.floor(Date.now() / 1000),
      object: 'chat.completion.chunk',
      model,
    }
    const message = {
      role: 'assistant',
      content: value,
      tool_calls: calls.length ? calls.map((c) => chatCall(c)) : undefined,
    }
    const finish_reason = calls.length ? 'tool_calls' : 'stop'
    const metrics = { prompt_tokens: tin, completion_tokens: tout, total_tokens: tin + tout }
    result = {
      ...base,
      object: 'chat.completion',
      choices: [{ index: 0, message, finish_reason }],
      usage: metrics,
    }
    delta({
      ...base,
      choices: [
        {
          index: 0,
          delta: { ...message, tool_calls: message.tool_calls?.map((c, index) => ({ ...c, index })) },
          finish_reason: null,
        },
      ],
    })
    delta({ ...base, choices: [{ index: 0, delta: {}, finish_reason }], usage: metrics })
    events.push('data: [DONE]\n\n')
  }
  return stream ? events.join('') : JSON.stringify(result)
}
