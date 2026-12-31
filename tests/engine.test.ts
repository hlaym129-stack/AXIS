import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { Store } from '../src/core/store'
import { project, Flow } from '../src/core/flow'
import { Files } from '../src/core/files'
import { Models, modelConfig, selectModel } from '../src/core/models'
import { Engine } from '../src/core/engine'
import { readBody } from '../src/core/bridge'

test('能力分级按专项匹配，纯本地项目拒绝远程调用', () => {
  const a = modelConfig({
    grade: 'A',
    model: 'A',
    skills: { writing: 'B' },
    url: 'https://example.invalid/v1',
  })
  const b = modelConfig({
    grade: 'C',
    model: 'B',
    skills: { writing: 'S', logic: 'off' },
    url: 'http://127.0.0.1:8555',
  })
  const p = project('选择', '')
  assert.equal(selectModel([a, b], p, 'review', 'writing', 'S')?.id, b.id)
  assert.equal(selectModel([a, b], p, 'worker', 'logic', 'D')?.id, a.id)
  p.prefs.policy = 'local'
  assert.equal(selectModel([a, b], p, 'assistant', 'logic', 'D'), undefined)
})
test('本地兼容协议、讨论与执行隔离、工作成员与验收成员独立、交付前不改盘', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'axis-agent-')),
    s = new Store(base),
    files = new Files(s),
    models = new Models(s),
    f = new Flow(s),
    e = new Engine(s, files, f, models)
  const requests: string[] = []
  const server = createServer(async (req, res) => {
    const body = await readBody(req)
    const sys = body.messages[0].content
    requests.push(sys)
    let out: any
    if (sys.includes('只规划自己的')) out = { nodes: [{ name: '生成正文', desc: '清晰明了' }] }
    else if (sys.includes('只处理本次节点'))
      out = {
        result: '说明文字',
        digest: '已生成说明',
        files: [{ file: 'README.md', content: '你好，星枢\n' }],
      }
    else if (sys.includes('独立验收者'))
      out = { outcome: 'pass', evidence: '核实文案', checks: [{ label: '说明', state: 'pass' }] }
    else if (sys.includes('划分独立工作'))
      out = {
        title: '写说明',
        units: [{ title: '写作', scope: '文案', skill: 'writing' }],
        standards: ['说明'],
      }
    else out = '我会等待你的决定。'
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        choices: [{ message: { content: typeof out === 'string' ? out : JSON.stringify(out) } }],
        usage: { prompt_tokens: 50, completion_tokens: 100 },
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await e.stop()
    server.close()
    server.closeAllConnections()
    s.close()
    rmSync(base, { recursive: true, force: true })
  })
  const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/v1'
  models.save({
    grade: 'A',
    model: 'Test only',
    url: endpoint,
    secret: 'sk-never-store-api-key',
    unitIn: 1,
    unitOut: 3,
    allowFiles: true,
  })
  const dir = files.allocate('demo'),
    pid = s.add(project('单元验证', dir))
  const before = await e.chat(pid, { text: '我想写说明' })
  assert.equal(s.head(pid).groups.length, 0)
  assert.ok(!before.plan)
  s.commit(pid, { actor: 'human', type: 'setting', title: '规划' }, (p) => (p.mode = 'plan'))
  const r = await e.chat(pid, { text: '写说明' })
  assert.ok(r.plan)
  const job = e.start(pid, r.plan!, 'auto')
  await Promise.all(e.jobs.values())
  const state = s.head(pid)
  assert.equal(state.groups[0].stage, 'done', JSON.stringify(state.chat))
  assert.equal(state.agents.length, 2)
  assert.equal(state.audits[0].outcome, 'pass')
  assert.ok(!existsSync(join(dir, 'README.md')))
  const plan = files.preview(pid, { group: job.group })
  files.apply(pid, plan.key, ['README.md'])
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), '你好，星枢\n')
  assert.equal(requests.length, 5)
  assert.equal(state.tokens, 750)
  const nodeEvents = s.logs(pid, { step: state.threads[0].nodes[0].id, asc: true })
  assert.deepEqual(
    nodeEvents.map((x) => x.type),
    ['node', 'operation', 'model', 'operation', 'node'],
  )
  const call = s.entry(pid, nodeEvents[2].seq)
  assert.equal(call.detail.started, nodeEvents[1].seq)
  assert.ok(call.detail.visibleOutput.includes('说明文字'))
  assert.equal(s.logs(pid, { type: 'model' }).length, 5)
  assert.ok(!JSON.stringify(s.logs(pid).map((l) => s.entry(pid, l.seq))).includes('sk-never-store-api-key'))
})

