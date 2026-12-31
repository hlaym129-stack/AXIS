import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { exchange, modelConfig } from '../src/core/models'
import { readBody } from '../src/core/bridge'

for (const [kind, base, suffix, body] of [
  [
    'chat',
    '/v1',
    '/v1/chat/completions',
    { choices: [{ message: { content: '收到' } }], usage: { prompt_tokens: 61, completion_tokens: 9 } },
  ],
  ['ollama', '', '/api/chat', { message: { content: '收到' }, prompt_eval_count: 61, eval_count: 9 }],
  [
    'anthropic',
    '/v1',
    '/v1/messages',
    { content: [{ type: 'text', text: '收到' }], usage: { input_tokens: 61, output_tokens: 9 } },
  ],
  [
    'responses',
    '/v1',
    '/v1/responses',
    {
      output: [{ type: 'message', content: [{ type: 'output_text', text: '收到' }] }],
      usage: { input_tokens: 61, output_tokens: 9 },
    },
  ],
] as const) {
  test('本机模拟模型响应 · ' + kind + ' 基础地址和完整地址、可见正文与计量', async (t) => {
    const received: any[] = []
    const server = createServer(async (req, res) => {
      received.push({ url: req.url, header: req.headers, data: await readBody(req) })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.close()
      server.closeAllConnections()
    })
    for (const url of [base, suffix]) {
      const model = modelConfig({
        url: 'http://127.0.0.1:' + (server.address() as any).port + url,
        kind,
        grade: 'A',
        model: 'pure-test',
        unitIn: 1,
        unitOut: 4,
      })
      const r = await exchange(
        model,
        'local-test-only',
        [
          { role: 'system', content: '规则' },
          { role: 'user', content: '可见请求' },
        ],
        AbortSignal.timeout(5000),
        1337,
      )
      assert.equal(r.text, '收到')
      assert.deepEqual(r.usage, { tin: 61, tout: 9, cost: 0.000097, estimated: false })
    }
    assert.equal(received.length, 2)
    for (const r of received) {
      assert.equal(r.url, suffix)
      assert.equal(r.data.model, 'pure-test')
      assert.ok(JSON.stringify(r.data).includes('规则'))
      assert.ok(JSON.stringify(r.data).includes('可见请求'))
      assert.ok(JSON.stringify(r.data).includes('1337'))
      assert.ok(!JSON.stringify(r.data).includes('local-test-only'))
      if (kind === 'anthropic') assert.equal(r.header['x-api-key'], 'local-test-only')
      else assert.equal(r.header.authorization, 'Bearer local-test-only')
      if (kind === 'responses') assert.equal(r.data.store, false)
    }
  })
}
