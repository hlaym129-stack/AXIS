import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { Hub } from '../src/core/hub'
import { WorkCopy } from '../src/core/native'
import { focusRequest } from '../src/core/focus'
import { Events, flags, target } from '../src/core/clients'
import { clientIDs, type Client } from '../src/shared/native'
// @ts-expect-error Shared with the packaged Electron smoke test.
import { fixture } from './gateway-fixture.mjs'

async function setup(t: TestContext, copy = false) {
  const root = mkdtempSync(join(tmpdir(), 'axis-native-test-'))
  const h = new Hub(join(root, 'Workspace'))
  t.after(async () => {
    await h.close()
    rmSync(root, { force: true, recursive: true })
  })
  for (const id of clientIDs) {
    const path = join(root, 'test agent ' + id)
    writeFileSync(
      path,
      '#!/bin/sh\nexec "' +
        process.execPath +
        '" "' +
        resolve('tests/client-fixture.mjs') +
        '" ' +
        id +
        ' "$@"\n',
      { mode: 0o700 },
    )
    h.engine.native.installs.select(id, path)
  }
  const { config, server, received } = await fixture()
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const models = new Map<string, string>()
  for (const model of [
    'normal',
    'copy',
    'bad-auth',
    'malformed',
    'partial',
    'linked',
    'pretend',
    'unsafe',
    'wait',
  ])
    models.set(model, h.models.save({ ...config, model }).id)
  const pid = await h.create({ name: '原生任务', prefs: { watch: false, fileContext: copy } })
  const dir = h.s.head(pid).path
  writeFileSync(join(dir, 'secret.txt'), 'do-not-send')
  writeFileSync(join(dir, 'skip.txt'), 'do-not-send')
  writeFileSync(join(dir, '.axisignore'), 'skip.txt\n')
  writeFileSync(join(dir, '.env'), 'do-not-send')
  if (copy) writeFileSync(join(dir, 'HELLO.txt'), 'first')
  h.files.scan(pid, true)
  const draft = h.f.saveDraft(pid, {
    title: '说明',
    goal: '整理说明 $(exit 1)',
    standards: ['说明'],
    units: [{ title: '工作' }],
  }).id
  const start = (worker: Client, model = '', review: Client = 'claude', reviewModel = '') =>
    h.call('native.launch', {
      pid,
      draft,
      assignment: {
        worker: { client: worker, model: models.get(model) || model },
        review: { client: review, model: models.get(reviewModel) || reviewModel },
        files: copy,
      },
    })
  return { h, pid, dir, draft, start, models, received: received as string[], config }
}
test('直接委托跨客户端验收、仅用副本、工具事件脱敏、合入仍需人工确认', async (t) => {
  const { h, pid, start, dir } = await setup(t, true)
  const { group } = await start('codex', 'copy')
  await Promise.all(h.engine.jobs.values())
  const p = h.s.head(pid)
  assert.equal(p.groups[0].stage, 'done', p.chat.at(-1)?.text)
  assert.equal(p.agents.length, 2)
  assert.match(p.agents[0].source, /Codex/)
  assert.match(p.agents[1].source, /Claude Code/)
  assert.equal(p.tokens, 39)
  assert.equal(p.audits[0].outcome, 'pass')
  assert.equal(readFileSync(join(dir, 'HELLO.txt'), 'utf8'), 'first')
  const logs = h.s.logs(pid).map((l) => h.s.entry(pid, l.seq))
  assert.ok(logs.some((l) => l.title.includes('执行命令')))
  assert.ok(!JSON.stringify(logs).includes('never-record'))
  const preview = h.files.preview(pid, { group })
  h.files.apply(pid, preview.key, ['HELLO.txt'])
  assert.equal(readFileSync(join(dir, 'HELLO.txt'), 'utf8'), 'edited')
})
for (const [worker, review] of [
  ['claude', 'opencode'],
  ['opencode', 'codex'],
] as const)
  test(worker + ' 启动真实子进程并交给 ' + review + ' 验收', async (t) => {
    const { h, pid, start, dir } = await setup(t)
    const { group } = await start(worker, '', review)
    await Promise.all(h.engine.jobs.values())
    const p = h.s.head(pid)
    assert.equal(p.groups[0].stage, 'done', p.chat.at(-1)?.text)
    assert.equal(h.files.latest(pid, group).length, 1)
    assert.equal(p.agents.length, 2)
    assert.ok(!existsSync(join(dir, 'HELLO.txt')))
  })