import { Hub } from '../src/core/hub'
test('多成员在节点边界协作，达成共识后独立修订剩余计划，再分别提交并整体验收', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'axis-multi-')),
    hub = new Hub(base)
  t.after(async () => {
    await hub.close()
    rmSync(base, { recursive: true, force: true })
  })
  const pid = await hub.create({ name: '联动' })
  hub.models.save({ grade: 'A', model: '本机桩', url: 'http://127.0.0.1:9000' })
  const draft = hub.f.saveDraft(pid, {
    title: '协作',
    goal: '定义字段并实现',
    standards: ['数据字段一致'],
    units: [{ title: '接口' }, { title: '文档' }],
  })
  let raised = false
  hub.models.ask = async (...args: any[]) => {
    const [, , aid, role, purpose, sys, input] = args
    const res = (data: any) => ({
      text: JSON.stringify(data),
      usage: { tin: 0, tout: 0, cost: 0, estimated: false },
    })
    if (sys.includes('只规划自己的')) return res({ nodes: [{ name: '准备' }, { name: '交付' }] })
    if (sys.includes('只处理本次节点')) {
      const other = hub.s.head(pid).agents.find((a) => a.id !== aid)
      if (!raised && other) {
        raised = true
        return res({
          result: '准备就绪',
          meeting: { title: '确认字段', text: '名称是否为 title？', invite: [other.id], hold: true },
        })
      }
      return res({ result: '使用 title' })
    }
    if (purpose === '节点间隙讨论') {
      const api = hub.s.head(pid).threads[0].actor === aid
      if (input.轮次 === '独立判断')
        return res({
          position: api ? '服务端统一返回字符串字段 title' : '示例与字段说明统一使用 title',
          basis: api ? '现有序列化逻辑能直接输出标题字符串' : '示例调用方按属性名读取文档中的标题',
          risk: api ? '若保留两个别名容易出现标题内容不一致' : '字段名不一致会让调用方读取到空标题',
          check: '用示例请求取回响应并断言 title 为非空字符串',
        })
      return res({
        quote: api ? '示例与字段说明统一' : '服务端统一返回',
        response: api
          ? '按示例的命名直接返回 title，不再提供别名，旧调用方需要升级。'
          : '采用对方提出的 title 命名，省去字段转换，但需要同步更新旧示例。',
        check: '逐项比对示例与响应中的 title 类型和值是否相同',
        ...(input.轮次 === '拟定方案' && {
          proposal: '接口使用非空字符串 title，文档同步更新示例并逐项核对。',
        }),
        vote: 'yes',
      })
    }
    if (purpose === '核对会议影响')
      return res({ reason: '已核对 title', remaining: [{ name: '按 title 交付' }] })
    if (role === 'review')
      return res({ outcome: 'pass', checks: [{ label: '字段', state: 'pass' }], evidence: 'title' })
    throw Error('意外请求 · ' + purpose)
  }
  hub.engine.start(pid, draft.id, 'auto')
  await Promise.all(hub.engine.jobs.values())
  const p = hub.s.head(pid)
  assert.equal(p.rooms.length, 1)
  assert.equal(p.rooms[0].state, 'closed', JSON.stringify(p.chat.at(-1)))
  assert.ok(p.threads.every((t) => t.revision === 2))
  assert.ok(p.threads.every((t) => t.nodes.at(-1)?.name === '按 title 交付'))
  assert.equal(p.audits.length, 3, JSON.stringify(p.chat.at(-1)))
  assert.equal(p.groups[0].stage, 'done')
})

