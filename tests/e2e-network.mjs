import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const req = createRequire(import.meta.url),
  binary = process.env.AXIS_E2E_BINARY || req('electron')
const sessions = [],
  errors = []
async function launch() {
  const dir = mkdtempSync(join(tmpdir(), 'axis-e2e-')),
    env = { ...process.env, AXIS_TEST_DIR: dir }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({
    executablePath: binary,
    args: process.env.AXIS_E2E_BINARY ? ['--axis-testing'] : ['.', '--no-first-run'],
    env,
    timeout: 22000,
  })
  const p = await app.firstWindow()
  const call = (k, v = {}) => p.evaluate(([k, v]) => window.axis.call(k, v), [k, v])
  const button = (s) => p.getByRole('button', { name: s, exact: true }).first().click()
  const session = { app, dir, p, call, button }
  sessions.push(session)
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 160))
  })
  await p.locator('.welcome').waitFor()
  return session
}
async function until(fn, ms = 7500) {
  const limit = Date.now() + ms
  while (Date.now() < limit) {
    if (await fn()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw Error('状态变化超时')
}
try {
  const h = await launch()
  await h.button('创建我的中枢')
  await h.p.getByPlaceholder('输入昵称').fill('主设备测试')
  await h.button('下一步')
  await h.button('下一步')
  await h.button('暂时跳过')
  await h.button('创建第一个项目')
  await h.p.getByLabel('项目名称').first().fill('远程联调')
  await h.button('进入项目')
  await h.p.locator('.workspace').waitFor()
  const pid = (await h.call('state')).config.activeProject
  const project = (await h.call('state', { pid })).project
  assert.ok(project.path.includes('axis-e2e-'))
  await h.call('project', { pid, prefs: { sync: 'files' } })
  const file = join(project.path, 'demo.txt')
  writeFileSync(file, 'remote fixture')
  await h.call('scan', { pid })
  const floating = h.app.waitForEvent('window')
  await h.call('settings', { changes: { float: true, device: '主设备' } })
  const mini = await floating
  await mini.locator('.floating img').waitFor()
  await mini.locator('.floating').click({ timeout: 4200 })
  await h.p.locator('.composer textarea').first().waitFor()
  await h.call('settings', { changes: { float: false } })
  await until(() => mini.isClosed())
  console.log('通过　桌面悬浮助手、点击唤起对话与收起')
  const j = await launch()
  await j.call('settings', { changes: { device: '测试终端' } })
  const port = await h.call('devices.listen', { port: 0 })
  assert.deepEqual((await h.call('devices.info')).host.addresses, ['127.0.0.1'])
  const invite = await h.call('devices.invite', {
    allowed: [pid],
    address: '127.0.0.1:' + port,
    edit: true,
    files: true,
  })
  await j.button('连接已有中枢')
  await j.p.getByPlaceholder(/粘贴以 axis1/).fill(invite.text)
  await j.button('请求配对')
  await j.p.locator('.pair-code,.toast.error').first().waitFor()
  if (await j.p.locator('.toast.error').count()) throw Error(await j.p.locator('.toast.error').innerText())
  await until(async () => (await h.p.getByText('请求配对', { exact: true }).count()) > 0)
  await h.p.locator('.device-menu').click()
  await h.p.locator('.pair-code').waitFor()
  assert.equal(await h.p.locator('.pair-code').innerText(), await j.p.locator('.pair-code').innerText())
  await h.button('核对并允许')
  await j.button('已确认，进入中枢')
  await j.p.locator('.project-card').first().click()
  await j.p.locator('.workspace').waitFor()
  assert.equal((await j.call('state', { pid })).project.path, '')
  await j.button('外观与字体')
  await j.button('浅色')
  await j.p.locator('html[data-theme=light]').waitFor()
  await j.button('完成')
  assert.equal((await j.call('state', { pid })).config.theme, 'light')
  assert.equal((await h.call('state', { pid })).config.theme, 'dark')
  await assert.rejects(j.call('model.discover', { kind: 'chat', url: 'http://127.0.0.1:1' }), /主设备/)
  console.log('通过　远程界面外观独立保存，模型与凭据仅由主设备管理')
  await j.button('对话')
  await j.p.locator('.composer textarea').fill('整理项目进展')
  await j.button('发送')
  await until(async () =>
    (await h.call('state', { pid })).project.chat.some((x) => x.text === '整理项目进展'),
  )
  await j.button('项目简报')
  await j.button('标记已读')
  await j.button('关闭')
  assert.ok((await h.call('digest', { pid })).changes > 0)
  assert.equal((await j.call('digest', { pid })).changes, 0)
  console.log('通过　两套 Electron 桌面、双向核对、远程对话和独立已读游标')
  await j.button('文件')
  await j.p.locator('.project-dock').getByText('demo.txt', { exact: true }).waitFor()
  assert.equal(await j.p.locator('.workspace[inert],.shade').count(), 0)
  await j.button('工作副本')
  await j.button('准备工作副本')
  await j.button('选择新增与修改')
  await j.button('更新副本 · 1')
  await j.p.getByText('两端记录一致').first().waitFor()
  const copy = await j.call('mirror.status', { pid })
  assert.ok(copy.dir.includes('axis-e2e-'))
  assert.equal(readFileSync(join(copy.dir, 'demo.txt'), 'utf8'), 'remote fixture')
  await j.button('关闭')
  await j.button('收起侧栏')
  await j.button('线程')
  await j.button('上一个事件')
  await j.p.getByText('历史回放', { exact: true }).first().waitFor()
  await h.button('撤销')
  await h.button('撤销授权')
  await j.p.locator('.workspace').waitFor({ state: 'hidden', timeout: 10000 })
  assert.equal((await j.call('state')).network.remote, false)
  assert.equal((await j.call('state')).projects.length, 0)
  assert.deepEqual(errors, [])
  console.log('通过　手动同步副本、回放期间撤销、远程内容清空')
} catch (e) {
  mkdirSync('tmp/previews', { recursive: true })
  for (const [i, { p }] of sessions.entries())
    if (!p.isClosed()) {
      const body = (await p.locator('body').innerText()).replace(/axis1\.[\w.-]+/g, '[code]').slice(-320)
      console.error(i, body)
      await p.screenshot({ path: 'tmp/previews/lan-failure-' + i + '.png', scale: 'css' })
    }
  console.error(
    errors,
    String(e)
      .replace(/axis1\.[\w.-]+/g, '[code]')
      .slice(0, 800),
  )
  process.exitCode = 1
} finally {
  for (const { app, dir } of sessions.reverse()) {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
