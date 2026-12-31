import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Hub } from '../src/core/hub'
import { Gateway } from '../src/core/gateway'
import { testTools } from '../src/core/compatibility'
import { clientIDs } from '../src/shared/native'
import { encode, decode, render, reply, wire, type Dialogue } from '../src/core/protocol'

const request: Dialogue = {
  turns: [
    { role: 'system', text: 'you are a tester' },
    { role: 'user', text: 'hello' },
    { role: 'assistant', text: '', calls: [{ name: 'lookup', id: 't1', args: '{"k":"v"}' }] },
    { role: 'tool', id: 't1', text: 'found' },
  ],
  tools: [{ name: 'lookup', description: 'lookup', schema: { type: 'object' } }],
}
test('工具请求和工具返回可经四种接口转换，保留关联标识与参数', () => {
  for (const kind of ['chat', 'responses', 'anthropic', 'ollama'] as const) {
    const raw = encode(kind, request, 'test', 256)
    const d = decode(kind, raw)
    assert.equal(d.turns[0].text, 'you are a tester')
    assert.equal(d.turns[2].calls![0].id, 't1')
    assert.equal(d.turns[2].calls![0].args, '{"k":"v"}')
    assert.equal(d.turns[3].text, 'found')
    assert.equal(d.tools[0].name, 'lookup')
  }
  for (const kind of Object.values(wire)) {
    const data = { calls: request.turns[2].calls!, text: '', tin: 6, tout: 7, estimated: false }
    const output = JSON.parse(render(kind, data, 'test', request.tools, false))
    assert.deepEqual(reply(kind, output, 0), data)
    const stream = render(kind, data, 'test', request.tools, true)
    assert.ok(stream.includes('lookup'))
    assert.ok(
      stream.includes(
        kind === 'anthropic' ? 'message_stop' : kind === 'chat' ? '[DONE]' : 'response.completed',
      ),
    )
  }
})
test('三个框架访问四种模拟上游，12 种组合的无副作用工具测试、按请求计费和密钥隔离', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'axis-gateway-')),
    h = new Hub(join(root, 'Workspace'))
  const pid = await h.create({ name: '私有项目', prefs: { policy: 'local', watch: false } })
  const received: any[] = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const b of req) chunks.push(b)
    const data = JSON.parse(Buffer.concat(chunks).toString())
    received.push({ path: req.url, headers: req.headers, data })
    const input = { value: 'ok' },
      call = { id: 'tool1', name: 'axis_probe' }
    const body =
      req.url === '/v1/messages'
        ? { content: [{ ...call, type: 'tool_use', input }] }
        : req.url === '/v1/responses'
          ? {
              output: [
                { ...call, type: 'function_call', call_id: 'tool1', arguments: JSON.stringify(input) },
              ],
            }
          : req.url === '/api/chat'
            ? { message: { tool_calls: [{ function: { name: 'axis_probe', arguments: input } }] } }
            : {
                choices: [
                  {
                    message: {
                      tool_calls: [
                        {
                          ...call,
                          type: 'function',
                          function: { name: 'axis_probe', arguments: JSON.stringify(input) },
                        },
                      ],
                    },
                  },
                ],
              }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ...body, usage: { input_tokens: 7, output_tokens: 10 } }))
  })
  t.after(async () => {
    await h.close()
    server.close()
    server.closeAllConnections()
    rmSync(root, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as any).port
  for (const kind of ['chat', 'responses', 'anthropic', 'ollama'] as const) {
    const url = base + (kind === 'ollama' ? '' : '/v1')
    const { id } = h.models.save({
      grade: 'A',
      url,
      model: 'test-' + kind,
      kind,
      unitIn: 1,
      unitOut: 1,
      secret: 'never-pass-to-shell',
    })
    const model = h.s.config.models.find((m) => m.id === id)!
    for (const client of clientIDs) {
      const route = {
        pid,
        model,
        client,
        role: 'worker' as const,
        actor: 'human',
        skill: 'logic' as const,
        files: false,
      }
      const verdict = await testTools(h.models, route)
      assert.equal(verdict.ok, true)
      const x = received.at(-1)
      assert.equal(x.data.model, model.model)
      assert.ok(!JSON.stringify(x.data).includes('私有项目'))
      assert.ok(!JSON.stringify(x.data).includes('never-pass-to-shell'))
      assert.equal(
        kind === 'anthropic' ? x.headers['x-api-key'] : x.headers.authorization,
        kind === 'anthropic' ? 'never-pass-to-shell' : 'Bearer never-pass-to-shell',
      )
    }
  }
  assert.equal(received.length, 12)
  assert.equal(h.s.head(pid).tokens, 204)
  const model = h.s.config.models[0]
  const gate = new Gateway(
    h.models,
    { pid, client: 'codex', model, role: 'worker', skill: 'logic', files: false, actor: 'human' },
    new AbortController().signal,
  )
  try {
    const { url, token } = await gate.open()
    for (const [path, key, code] of [
      ['/v1/responses', 'bad', 403],
      ['/v1/chat/completions', token, 404],
      ['/v1/models', token, 404],
    ] as const) {
      const response = await fetch(url + path, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key },
        body: '{}',
      })
      assert.equal(response.status, code)
    }
    h.models.save({ ...model, enabled: false })
    const response = await fetch(url + '/v1/responses', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: '{"input":"test"}',
    })
    assert.equal(response.status, 400)
    assert.equal(received.length, 12)
  } finally {
    await gate.close()
  }
})
