import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import assert from 'node:assert/strict'

const req = createRequire(import.meta.url),
  binary = process.env.AXIS_E2E_BINARY || req('electron')
const dir = mkdtempSync(join(tmpdir(), 'axis-e2e-')),
  env = { ...process.env, AXIS_TEST_DIR: dir }
delete env.ELECTRON_RUN_AS_NODE
const output = join(process.cwd(), 'tmp', 'previews')
mkdirSync(output, { recursive: true })
let app, p
const problems = []
const q = (s, root = p) => root.getByRole('button', { name: s, exact: true }).first()
const button = async (s) => q(s).click()
const dialog = () => p.locator('.dock-page:visible > .panel, .shade [role="dialog"]:visible').last()
const modal = async (s) => q(s, dialog()).click()
const exact = (s, root = p) => root.getByText(s, { exact: true }).first()
const click = async (s) => exact(s).click()
const close = async () => {
  if ((await dialog().getAttribute('role')) === 'dialog') {
    await modal('关闭')
    await p.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  if (await p.locator('.project-dock').count()) await modal('收起侧栏')
  await dialog().waitFor({ state: 'hidden' })
}
const field = (name) => dialog().getByLabel(name, { exact: false }).first()
const start = async () => {
  app = await electron.launch({
    executablePath: binary,
    args: process.env.AXIS_E2E_BINARY ? ['--axis-testing'] : ['.', '--no-first-run'],
    env,
    timeout: 22000,
  })
  p = await app.firstWindow()
  p.setDefaultTimeout(5300)
  p.on('pageerror', (e) => problems.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text().slice(0, 180))
  })
  await p.locator('.welcome,.workspace,.home').first().waitFor()
}
const call = (method, v = {}) => p.evaluate(([method, v]) => window.axis.call(method, v), [method, v])
const snapshot = async () => {
  const s = await call('state')
  return await call('state', { pid: s.config.activeProject })
}
const wait = async (fn, ms = 8000) => {
  const end = Date.now() + ms
  let s
  while (Date.now() < end) {
    s = await snapshot()
    if (fn(s)) return s
    await p.waitForTimeout(75)
  }
  throw Error(
    '等待项目状态超时 ' +
      JSON.stringify({
        p: s?.project?.name,
        group: s?.project?.groups?.map((g) => g.stage),
        last: s?.project?.chat.at(-1),
        busy: s?.busy,
      }),
  )
}
const checkProblems = async () => {
  assert.deepEqual(problems, [])
  if (await p.locator('.toast.error').count()) throw Error(await p.locator('.toast.error').innerText())
  assert.equal(await p.locator('.splash').count(), 0)
}
const snap = async (name) => {
  if (!process.env.AXIS_SHOTS) return
  await p.waitForTimeout(360)
  await p.screenshot({ path: join(output, name + '.png'), scale: 'css' })
}
const input = () => p.locator('.composer textarea').first()
const chat = async (text) => {
  await input().fill(text)
  await button('发送')
}
let server
const chosenModels = []
async function fixture() {
  server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          data: [{ id: 'test-only-model' }, { id: 'enabled-reviewer' }, { id: 'disabled-high-grade' }],
        }),
      )
      return
    }
    const blocks = []
    for await (const chunk of req) blocks.push(chunk)
    const { messages: msg, model } = JSON.parse(Buffer.concat(blocks))
    chosenModels.push({ model, authorized: req.headers.authorization === 'Bearer local-trial-key' })
    const sys = msg[0].content
    let result = '回复正常'
    if (sys.includes('只规划自己的'))
      result = {
        nodes: [
          { name: '撰写标题', desc: '明确标题' },
          { name: '编写说明', desc: '产出说明' },
        ],
      }
    else if (sys.includes('只处理本次节点'))
      result = {
        result: '项目说明',
        digest: '已拟文',
        files: [{ file: 'guide.txt', content: '星枢协作指南\n' }],
      }
    else if (sys.includes('独立验收者'))
      result = { outcome: 'pass', checks: [{ label: '项目说明', state: 'pass' }], evidence: '核对标题与正文' }
    else if (sys.includes('划分'))
      result = {
        title: '撰写说明',
        standards: [{ text: '有项目说明', manual: true }],
        units: [{ title: '产品文案', scope: '说明', skill: 'writing' }],
      }
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        choices: [{ message: { content: typeof result === 'string' ? result : JSON.stringify(result) } }],
        usage: { prompt_tokens: 30, completion_tokens: 85 },
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port + '/v1'
}
async function testDemo() {
  await start()
  await p.keyboard.press('Meta+/')
  await p.getByLabel('搜索手册').fill('报备')
  await modal('一条最短的报备流程')
  assert.match(await dialog().locator('.manual-section').innerText(), /axis_report/)
  await p.keyboard.press('Escape')
  await button('体验演示项目')
  await p.locator('.space-map').first().waitFor()
  await p.waitForTimeout(330)
  await snap('demo-space')
  await input().fill('留着这段尚未发出的想法')
  await button('汇报项目进展')
  await wait(
    (s) => s.project.chat.at(-2)?.text === '汇报项目进展' && s.project.chat.at(-1)?.from === 'assistant',
  )
  assert.equal(await input().inputValue(), '留着这段尚未发出的想法')
  await input().fill('')
  await button('线程')
  await p.locator('.lane-head').first().click()
  await modal('报备')
  await dialog().locator('.logs button').first().click()
  await modal('返回')
  await modal('计划节点')
  await dialog().locator('.step-row').first().click()
  await modal('询问小枢')
  assert.match(await input().inputValue(), /节点/)
  await button('发送')
  await wait(
    (s) => s.project.chat.at(-2)?.text.includes('节点') && s.project.chat.at(-1)?.text.includes('账单导出'),
  )
  await exact('会议').click()
  await exact('CSV 字段与编码规范', dialog()).click()
  await modal('纪要')
  await modal('整理纪要')
  await wait((s) => s.project.rooms.at(-1).notes)
  await modal('讨论线程')
  await snap('demo-discuss')
  await close()
  await button('上一个事件')
  await exact('历史回放').waitFor()
  assert.equal(await input().count(), 0)
  await button('返回实时')
  await button('新任务')
  await field('任务名称').fill('先记录，再尝试')
  await dialog().locator('textarea').first().fill('补充报告。保留已有文件。')
  await modal('让小枢整理')
  await dialog()
    .getByText(/工作范围 ·/)
    .first()
    .waitFor()
  await modal('保存草稿')
  await wait((s) => s.project.drafts.length === 2)
  await click('记忆')
  await modal('记录')
  await dialog().locator('textarea').fill('请保护原始记录')
  await dialog().getByRole('switch', { name: '不可省略' }).click()
  await modal('保存')
  await exact('请保护原始记录', dialog()).waitFor()
  await modal('修订')
  await dialog().locator('textarea').fill('永远保留原始文件')
  await modal('保存')
  await wait((s) => s.project.memory.at(-1).version === 2)
  await modal('前一版')
  await exact('请保护原始记录', dialog()).waitFor()
  await close()
  await click('文件')
  await exact('src/export.ts', dialog()).click()
  await modal('版本记录')
  assert.ok((await dialog().locator('.list-row').count()) >= 2)
  await close()
  await button('概览')
  for (let i = 0; i < 15; i++) {
    const s = await snapshot()
    if (s.project.groups[0].stage === 'human') break
    await button('推进演示')
    await p.waitForTimeout(145)
    await checkProblems()
  }
  const check = await wait((s) => s.project.groups[0].stage === 'human', 1000)
  assert.ok(check.project.audits.some((x) => x.outcome === 'fail'))
  assert.ok(check.project.audits.some((x) => x.level === 'integration'))
  await exact('新增账单 CSV 导出', dialog()).click()
  await snap('demo-delivery')
  await modal('确认交付')
  await wait((s) => s.project.groups[0].stage === 'done')
  await close()
  await click('历史')
  await dialog().locator('.event-row').first().click()
  await modal('定位回放')
  await button('从这里分支')
  await modal('创建分支')
  await wait((s) => s.project?.branch?.name === '星图记账')
  await checkProblems()
  await app.close()
  app = null
  console.log('通过　真实桌面演示、节点、会议、草稿、记忆、版本、返工、交付与分支')
}
async function testLocal() {
  await start()
  await button('创建我的中枢')
  await p.getByPlaceholder('输入昵称').fill('测试者')
  await button('下一步')
  await button('下一步')
  await button('暂时跳过')
  await button('创建第一个项目')
  await field('项目名称').fill('独立项目')
  await modal('进入项目')
  const state = await wait((s) => s.project?.name === '独立项目'),
    pid = state.project.id,
    root = state.project.path
  assert.ok(root.includes('axis-e2e-') || root.includes('axis-smoke-'))
  await button('新任务')
  await field('任务名称').fill('原生接入测试')
  await field('标准 1').fill('明确运行结果')
  await modal('发起任务')
  await modal('接入执行者')
  await dialog().getByRole('switch', { name: '本机接入服务' }).click()
  await modal('生成接入配置')
  await modal('接入说明')
  assert.match(await dialog().locator('.code').innerText(), /每个节点间隙/)
  await modal('终端命令')
  const cli = (await dialog().locator('.code').innerText()).split('\n')[0]
  assert.ok(cli.startsWith('ELECTRON_RUN_AS_NODE=1 '))
  await modal('授权记录 1')
  await modal('查看配置')
  assert.ok(!(await dialog().locator('.code').innerText()).includes('"token"'))
  await modal('终端命令')
  assert.equal((await dialog().locator('.code').innerText()).split('\n')[0], cli)
  const cliRun = async (command) =>
    JSON.parse((await promisify(execFile)('/bin/sh', ['-c', cli.replace(/ join$/, ' ' + command)])).stdout)
  assert.ok((await cliRun('join')).agent)
  assert.equal((await cliRun('inbox')).assignment.title, '原生接入测试')
  await cliRun(`plan '{"nodes":["验证真实界面"]}'`)
  await cliRun('start')
  await cliRun(`finish '{"result":"真实终端报备"}'`)
  await close()
  await wait((s) => s.project.threads[0].digest.includes('真实终端报备'))
  await button('请小枢转达')
  const target = (await snapshot()).project.agents[0].id
  await field('传达给').selectOption(target)
  await dialog().locator('textarea').fill('只用当前测试样本')
  await modal('保存')
  await wait((s) => s.project.memory.some((x) => x.to === target))
  const note = (await cliRun('inbox')).pinned.find((x) => x.to === target)
  assert.equal(note.body, '只用当前测试样本')
  await cliRun("note.ack '" + JSON.stringify({ id: note.id }) + "'")
  await wait((s) => s.project.memory.find((x) => x.id === note.id)?.ack.includes(target))
  await close()
  const file = join(root, 'note.txt')
  writeFileSync(file, '第一版')
  await wait((s) => s.logs.some((x) => x.type === 'file'))
  writeFileSync(file, '第二版')
  await wait((s) => s.logs.filter((x) => x.type === 'file').length >= 2)
  await click('文件')
  await exact('note.txt', dialog()).click()
  await modal('撤销此处修改')
  await modal('勾选新增与修改')
  await dialog()
    .getByRole('checkbox', { name: /我已经核对/ })
    .check()
  await modal('写入工作目录')
  await wait((s) => s.logs[0].type === 'restore')
  assert.equal(readFileSync(file, 'utf8'), '第一版')
  await close()
  await button('新任务')
  await field('任务名称').fill('不丢失的输入')
  await dialog().locator('select').last().selectOption('auto')
  await modal('模型设置')
  await modal('添加模型服务')
  const endpoint = await fixture()
  await field('服务地址').fill(endpoint)
  await field('访问密钥').fill('local-trial-key')
  await field('模型标识').fill('test-only-model')
  await modal('测试连接')
  await dialog()
    .getByText(/收到响应/)
    .first()
    .waitFor()
  await modal('保存模型')
  const former = (await snapshot()).config.models[0]
  await dialog().locator('.list-row').filter({ hasText: 'test-only-model' }).first().click()
  await modal('获取上游模型')
  await dialog().locator('.catalog-items').waitFor()
  await dialog().getByLabel('disabled-high-grade 的等级').selectOption('S')
  await dialog().getByRole('switch', { name: '启用 enabled-reviewer' }).click()
  await modal('设置 enabled-reviewer')
  await modal('中枢助手')
  await modal('任务执行')
  await modal('应用到列表')
  await modal('设置 test-only-model')
  await modal('独立验收')
  await modal('应用到列表')
  await modal('保存列表')
  await dialog().locator('.provider-summary').waitFor()
  const synced = (await snapshot()).config
  assert.equal(synced.models.length, 3)
  assert.equal(synced.models.find((m) => m.model === 'test-only-model').id, former.id)
  assert.ok(!JSON.stringify(synced).includes('local-trial-key'))
  await modal('返回')
  assert.equal(await field('任务名称').inputValue(), '不丢失的输入')
  await close()
  assert.equal((await snapshot()).project.drafts.length, 0)
  await click('草稿')
  await exact('不丢失的输入', dialog()).click()
  assert.equal(await field('任务名称').inputValue(), '不丢失的输入')
  await modal('保存草稿')
  await wait((s) => s.project.drafts.some((d) => d.title === '不丢失的输入'))
  await exact('不丢失的输入', dialog()).waitFor()
  assert.equal(
    await dialog()
      .getByText(/仅保留到退出应用/)
      .count(),
    0,
  )
  await close()
  await cliRun('submit \'{"result":"真实终端报备，已附证据"}\'')
  await wait((s) => s.project.groups[0].stage === 'review')
  await button('概览')
  await button('1 项待处理')
  await exact('原生接入测试', dialog()).click()
  await modal('请小枢安排验收')
  await modal('委托验收')
  const reviewed = await wait((s) => s.project.groups[0].stage === 'done')
  assert.equal(reviewed.project.agents.filter((a) => a.role === 'review').length, 1)
  assert.ok(reviewed.project.groups[0].managedReview)
  await close()
  await button('对话')
  await chat('只讨论一下')
  await wait((s) => s.project.chat.at(-1).text === '回复正常')
  assert.equal((await snapshot()).project.groups.length, 1)
  await p.locator('.mode-pick').click()
  await click('规划')
  await wait((s) => s.project.mode === 'plan')
  await chat('帮我起草一份项目说明')
  await modal('确认委托')
  const passed = await wait((s) => s.project.groups.at(-1).stage === 'human')
  assert.equal(passed.project.audits.at(-1).outcome, 'pass')
  assert.ok(!existsSync(join(root, 'guide.txt')))
  await click('交付')
  await exact('撰写说明', dialog()).click()
  await modal('确认交付')
  await modal('预览合入')
  await modal('勾选新增与修改')
  await dialog()
    .getByRole('checkbox', { name: /我已经核对/ })
    .check()
  await modal('写入工作目录')
  await wait((s) => s.project.groups.at(-1).stage === 'done' && existsSync(join(root, 'guide.txt')))
  assert.equal(readFileSync(join(root, 'guide.txt'), 'utf8'), '星枢协作指南\n')
  assert.ok(chosenModels.every((m) => m.authorized))
  assert.deepEqual(
    new Set(chosenModels.map((x) => x.model)),
    new Set(['test-only-model', 'enabled-reviewer']),
  )
  console.log('通过　手动配置转上游目录、执行与验收分用两个模型、停用的 S 级模型零调用')
  await close()
  await checkProblems()
  await app.close()
  app = null
  await start()
  await p.locator('.workspace').waitFor()
  const saved = await snapshot()
  assert.equal(saved.project.id, pid)
  assert.equal(saved.project.groups.at(-1).stage, 'done')
  assert.equal(saved.project.threads[0].nodes[0].result, '真实终端报备')
  assert.equal(saved.project.drafts[0].title, '不丢失的输入')
  await button('新任务')
  await field('任务名称').fill('交付体验核对')
  await field('执行方式').selectOption('personal')
  await field('我的步骤').fill('检查文件\n确认成果')
  await modal('发起任务')
  for (const report of ['文件已在目录中', '确认结果']) {
    await modal('开始这一步')
    await field('我的报备').fill(report)
    await modal('完成并报备')
  }
  const personal = await wait(
    (s) => s.project.groups.at(-1).method === 'personal' && s.project.groups.at(-1).stage === 'done',
  )
  assert.equal(personal.project.tokens, saved.project.tokens)
  assert.deepEqual(
    personal.project.threads.at(-1).nodes.map((n) => n.by),
    ['human', 'human'],
  )
  await close()
  await checkProblems()
  await app.close()
  app = null
  console.log('通过　引导建项、CLI、文件监测和撤销、模型配置及模拟服务、计划、独立验收、写入与重启')
}
try {
  if (process.argv[2] !== 'local') await testDemo()
  rmSync(dir, { force: true, recursive: true })
  mkdirSync(dir, { recursive: true })
  if (process.argv[2] !== 'demo') await testLocal()
} catch (e) {
  if (p && !p.isClosed()) {
    await p.screenshot({ path: join(output, 'e2e-failure.png'), scale: 'css' })
    console.error('UI:', (await p.locator('body').innerText()).slice(-460))
  }
  console.error(problems, e)
  process.exitCode = 1
} finally {
  if (app) await app.close()
  if (server) {
    server.closeAllConnections()
    server.close()
  }
  rmSync(dir, { force: true, recursive: true })
}
