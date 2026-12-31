import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, symlinkSync } from 'node:fs'
const [client, ...args] = process.argv.slice(2)
const emit = (event) => console.log(JSON.stringify(event))
if (args.includes('--version')) {
  console.log(
    { codex: 'codex-cli 0.180.0', claude: '2.1.358 (Claude Code)', opencode: 'opencode v2.7.0' }[client],
  )
  process.exit()
}
if (args.includes('--help')) {
  console.log(
    '--json --model --no-session-persistence --restricted --output-format --sandbox workspace-write --ephemeral --skip-git-repo-check --format --standalone --strict-mcp-config --permission-mode --tools mcp',
  )
  process.exit()
}
const prompt = readFileSync(0, 'utf8')
assert.ok(!JSON.stringify(process.env).includes('upstream-only-secret'))
const token = process.env.AXIS_SESSION_TOKEN
assert.ok(token)
const url =
  client === 'codex'
    ? readFileSync(process.env.CODEX_HOME + '/config.toml', 'utf8').match(/base_url="(.+)"/)[1] + '/responses'
    : client === 'claude'
      ? process.env.ANTHROPIC_BASE_URL + '/v1/messages'
      : JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).provider.axis.options.baseURL + '/chat/completions'
const request = (secret) =>
  fetch(url, {
    method: 'POST',
    body: JSON.stringify({
      model: 'ignore-client-override',
      stream: false,
      input: [{ role: 'user', content: 'ping' }],
      messages: [{ role: 'user', content: 'ping' }],
    }),
    headers: { Authorization: 'Bearer ' + secret },
  })
assert.equal((await request('wrong')).status, 403)
const response = await request(token)
if (!response.ok) process.exit(1)
const resultJSON = await response.json()
const model =
  client === 'codex'
    ? resultJSON.output[0].content[0].text
    : client === 'claude'
      ? resultJSON.content[0].text
      : resultJSON.choices[0].message.content
const context = JSON.parse(prompt.split('以下为任务资料 JSON\n').at(-1))
const write = !!context.本次节点
assert.ok(prompt.includes('星枢'))
assert.ok(!args.join(' ').includes('星枢'))
assert.ok(!process.env.AXIS_TEST_DIR)
assert.ok(!existsSync('secret.txt'))
assert.ok(!existsSync('.env'))
assert.ok(!existsSync('skip.txt'))
assert.ok(!prompt.includes('do-not-send'))
if (client === 'codex') assert.ok(args.includes(write ? 'workspace-write' : 'read-only'))
if (client === 'claude')
  assert.ok(args.includes('--restricted') && args.includes(write ? 'acceptEdits' : 'dontAsk'))
if (client === 'opencode') {
  assert.ok(args.includes('--standalone'))
  assert.equal(JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).permission.edit, write ? 'allow' : 'deny')
}
if (model === 'bad-auth') {
  emit({ type: 'turn.failed', error: { message: '401 Unauthorized Bearer secret-session' } })
  process.exit(1)
}
if (model === 'malformed') {
  console.log('{"oops":"bad"}')
  process.exit()
}
let result
if (prompt.includes('只规划自己的')) {
  result = { nodes: [{ name: '创建说明', desc: '按要求修改文件', criteria: '核对说明' }] }
} else if (write) {
  if (model === 'wait') {
    emit({ type: 'item.started', item: { type: 'command_execution' } })
    setInterval(() => {}, 500)
    await new Promise(() => {})
  }
  if (model === 'linked') symlinkSync('/etc/hosts', 'HELLO.txt')
  else if (model === 'copy') {
    assert.equal(readFileSync('HELLO.txt', 'utf8'), 'first')
    writeFileSync('HELLO.txt', 'edited')
  } else if (model === 'pretend') {
    // Report a file that the client never wrote.
  } else writeFileSync('HELLO.txt', 'candidate')
  if (client === 'codex') {
    emit({ type: 'item.started', item: { type: 'command_execution', command: 'never-record' } })
    emit({ type: 'item.completed', item: { type: 'reasoning', text: 'never-record' } })
    emit({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'never-record' } })
  }
  if (client === 'claude')
    emit({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'Write', input: { data: 'never-record' } }] },
    })
  if (client === 'opencode')
    emit({ type: 'tool_use', part: { tool: 'write', state: { status: 'completed' } } })
  result = { result: '说明已完成', digest: '已处理', changed: ['HELLO.txt'] }
} else if (prompt.includes('独立验收者')) {
  assert.match(readFileSync('HELLO.txt', 'utf8'), /edited|candidate/)
  if (model === 'unsafe') writeFileSync('HELLO.txt', 'tampered')
  result = {
    outcome: 'pass',
    evidence: '核实内容',
    checks: [{ label: '说明', state: 'pass', detail: '文件内容存在' }],
  }
} else throw Error('Unexpected phase')
const text = JSON.stringify(result)
if (client === 'codex') {
  emit({ type: 'item.completed', item: { type: 'agent_message', text } })
  emit({ type: 'turn.completed', usage: { input_tokens: 8, output_tokens: 5 } })
} else if (client === 'claude') {
  emit({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: text,
    usage: { input_tokens: 8, output_tokens: 5 },
  })
} else {
  emit({ type: 'step_start' })
  emit({ type: 'text', part: { text } })
  emit({ type: 'step_finish', part: { reason: 'stop', tokens: { input: 8, output: 5 } } })
}
if (model === 'partial') process.exit(1)
