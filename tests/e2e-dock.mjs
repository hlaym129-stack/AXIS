// Render the project rail and canvas together in an isolated Electron window.
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const dir = mkdtempSync(join(tmpdir(), 'axis-e2e-'))
const env = { ...process.env, AXIS_TEST_DIR: dir }
delete env.ELECTRON_RUN_AS_NODE
const packaged = process.env.AXIS_E2E_BINARY
const output = join(process.cwd(), 'tmp', 'previews')
const problems = []
let app, p
const dock = () => p.locator('.project-dock')
const page = () => dock().locator('.dock-page:visible')
const button = (name, root = p) => root.getByRole('button', { name, exact: true }).first()
const rail = (name) => button(name, p.locator('.sidebar'))
const switchTo = (name) => button(name, p.locator('.nav-switch')).click()
const handle = () => dock().getByRole('separator', { name: '侧栏宽度' })
const rect = (el) =>
  el.evaluate((node) => {
    const { left, right, width, top, height } = node.getBoundingClientRect()
    return { left, right, width, top, height }
  })
async function size(w, h) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h),
    [w, h],
  )
  await p.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [w, h])
  await p.waitForTimeout(125)
}
async function screenshot(name) {
  if (!process.env.AXIS_SHOTS) return
  mkdirSync(output, { recursive: true })
  await p.mouse.move(5, 5)
  await p.waitForTimeout(300)
  await p.screenshot({ path: join(output, 'dock-' + name + '.png'), scale: 'css' })
}
async function check(kind) {
  await p.locator('.dock-page[data-page="' + kind + '"]:visible > [role="region"]').waitFor()
  await p.waitForFunction(() =>
    document
      .querySelector('.dock-page:not([style*="display: none"]) > .panel')
      ?.getAnimations()
      .every((a) => a.playState === 'finished'),
  )
  assert.equal(await p.locator('.workspace[inert], .shade, [aria-modal=true]:visible').count(), 0, kind)
  assert.equal(await page().count(), 1)
  const sidebar = await rect(p.locator('.sidebar'))
  const side = await rect(dock())
  const middle = await rect(p.locator('.workspace-mid'))
  assert.ok(
    side.left === sidebar.right && side.right === middle.left && middle.width >= 519,
    JSON.stringify({ kind, side, middle }),
  )
  assert.ok(Math.abs(side.height - middle.height) < 1)
  const overflow = await page().evaluate((root) => {
    return [
      ...root.querySelectorAll('.panel-head, .panel-body, .panel-foot, .tabs, .history-filters, .event-row'),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => [el.className, el.scrollWidth - el.clientWidth])
  })
  assert.deepEqual(overflow, [], kind)
}
const sections = [
  ['主页', 'home'],
  ['草稿', 'drafts'],
  ['会议', 'rooms'],
  ['成员', 'agents'],
  ['记忆', 'memory'],
  ['文件', 'files'],
  ['历史', 'logs'],
  ['交付', 'deliveries'],
]
async function open(name, kind) {
  await rail(name).click()
  await check(kind)
  assert.equal(await rail(name).getAttribute('aria-expanded'), 'true')
  assert.equal(await p.locator('.sidebar [aria-expanded=true]').count(), 1)
}
try {
  app = await electron.launch({
    executablePath: packaged || createRequire(import.meta.url)('electron'),
    args: packaged ? ['--axis-testing'] : ['.', '--no-first-run'],
    env,
    timeout: 22000,
  })
  p = await app.firstWindow()
  p.setDefaultTimeout(6000)
  p.on('pageerror', (e) => problems.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text())
  })
  await size(1440, 900)
  await button('体验演示项目').click()
  await p.locator('.space-map').waitFor()
  const original = await rect(p.locator('.workspace-mid'))
  const chat = p.locator('.composer textarea')
  await chat.fill('保留尚未发送的输入')
  for (const [name, kind] of sections) await open(name, kind)
  await rail('交付').click()
  assert.equal(await dock().count(), 0)
  assert.equal((await rect(p.locator('.workspace-mid'))).width, original.width)
  assert.equal(await chat.inputValue(), '保留尚未发送的输入')
  await chat.fill('')
  await rail('会议').press('Enter')
  await check('rooms')
  assert.ok(
    await page()
      .getByRole('region')
      .evaluate((el) => document.activeElement === el),
  )
  const filter = page().getByPlaceholder('查找议题、发言和决议')
  await filter.fill('CSV')
  await page().getByText('CSV 字段与编码规范', { exact: true }).click()
  await check('room')
  await screenshot('discussion')
  await switchTo('线程')
  await check('room')
  await button('放大').click()
  assert.equal(await p.locator('.zoom-pct').innerText(), '112%')
  await button('适应画布').click()
  await switchTo('概览')
  await check('room')
  await switchTo('对话')
  await check('room')
  await switchTo('空间')
  await check('room')
  await button('外观与字体').click()
  await p.locator('.workspace[inert]').waitFor()
  await button('浅色').click()
  await button('关闭', p.getByRole('dialog')).click()
  await check('room')
  await screenshot('light-discussion')
  await p.keyboard.press('Escape')
  await check('rooms')
  assert.equal(await filter.inputValue(), 'CSV')
  assert.ok(
    await page()
      .locator('.list-row')
      .first()
      .evaluate((el) => document.activeElement === el),
  )
  await p.keyboard.press('Escape')
  assert.equal(await dock().count(), 0)
  assert.ok(await rail('会议').evaluate((el) => document.activeElement === el))
  console.log('通过　八个入口均在左侧展开，四个主视图可操作，详情返回保留筛选，独立弹窗关闭后回到侧栏')

  await open('成员', 'agents')
  await switchTo('线程')
  await screenshot('threads')
  const grip = await rect(handle())
  const x = grip.left + grip.width / 2,
    y = grip.top + grip.height / 2
  const initial = (await rect(dock())).width
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + 48, y, { steps: 6 })
  await p.mouse.up()
  assert.equal((await rect(dock())).width, initial + 48)
  await button('收起侧栏').click()
  await open('会议', 'rooms')
  assert.equal((await rect(dock())).width, initial + 48)
  await handle().press('ArrowLeft')
  assert.equal((await rect(dock())).width, initial + 32)
  await handle().dblclick()
  assert.equal((await rect(dock())).width, initial)
  await handle().press('End')
  assert.ok((await rect(p.locator('.workspace-mid'))).width >= 519)
  await handle().press('Home')
  assert.equal((await rect(dock())).width, 336)
  await size(960, 640)
  assert.equal(await p.locator('.main-frame > .assistant').count(), 0)
  for (const [name, kind] of sections) {
    await open(name, kind)
    const link = {
      drafts: ['.list-row', 'draft'],
      rooms: ['.list-row', 'room'],
      agents: ['.list-row', 'member'],
      memory: ['.memory-entry', 'note'],
      files: ['.list-row', 'file'],
      logs: ['.event-row', 'event'],
      deliveries: ['.list-row', 'group'],
    }[kind]
    if (link) {
      await page().locator(link[0]).first().click()
      await check(link[1])
      await button('返回', page().locator('.panel-head')).click()
      await check(kind)
    }
    if (kind === 'logs') await screenshot('narrow')
  }
  await handle().press('Enter')
  await open('草稿', 'drafts')
  await button('新建草稿', page()).click()
  await page().getByLabel('任务名称').fill('在侧栏写下临时草稿')
  await switchTo('空间')
  await check('draft')
  assert.equal(await page().getByLabel('任务名称').inputValue(), '在侧栏写下临时草稿')
  await open('文件', 'files')
  await open('草稿', 'drafts')
  await page().getByText('在侧栏写下临时草稿').click()
  await check('draft')
  await button('保存草稿', page()).click()
  await check('drafts')
  await size(1440, 900)
  await chat.waitFor()
  await open('主页', 'home')
  await button('打开完整主页').click()
  await p.locator('.home').waitFor()
  assert.equal(await dock().count(), 0)
  assert.deepEqual(problems, [])
  console.log('通过　宽度拖动与恢复、窄屏重排、逐项打开详情、草稿继续编辑和完整主页')
} catch (e) {
  if (p && !p.isClosed()) {
    mkdirSync(output, { recursive: true })
    await p.screenshot({ path: join(output, 'dock-failure.png'), scale: 'css' })
  }
  throw e
} finally {
  if (app) await app.close()
  rmSync(dir, { recursive: true, force: true })
}
