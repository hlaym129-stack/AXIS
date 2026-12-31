import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const req = createRequire(import.meta.url)
const binary = process.env.AXIS_E2E_BINARY || req('electron')
const dir = mkdtempSync(join(tmpdir(), 'axis-e2e-'))
const env = { ...process.env, AXIS_TEST_DIR: dir }
delete env.ELECTRON_RUN_AS_NODE
const output = join(process.cwd(), 'tmp', 'previews')
mkdirSync(output, { recursive: true })
let app, p
let mode = 0
const testKey = 'axis-test-only-key'
const problems = [],
  calls = []
const names = ['atlas-vision', 'nova-chat', 'nova-code', 'nova-code-lite', 'nova-pro', 'vector-embed']
const server = createServer((req, res) => {
  calls.push([req.method, req.url])
  if (req.headers.authorization !== 'Bearer ' + testKey) {
    res.writeHead(401)
    return res.end('Access denied')
  }
  if (req.method === 'POST' && req.url === '/v1/chat/completions') {
    return res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }))
  }
  if (req.method !== 'GET' || req.url !== '/v1/models') {
    res.writeHead(404)
    return res.end()
  }
  if (mode === 2) {
    res.writeHead(503)
    return res.end()
  }
  if (mode === 3) return
  const data = mode
    ? [...names.slice(0, -1), ...Array.from({ length: 32 }, (_, i) => 'parallel-' + (i + 1)), 'nova-2027']
    : names
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ data: [...data, data[0]].map((id) => ({ id })) }))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1'
const button = (name, root = p) => root.getByRole('button', { name, exact: true }).first()
const click = (name) => button(name).click()
const modal = () => p.getByRole('dialog').last()
const field = (name) => modal().getByLabel(name, { exact: false }).first()
const state = () => p.evaluate(() => window.axis.call('state'))
const read = () => state().then((s) => s.config)
const match = (selector) => p.locator(selector).first().waitFor()
const graded = (name) => modal().getByLabel(name + ' 的等级', { exact: true })
const toggle = (name) => modal().getByRole('switch', { name: '启用 ' + name, exact: true })
const close = () => click('关闭')
const shot = async (name) => {
  if (!process.env.AXIS_SHOTS) return
  await p.waitForTimeout(320)
  const file = join(output, 'v2-' + name + '.png')
  await p.screenshot({ path: file, scale: 'css' })
  writeFileSync(
    file + '.view.png',
    Buffer.from(
      await app.evaluate(
        ({ nativeImage }, file) =>
          nativeImage.createFromPath(file).resize({ width: 1100 }).toPNG().toString('base64'),
        file,
      ),
      'base64',
    ),
  )
}
const start = async () => {
  app = await electron.launch({
    executablePath: binary,
    args: process.env.AXIS_E2E_BINARY ? ['--axis-testing'] : ['.', '--no-first-run'],
    env,
    timeout: 20000,
  })
  p = await app.firstWindow()
  p.setDefaultTimeout(6400)
  p.on('pageerror', (e) => problems.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text().slice(0, 180))
  })
  await match('.welcome')
}
const resize = async (w, h) => {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h),
    [w, h],
  )
  await p.waitForTimeout(250)
}
async function appearance() {
  await p.evaluate(() => window.axis.call('settings', { changes: { device: '本机' } }))
  await match('html[data-theme=dark]')
  await click('外观与字体')
  await click('跟随系统')
  await p.emulateMedia({ colorScheme: 'light' })
  await match('html[data-theme=light]')
  assert.equal((await read()).theme, 'system')
  await p.emulateMedia({ colorScheme: 'dark' })
  await match('html[data-theme=dark]')
  await click('浅色')
  await match('html[data-theme=light]')
  await p.emulateMedia({ colorScheme: 'light' })
  await p.emulateMedia({ colorScheme: 'dark' })
  await match('html[data-theme=light]')
  await click('选择界面字体')
  await modal()
    .getByText(/本机读取字体名称|系统未提供字体/)
    .waitFor()
  const font =
    process.platform === 'darwin' ? 'Songti SC' : await p.locator('.font-results .cut').nth(1).textContent()
  await p.getByPlaceholder(/搜索本机字体/).fill(font)
  await p.locator('.font-results>button').first().click()
  await p.locator('.font-results').waitFor({ state: 'hidden' })
  await p.waitForFunction((font) => getComputedStyle(document.body).fontFamily.includes(font), font)
  await shot('type')
  await click('完成')
  assert.equal((await read()).fontFamily, font)
  assert.equal((await read()).theme, 'light')
  await app.close()
  app = null
  await start()
  await match('html[data-theme=light]')
  assert.equal((await read()).fontFamily, font)
  assert.ok(
    await p
      .locator('.welcome h1')
      .evaluate((node, font) => getComputedStyle(node).fontFamily.includes(font), font),
  )
  await click('偏好设置')
  await click('外观')
  await click('恢复系统字体')
  await p.locator('.font-open').getByText('系统默认').waitFor()
  assert.equal((await read()).fontFamily, '')
  await close()
  console.log('通过　系统模式、浅深切换、选用本机字体、重启与恢复默认')
}