for (const kind of ['assist', 'transfer', 'upgrade', 'clarify', 'unavailable']) {
  test('执行中申请 · ' + kind + ' 保持人类目标和原线程，分工与模型都遵循项目约束', async (t) => {
    const base = mkdtempSync(join(tmpdir(), 'axis-support-')),
      hub = new Hub(base)
    t.after(async () => {
      await hub.close()
      rmSync(base, { recursive: true, force: true })
    })
    const pid = await hub.create({ name: '申请' })
    hub.models.save({ grade: 'B', model: '常规', url: 'http://127.0.0.1:9000' })
    hub.models.save({
      grade: 'S',
      model: '增强',
      url: 'http://127.0.0.1:9001',
      enabled: kind !== 'unavailable',
    })
    const d = hub.f.saveDraft(pid, {
      title: '交付',
      goal: '生成详细名单',
      standards: ['名单可用'],
      units: [{ title: '登记', priority: 'B' }],
    })
    let raised = false,
      context: any
    const executions: string[] = []
    hub.models.ask = async (...args: any[]) => {
      const [, m, , role, purpose, sys, input] = args
      const res = (data: any) => ({
        text: JSON.stringify(data),
        usage: { tin: 0, tout: 0, cost: 0, estimated: false },
      })
      if (sys.includes('只规划自己的')) return res({ nodes: [{ name: '核对' }] })
      if (sys.includes('只处理本次节点')) {
        executions.push(m.model)
        context = input
        if (!raised) {
          raised = true
          return res({ help: { kind: kind === 'unavailable' ? 'upgrade' : kind, reason: '需要进一步核对' } })
        }
        return res({ result: input.工作范围.title === '检查' ? '已核对姓名' : '名单确认完毕' })
      }
      if (purpose === '分析协作申请')
        return res({ action: kind, scope: '抽查名单', title: '检查', reason: '核对姓名' })
      if (purpose === '核实交接事项') return res({ verified: true, reason: '已看交接单和工作记录' })
      if (role === 'review')
        return res({ outcome: 'pass', checks: [{ label: '名单', state: 'pass' }], evidence: '已核实' })
      throw Error('未知请求 · ' + purpose)
    }
    hub.engine.start(pid, d.id, 'auto')
    await Promise.all(hub.engine.jobs.values())
    let p = hub.s.head(pid)
    assert.equal(p.requests.length, 1, JSON.stringify(p.chat))
    if (kind === 'clarify' || kind === 'unavailable') {
      assert.equal(p.requests[0].respond, undefined)
      assert.equal(p.agents[0].state, 'waiting')
      assert.equal(p.threads[0].nodes[0].state, 'active')
      await hub.call('help.answer', { pid, id: p.requests[0].id, decision: 'note', reason: '按当前名单即可' })
      await Promise.all(hub.engine.jobs.values())
      p = hub.s.head(pid)
      assert.equal(context.消息.requests[0].respond, '按当前名单即可')
    }
    assert.equal(p.groups[0].stage, 'done', JSON.stringify(p.chat))
    assert.equal(p.groups.length, 1)
    assert.equal(p.groups[0].goal, d.goal)
    assert.equal(p.threads.length, kind === 'assist' ? 2 : 1)
    if (kind === 'assist') {
      assert.equal(p.audits.length, 3)
      assert.ok(context.专项协助[0].结果.includes('已核对姓名'))
      assert.ok(!p.threads[0].waitFor)
    }
    if (kind === 'upgrade') assert.deepEqual(executions, ['常规', '增强'])
    if (kind === 'transfer') {
      assert.equal(p.threads[0].past.length, 1)
      assert.equal(p.threads[0].handoffs[0].to, p.threads[0].actor)
      assert.equal(p.threads[0].nodes[0].state, 'handoff')
    }
    assert.ok(p.agents.every((a) => a.state === 'archived'))
  })
}

