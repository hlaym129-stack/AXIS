import assert from 'node:assert/strict'
import { createServer, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import { Hub } from '../src/core/hub'
import { Gateway } from '../src/core/gateway'
import { readBody } from '../src/core/bridge'

function answer(res: ServerResponse, content: string, finish_reason = 'stop') {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(
    JSON.stringify({
      usage: { prompt_tokens: 9, completion_tokens: 4 },
      choices: [{ message: { content }, finish_reason }],
    }),
  )
}
async function setup(t: TestContext, send: (res: ServerResponse, i: number) => void) {
  const root = mkdtempSync(join(tmpdir(), 'axis-recover-'))
  const h = new Hub(join(root, 'Workspace'))
  const received: any[] = []
  const server = createServer(async (req, res) => {
    received.push({ headers: req.headers, body: await readBody(req) })
    send(res, received.length)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await h.close()
    server.close()
    server.closeAllConnections()
    rmSync(root, { recursive: true, force: true })
  })
  const url = 'http://127.0.0.1:' + (server.address() as any).port + '/v1'
  const config = {
    model: 'primary',
    kind: 'chat',
    grade: 'A',
    unitIn: 1,
    unitOut: 2,
    url,
    secret: 'test-only-primary',
  }
  const { id } = h.models.save(config)
  const model = h.s.config.models.find((x) => x.id === id)!
  const pid = await h.create({ name: '本机恢复测试', prefs: { watch: false, policy: 'local', models: [id] } })
  const ask = (limit = 128) =>
    h.models.ask(
      pid,
      model,
      'assistant',
      'assistant',
      '请求测试',
      '请给出答复',
      { 已知标准: ['必须保留'], 最近动态: ['a', 'b', 'c', 'd', 'e'] },
      limit,
    )
  const attempts = () => h.s.all('select * from usage where pid=? order by seq', pid)
  return { h, pid, ask, attempts, config, model, received }
}

test('空正文重试保留验收标准，失败用量与成功用量均记账', async (t) => {
  const { h, pid, ask, received, attempts } = await setup(t, (res, i) => answer(res, i === 1 ? '  ' : '完成'))
  assert.equal((await ask()).text, '完成')
  assert.equal(received.length, 2)
  const data = JSON.parse(received[1].body.messages[1].content)
  assert.deepEqual(data.已知标准, ['必须保留'])
  assert.equal(data.最近动态.length, 3)
  const rows = attempts()
  assert.deepEqual(
    rows.map((x) => [x.tin, x.tout, x.success]),
    [
      [9, 4, 0],
      [9, 4, 1],
    ],
  )
  assert.equal(h.s.head(pid).tokens, 26)
  assert.equal(h.s.head(pid).expense, 34e-6)
  const retried = h.s.entry(pid, rows[1].seq)
  assert.equal(retried.detail.attempt, 2)
  assert.match(retried.title, /自动重试/)
  assert.equal(h.models.inflight.size, 0)
})
test('原生网关仅重试未获得完整结果的上游推理，保留工具和关联并提高一次输出上限', async (t) => {
  const { h, pid, received, model, attempts } = await setup(t, (res, i) =>
    answer(res, i === 1 ? '' : '完成', i === 1 ? 'length' : 'stop'),
  )
  const gate = new Gateway(
    h.models,
    {
      pid,
      model,
      actor: 'worker',
      client: 'opencode',
      role: 'worker',
      files: false,
      skill: 'logic',
      group: 'test',
    },
    new AbortController().signal,
  )
  try {
    const { url, token } = await gate.open()
    const messages = [
      { role: 'user', content: '请求' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'one', type: 'function', function: { name: 'read', arguments: '{}' } }],
      },
      { role: 'tool', tool_call_id: 'one', content: '已读取' },
    ]
    const res = await fetch(url + '/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify({ messages, max_tokens: 1024 }),
    })
    assert.equal(res.status, 200)
    await res.body?.cancel()
    assert.equal(gate.usage.requests, 2)
    assert.equal(gate.usage.tin, 18)
    assert.deepEqual(
      received.map((x) => x.body.max_tokens),
      [1024, 2048],
    )
    assert.deepEqual(received[1].body.messages.slice(-3), messages)
    assert.deepEqual(
      attempts().map((x) => x.success),
      [0, 1],
    )
  } finally {
    await gate.close()
  }
})
async function withReadGateway(
  t: TestContext,
  send: (res: ServerResponse, i: number) => void,
  mergeReads = true,
) {
  const fixture = await setup(t, send)
  const { h, pid, model } = fixture
  const gate = new Gateway(
    h.models,
    {
      pid,
      model,
      actor: 'worker',
      client: 'opencode',
      role: 'worker',
      files: false,
      skill: 'logic',
      group: 'test',
      compact: true,
      phase: 'execute',
      mergeReads,
    },
    new AbortController().signal,
  )
  const { url, token } = await gate.open()
  t.after(() => gate.close())
  const request = async (messages: unknown[] = [{ role: 'user', content: '读取文件' }]) => {
    const res = await fetch(url + '/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify({
        messages,
        tools: ['read', 'write'].map((name) => ({ type: 'function', function: { name } })),
      }),
    })
    const body = (await res.json()) as any
    assert.equal(res.status, 200, gate.error)
    return body.choices[0].message
  }
  return { ...fixture, gate, request }
}

