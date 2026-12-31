import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hub } from '../src/core/hub'
import { Gateway } from '../src/core/gateway'
import { readBody } from '../src/core/bridge'

const prefix = '正文开头'
const input = [{ role: 'user', content: '本地测试' }]
const tools = [{ type: 'function', name: 'write_file', parameters: { type: 'object' } }]
const hidden = /internal-thought|private-header|fixture-upstream-key|discarded-call|discarded-args/
const chunk = (delta: object, finish_reason: string | null = null) =>
  'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n'
const end = (reason = 'stop') =>
  chunk({}, reason) +
  'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":4}}\n\ndata: [DONE]\n\n'
const parse = (s: string) =>
  s
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)))
const deltas = (s: string) =>
  parse(s)
    .filter((x) => x.type === 'response.output_text.delta')
    .map((x) => x.delta)

async function setup(t: TestContext, send: (res: ServerResponse, n: number) => void) {
  const root = mkdtempSync(join(tmpdir(), 'axis-relay-'))
  const h = new Hub(root)
  const received: any[] = []
  const server = createServer(async (req, res) => {
    received.push(await readBody(req))
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Private': 'private-header' })
    res.write(chunk({ reasoning_content: 'internal-thought' }))
    send(res, received.length)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + (server.address() as any).port + '/v1'
  const { id } = h.models.save({
    url,
    model: 'fixture',
    kind: 'chat',
    grade: 'A',
    secret: 'fixture-upstream-key',
  })
  const model = h.s.config.models.find((x) => x.id === id)!
  const pid = await h.create({ name: '本地转发', prefs: { watch: false, policy: 'local', models: [id] } })
  const gate = new Gateway(
    h.models,
    {
      pid,
      model,
      client: 'codex',
      actor: 'worker',
      group: 'local',
      role: 'worker',
      skill: 'logic',
      files: false,
    },
    new AbortController().signal,
  )
  t.after(async () => {
    await gate.close()
    server.close()
    server.closeAllConnections()
    await h.close()
    rmSync(root, { recursive: true, force: true })
  })
  const endpoint = await gate.open()
  const request = (history: unknown[] = input) =>
    fetch(endpoint.url + '/v1/responses', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + endpoint.token },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ model: 'local', stream: true, input: history, tools }),
    })
  const attempts = () =>
    h.s
      .all('SELECT seq, success FROM usage WHERE pid=? ORDER BY seq', pid)
      .map((row) => ({ success: row.success, ...h.s.entry(pid, row.seq).detail }))
  return { gate, request, received, attempts }
}

for (const matching of [true, false]) {
  test(
    matching ? '网关在上游尾帧前交付正文，断流后新分片只接续相同前缀' : '网关拒绝把不同前缀拼接成成功正文',
    async (t) => {
      let pending: ServerResponse | undefined
      const { request, received, gate, attempts } = await setup(t, (res, n) => {
        if (n === 1) {
          pending = res
          res.write(chunk({ content: prefix }))
        } else {
          res.end(chunk({ content: matching ? '正文' : '被替换' }) + chunk({ content: '开头结尾' }) + end())
        }
      })
      const res = await request()
      assert.equal(res.status, 200)
      assert.match(res.headers.get('content-type')!, /text\/event-stream/)
      assert.equal(res.headers.get('x-private'), null)
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
      let data = ''
      // The upstream will not finish or disconnect until a real downstream
      // text delta is received. A buffered relay times out here.
      while (!data.includes(prefix) || !data.endsWith('\n\n')) {
        const part = await reader.read()
        assert.ok(!part.done)
        data += part.value
      }
      assert.equal(received.length, 1)
      assert.deepEqual(deltas(data), [prefix])
      assert.ok(pending && !pending.writableEnded)
      assert.doesNotMatch(data, /response\.completed|response\.failed/)
      pending.end()
      for (;;) {
        const part = await reader.read()
        if (part.done) break
        data += part.value
      }
      assert.equal(received.length, 2)
      assert.equal(received[0].stream, true)
      assert.deepEqual(received[0], received[1])
      assert.deepEqual(deltas(data), matching ? [prefix, '结尾'] : [prefix])
      assert.equal(parse(data).at(-1).type, matching ? 'response.completed' : 'response.failed')
      assert.doesNotMatch(data + JSON.stringify(attempts()), hidden)
      assert.deepEqual(
        attempts().map((a) => a.success),
        [0, matching ? 1 : 0],
      )
      assert.equal(gate.usage.requests, 2)
      assert.equal(gate.usage.missingReports, matching ? 1 : 2)
      if (matching) assert.equal(gate.error, '')
      else {
        assert.doesNotMatch(data, /response\.completed|被替换|结尾/)
        assert.match(gate.error, /不一致/)
      }
    },
  )
}

test('分片工具断流只重试上游，完整工具只交付一次，历史重放被拒但可携结果继续', async (t) => {
  const tool = (id: string, args: string) =>
    chunk({
      tool_calls: [{ index: 0, id, type: 'function', function: { name: 'write_file', arguments: args } }],
    })
  const { request, received, gate, attempts } = await setup(t, (res, n) => {
    if (n === 1) res.end(tool('discarded-call', '{"file":"discarded-args'))
    else if (n === 2)
      res.end(
        tool('accepted', '{"file":"') +
          chunk({ tool_calls: [{ index: 0, function: { arguments: 'a.txt"}' } }] }) +
          end('tool_calls'),
      )
    else res.end(chunk({ content: '已确认' }) + end())
  })
  const first = await request()
  const data = await first.text()
  assert.equal(first.status, 200, gate.error)
  assert.doesNotMatch(data, hidden)
  const calls = parse(data)
    .filter((e) => e.type === 'response.output_item.done')
    .map((e) => e.item)
  assert.equal(calls.length, 1)
  const [call] = calls
  assert.equal(call.type, 'function_call')
  assert.equal(call.call_id, 'accepted')
  assert.equal(call.name, 'write_file')
  assert.equal(call.arguments, '{"file":"a.txt"}')
  assert.deepEqual(parse(data).at(-1).response.output, calls)
  assert.equal(received.length, 2)
  assert.deepEqual(received[0], received[1])
  const retry = attempts()
  assert.ok(retry[0].request)
  assert.equal(retry[0].request, retry[1].request)
  assert.deepEqual(
    retry.map((a) => a.attempt),
    [1, 2],
  )
  assert.deepEqual(
    retry.map((a) => a.success),
    [0, 1],
  )
  const replay = await request()
  assert.equal(replay.status, 409)
  assert.doesNotMatch(await replay.text(), hidden)
  assert.equal(received.length, 2)
  assert.equal(gate.blockedReplays, 1)
  const next = await request([
    ...input,
    call,
    { type: 'function_call_output', call_id: call.call_id, output: 'ok' },
  ])
  assert.equal(next.status, 200, gate.error)
  assert.deepEqual(deltas(await next.text()), ['已确认'])
  assert.equal(received.length, 3)
  assert.deepEqual(received[2].messages.at(-1), { role: 'tool', tool_call_id: 'accepted', content: 'ok' })
  assert.doesNotMatch(JSON.stringify(attempts()), hidden)
  assert.equal(gate.error, '')
})