test('从原生线程交接给小枢，必须完成接手核实，保留原节点和作者', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'axis-adopt-')),
    hub = new Hub(base)
  t.after(async () => {
    await hub.close()
    rmSync(base, { recursive: true, force: true })
  })
  const pid = await hub.create({ name: '接续' })
  hub.models.save({ grade: 'B', model: '本地模型', url: 'http://127.0.0.1:9001' })
  const draft = hub.f.saveDraft(pid, {
    title: '名单',
    goal: '生成名单',
    units: [{ title: '名单' }],
    standards: ['名单准确'],
  })
  const tid = hub.f.launch(pid, draft.id, 'external').threads[0]
  const old = hub.f.register(pid, { claim: tid }).agent
  const cmd = (c: string, v?: any) => hub.f.command(pid, old, c, v)
  cmd('plan', { nodes: ['核实来源', '生成名单'] })
  cmd('start')
  cmd('finish', { result: '来源为A' })
  cmd('start')
  cmd('handoff', { note: '只处理A' })
  let checked = false
  hub.models.ask = async (...args: any[]) => {
    const [, , , role, purpose, , input] = args
    const res = (data: any) => ({
      text: JSON.stringify(data),
      usage: { tin: 0, tout: 0, cost: 0, estimated: false },
    })
    if (purpose === '核实交接事项') {
      checked = true
      assert.equal(input.交接, '只处理A')
      return res({ verified: true, reason: '已核对' })
    }
    assert.ok(checked)
    if (role === 'review')
      return res({ outcome: 'pass', evidence: '核对来源', checks: [{ label: '名单', state: 'pass' }] })
    assert.equal(input.本次节点.name, '生成名单')
    return res({ result: '名单A' })
  }
  await hub.call('adopt', { pid, thread: tid })
  await Promise.all(hub.engine.jobs.values())
  const p = hub.s.head(pid),
    thread = p.threads[0]
  assert.equal(p.groups[0].stage, 'done', JSON.stringify(p.chat.at(-1)))
  assert.equal(tid, thread.id)
  assert.equal(thread.nodes[0].by, old)
  assert.equal(thread.nodes[1].state, 'handoff')
  assert.notEqual(thread.nodes[2].by, old)
  assert.throws(() => cmd('submit', { result: '冒充' }))
})
test('自动执行模式下，提问、快速查询和只讨论的指令不会发起工作', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'axis-intent-')),
    hub = new Hub(base)
  t.after(async () => {
    await hub.close()
    rmSync(base, { recursive: true, force: true })
  })
  const pid = await hub.create({ name: '意图', prefs: { launch: 'auto' } })
  await hub.call('mode', { pid, mode: 'execute' })
  for (const text of [
    '汇报项目进展',
    '先不要执行，讨论怎么开始执行',
    '你觉得怎么做好',
    '能否完成这项工作？',
    '总结一下会议',
    '咱们先不干活儿，先讨论一下想法',
    '我只是想聊聊这份方案',
    '先不动代码',
    '现在不需要实际执行',
    '先讨论一下怎么做',
    '帮我想想怎么做，等我确认再执行',
  ])
    await hub.call('chat', { pid, text })
  await hub.call('chat', { pid, text: '告诉我现在情况', intent: 'query' })
  assert.equal(hub.s.head(pid).drafts.length, 0)
  assert.equal(hub.s.head(pid).groups.length, 0)
  await hub.call('chat', { pid, text: '开始执行，起草目录' })
  assert.equal(hub.s.head(pid).drafts.length, 1)
  assert.equal(hub.s.head(pid).groups.length, 0)
  hub.models.save({ grade: 'B', model: '本机', url: 'http://127.0.0.1:9001', roles: ['worker', 'review'] })
  for (const text of [
    '只存草稿，给我整理一份说明',
    '先生成一份计划，别执行',
    '先出一份方案，等我确认',
    '把需求存为草稿',
  ])
    await hub.call('chat', { pid, text })
  assert.equal(hub.s.head(pid).drafts.length, 5)
  assert.equal(hub.s.head(pid).groups.length, 0)
  hub.engine.pause(pid, true)
  await hub.call('chat', { pid, text: '直接执行，做好表格' })
  assert.equal(hub.s.head(pid).drafts.length, 6)
  assert.equal(hub.s.head(pid).groups.length, 0)
})