test('网关只合并同批纯读取的相同参数，保留首个编号和已有工具历史，推理用量不另收费', async (t) => {
  const call = (id: string, name = 'read', offset = 0) => ({
    id,
    type: 'function',
    function: { name, arguments: JSON.stringify({ filePath: 'demo.txt', offset }) },
  })
  const first = call('first'),
    duplicate = call('duplicate'),
    range = call('range', 'read', 20)
  const mixed = [first, call('edit', 'write'), duplicate]
  const batches = [[first, duplicate, range], [first, range], mixed, [first, duplicate]].map((batch, i) =>
    i ? batch.map((c) => ({ ...c, id: c.id + '-' + i })) : batch,
  )
  const { gate, h, pid, attempts, received, request } = await withReadGateway(t, (res, i) => {
    const message = { content: i === 4 ? '先读取' : '', tool_calls: batches[i - 1] }
    const details = i % 2 ? 'completion_tokens_details' : 'output_tokens_details'
    res.end(
      JSON.stringify({
        usage: { prompt_tokens: 9, completion_tokens: 4, [details]: { reasoning_tokens: i - 1 } },
        choices: [{ message, finish_reason: 'tool_calls' }],
      }),
    )
  })
  const history = [
    { role: 'assistant', content: '', tool_calls: [call('a'), call('b')] },
    { role: 'tool', tool_call_id: 'a', content: '甲' },
    { role: 'tool', tool_call_id: 'b', content: '乙' },
  ]
  assert.deepEqual((await request(history)).tool_calls, [first, range])
  assert.deepEqual(received[0].body.messages, history)
  for (const [i, batch] of batches.slice(1).entries())
    assert.deepEqual((await request([{ role: 'user', content: '独立读取 ' + i }])).tool_calls, batch)
  assert.equal(gate.mergedReads, 1)
  assert.equal(gate.usage.requests, 4)
  assert.equal(gate.usage.tout, 16)
  assert.equal(gate.usage.reasoningTokens, 6)
  assert.notEqual(gate.usage.reportedReasoning, false)
  assert.deepEqual(
    attempts().map((x) => h.s.entry(pid, x.seq).detail.usage.reasoningTokens),
    [0, 1, 2, 3],
  )
  assert.equal(h.s.head(pid).tokens, 52)
  assert.equal(h.s.head(pid).expense, 68e-6)
})

test('关掉合并保留同批读取，推理用量缺失、为负、越界或类型异常均不计', async (t) => {
  const invalid = [undefined, -1, 5, 1.5, '3', null]
  const calls = (i: number) =>
    ['a', 'b'].map((id) => ({
      id: id + '-' + i,
      type: 'function',
      function: { name: 'read', arguments: '{"path":"demo.txt"}' },
    }))
  const { gate, h, pid, attempts, request } = await withReadGateway(
    t,
    (res, i) => {
      res.end(
        JSON.stringify({
          usage: {
            prompt_tokens: 9,
            completion_tokens: 4,
            completion_tokens_details: { reasoning_tokens: invalid[i - 1] },
          },
          choices: [{ message: { content: '', tool_calls: calls(i) }, finish_reason: 'tool_calls' }],
        }),
      )
    },
    false,
  )
  for (let i = 0; i < invalid.length; i++)
    assert.deepEqual((await request([{ role: 'user', content: '读取 ' + i }])).tool_calls, calls(i + 1))
  assert.equal(gate.mergedReads, 0)
  assert.equal(gate.usage.reasoningTokens, undefined)
  assert.equal(gate.usage.reportedReasoning, false)
  for (const row of attempts()) assert.equal(h.s.entry(pid, row.seq).detail.usage.reasoningTokens, undefined)
  assert.equal(h.s.head(pid).tokens, invalid.length * 13)
})