test('只接受已知客户端、受限模型标识、本机授权和允许的项目策略', async (t) => {
  const { h, pid, draft, start } = await setup(t)
  await assert.rejects(h.call('launch', { pid, draft, method: 'native' }))
  await assert.rejects(start('codex', '--bad'))
  await assert.rejects(start('opencode', 'unknown'))
  await assert.rejects(h.call('native.launch', { pid, draft, assignment: { worker: { client: 'sh' } } }))
  await assert.rejects(
    h.call('native.launch', {
      pid,
      draft,
      assignment: { worker: { client: 'codex' }, review: { client: 'claude' }, files: true },
    }),
  )
  assert.equal(h.s.head(pid).drafts.length, 1)
  await h.call('project', { pid, prefs: { policy: 'local', models: ['missing'] } })
  await assert.rejects(start('codex'), /模型/)
  assert.equal((await h.call('native.check', { client: 'opencode' })).version, '2.7.0')
  assert.throws(() => target({ client: 'codex', model: 'x $(echo)' }))
  assert.ok(!flags({ client: 'opencode', model: 'test/test' }, false, '1.19.6').includes('--standalone'))
})
test('认证失败、半截响应、未实际写入、链接、只读验收越权均停止，不覆盖原项目', async (t) => {
  for (const mode of ['bad-auth', 'malformed', 'partial', 'linked', 'pretend', 'unsafe']) {
    const { h, pid, start, dir } = await setup(t)
    const { group } = await start('codex', mode, 'claude', mode === 'unsafe' ? mode : '')
    await Promise.all(h.engine.jobs.values())
    const p = h.s.head(pid)
    assert.equal(p.paused, true, mode)
    assert.notEqual(p.groups[0].stage, 'done')
    assert.equal(h.files.latest(pid, group).length, mode === 'unsafe' ? 1 : 0)
    assert.ok(!existsSync(join(dir, 'HELLO.txt')))
    if (mode === 'bad-auth') {
      assert.match(p.chat.at(-1)!.text, /401/)
      assert.ok(!JSON.stringify(p).includes('secret-session'))
    }
  }
})
test('暂停终止当前进程，节点保留，继续后接着同一个节点执行', async (t) => {
  const { h, pid, start } = await setup(t)
  await start('codex', 'wait')
  const end = Date.now() + 5000
  while (!h.s.logs(pid).some((x) => x.title.includes('开始 · 执行命令')) && Date.now() < end) await delay(20)
  const node = h.s.head(pid).threads[0].nodes[0]
  assert.equal(node.state, 'active')
  await h.call('pause', { pid, value: true })
  await Promise.all(h.engine.jobs.values())
  assert.equal(h.s.head(pid).threads[0].nodes[0].state, 'active')
  await h.call('native.update', {
    pid,
    group: h.s.head(pid).groups[0].id,
    assignment: { worker: { client: 'opencode' }, review: { client: 'codex' } },
  })
  await h.call('pause', { pid, value: false })
  await Promise.all(h.engine.jobs.values())
  const p = h.s.head(pid)
  assert.equal(p.groups[0].stage, 'done', p.chat.at(-1)?.text)
  assert.match(p.agents[0].source, /^OpenCode/)
  assert.equal(p.threads[0].nodes[0].id, node.id)
  assert.equal(p.threads[0].nodes.length, 1)
})
test('客户端错误不能被后续文本掩盖，缺少结束事件不得通过', () => {
  const events = new Events('claude', () => {})
  events.accept(
    JSON.stringify({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      result: 'Not logged in',
    }),
  )
  assert.throws(() => events.result(), /上游/)
  const other = new Events('codex', () => {})
  other.accept(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{}' } }))
  assert.throws(() => other.result())
})
test('网关锁定星枢模型和项目权限，框架能力修正参与自动匹配，按真实模型归集用量', async (t) => {
  const { h, pid, draft, models, received } = await setup(t, true)
  const id = models.get('copy')!
  await h.call('project', { pid, prefs: { models: [id], policy: 'local', limit: 1 } })
  const auto = { client: 'codex', model: '', auto: true }
  const raw = { worker: auto, review: auto, files: true }
  const native = h.engine.native
  const p = h.s.head(pid)
  const units = [{ title: '实现', skill: 'coding' as const, scope: '编写代码' }]
  const a = await native.validate(p, raw, units)
  assert.equal(a.routes![0].worker.client, 'codex')
  assert.equal(a.routes![0].worker.model, id)
  await h.call('native.configure', { client: 'codex', overrides: { terminal: false, files: false } })
  await h.call('native.check', { client: 'codex' })
  assert.equal(native.installs.get('codex').overrides.files, false)
  assert.equal(native.installs.get('codex').probe?.detected.files, true)
  const b = await native.validate(p, raw, units)
  assert.equal(b.routes![0].worker.client, 'opencode')
  await h.call('native.configure', { client: 'opencode', enabled: false })
  const c = await native.validate(p, raw, units)
  assert.equal(c.routes![0].worker.client, 'claude')
  await h.call('native.launch', { pid, draft, assignment: raw })
  await Promise.all(h.engine.jobs.values())
  assert.equal(h.s.head(pid).groups[0].stage, 'done')
  assert.deepEqual(received, ['copy', 'copy', 'copy'])
  assert.equal(
    h.s.usage(pid).every((x) => x.model === id),
    true,
  )
  assert.ok(Math.abs(h.s.head(pid).expense - 54e-6) < 1e-10)
  assert.ok(!JSON.stringify(h.s.logs(pid).map((x) => h.s.entry(pid, x.seq))).includes('upstream-only-secret'))
})
test('模型停用、项目预算与专项限制拦截调用，未使用框架凭据兜底', async (t) => {
  const { h, pid, start, received, models, config } = await setup(t)
  h.models.save({ ...config, id: models.get('normal'), enabled: false })
  await assert.rejects(start('codex', 'normal'), /模型/)
  h.models.save({ ...config, id: models.get('normal'), enabled: true, skills: { logic: 'off' } })
  await assert.rejects(start('codex', 'normal'), /模型/)
  await h.call('project', { pid, prefs: { daily: 0.00001 } })
  await start('codex', 'copy')
  await Promise.all(h.engine.jobs.values())
  assert.equal(h.s.head(pid).paused, true)
  assert.match(h.s.head(pid).chat.at(-1)!.text, /预算/)
  assert.deepEqual(received, [])
})
test('自定义框架按协议检测，移除登记不会移除外部程序', async (t) => {
  const { h } = await setup(t)
  const cli = h.engine.native.installs
  const path = cli.require('claude')
  const id = cli.add('自定义执行者', 'claude', path)
  assert.equal((await cli.check(id)).ready, true)
  assert.equal(cli.get(id).extra, true)
  await cli.manage(id, 'remove')
  assert.ok(existsSync(path))
  assert.throws(() => cli.get(id))
  await assert.rejects(cli.manage('claude', 'remove'), /外部/)
})

test('小型候选文件按原始内容进入验收，大范围复制与关闭精简保留工具核对', async (t) => {
  for (const [copy, optimize] of [
    [false, true],
    [true, true],
    [false, false],
  ] as const) {
    const { h, pid, start } = await setup(t, copy)
    await h.call('project', { pid, prefs: { compactContext: optimize } })
    await start('codex', copy ? 'copy' : '')
    await Promise.all(h.engine.jobs.values())
    const log = h.s.logs(pid).find((l) => l.type === 'model' && l.title.includes('单元验收'))
    assert.ok(log)
    const data = h.s.entry(pid, log.seq).detail
    const ctx = JSON.parse(data.messages[0].content.split('以下为任务资料 JSON\n').at(-1))
    if (!copy && optimize) {
      assert.equal(data.focus.snapshot, true)
      assert.deepEqual(ctx.候选文件全文, [{ file: 'HELLO.txt', content: 'candidate' }])
    } else {
      assert.equal(ctx.候选文件全文, undefined)
      assert.equal(data.focus?.phase, optimize ? 'read' : undefined)
    }
  }
})

for (const overLimit of [false, true]) {
  test(
    '原生返工保留写入工具，' + (overLimit ? '超过容量回退到文件工具' : '小型候选携带完整快照'),
    async (t) => {
      const { h, pid, start, dir } = await setup(t)
      const initial = [
        { file: 'HELLO.txt', content: 'first' },
        { file: 'notes.txt', content: '页'.repeat(1998) + (overLimit ? '12' : '1') },
      ]
      assert.equal(Buffer.byteLength(initial.map((x) => x.content).join('')), overLimit ? 6001 : 6000)
      // Seed the original delivery and rejection. Rework uses the fixture CLI,
      // which checks the write sandbox, reads HELLO.txt and edits its actual copy.
      const native = h.engine.native
      const ask = native.ask.bind(native)
      native.ask = async (...args) => {
        if (args[4] === '执行 · 创建说明')
          return { text: JSON.stringify({ result: '已提交初稿', files: initial }) }
        if (args[3] === 'review' && !h.s.head(pid).audits.length)
          return {
            text: JSON.stringify({
              outcome: 'fail',
              evidence: '说明只有初稿',
              findings: [{ kind: 'missing', text: '补全说明' }],
              checks: [{ label: '说明', state: 'fail', detail: '只收到 first' }],
            }),
          }
        return ask(...args)
      }
      const { group } = await start('codex', 'copy')
      await Promise.all(h.engine.jobs.values())
      const p = h.s.head(pid)
      assert.equal(p.groups[0].stage, 'done', p.chat.at(-1)?.text)
      assert.deepEqual(
        p.audits.map((a) => a.outcome),
        ['fail', 'pass'],
      )
      const log = h.s.logs(pid).find((l) => l.type === 'model' && l.title.startsWith('执行 · 返工'))
      assert.ok(log)
      const data = h.s.entry(pid, log.seq).detail
      const ctx = JSON.parse(data.messages[0].content.split('以下为任务资料 JSON\n').at(-1))
      assert.equal(data.focus.phase, 'execute')
      assert.equal(data.focus.snapshot, !overLimit)
      if (overLimit) assert.equal(ctx.候选文件全文, undefined)
      else assert.deepEqual(new Set(ctx.候选文件全文), new Set(initial))
      const tools = [
        { type: 'function', name: 'exec_command' },
        { type: 'custom', name: 'apply_patch' },
      ]
      assert.deepEqual(focusRequest('responses', { tools }, data.focus.phase).tools, tools)
      assert.equal(data.usage.工具调用, 1)
      const file = h.files.latest(pid, group).find((x) => x.file === 'HELLO.txt')!
      assert.equal(h.s.blob(file.hash).toString(), 'edited')
      assert.ok(!existsSync(join(dir, 'HELLO.txt')))
    },
  )
}

test('候选快照核对同长度内容变化，任一文件不一致则整份回退', async (t) => {
  const { h, pid, start } = await setup(t)
  await start('codex')
  await Promise.all(h.engine.jobs.values())
  const p = h.s.head(pid)
  const copy = new WorkCopy(h.files, h.s, p, p.groups[0])
  t.after(() => copy.dispose())
  copy.prepare(p.threads[0])
  assert.deepEqual(copy.candidateSnapshot(), [{ file: 'HELLO.txt', content: 'candidate' }])
  writeFileSync(join(copy.root, 'HELLO.txt'), 'Candidate')
  assert.equal(copy.candidateSnapshot(), undefined)
})

test('文件回执只读当前小型改动，越界或大文件没有回执，最终采集仍独立拦截', async (t) => {
  const { h, pid, start } = await setup(t)
  await start('codex')
  await Promise.all(h.engine.jobs.values())
  const p = h.s.head(pid)
  const copy = new WorkCopy(h.files, h.s, p, p.groups[0])
  t.after(() => copy.dispose())
  copy.prepare(p.threads[0])
  assert.equal(copy.readback(), undefined)
  const file = join(copy.root, 'HELLO.txt')
  writeFileSync(file, 'edited')
  assert.deepEqual(JSON.parse(copy.readback()!), [{ file: 'HELLO.txt', content: 'edited' }])
  writeFileSync(file, '二'.repeat(700))
  assert.equal(copy.readback(), undefined)
  assert.equal(copy.collect(true)[0].content, '二'.repeat(700))
  writeFileSync(file, 'corrected')
  writeFileSync(join(copy.root, 'secret.txt'), 'not allowed')
  assert.equal(copy.readback(), undefined)
  assert.throws(() => copy.collect(true), /超出可写范围/)
})