async function createProvider() {
  await click('偏好设置')
  await click('模型与资源')
  await click('添加模型服务')
  await field('服务名称').fill('本机实验室')
  await field('服务地址').fill(endpoint + '/chat/completions')
  await shot('new')
  assert.equal(await field('模型标识').inputValue(), '')
  await field('访问密钥').fill('wrong')
  await click('获取上游模型')
  await modal()
    .getByText(/HTTP 401/)
    .waitFor()
  assert.equal((await read()).models.length, 0)
  assert.equal(await field('服务名称').inputValue(), '本机实验室')
  await field('访问密钥').fill(testKey)
  await click('获取上游模型')
  await match('.catalog-items')
  assert.equal(await modal().locator('[data-model]').count(), names.length)
  assert.equal(await modal().getByRole('switch', { checked: true }).count(), 0)
  assert.deepEqual(calls, [
    ['GET', '/v1/models'],
    ['GET', '/v1/models'],
  ])
  await graded('atlas-vision').selectOption('A')
  await toggle('atlas-vision').click()
  await graded('nova-pro').selectOption('S')
  await toggle('nova-pro').click()
  await toggle('nova-chat').click()
  await graded('vector-embed').selectOption('D')
  await p.getByPlaceholder('搜索模型名称或标识').fill('nova-code')
  await click('启用筛选项')
  await field('批量设置筛选结果').selectOption('A')
  await click('清空')
  assert.equal(await graded('nova-code-lite').inputValue(), 'A')
  await graded('nova-code-lite').selectOption('C')
  await toggle('nova-code-lite').click()
  await shot('catalog')
  await click('设置 nova-chat')
  await click('关闭')
  await match('.catalog-items')
  assert.equal(await graded('atlas-vision').inputValue(), 'A')
  await click('设置 nova-code')
  await field('编程').selectOption('S')
  await field('视觉').selectOption('off')
  await modal().getByRole('button', { name: '独立验收' }).click()
  await field('输入').fill('1.25')
  await click('测试连接')
  await modal()
    .getByText(/收到响应/)
    .waitFor()
  assert.deepEqual(calls.at(-1), ['POST', '/v1/chat/completions'])
  await click('应用到列表')
  assert.equal((await read()).models.length, 0)
  await click('保存列表')
  await match('.provider-summary')
  const cfg = await read()
  assert.equal(cfg.providers.length, 1)
  assert.equal(cfg.models.length, 6)
  assert.equal(cfg.providers[0].url, endpoint)
  assert.equal(cfg.models.filter((m) => m.enabled).length, 4)
  assert.ok(!JSON.stringify(cfg).includes(testKey))
  const coder = cfg.models.find((m) => m.model === 'nova-code')
  assert.deepEqual(coder.roles, ['assistant', 'worker'])
  assert.equal(coder.unitIn, 1.25)
  assert.deepEqual(coder.skills, { coding: 'S', vision: 'off' })
  assert.equal(cfg.models.find((m) => m.model === 'nova-pro').grade, 'S')
  assert.equal(cfg.models.find((m) => m.model === 'vector-embed').enabled, false)
  await click('助手')
  const choices = await field('默认模型').locator('option').allTextContents()
  assert.ok(!choices.join().includes('nova-code-lite'))
  assert.ok(choices.join().includes('nova-pro'))
  await close()
  console.log('通过　凭据错误处理、空标识获取、批量与单项定级、独立角色和价格、测试连接与停用过滤')
  return coder.id
}
async function refreshProvider(id) {
  await click('外观与字体')
  await click('深色')
  await click('完成')
  await click('偏好设置')
  await click('模型与资源')
  const open = () => modal().getByText('本机实验室', { exact: true }).first().click()
  await open()
  await match('.catalog-items')
  assert.equal(await graded('nova-pro').inputValue(), 'S')
  mode = 3
  await click('刷新列表')
  await click('取消获取')
  mode = 2
  await click('刷新列表')
  await modal()
    .getByText(/HTTP 503/)
    .waitFor()
  assert.equal(await graded('nova-code').inputValue(), 'A')
  mode = 1
  await click('刷新列表')
  await modal()
    .getByText(/获取到 38 个模型/)
    .waitFor()
  assert.equal(await graded('nova-pro').inputValue(), 'S')
  assert.equal(await toggle('nova-2027').getAttribute('aria-checked'), 'false')
  await click('下一页')
  await match('[data-model="parallel-32"]')
  await click('上一页')
  await p.getByPlaceholder('搜索模型名称或标识').fill('parallel-')
  await field('批量设置筛选结果').selectOption('D')
  await click('启用筛选项')
  await click('下一页')
  assert.equal(await graded('parallel-32').inputValue(), 'D')
  assert.equal(await toggle('parallel-32').getAttribute('aria-checked'), 'true')
  await click('停用筛选项')
  await click('清空')
  await click('未返回')
  await match('[data-model="vector-embed"]')
  await click('全部')
  await resize(960, 640)
  if (await p.locator('.toast').isVisible()) await p.locator('.toast').click()
  await shot('compact')
  await click('保存列表')
  await match('.provider-summary')
  const cfg = await read()
  assert.equal(cfg.models.length, 39)
  const coder = cfg.models.find((m) => m.model === 'nova-code')
  assert.equal(coder.id, id)
  assert.equal(coder.unitIn, 1.25)
  assert.equal(coder.skills.coding, 'S')
  assert.equal(cfg.models.find((m) => m.model === 'vector-embed').missing, true)
  assert.equal(cfg.models.filter((m) => m.enabled).length, 4)
  assert.ok(
    cfg.models.filter((m) => m.model.startsWith('parallel-')).every((m) => m.grade === 'D' && !m.enabled),
  )
  await close()
  await app.close()
  app = null
  await start()
  await click('偏好设置')
  await click('模型与资源')
  await open()
  assert.equal(await graded('nova-pro').inputValue(), 'S')
  assert.equal(await toggle('nova-code-lite').getAttribute('aria-checked'), 'false')
  await click('全部停用')
  await click('保存列表')
  await match('.provider-summary')
  assert.equal(
    (await read()).models.some((m) => m.enabled),
    false,
  )
  await open()
  await click('移除服务')
  await click('确认移除')
  await modal().getByText('还没有接入模型').waitFor()
  const after = await read()
  assert.deepEqual(after.providers, [])
  assert.deepEqual(after.models, [])
  console.log('通过　刷新与取消、远端遗漏、分页筛选、重启保留启用状态与等级、停用全部与移除服务')
}
try {
  await start()
  await appearance()
  const id = await createProvider()
  await refreshProvider(id)
  assert.deepEqual(problems, [])
} catch (e) {
  if (p && !p.isClosed()) {
    await p.screenshot({ path: join(output, 'prefs-failure.png'), scale: 'css' })
    console.error('UI:', (await p.locator('body').innerText()).slice(-550))
  }
  console.error(e, problems)
  process.exitCode = 1
} finally {
  if (app) await app.close()
  server.closeAllConnections()
  server.close()
  rmSync(dir, { recursive: true, force: true })
}