for (const workspace of ['hybrid', 'isolated', 'shared'] as const) {
  test('三种工作目录策略 · ' + workspace + ' 验证真正重叠的步骤和单线程约束', async (t) => {
    const base = mkdtempSync(join(tmpdir(), 'axis-tick-')),
      hub = new Hub(base)
    t.after(async () => {
      await hub.close()
      rmSync(base, { recursive: true, force: true })
    })
    const pid = await hub.create({ name: '并行', prefs: { workspace } })
    hub.models.save({ grade: 'B', model: '本机', url: 'http://127.0.0.1:9001' })
    const draft = hub.f.saveDraft(pid, {
      title: '并行',
      units: [{ title: '甲' }, { title: '乙' }, { title: '丙' }, { title: '丁' }],
      standards: ['明确成果'],
    })
    const busy = new Set<string>()
    let max = 0
    const important = hub.f.command(pid, 'human', 'note', {
      kind: 'rule',
      pin: true,
      body: '不可遗漏的约束',
      receipt: true,
    })
    hub.models.ask = async (...args: any[]) => {
      const [, , id, role, , sys, input] = args
      const res = (data: any) => ({
        text: JSON.stringify(data),
        usage: { tin: 0, tout: 0, cost: 0, estimated: false },
      })
      if (role === 'review')
        return res({ outcome: 'pass', evidence: '已核实', checks: [{ label: '明确成果', state: 'pass' }] })
      if (sys.includes('只规划自己')) return res({ nodes: ['分析', '交付'] })
      assert.ok(input.消息.pinned.some((x: { id: string }) => x.id === important))
      assert.ok(!busy.has(id))
      busy.add(id)
      max = Math.max(busy.size, max)
      const task = hub.s.head(pid).threads.find((x) => x.actor === id)!
      assert.equal(task.nodes.filter((n) => n.state === 'active').length, 1)
      await new Promise((resolve) => setTimeout(resolve, 12))
      busy.delete(id)
      return res({ result: '完成 ' + task.title })
    }
    hub.engine.start(pid, draft.id, 'auto')
    await Promise.all(hub.engine.jobs.values())
    const p = hub.s.head(pid)
    assert.equal(p.groups[0].stage, 'done', JSON.stringify(p.chat.at(-1)))
    assert.equal(max, workspace === 'shared' ? 1 : 3)
    assert.equal(p.audits.length, 5)
    assert.equal(p.memory.find((x) => x.id === important)?.ack.length, 4)
  })
}

test('无法验证保持阻塞，复验带入同版人工证据，不会直接通过', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'axis-retry-')),
    hub = new Hub(base)
  t.after(async () => {
    await hub.close()
    rmSync(base, { recursive: true, force: true })
  })
  const pid = await hub.create({ name: '实机证据', prefs: { review: 'human' } })
  hub.models.save({ grade: 'A', model: '本机', url: 'http://127.0.0.1:9001' })
  const d = hub.f.saveDraft(pid, { title: '演练', standards: ['实测可见'], units: [{ title: '检查' }] })
  let times = 0
  hub.models.ask = async (...args: any[]) => {
    const [, , , role, , sys, input] = args
    const res = (data: any) => ({
      text: JSON.stringify(data),
      usage: { tin: 0, tout: 0, cost: 0, estimated: false },
    })
    if (role === 'review') {
      if (!times++)
        return res({
          outcome: 'unknown',
          checks: [{ label: '实测', state: 'unknown' }],
          evidence: '需要实机结果',
        })
      assert.match(input.人类补充证据[0].text, /本机显示正常/)
      return res({ outcome: 'pass', checks: [{ label: '实测', state: 'pass' }], evidence: '已核对补充证据' })
    }
    if (sys.includes('只规划自己')) return res({ nodes: ['准备'] })
    return res({ result: '提交验收' })
  }
  const { group } = hub.engine.start(pid, d.id, 'auto')
  await Promise.all(hub.engine.jobs.values())
  const decide = (action: string, note?: string) =>
    hub.call('human', { pid, command: 'decision', input: { group, action, note } })
  assert.equal(hub.s.head(pid).groups[0].stage, 'blocked')
  await assert.rejects(decide('approve'), /先补齐/)
  await decide('retry', '本机显示正常')
  await Promise.all(hub.engine.jobs.values())
  assert.equal(hub.s.head(pid).groups[0].stage, 'human')
  await decide('approve')
  assert.equal(hub.s.head(pid).groups[0].stage, 'done')
  assert.equal(hub.s.head(pid).groups[0].feedback?.length, 2)
})