test('备用仅选项目显式授权、同源同接口同用途模型，使用对应密钥且不更改偏好', async (t) => {
  const { h, pid, ask, received, config, model, attempts } = await setup(t, (res, i) =>
    answer(res, i === 3 ? '完成' : ''),
  )
  const extra = [
    { model: 'other-url', url: config.url + '/other' },
    { model: 'disabled', enabled: false },
    { model: 'blocked', skills: { logic: 'off' } },
    { model: 'wrong-role', roles: ['review'] },
    { model: 'alternate', secret: 'test-only-other' },
  ].map((x) => h.models.save({ ...config, ...x }).id)
  h.models.save({ ...config, model: 'not-in-project' })
  await h.call('project', { pid, prefs: { models: [model.id, ...extra] } })
  assert.equal((await ask()).text, '完成')
  assert.deepEqual(
    received.map((x) => x.body.model),
    ['primary', 'primary', 'alternate'],
  )
  assert.equal(received[2].headers.authorization, 'Bearer test-only-other')
  const rows = attempts()
  assert.equal(rows[2].model, extra.at(-1))
  assert.equal(h.s.entry(pid, rows[2].seq).detail.fallback, true)
  assert.equal(h.s.config.assistantModel, undefined)
  assert.ok(!JSON.stringify(h.s.logs(pid).map((x) => h.s.entry(pid, x.seq))).includes('test-only-'))
})
test('连续空响应只重试一次，不默认授权其他模型', async (t) => {
  const { h, pid, ask, received, config } = await setup(t, (res) => answer(res, ''))
  h.models.save({ ...config, model: 'not-allowed' })
  await h.call('project', { pid, prefs: { models: [] } })
  await assert.rejects(ask(), /上游没有返回/)
  assert.deepEqual(
    received.map((x) => x.body.model),
    ['primary', 'primary'],
  )
})
test('429 和 503 有限退避，权限失败、拒绝内容与超长 Retry-After 不会再发', async (t) => {
  const { ask, received, attempts } = await setup(t, (res, i) => {
    if (i === 3) return answer(res, '恢复')
    if (i === 5) return answer(res, '', 'content_filter')
    res.writeHead(i === 2 ? 503 : i === 4 ? 403 : 429, i === 6 ? { 'retry-after': '60' } : {})
    res.end('rate limited')
  })
  assert.equal((await ask()).text, '恢复')
  await assert.rejects(ask(), /403/)
  await assert.rejects(ask(), /未接受/)
  await assert.rejects(ask(), /429/)
  assert.equal(received.length, 6)
  assert.deepEqual(
    attempts().map((x) => x.success),
    [0, 0, 1, 0, 0, 0],
  )
})
test('空响应已计费用，重试前再次检查预算', async (t) => {
  const { h, pid, ask, received, model } = await setup(t, (res) => answer(res, '', 'length'))
  h.models.save({ ...model, unitIn: 0 })
  await h.call('project', { pid, prefs: { limit: 20e-6 } })
  await assert.rejects(ask(8), /预算/)
  assert.equal(h.s.head(pid).expense, 8e-6)
  assert.equal(received.length, 1)
})
test('退避时暂停能取消在途请求，权限被撤销后不会继续发送', async (t) => {
  const { h, pid, ask, received, attempts, model } = await setup(t, (res) => answer(res, ''))
  for (const n of [1, 2]) {
    const pending = ask()
    for (let i = 0; i < 40 && attempts().length < n; i++)
      await new Promise((resolve) => setTimeout(resolve, 5))
    if (n === 1) h.models.stop(pid)
    else h.models.save({ ...model, enabled: false })
    await assert.rejects(pending)
  }
  assert.equal(received.length, 2)
  assert.equal(h.models.inflight.size, 0)
})
test('收到正文前的连接中断可以恢复，失败尝试标记用量缺失', async (t) => {
  const { h, pid, ask, attempts } = await setup(t, (res, i) =>
    i === 1 ? res.destroy() : answer(res, '完成'),
  )
  assert.equal((await ask()).text, '完成')
  const rows = attempts()
  assert.deepEqual(
    rows.map((x) => x.success),
    [0, 1],
  )
  assert.equal(h.s.entry(pid, rows[0].seq).detail.usage.reported, false)
  assert.equal(h.s.head(pid).tokens, 13)
})

