import { Gateway, type Route } from './gateway'
import { wire, encode, reply } from './protocol'
import type { Models } from './models'
import { must } from './utils'

// Exercise the same authenticated gateway as the selected client with a fixed,
// inert schema. No execution, user files, chat history or shell commands.
export async function testTools(models: Models, route: Route) {
  const ctl = new AbortController()
  const gateway = new Gateway(models, route, ctl.signal)
  const kind = wire[route.client]
  try {
    const { url, token } = await gateway.open()
    const schema = {
      type: 'object',
      properties: { value: { type: 'string', enum: ['ok'] } },
      required: ['value'],
      additionalProperties: false,
    }
    const body = encode(
      kind,
      {
        turns: [{ role: 'user', text: 'Call axis_probe once with value "ok". Do not return text.' }],
        tools: [{ name: 'axis_probe', description: 'Check tool support. Supply the word ok.', schema }],
      },
      'axis',
      256,
    )
    const path =
      route.client === 'codex'
        ? '/v1/responses'
        : route.client === 'claude'
          ? '/v1/messages'
          : '/v1/chat/completions'
    const response = await fetch(url + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
      redirect: 'error',
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw Error(gateway.error || '工具兼容性测试失败')
    }
    const result = reply(kind, await response.json(), 0)
    const call = result.calls[0]
    must(
      call?.name === 'axis_probe' && JSON.parse(call.args).value === 'ok',
      '未收到所需的工具调用，请换用支持工具的模型或重试',
    )
    return { ok: true, info: '已通过工具调用测试' }
  } finally {
    ctl.abort()
    await gateway.close()
  }
}
