// Explicit integration test on an installed client. Never uses the operator's project or provider.
import { Hub } from '../src/core/hub.ts'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { existsSync, rmSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { clients } from '../src/shared/native.ts'
const programs = process.argv.slice(2)
assert.ok(programs.length, 'Specify clients to run, e.g. codex claude opencode')
for (const spec of programs) {
  const [client, executable] = spec.split('=')
  assert.ok(Object.hasOwn(clients, client))
  const root = mkdtempSync(join(tmpdir(), 'axis-live-cli-'))
  const h = new Hub(join(root, 'Workspace'))
  const secret = 'local-test-only'
  let writes = 0,
    followed = false,
    reviewed = false,
    problem = ''
  const api = createServer(async (req, res) => {
    try {
      const body = []
      for await (const part of req) body.push(part)
      const b = JSON.parse(Buffer.concat(body))
      assert.equal(req.url, '/v1/chat/completions')
      assert.equal(req.headers.authorization, 'Bearer ' + secret)
      assert.equal(b.model, 'axis-test-model')
      const input = JSON.stringify(b.messages)
      const tools = b.tools?.map((t) => t.function.name) || []
      const work = input.includes('只执行本次节点')
      const audit = input.includes('独立验收者')
      const returned = b.messages.some((m) => m.role === 'tool')
      let message = { role: 'assistant', content: 'Test' }
      if (work && tools.length && !returned) {
        const name = client === 'codex' ? 'exec_command' : client === 'claude' ? 'Write' : 'write'
        assert.ok(tools.includes(name), 'Missing tool ' + name + ' in ' + tools.join(','))
        const keys = b.tools.find((t) => t.function.name === name).function.parameters?.properties || {}
        const args =
          client === 'codex'
            ? { cmd: 'echo AXIS > HELLO.txt', login: false }
            : {
                [client === 'claude' ? 'file_path' : Object.hasOwn(keys, 'path') ? 'path' : 'filePath']:
                  'HELLO.txt',
                content: 'AXIS\n',
              }
        message = {
          role: 'assistant',
          content: null,
          tool_calls: [
            { type: 'function', id: 'call_axis_test', function: { name, arguments: JSON.stringify(args) } },
          ],
        }
        assert.ok(++writes <= 2)
      } else if (work) {
        followed ||= returned
        message.content = JSON.stringify({ result: '已写入说明', digest: '待核对', changed: ['HELLO.txt'] })
      } else if (audit) {
        reviewed ||= input.includes('HELLO.txt')
        message.content = JSON.stringify({
          outcome: 'pass',
          evidence: '检查候选版本',
          checks: [{ label: '说明', state: 'pass', detail: '文稿存在' }],
        })
      } else if (input.includes('只规划自己的'))
        message.content = JSON.stringify({
          nodes: [{ name: '创建说明', desc: '写入文稿', criteria: '说明' }],
        })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
          usage: { prompt_tokens: 7, completion_tokens: 12 },
        }),
      )
    } catch (e) {
      problem = e.message
      res.writeHead(400).end()
    }
  })
  try {
    api.listen(0, '127.0.0.1')
    await once(api, 'listening')
    const installs = h.engine.native.installs
    if (executable) installs.select(client, resolve(executable))
    const check = await installs.check(client)
    console.log(client, check.version, check.ready, check.reason, check.detected)
    assert.ok(check.ready)
    const pid = await h.create({ name: '测试', prefs: { watch: false, policy: 'local' } })
    const { id: model } = h.models.save({
      name: '测试上游',
      kind: 'chat',
      url: 'http://127.0.0.1:' + api.address().port + '/v1',
      model: 'axis-test-model',
      grade: 'A',
      secret,
      unitIn: 1,
      unitOut: 3,
    })
    const d = h.f.saveDraft(pid, {
      title: '生成文稿',
      goal: '用工具创建 HELLO.txt，内容只有 AXIS',
      standards: ['说明'],
      units: [{ title: '说明', skill: 'coding' }],
    })
    const choice = { client, model }
    const { group } = await h.call('native.launch', {
      pid,
      draft: d.id,
      assignment: { worker: choice, review: choice, files: false },
    })
    const timer = setTimeout(() => h.engine.pause(pid, true), 75000)
    await Promise.all(h.engine.jobs.values())
    clearTimeout(timer)
    const p = h.s.head(pid)
    console.log(
      'result',
      client,
      p.groups[0].stage,
      p.tokens,
      writes,
      followed,
      reviewed,
      problem,
      p.chat.at(-1)?.text?.slice(0, 160),
    )
    assert.equal(p.groups[0].stage, 'done')
    assert.ok(writes && followed && reviewed && p.expense > 0)
    assert.equal(h.s.blob(h.files.latest(pid, group)[0].hash).toString().trim(), 'AXIS')
    assert.ok(!existsSync(join(p.path, 'HELLO.txt')))
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  } finally {
    await h.close()
    api.close()
    api.closeAllConnections()
    rmSync(root, { force: true, recursive: true })
  }
}
