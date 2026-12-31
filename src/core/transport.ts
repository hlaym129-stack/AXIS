import type { Model } from '../shared/types'
import { StreamDecoder, StreamInterrupted, type StreamEnd } from './stream'
import { serviceBase, serviceHeaders } from './upstream'
import { must } from './utils'

export const deadlines = {
  headers: 45_000,
  first: 90_000,
  idle: 45_000,
  total: 600_000,
}
export type Deadlines = typeof deadlines
type Phase = keyof Deadlines
export type StreamStats = StreamEnd & {
  mode: 'pending' | 'sse' | 'ndjson' | 'json'
  headersMs?: number
  firstDeltaMs?: number
  firstTextMs?: number
  lastDeltaMs?: number
  textChars: number
  deltas: number
  textPerSec?: number
  forwardedChars?: number
  interrupted?: boolean
  timeout?: Phase
}
export type Observation = {
  stats: StreamStats
  text: (value: string) => void
  changed?: () => void
  limits?: Deadlines
}

type Kind = Model['kind']
const suffix = { chat: '/chat/completions', anthropic: '/messages', responses: '/responses', ollama: '/chat' }
const maxBytes = 12 * 1024 * 1024
export type Format = 'stream' | 'simple' | 'json'
export function outputMode(kind: Kind, body: any, format: Format) {
  const stream = format !== 'json'
  return {
    ...body,
    stream,
    stream_options: kind === 'chat' && format === 'stream' ? { include_usage: true } : undefined,
  }
}
export class DeadlineError extends Error {
  constructor(readonly phase: Phase) {
    super(
      { headers: '等待上游响应头', first: '等待首个有效片段', idle: '上游输出停滞', total: '本次请求总时长' }[
        phase
      ] + '超时',
    )
  }
}

// A transport attempt has its own progress clock. The parent signal is the
// independent wall-clock bound shared across reconnects and retry delays.
export async function receive(
  m: Model,
  key: string,
  payload: string,
  parent: AbortSignal,
  report: (data: any) => void,
  observation: Observation,
) {
  const { stats, text, changed, limits = deadlines } = observation
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  const ctl = new AbortController()
  const signal = AbortSignal.any([parent, ctl.signal])
  let timer: ReturnType<typeof setTimeout> | undefined
  function arm(phase: Phase) {
    clearTimeout(timer)
    timer = setTimeout(() => ctl.abort(new DeadlineError(phase)), limits[phase])
    timer.unref()
  }
  let lastText = 0,
    initialChars = 0
  function progress() {
    stats.deltas++
    stats.lastDeltaMs = elapsed()
    stats.firstDeltaMs ??= stats.lastDeltaMs
    arm('idle')
    changed?.()
  }
  function emit(value: string) {
    if (!value) return
    lastText = elapsed()
    stats.firstTextMs ??= lastText
    stats.textChars += Array.from(value).length
    if (stats.firstTextMs === lastText) initialChars = stats.textChars
    must(stats.textChars <= maxBytes, '上游正文过长')
    text(value)
  }
  arm('headers')
  try {
    const response = await fetch(serviceBase(m.url, m.kind) + suffix[m.kind], {
      method: 'POST',
      body: payload,
      headers: { 'Content-Type': 'application/json', ...serviceHeaders(m.kind, key) },
      signal,
      redirect: 'error',
    })
    stats.headersMs = elapsed()
    const type = response.headers.get('content-type') || ''
    stats.mode = !response.ok
      ? 'json'
      : /text\/event-stream/i.test(type)
        ? 'sse'
        : /(?:ndjson|jsonl)/i.test(type)
          ? 'ndjson'
          : 'json'
    const stream = stats.mode !== 'json'
    arm('first')
    changed?.()
    const decoder = stream ? new StreamDecoder(m.kind, emit, progress, report, stats) : undefined
    const reader = response.body?.getReader()
    const bytes: Uint8Array[] = []
    let size = 0
    try {
      while (reader) {
        const { done, value } = await reader.read()
        signal.throwIfAborted()
        if (done) break
        size += value.byteLength
        must(size <= maxBytes, '模型回复超过 12 MiB')
        if (decoder) {
          decoder.feed(value)
          if (decoder.done) break
        } else bytes.push(value)
      }
    } finally {
      if (reader) void reader.cancel().catch(() => {})
    }
    signal.throwIfAborted()
    let data: any
    if (decoder) {
      data = decoder.finish()
      stats.complete = true
    } else if (size) {
      const raw = Buffer.concat(bytes)
        .toString('utf8')
        .replace(/^\uFEFF/, '')
        .trim()
      try {
        if (raw) data = JSON.parse(raw)
      } catch {
        if (response.ok) throw Error('服务未返回有效 JSON')
        // Inspect only the bounded error code/message for a protocol mismatch.
        data = { error: { message: raw.slice(0, 1024) } }
      }
    }
    return { response, data }
  } catch (e: any) {
    if (parent.aborted) {
      if (parent.reason?.name === 'TimeoutError') {
        stats.timeout = 'total'
        throw new DeadlineError('total')
      }
      throw parent.reason
    }
    if (ctl.signal.aborted) {
      const error = ctl.signal.reason as DeadlineError
      stats.timeout = error.phase
      stats.interrupted = true
      throw error
    }
    if (
      e instanceof StreamInterrupted ||
      [
        'EAI_AGAIN',
        'ECONNRESET',
        'ECONNREFUSED',
        'ETIMEDOUT',
        'EHOSTUNREACH',
        'ENETUNREACH',
        'UND_ERR_CONNECT_TIMEOUT',
        'UND_ERR_SOCKET',
        'UND_ERR_BODY_TIMEOUT',
        'UND_ERR_HEADERS_TIMEOUT',
      ].includes(e?.cause?.code) ||
      e?.message === 'terminated'
    ) {
      stats.interrupted = true
      throw new StreamInterrupted('上游连接中断或输出未完成')
    }
    throw e
  } finally {
    clearTimeout(timer)
    if (stats.firstTextMs != null && lastText > stats.firstTextMs)
      stats.textPerSec = Math.round(
        (1000 * (stats.textChars - initialChars)) / (lastText - stats.firstTextMs),
      )
  }
}