async function simulateVerdict(t: TestContext, replies: string[], phase: 'review' | 'execute' = 'review') {
  const { h, pid, model, attempts, received } = await setup(t, (res, i) => answer(res, replies[i - 1] ?? ''))
  const gate = new Gateway(
    h.models,
    {
      pid,
      model,
      actor: 'native',
      client: 'claude',
      role: phase === 'review' ? 'review' : 'worker',
      files: false,
      skill: 'logic',
      group: 'test',
      compact: true,
      phase,
    },
    new AbortController().signal,
  )
  try {
    const { url, token } = await gate.open()
    const res = await fetch(url + '/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': token },
      body: JSON.stringify({
        system: '依据给定候选证据回答',
        messages: [{ role: 'user', content: 'test data' }],
        max_tokens: 1024,
      }),
    })
    const body = (await res.json()) as any
    return { gate, h, pid, received, rows: attempts(), status: res.status, text: body.content?.[0]?.text }
  } finally {
    await gate.close()
  }
}

const malformedVerdict = '{"outcome":"fail","evidence":"原始候选"},"findings":[]}'
test('只读验收 JSON 提前闭合时保留证据重试，采用第二次原文且分开计量', async (t) => {
  const valid = '{"outcome":"fail","evidence":"边界不符","findings":[]}'
  const { status, text, received, rows, h, pid } = await simulateVerdict(t, [malformedVerdict, valid])
  assert.equal(status, 200)
  assert.equal(text, valid)
  assert.equal(received.length, 2)
  assert.match(JSON.stringify(received[1].body), /一个语法完整的 JSON 对象/)
  assert.deepEqual(received[1].body.messages.at(-1), received[0].body.messages.at(-1))
  assert.deepEqual(
    rows.map((x) => x.success),
    [0, 1],
  )
  assert.equal(h.s.head(pid).tokens, 26)
  assert.match(h.s.entry(pid, rows[1].seq).detail.retryReason, /JSON/)
})
test('连续非法 JSON 拒绝生成验收结论，执行节点不自动重放', async (t) => {
  const result = await simulateVerdict(t, [malformedVerdict, malformedVerdict])
  assert.equal(result.status, 400)
  assert.equal(result.gate.usage.requests, 2)
  assert.match(result.gate.error, /JSON/)
  const exec = await simulateVerdict(t, [malformedVerdict], 'execute')
  assert.equal(exec.gate.usage.requests, 1)
  assert.equal(exec.text, malformedVerdict)
})

test('已有标准的精简分工只需返回本方交付要求，保留原目标、过程和主观标记', async (t) => {
  const { h, pid, received } = await setup(t, (res) =>
    answer(
      res,
      JSON.stringify({
        units: [{ title: '交付说明', skill: 'writing', scope: '编写文档', criteria: ['包含两个示例'] }],
      }),
    ),
  )
  const draft = {
    title: '文档',
    goal: '为读者准备可用说明',
    standards: [
      { text: '清晰易读', manual: true },
      { text: '包含两个示例', manual: false },
    ],
    constraints: ['先征求使用者意见'],
  }
  const d = await h.call('draft.outline', { pid, draft })
  assert.equal(d.goal, draft.goal)
  assert.deepEqual(d.constraints, draft.constraints)
  assert.deepEqual(d.units[0].criteria, ['包含两个示例'])
  assert.deepEqual(
    d.standards.map((x: any) => ({ text: x.text, manual: x.manual })),
    draft.standards,
  )
  assert.equal(received[0].body.max_tokens, 8400)
  assert.match(received[0].body.messages[0].content, /只分配交付物/)
  for (const opts of [{ daily: 1 }, { limit: 1, daily: 0 }, { limit: 0, compactContext: false }]) {
    h.s.commit(pid, { type: 'setting', title: '测试预算', actor: 'human' }, (p) => {
      Object.assign(p.prefs, opts)
    })
    await h.call('draft.outline', { pid, draft })
    assert.equal(received.at(-1).body.max_tokens, 4200)
  }
})