for (const workspace of ['hybrid', 'isolated'] as const)
  test('同名候选冲突只让相关节点等待答复，可换路径续作 · ' + workspace, async (t) => {
    const base = mkdtempSync(join(tmpdir(), 'axis-conflict-')),
      hub = new Hub(base)
    t.after(async () => {
      await hub.close()
      rmSync(base, { recursive: true, force: true })
    })
    const pid = await hub.create({ name: '重名', prefs: { workspace } })
    hub.models.save({ grade: 'A', model: '本机桩', url: 'http://127.0.0.1:9000' })
    const draft = hub.f.saveDraft(pid, {
      title: '写说明',
      goal: '生成两份说明',
      standards: ['有两份说明'],
      units: [{ title: '使用' }, { title: '设置' }],
    })
    hub.models.ask = async (...args: any[]) => {
      const [, , , role, purpose, sys, input] = args
      const res = (data: any) => ({
        text: JSON.stringify(data),
        usage: { tin: 0, tout: 0, cost: 0, estimated: false },
      })
      if (sys.includes('只规划自己的')) return res({ nodes: [{ name: '撰写' }] })
      if (sys.includes('只处理本次节点')) {
        const title = input.工作范围.title
        const file = input.消息.requests[0]?.respond ? '另一份.md' : '说明.md'
        return res({ result: title, files: [{ file, content: title }] })
      }
      if (role === 'review')
        return res({ outcome: 'pass', checks: [{ label: '说明', state: 'pass' }], evidence: '正文齐全' })
      throw Error('意外请求 · ' + purpose)
    }
    const { group } = hub.engine.start(pid, draft.id, 'auto')
    await Promise.all(hub.engine.jobs.values())
    let p = hub.s.head(pid)
    assert.ok(!p.paused)
    assert.equal(p.requests.length, 1, JSON.stringify(p.chat))
    assert.match(p.requests[0].reason, /说明.md/)
    assert.equal(p.threads.filter((t) => t.stage === 'sleeping').length, 1)
    const first = hub.files.latest(pid, group)[0]
    await hub.call('help.answer', { pid, id: p.requests[0].id, decision: 'note', reason: '另存为另一份.md' })
    await Promise.all(hub.engine.jobs.values())
    p = hub.s.head(pid)
    assert.equal(p.groups[0].stage, 'done', JSON.stringify(p.chat))
    const latest = hub.files.latest(pid, group)
    assert.equal(latest.length, 2)
    assert.equal(latest.find((f) => f.file === '说明.md')?.id, first.id)
    assert.equal(latest[0].file, '另一份.md')
  })

