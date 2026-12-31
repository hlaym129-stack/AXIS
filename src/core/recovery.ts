import { setTimeout as sleep } from 'node:timers/promises'
import type { Model } from '../shared/types'
import { reply } from './protocol'
import { receive, DeadlineError, type Observation } from './transport'
import { StreamInterrupted } from './stream'
import { must } from './utils'

type Reason = 'empty' | 'length' | 'transient' | 'format' | 'interrupted' | 'options' | 'nonstream'
export type Charge = {
  tin: number
  tout: number
  cost: number
  estimated: boolean
  reported?: boolean
  reasoningTokens?: number
}
export class Retryable extends Error {
  constructor(
    message: string,
    readonly reason: Reason,
    readonly waitMs = 0,
  ) {
    super(message)
  }
}

export async function waitForRetry(error: Retryable, attempt: number, signal: AbortSignal) {
  const delay = Math.max(error.waitMs, 350 * 2 ** (attempt - 1))
  // Never disregard Retry-After or keep a desktop task in a long retry loop.
  if (delay > 12_000) throw error
  try {
    await sleep(delay, undefined, { signal })
  } catch {
    throw Error(signal.reason?.name === 'TimeoutError' ? '上游请求超时' : '本次调用已取消')
  }
}

function waitTime(v: string | null) {
  if (!v) return 0
  return /^\d+(\.\d+)?$/.test(v) ? Number(v) * 1000 : Math.max(0, (Date.parse(v) || 0) - Date.now())
}

function report(data: any, m: Model, usage: Charge) {
  const u = data?.usage || {}
  const input = u.prompt_tokens ?? u.input_tokens ?? data?.prompt_eval_count
  const output = u.completion_tokens ?? u.output_tokens ?? data?.eval_count
  const tin =
    Number(input ?? 0) + Number(u.cache_read_input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0)
  const tout = Number(output ?? 0)
  must(
    [tin, tout].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e10),
    '上游用量无效',
  )
  const reasoning = u.completion_tokens_details?.reasoning_tokens ?? u.output_tokens_details?.reasoning_tokens
  // This is an optional subset of the billed output, never an extra charge.
  if (output != null && Number.isSafeInteger(reasoning) && reasoning >= 0 && reasoning <= tout)
    usage.reasoningTokens = reasoning
  Object.assign(usage, {
    tin,
    tout,
    cost: (tin * m.unitIn + tout * m.unitOut) / 1e6,
    reported: input != null && output != null,
  })
}

// Exactly one inference request. The caller accounts for this attempt before
// choosing whether to retry. No CLI, tool, or file operation is replayed.
export async function infer(
  m: Model,
  key: string,
  payload: string,
  signal: AbortSignal,
  usage: Charge,
  allowTools: boolean,
  observation: Observation = { stats: { mode: 'pending', deltas: 0, textChars: 0 }, text: () => {} },
) {
  let resultData
  try {
    resultData = await receive(m, key, payload, signal, (data) => report(data, m, usage), observation)
  } catch (e) {
    if (!signal.aborted && (e instanceof StreamInterrupted || e instanceof DeadlineError))
      throw new Retryable(e.message, 'interrupted')
    throw e
  }
  const { data, response } = resultData
  if (data?.usage || data?.prompt_eval_count != null || data?.eval_count != null) report(data, m, usage)
  if (!response.ok) {
    const msg = '上游 HTTP ' + response.status
    if ([400, 422].includes(response.status) && !usage.tin && !usage.tout) {
      const desc = String(data?.error?.message || data?.error || data?.message || '').slice(0, 1024)
      const requested = JSON.parse(payload)
      if (requested.stream_options && /stream_options|include_usage/i.test(desc))
        throw new Retryable('上游不接受流式用量参数', 'options')
      if (
        requested.stream &&
        /stream/i.test(desc) &&
        /unsupported|not support|not allowed|must be false|不支持/i.test(desc)
      )
        throw new Retryable('上游不支持流式输出', 'nonstream')
    }
    if (response.status === 429 || [500, 502, 503, 504].includes(response.status))
      throw new Retryable(msg + '，服务暂不可用', 'transient', waitTime(response.headers.get('retry-after')))
    throw Error(msg + '，请核对地址、权限、模型与工具兼容性')
  }
  const choice = data?.choices?.[0]
  const msg = choice?.message ?? data?.message
  const reason = choice?.finish_reason ?? data?.stop_reason ?? data?.incomplete_details?.reason
  const parts = data?.output ?? msg?.content ?? data?.content
  const blocks = Array.isArray(parts)
    ? parts.flatMap((x) => (x?.type === 'message' && Array.isArray(x.content) ? x.content : [x]))
    : []
  must(
    !data?.error &&
      !msg?.refusal &&
      !blocks.some((x) => x?.type === 'refusal') &&
      !['content_filter', 'refusal', 'safety'].includes(reason) &&
      data?.status !== 'failed',
    '模型未接受本次请求，请核对权限和请求内容',
  )
  if (['length', 'max_tokens', 'max_output_tokens'].includes(reason))
    throw new Retryable('模型输出达到长度上限', 'length')
  const calls =
    msg?.tool_calls?.length ||
    blocks.some((x) => ['tool_use', 'function_call', 'custom_tool_call'].includes(x?.type))
  const visible = typeof parts === 'string' ? parts.trim() : blocks.some((x) => x?.text?.trim?.())
  if (!visible && !calls && !data?.output_text?.trim?.())
    throw new Retryable('上游没有返回可用的文本或工具调用', 'empty')
  const result = reply(m.kind, data, Buffer.byteLength(payload))
  must(allowTools || (!result.calls.length && result.text.trim()), '模型没有返回可见文本，请核对接口格式')
  must(allowTools || result.text.length <= 150000, '模型响应过长')
  const { tin, tout, estimated } = result
  Object.assign(usage, { tin, tout, cost: (tin * m.unitIn + tout * m.unitOut) / 1e6, estimated })
  return result
}

// Discard only optional feed metadata. Task scope, constraints, decisions,
// criteria, actual file content and every tool/result pair are left intact.
export function compactInput(input: any) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input
  const copy = { ...input }
  for (const key of ['最近动态', '近期对话', '线程', '公开会议']) {
    const items = copy[key]
    if (!Array.isArray(items)) continue
    if (!items.length) delete copy[key]
    else if (key === '最近动态') copy[key] = items.slice(-3)
    else if (key === '近期对话') copy[key] = items.slice(-4)
    else if (key === '线程')
      copy[key] = items.map(({ id, title, stage, current }) => ({ id, title, stage, current }))
  }
  return copy
}

export const briefRetry = '请直接输出必要结果，保留约定格式、全部标准、证据和约束，省略重复解释。'
export function retryBody(body: any, jsonOnly = false) {
  const hint = jsonOnly
    ? briefRetry + '只返回一个语法完整的 JSON 对象，确保所有字段都在同一对象内，括号配对。'
    : briefRetry
  const result = { ...body }
  if (typeof body.instructions === 'string') result.instructions = body.instructions + '\n' + hint
  else if (typeof body.system === 'string') result.system = body.system + '\n' + hint
  else if (Array.isArray(body.system)) result.system = [...body.system, { type: 'text', text: hint }]
  else if (Array.isArray(body.messages)) {
    const i = body.messages.findIndex((x: any) => x.role === 'system' && typeof x.content === 'string')
    result.messages = body.messages.slice()
    if (i >= 0) result.messages[i] = { ...body.messages[i], content: body.messages[i].content + '\n' + hint }
    else if (body.system == null) result.messages.unshift({ role: 'system', content: hint })
  }
  return result
}
