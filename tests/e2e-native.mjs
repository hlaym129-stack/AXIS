import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const binary = process.env.AXIS_E2E_BINARY
const dir = mkdtempSync(join(tmpdir(), 'axis-e2e-'))
const env = { ...process.env, AXIS_TEST_DIR: dir }
delete env.ELECTRON_RUN_AS_NODE
import { fixture } from './gateway-fixture.mjs'
const { config, server, received } = await fixture()
let app
try {
  app = await electron.launch({
    executablePath: binary || createRequire(import.meta.url)('electron'),
    args: binary ? ['--axis-testing'] : ['.', '--no-first-run'],
    env,
    timeout: 20000,
  })
  const p = await app.firstWindow()
  const issues = []
  p.on('pageerror', (e) => issues.push(e.message))
  p.setDefaultTimeout(6500)
  const btn = (name) => p.getByRole('button', { name, exact: true }).first().click()
  const field = (name) => p.locator('[role=dialog]:visible').last().getByLabel(name, { exact: false }).first()
  const call = (method, v = {}) => p.evaluate(([method, v]) => window.axis.call(method, v), [method, v])
  await btn('创建我的中枢')
  await p.getByPlaceholder('输入昵称').fill('测试者')
  await btn('下一步')
  await btn('下一步')
  await btn('暂时跳过')
  await btn('创建第一个项目')
  await field('项目名称').fill('原生工作区')
  await btn('进入项目')
  const saved = await call('model.save', {
    model: { ...config, roles: ['worker', 'review'], model: 'demo/test' },
  })
  await call('model.save', { model: { ...config, model: 'disabled', enabled: false } })
  await p.locator('.sidebar').getByText('接入', { exact: true }).click()
  await p.getByText('Agent 框架', { exact: true }).waitFor()
  for (const [i, client] of ['codex', 'claude', 'opencode'].entries()) {
    const path = join(dir, client + ' CLI')
    writeFileSync(
      path,
      '#!/bin/sh\nexec "' +
        process.execPath +
        '" "' +
        resolve('tests/client-fixture.mjs') +
        '" ' +
        client +
        ' "$@"\n',
      { mode: 0o700 },
    )
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, path)
    const row = p.locator('.client-entry').nth(i)
    await row.getByRole('button', { name: '选择', exact: true }).click()
    await row.getByText(/手动指定/).waitFor()
    await row.getByText(/^v\d/).waitFor()
    if (client === 'codex') {
      await p.locator('.profile-details').first().locator('summary').click()
      const cap = p.getByLabel('Codex · MCP', { exact: true })
      await cap.selectOption('false')
      await p.getByText('恢复自动检测', { exact: true }).waitFor()
      assert.equal((await call('native.list'))[0].overrides.mcp, false)
      await btn('恢复自动检测')
      await p.getByText('恢复自动检测', { exact: true }).waitFor({ state: 'hidden' })
      await p.locator('.profile-details').first().locator('summary').click()
    }
  }
  assert.ok((await call('native.list')).every((x) => x.custom && x.available && x.path.startsWith(dir)))
  await btn('新建原生任务')
  assert.equal(await field('执行方式').inputValue(), 'native')
  await field('任务名称').fill('修改文件')
  await field('标准 1').fill('说明')
  await field('执行者').selectOption('opencode')
  await field('独立验收者').selectOption('claude')
  const models = field('执行者模型')
  assert.equal(await models.locator('option').count(), 2)
  await models.selectOption(saved.id)
  await btn('启动 OpenCode')
  const pid = (await call('state')).config.activeProject
  const end = Date.now() + 12000
  while (Date.now() < end) {
    const { project } = await call('state', { pid })
    if (project.paused || project.groups[0]?.stage === 'done') break
    await p.waitForTimeout(80)
  }
  const { project } = await call('state', { pid })
  assert.equal(project.groups[0].stage, 'done', project.chat.at(-1)?.text)
  assert.equal(project.groups[0].native.worker.model, saved.id)
  assert.equal(project.agents.length, 2)
  assert.match(project.agents[1].source, /Claude Code/)
  assert.equal(project.audits[0].outcome, 'pass')
  assert.equal((await call('proposals', { pid, group: project.groups[0].id })).length, 1)
  assert.ok(!existsSync(join(project.path, 'HELLO.txt')))
  assert.deepEqual(received, ['demo/test', 'demo/test', 'demo/test'])
  assert.deepEqual(issues, [])
  console.log('通过原生任务桌面验证 · 三种程序选择与版本检查、直接启动、跨客户端验收、候选文件保留')
} finally {
  server.close()
  server.closeAllConnections()
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
}
