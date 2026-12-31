// Use only a known AXIS binary supporting the isolated testing flag.
// This check never reads or copies the user's actual workspace.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const legacy = process.env.AXIS_PREVIOUS_BINARY
if (!legacy)
  throw Error(
    '请通过 AXIS_PREVIOUS_BINARY 提供 0.1.0、0.2.0、0.2.1、0.3.0、0.4.0、0.5.0、0.5.1、0.6.0、0.6.1、0.7.0、0.8.0 或 0.8.1 的可执行文件',
  )
const dir = mkdtempSync(join(tmpdir(), 'axis-e2e-'))
const env = { ...process.env, AXIS_TEST_DIR: dir }
delete env.ELECTRON_RUN_AS_NODE
const mock = createServer((req, res) => {
  if (req.url !== '/v1/models') {
    res.writeHead(404)
    return res.end()
  }
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify({ data: [{ id: 'legacy-model' }, { id: 'new-option' }] }))
})
mock.listen(0, '127.0.0.1')
await once(mock, 'listening')
let app, win
async function run(file, view) {
  app = await electron.launch({
    executablePath: file || require('electron'),
    args: file ? ['--axis-testing'] : ['.', '--no-first-run'],
    env,
    timeout: 20000,
  })
  win = await app.firstWindow()
  win.setDefaultTimeout(6200)
  await win.locator(view).waitFor()
}
const call = (method, input = {}) =>
  win.evaluate(([method, input]) => window.axis.call(method, input), [method, input])
try {
  await run(legacy, '.welcome')
  const from = await win.evaluate(() => window.axis.version)
  assert.ok(
    [
      '0.1.0',
      '0.2.0',
      '0.2.1',
      '0.3.0',
      '0.4.0',
      '0.5.0',
      '0.5.1',
      '0.6.0',
      '0.6.1',
      '0.7.0',
      '0.8.0',
      '0.8.1',
    ].includes(from),
  )
  if (from !== '0.1.0') await call('appearance', { theme: 'light', fontFamily: 'PingFang SC' })
  const url = 'http://127.0.0.1:' + mock.address().port + '/v1'
  const model = await call('model.save', {
    model: {
      kind: 'chat',
      url,
      model: 'legacy-model',
      name: '原来的模型',
      grade: 'A',
      skills: { writing: 'S' },
      unitIn: 2.1,
    },
  })
  await call('settings', {
    changes: { name: '迁移核对', assistantModel: model.id, globalNotes: ['试验用长期记忆'] },
  })
  const pid = await call('create', { name: '升级测试项目', prefs: { models: [model.id] } })
  await call('draft.save', {
    pid,
    draft: { title: '之前保存的草稿', goal: '不调用模型', personal: ['核对旧版项目', '保留本机设置'] },
  })
  const file = join((await call('state', { pid })).project.path, 'migration.txt')
  assert.ok(file.startsWith(realpathSync(dir) + '/'))
  writeFileSync(file, '这是临时验证项目')
  await call('scan', { pid })
  const original = await call('state', { pid })
  await app.close()
  app = null
  await run(process.env.AXIS_E2E_BINARY, '.workspace')
  const existing = await call('state', { pid })
  assert.equal(existing.config.activeProject, pid)
  assert.equal(existing.config.name, '迁移核对')
  assert.equal(existing.config.theme, from !== '0.1.0' ? 'light' : 'dark')
  if (from !== '0.1.0') assert.equal(existing.config.fontFamily, 'PingFang SC')
  assert.deepEqual(existing.config.models, original.config.models)
  assert.deepEqual(existing.config.globalNotes, original.config.globalNotes)
  assert.deepEqual(existing.project.drafts, JSON.parse(JSON.stringify(original.project.drafts)))
  assert.deepEqual(existing.project.prefs, original.project.prefs)
  assert.ok(original.logs.every((l) => existing.logs.some((x) => x.seq === l.seq && x.title === l.title)))
  await win.locator('.sidebar').getByText('草稿', { exact: true }).click()
  await win.locator('.project-dock').getByText('之前保存的草稿', { exact: true }).waitFor()
  assert.equal(await win.locator('.shade').count(), 0)
  await win.getByRole('button', { name: '收起侧栏' }).click()
  await win.getByText('设置', { exact: true }).first().click()
  await win.getByText('原来的模型', { exact: true }).first().click()
  await win.getByRole('button', { name: '获取上游模型' }).click()
  await win.getByRole('button', { name: '保存列表' }).click()
  await win.locator('.provider-summary').waitFor()
  const migrated = await call('state', { pid })
  assert.equal(migrated.config.models.length, 2)
  assert.equal(migrated.config.models.find((m) => m.model === 'new-option').enabled, false)
  const first = migrated.config.models.find((m) => m.id === model.id)
  assert.equal(first.name, '原来的模型')
  assert.equal(first.skills.writing, 'S')
  assert.equal(first.unitIn, 2.1)
  assert.equal(first.grade, 'A')
  assert.equal(migrated.config.assistantModel, model.id)
  assert.deepEqual(migrated.project.prefs.models, [model.id])
  assert.equal(readFileSync(file, 'utf8'), '这是临时验证项目')
  console.log('通过　从 ' + from + ' 迁移项目、历史、工作文件、草稿、偏好、助手绑定与原模型设置')
} finally {
  if (app) await app.close()
  mock.close()
  mock.closeAllConnections()
  rmSync(dir, { recursive: true, force: true })
}
