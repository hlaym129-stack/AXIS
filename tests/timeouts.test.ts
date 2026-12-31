import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Hub } from '../src/core/hub'
import { Models } from '../src/core/models'
import { deadlines, type Deadlines } from '../src/core/transport'

const hidden = 'private-thought-never-log'
const secret = 'fixture-local-private-key'
async function setup(
  t: TestContext,
  limits: Partial<Deadlines>,
  serve: (res: ServerResponse, attempt: number) => void,
) {
  const root = mkdtempSync(join(tmpdir(), 'axis-deadline-'))
  const h = new Hub(join(root, 'Workspace'))
  const models = new Models(h.s, h.models.vault, { ...deadlines, total: 5000, ...limits })
  let count = 0
  const server = createServer((req, res) => {
    req.resume()
    serve(res, ++count)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const { id } = models.save({
    url: 'http://127.0.0.1:' + address.port + '/v1',
    kind: 'chat',
    model: 'stub',
    grade: 'A',
    secret,
  })
  const m = h.s.config.models.find((v) => v.id === id)!
  const pid = await h.create({ name: '回环流式时限', prefs: { watch: false, policy: 'local', models: [id] } })
  t.after(async () => {
    models.stop(pid)
    server.close()
    server.closeAllConnections()
    await h.close()
    rmSync(root, { recursive: true, force: true })
  })
  const ask = () => models.ask(pid, m, 'assistant', 'assistant', '小枢对话', '回答', { 测试: true })
  const history = () => {
    const rows = h.s.all('select seq from usage where pid=? order by seq', pid)
    assert.equal(rows.length, count)
    assert.equal(models.streamStatus(pid), undefined)
    assert.equal(models.inflight.size, 0)
    const entries = rows.map((row) => h.s.entry(pid, row.seq).detail)
    assert.ok(!JSON.stringify(entries).includes(hidden))
    assert.ok(!JSON.stringify(entries).includes(secret))
    return entries
  }
  return { models, pid, ask, history, project: () => h.s.head(pid) }
}
function begin(res: ServerResponse) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.flushHeaders()
}
function delta(res: ServerResponse, data: object, usage?: object, end = false) {
  res.write(
    'data: ' +
      JSON.stringify({ choices: [{ index: 0, delta: data, finish_reason: end ? 'stop' : null }], usage }) +
      '\n\n',
  )
  if (end) res.end('data: [DONE]\n\n')
}
function repeat(res: ServerResponse, fn: () => void, interval = 35) {
  const timer = setInterval(fn, interval)
  res.once('close', () => clearInterval(timer))
}
function heartbeat(res: ServerResponse) {
  res.write(': still here\n\nevent: ping\ndata: {}\n\n')
  delta(res, { content: '' })
}
for (const phase of ['headers', 'first'] as const) {
  test(
    phase === 'headers'
      ? '未发送响应头触发响应头时限，重试仍无响应即停止'
      : '只有心跳和空片段不能延长首片期限',
    async (t) => {
      const { ask, history } = await setup(t, { [phase]: 220 }, (res) => {
        if (phase === 'headers') return
        begin(res)
        repeat(res, () => heartbeat(res))
      })
      await assert.rejects(ask(), phase === 'headers' ? /响应头.*超时/ : /首个有效片段.*超时/)
      const rows = history()
      assert.equal(rows.length, 2)
      for (const { stream } of rows) {
        assert.equal(stream.timeout, phase)
        assert.equal(stream.interrupted, true)
        assert.equal(stream.firstDeltaMs, undefined)
        assert.equal(stream.deltas, 0)
        assert.equal(stream.headersMs != null, phase === 'first')
      }
    },
  )
}
test('卡流后空心跳不能续期，失败的可见正文和上游实报用量分别保存，成功回复不拼接旧片段', async (t) => {
  const { ask, history, project } = await setup(t, { idle: 250 }, (res, n) => {
    begin(res)
    if (n === 1) {
      delta(res, { reasoning_content: hidden })
      delta(
        res,
        { content: '部分结果 ' + secret },
        { prompt_tokens: 12, completion_tokens: 5, completion_tokens_details: { reasoning_tokens: 3 } },
      )
      repeat(res, () => heartbeat(res))
    } else delta(res, { content: '重新完成' }, { prompt_tokens: 10, completion_tokens: 7 }, true)
  })
  assert.equal((await ask()).text, '重新完成')
  const rows = history()
  assert.equal(rows.length, 2)
  const [first, second] = rows
  assert.equal(first.stream.timeout, 'idle')
  assert.equal(first.stream.deltas, 2)
  assert.equal(first.partialText, '部分结果 [已隐藏]')
  assert.equal(first.visibleOutput, '')
  assert.equal(first.usage.reasoningTokens, 3)
  assert.equal(first.usage.reported, true)
  assert.equal(second.visibleOutput, '重新完成')
  assert.equal(second.partialText, undefined)
  assert.equal(project().tokens, 34)
})
test('推理和正文增量可持续刷新空闲期限，完整请求允许长于单个空闲窗口', async (t) => {
  const { ask, history } = await setup(t, { idle: 250 }, (res) => {
    begin(res)
    delta(res, { reasoning_content: hidden })
    let count = 0
    repeat(
      res,
      () => {
        count++
        if (count <= 6) delta(res, { reasoning_content: hidden })
        else if (count < 10) delta(res, { content: '片' })
        else delta(res, { content: '尾' }, { prompt_tokens: 5, completion_tokens: 9 }, true)
      },
      55,
    )
  })
  assert.equal((await ask()).text, '片片片尾')
  const rows = history()
  assert.equal(rows.length, 1)
  const { stream } = rows[0]
  assert.equal(stream.timeout, undefined)
  assert.equal(stream.deltas, 11)
  assert.ok(stream.firstTextMs - stream.firstDeltaMs > 250)
  assert.equal(stream.textChars, 4)
})
test('持续输出不能突破总时限，终止后不再发起重试', async (t) => {
  const { ask, history } = await setup(t, { total: 480, idle: 300 }, (res) => {
    begin(res)
    delta(res, { content: '起' })
    repeat(res, () => delta(res, { content: '续' }))
  })
  await assert.rejects(ask(), /总时长.*超时/)
  const rows = history()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].stream.timeout, 'total')
  assert.ok(rows[0].stream.deltas >= 2)
  assert.match(rows[0].partialText, /^起续/)
})
test('已有可见增量时暂停直接取消，无自动重试或超时误报', async (t) => {
  const { models, pid, ask, history } = await setup(t, {}, (res) => {
    begin(res)
    delta(res, { reasoning_content: hidden })
    delta(res, { content: '准备中' })
    repeat(res, () => heartbeat(res))
  })
  const pending = assert.rejects(ask(), /暂停/)
  for (let i = 0; i < 100 && !models.streamStatus(pid)?.textChars; i++) await delay(10)
  assert.equal(models.streamStatus(pid)?.textChars, 3)
  assert.ok(!JSON.stringify(models.streamStatus(pid)).includes(hidden))
  models.stop(pid)
  await pending
  const rows = history()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].stream.timeout, undefined)
  assert.equal(rows[0].partialText, '准备中')
})