test('原生客户端保留执行权，委托验收能退回本人、等到下次报备后复验，并完成整体验收', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'axis-external-review-')),
    hub = new Hub(base)
  t.after(async () => {
    await hub.close()
    rmSync(base, { recursive: true, force: true })
  })
  const pid = await hub.create({ name: '原生与内置协作' })
  const d = hub.f.saveDraft(pid, {
    title: '两份指南',
    standards: ['核对指南'],
    units: [{ title: '功能说明' }, { title: '操作指南' }],
  })
  const run = hub.engine.start(pid, d.id, 'external')
  const person = (i: number) => {
    const a = hub.f.register(pid, { name: '客户端 ' + i, role: 'worker', claim: run.threads[i] }).agent
    return (cmd: string, data: any = {}) => hub.f.command(pid, a, cmd, data)
  }
  const [one, two] = [person(0), person(1)]
  for (const cmd of [one, two]) cmd('plan', { nodes: ['整理说明'] })
  function submit(cmd: typeof one) {
    cmd('start')
    cmd('finish', { result: '已整理' })
    cmd('submit', { result: '说明内容' })
  }
  submit(one)
  await assert.rejects(hub.call('review.arrange', { pid, group: run.group }), /模型/)
  assert.equal(hub.s.head(pid).groups[0].managedReview, undefined)
  hub.models.save({ grade: 'A', model: '仅验收', url: 'http://127.0.0.1:9001', roles: ['review'] })
  const actors: string[] = []
  hub.models.ask = async (...args: any[]) => {
    const [, , actor, role] = args
    assert.equal(role, 'review')
    actors.push(actor)
    const issue = actors.length === 1
    return {
      text: JSON.stringify({
        outcome: issue ? 'fail' : 'pass',
        evidence: '核对标题',
        findings: issue ? [{ kind: 'missing', text: '缺少标题' }] : [],
        checks: [{ label: '标题', state: issue ? 'fail' : 'pass' }],
      }),
      usage: { tin: 0, tout: 0, cost: 0, estimated: false },
    }
  }
  await hub.call('review.arrange', { pid, group: run.group })
  await Promise.all(hub.engine.jobs.values())
  const pending = hub.s.head(pid)
  assert.equal(pending.threads[0].stage, 'rework')
  assert.equal(pending.threads[0].actor, pending.agents[0].id)
  const other = hub.f.register(pid, { name: '旁观', role: 'review' }).agent
  submit(one)
  assert.throws(() => hub.f.command(pid, other, 'reviewer', { thread: run.threads[0] }))
  await Promise.all(hub.engine.jobs.values())
  assert.equal(hub.s.head(pid).threads[0].stage, 'sleeping')
  submit(two)
  await Promise.all(hub.engine.jobs.values())
  const p = hub.s.head(pid)
  assert.equal(p.groups[0].stage, 'done', JSON.stringify(p.chat))
  assert.equal(p.audits.length, 4)
  assert.equal(actors[0], actors[1])
  assert.equal(new Set(actors).size, 3)
  assert.equal(p.groups[0].method, 'external')
  assert.equal(p.agents.filter((x) => x.internal && x.role === 'worker').length, 0)
})

test('生成分工不传递会在保存时重建的验收编号，保留标准正文和人工标记', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'axis-standards-'))
  const hub = new Hub(dir)
  t.after(async () => {
    await hub.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const pid = await hub.create({ name: '验收条件' })
  hub.models.save({ grade: 'A', model: '本机桩', url: 'http://127.0.0.1:9000' })
  const standards = [
    { text: '满指定金额免邮', manual: false },
    { text: '人类核对展示效果', manual: true },
  ]
  hub.models.ask = async (_pid, _m, _actor, _role, _purpose, system, input) => {
    assert.match(system, /不要只引用标准编号/)
    assert.deepEqual(input.已知标准, standards)
    return {
      text: JSON.stringify({
        units: [{ title: '交付运费计算接口', skill: 'coding', criteria: [input.已知标准[0].text] }],
      }),
      usage: { tin: 0, tout: 0, estimated: false, cost: 0 },
    }
  }
  const d = await hub.call('draft.outline', { pid, draft: { title: '运费接口', standards } })
  const { id: _id, ...draft } = d
  const saved = hub.f.saveDraft(pid, draft)
  assert.deepEqual(saved.units[0].criteria, [standards[0].text])
  assert.deepEqual(
    saved.standards.map(({ text, manual }) => ({ text, manual })),
    standards,
  )
})