test('Codex 小型改动只追加新回执，保留工具历史，禁用精简或复制源文件时不回传', async (t) => {
  const { h, pid, received, model } = await setup(t, (res) => answer(res, '完成'))
  let probe = 0,
    snapshot = '[{"file":"a.txt","content":"写入"}]'
  const route = {
    pid,
    model,
    actor: 'worker',
    client: 'codex' as const,
    role: 'worker' as const,
    skill: 'logic' as const,
    group: 'test',
    files: false,
    phase: 'execute' as const,
    compact: true,
    readback: () => {
      probe++
      return snapshot
    },
  }
  const gate = new Gateway(h.models, route, new AbortController().signal)
  try {
    const { url, token } = await gate.open()
    const call = async (tool = true) => {
      const input: any[] = [{ role: 'user', content: '修改文档' }]
      if (tool)
        input.push(
          { type: 'function_call', call_id: 'x', arguments: '{}', name: 'exec_command' },
          { type: 'function_call_output', call_id: 'x', output: '原始结果' },
        )
      const res = await fetch(url + '/v1/responses', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token },
        body: JSON.stringify({
          input,
          tools: [{ type: 'function', name: 'exec_command', parameters: { type: 'object' } }],
        }),
      })
      assert.equal(res.status, 200)
      await res.body?.cancel()
      const msgs = received.at(-1).body.messages
      if (tool) assert.deepEqual(msgs[2], { role: 'tool', content: '原始结果', tool_call_id: 'x' })
      return msgs.at(-1).content
    }
    assert.equal(await call(false), '修改文档')
    assert.equal(probe, 0)
    assert.ok((await call()).endsWith(snapshot))
    assert.equal(await call(), '原始结果')
    snapshot = '[{"file":"a.txt","content":"修订"}]'
    assert.ok((await call()).endsWith(snapshot))
    route.compact = false
    assert.equal(await call(), '原始结果')
    route.compact = true
    route.files = true
    h.models.save({ ...model, allowFiles: true })
    h.s.commit(pid, { type: 'setting', title: '复制项目资料', actor: 'human' }, (p) => {
      p.prefs.fileContext = true
    })
    assert.equal(await call(), '原始结果')
    assert.equal(probe, 3)
    assert.equal(gate.receipts, 2)
  } finally {
    await gate.close()
  }
})

test('拒绝用量参数时先保留流式，仅在明确不支持时退回整包 JSON', async (t) => {
  const { ask, received, attempts } = await setup(t, (res, i) => {
    if (i === 3) return answer(res, '完成')
    res.writeHead(i === 1 ? 422 : 400).end(
      JSON.stringify({
        error: { message: i === 1 ? 'unknown stream_options include_usage' : 'stream is not supported' },
      }),
    )
  })
  assert.equal((await ask()).text, '完成')
  assert.deepEqual(
    received.map(({ body }) => [body.stream, body.stream_options]),
    [
      [true, { include_usage: true }],
      [true, undefined],
      [false, undefined],
    ],
  )
  assert.deepEqual(
    attempts().map((x) => x.success),
    [0, 0, 1],
  )
  assert.deepEqual(received[0].body.messages, received[2].body.messages)
})
test('权限失败即终止，不能借流式参数降级重试', async (t) => {
  const { ask, received } = await setup(t, (res) => {
    res.writeHead(403).end('stream_options not supported')
  })
  await assert.rejects(ask(), /HTTP 403/)
  assert.equal(received.length, 1)
})
test('整包工具响应也阻止同一会话重发，上游只请求一次', async (t) => {
  const { gate, received, request } = await withReadGateway(t, (res) => {
    const tool_calls = [
      { id: 'write1', type: 'function', function: { name: 'write', arguments: '{"path":"demo.txt"}' } },
    ]
    res.end(JSON.stringify({ choices: [{ message: { tool_calls }, finish_reason: 'tool_calls' }] }))
  })
  assert.equal((await request()).tool_calls.length, 1)
  await assert.rejects(request(), (e: any) => e.actual === 409)
  assert.equal(received.length, 1)
  assert.equal(gate.blockedReplays, 1)
})
