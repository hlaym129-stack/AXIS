import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { Store } from '../src/core/store'
import { Hub } from '../src/core/hub'
import { MemoryVault, Models, modelConfig } from '../src/core/models'
import { discover, serviceBase } from '../src/core/upstream'
import { project } from '../src/core/flow'
import type { Model } from '../src/shared/types'

async function stub(t: TestContext, handler: (r: IncomingMessage, s: ServerResponse) => void) {
  const s = createServer(handler)
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  t.after(() => {
    s.close()
    s.closeAllConnections()
  })
  return 'http://127.0.0.1:' + (s.address() as any).port
}
function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'axis-catalog-'))
  let store = new Store(dir)
  const vault = new MemoryVault()
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    store,
    vault,
    models: new Models(store, vault),
    restart() {
      store.close()
      store = new Store(dir)
      return new Models(store, vault)
    },
  }
}
const secret = 'axis-test-placeholder'
const timeout = () => AbortSignal.timeout(4000)
for (const [kind, base, generation, list] of [
  ['chat', '/vendor/v1', '/vendor/v1/chat/completions', '/vendor/v1/models'],
  ['responses', '/v1', '/v1/responses', '/v1/models'],
  ['anthropic', '', '/v1/messages', '/v1/models'],
  ['ollama', '', '/api/chat', '/api/tags'],
] as const) {
  test('上游目录 · ' + kind + ' 兼容基础、完整和目录地址，读取鉴权及标识', async (t) => {
    const requests: IncomingMessage[] = []
    const url = await stub(t, (r, res) => {
      requests.push(r)
      const items =
        kind === 'ollama'
          ? {
              models: [{ name: 'test/one:latest', model: 'ignore' }, { model: 'two' }, { name: 'two' }, null],
            }
          : { data: [{ id: 'test/one:latest' }, { id: 'two' }, { id: 'two' }, null] }
      res.end(JSON.stringify(items))
    })
    for (const suffix of [base, generation, list + '/']) {
      const result = await discover(url + suffix, kind, secret, timeout())
      assert.equal(result.url, url + list.replace(/\/(tags|models)$/, ''))
      assert.deepEqual(result.ids, ['test/one:latest', 'two'])
      assert.equal(result.skipped, 1)
      assert.ok(!JSON.stringify(result).includes(secret))
    }
    assert.equal(requests.length, 3)
    for (const r of requests) {
      assert.equal(r.url, list)
      assert.equal(r.method, 'GET')
      if (kind === 'anthropic') {
        assert.equal(r.headers['x-api-key'], secret)
        assert.equal(r.headers['anthropic-version'], '2023-06-01')
        assert.equal(r.headers.authorization, undefined)
      } else assert.equal(r.headers.authorization, 'Bearer ' + secret)
    }
  })
}
test('目录分页仅传游标，去重并忽略另一个源的下一页链接', async (t) => {
  const urls: string[] = []
  const url = await stub(t, (r, res) => {
    urls.push(r.url!)
    res.end(
      JSON.stringify(
        r.url?.includes('?')
          ? { data: ['second', { id: 'test /?+' }] }
          : {
              data: [{ id: 'test /?+' }],
              has_more: true,
              last_id: 'test /?+',
              next: 'https://invalid.example/',
            },
      ),
    )
  })
  for (const kind of ['chat', 'anthropic'] as const)
    assert.deepEqual((await discover(url, kind, '', timeout())).ids, ['second', 'test /?+'])
  assert.deepEqual(urls, [
    '/v1/models',
    '/v1/models?after=test+%2F%3F%2B',
    '/v1/models',
    '/v1/models?after_id=test+%2F%3F%2B',
  ])
})
test('兼容根路径、子路径和原有非标准地址，收拢错误且不泄露上游返回内容', async (t) => {
  const requests: string[] = []
  const url = await stub(t, (req, res) => {
    const id = req.url!.split('/')[1]
    requests.push(req.url!)
    if (id === 'v1') res.writeHead(404)
    if (id === 'bad') res.writeHead(401)
    if (id === 'redirect') res.writeHead(307, { location: '/unexpected' })
    if (id === 'broken') return res.end('<b>' + secret)
    if (id === 'none') return res.end('{"data":[]}')
    if (id === 'repeat') return res.end(JSON.stringify({ data: ['one'], last_id: 'one', has_more: true }))
    if (id === 'models') return res.end(JSON.stringify([{ id: 'one' }, 'two', '   ', {}, { id: secret }]))
    res.end(JSON.stringify({ message: secret }))
  })
  const result = await discover(url, 'chat', secret, timeout())
  assert.deepEqual(result, { url, ids: ['one', 'two'], skipped: 3 })
  for (const [part, reason] of [
    ['bad', '401'],
    ['broken', 'JSON'],
    ['none', '没有获取'],
    ['repeat', '分页'],
    ['redirect', '重定向'],
  ] as const)
    await assert.rejects(
      discover(url + '/' + part, 'chat', secret, timeout()),
      (err: Error) => err.message.includes(reason) && !err.message.includes(secret),
    )
  assert.ok(!requests.includes('/unexpected'))
  for (const bad of [
    'http://untrusted.invalid',
    'file:///tmp',
    'https://user:pwd@example.com',
    'https://example.invalid/?key=value',
    'https://example.invalid/v1#private',
  ])
    assert.throws(() => serviceBase(bad, 'chat'))
  assert.equal(
    serviceBase('https://example.invalid/env/api/tags', 'ollama'),
    'https://example.invalid/env/api',
  )
  assert.equal(serviceBase('https://models', 'chat'), 'https://models')
})
test('连接关闭可取消，未保存的列表不改变配置和凭据', async (t) => {
  const { models, store, vault } = workspace(t)
  const url = await stub(t, () => models.catalog.cancel('probe'))
  await assert.rejects(models.catalog.fetch({ url, kind: 'chat', secret, request: 'probe' }), /取消/)
  assert.deepEqual(store.config.providers, [])
  assert.deepEqual(store.config.models, [])
  assert.equal(vault.values.size, 0)
})

test('一个上游多款模型 · 保留原有编号、逐一分级、停用、轮换密钥、原子保存与重启', async (t) => {
  const { models: m, store: s, vault, restart } = workspace(t)
  const requests: any[] = []
  const url =
    (await stub(t, (req, res) => {
      requests.push([req.method, req.headers.authorization, req.url])
      if (req.method === 'POST') res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }))
      else res.end(JSON.stringify({ data: [{ id: 'writer' }, { id: 'worker' }, { id: 'offline' }] }))
    })) + '/v1'
  const conn = { url, kind: 'chat' as const }
  const user = m.save({
    ...conn,
    grade: 'A',
    skills: { writing: 'S' },
    unitIn: 2.5,
    name: '旧名称',
    model: 'writer',
    secret,
  })
  const picked = await m.catalog.fetch({ ...conn, from: user.id })
  assert.deepEqual(picked.existing, [user.id])
  const writer = s.config.models[0]
  const rows = [
    writer,
    { ...modelConfig({ ...conn, grade: 'B', model: 'worker' }), id: '' },
    { ...modelConfig({ ...conn, grade: 'S', model: 'offline', enabled: false }), id: '' },
  ]
  const saved = m.catalog.save({ ...conn, name: '测试源', from: writer.id, rows, fetched: true })
  assert.equal(saved.enabled, 2)
  assert.equal(vault.values.size, 1)
  assert.ok(!vault.read(writer.id))
  assert.equal(vault.read(saved.id), secret)
  assert.ok(!JSON.stringify(s.config).includes(secret))
  const p = project('模型等级', '')
  assert.equal(s.config.models[0].id, user.id)
  assert.equal(s.config.models[0].unitIn, 2.5)
  assert.equal(m.choose(p, 'worker', 'logic', 'B')?.model, 'worker')
  assert.equal(m.choose(p, 'review', 'writing', 'S')?.id, user.id)
  assert.equal(m.preferred(p, 'logic', s.config.models[2].id), undefined)
  const repeat = await m.catalog.fetch({ ...conn, secret })
  assert.equal(repeat.provider, saved.id)
  assert.deepEqual(repeat.existing, [])
  const provider = saved.id,
    version = 1
  const test = await m.test({ ...s.config.models[1] })
  assert.ok(test >= 0)
  assert.deepEqual(requests.at(-1), ['POST', 'Bearer ' + secret, '/v1/chat/completions'])
  const count = requests.length
  await assert.rejects(m.catalog.fetch({ provider, url: url + '/different', kind: 'chat' }), /更改/)
  await assert.rejects(m.test({ ...s.config.models[1], kind: 'anthropic' }), /更改/)
  assert.equal(requests.length, count)
  const edited = s.config.models.map((r) => ({ ...r, enabled: r.model !== 'worker' }))
  const next = { ...conn, provider, version, name: '测试源', rows: edited }
  assert.throws(
    () => m.catalog.save({ ...next, secret: 'should-not-save', rows: [...edited, edited[0]] }),
    /重复/,
  )
  assert.equal(vault.read(provider), secret)
  assert.equal(s.config.models[1].enabled, true)
  assert.throws(() => m.catalog.save({ ...next, rows: edited.slice(0, 2) }), /不完整/)
  assert.throws(
    () =>
      m.catalog.save({
        ...next,
        rows: [{ ...edited[0], grade: 'F' } as unknown as Model, ...edited.slice(1)],
      }),
    /等级/,
  )
  assert.equal(m.catalog.save(next).total, 3)
  assert.throws(() => m.catalog.save(next), /变更/)
  assert.equal(m.preferred(p, 'logic', edited[1].id), undefined)
  s.prefs({ assistantModel: edited[1].id })
  assert.equal(m.choose(p, 'assistant', 'logic'), undefined)
  assert.equal(m.choose(p, 'worker', 'logic', 'S')?.model, 'offline')
  const after = restart()
  assert.deepEqual(
    after.s.config.models.map((x) => [x.id, x.grade, x.enabled]),
    edited.map((x) => [x.id, x.grade, x.enabled]),
  )
  assert.equal(vault.read(provider), secret)
  after.catalog.save({ ...next, version: 2, secret: 'second-key' })
  await after.catalog.fetch({ ...conn, provider })
  assert.deepEqual(requests.at(-1), ['GET', 'Bearer second-key', '/v1/models'])
  after.catalog.save({ ...next, version: 3, clearKey: true })
  assert.equal(vault.values.size, 0)
  assert.equal(
    after.s.config.models.some((m) => m.hasKey),
    false,
  )
  after.catalog.remove(provider, 4)
  assert.deepEqual(after.s.config.models, [])
  assert.deepEqual(after.s.config.providers, [])
})

test('外观偏好 · 升级旧工作空间、校验取值、重开后保留且不修改任务', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'axis-theme-'))
  const old = new Store(dir)
  old.set('settings', { name: '本地用户', models: [] })
  old.close()
  const hub = new Hub(dir)
  assert.equal(hub.s.config.theme, 'dark')
  assert.equal(hub.s.config.fontFamily, '')
  assert.deepEqual(hub.s.config.providers, [])
  await assert.rejects(hub.call('appearance', { theme: 'broken' }))
  await assert.rejects(hub.call('appearance', { fontFamily: 'wrong\nname' }))
  assert.deepEqual(await hub.call('appearance', { theme: 'system', fontFamily: 'Songti SC', name: 'bad' }), {
    theme: 'system',
    fontFamily: 'Songti SC',
  })
  await hub.close()
  const restored = new Store(dir)
  t.after(() => {
    restored.close()
    rmSync(dir, { recursive: true, force: true })
  })
  assert.equal(restored.config.name, '本地用户')
  assert.equal(restored.config.theme, 'system')
  assert.equal(restored.config.fontFamily, 'Songti SC')
  assert.equal(restored.heads.size, 0)
})

test('根路径旧配置转为共享上游，原凭据用于新增模型的显式测试，不改变绑定或重复注册', async (t) => {
  const { models, store } = workspace(t)
  const calls: string[] = []
  const url = await stub(t, (r, res) => {
    calls.push(r.method + ' ' + r.url)
    if (r.headers.authorization !== 'Bearer ' + secret) {
      res.writeHead(403)
      return res.end()
    }
    if (r.method === 'GET') return res.end('{"data":[{"id":"legacy"},{"id":"extra"}]}')
    return res.end('{"choices":[{"message":{"content":"ok"}}]}')
  })
  const source = { kind: 'chat' as const, url }
  const entry = models.save({ ...source, secret, grade: 'S', model: 'legacy', name: '旧版专用' })
  const initial = store.config.models[0]
  const result = await models.catalog.fetch({ ...source, from: entry.id })
  assert.deepEqual(result.existing, [entry.id])
  assert.equal(result.url, url)
  const extra = { ...modelConfig({ ...source, grade: 'B', model: 'extra' }), id: '' }
  await models.test({ ...extra, from: entry.id })
  const { id } = models.catalog.save({ ...source, rows: [initial, extra], from: entry.id })
  await models.catalog.fetch({ ...source, provider: id })
  await models.test(store.config.models[1])
  assert.deepEqual(calls, ['GET /models', 'POST /chat/completions', 'GET /models', 'POST /chat/completions'])
  assert.equal(store.config.models[0].id, initial.id)
  assert.equal(store.config.models[0].name, '旧版专用')
  assert.equal(store.config.models[0].grade, 'S')
  assert.equal(models.choose(project('x', ''), 'worker', 'logic', 'S')?.id, initial.id)
})
test('不同账户的同名模型独立，刷新不越权，错误响应不改动已保存的列表', async (t) => {
  const { models, store, vault } = workspace(t)
  let fail = false
  const url =
    (await stub(t, (_, res) => {
      if (fail) res.writeHead(401)
      res.end('{"data":[{"id":"same"}]}')
    })) + '/v1'
  const first = { kind: 'chat' as const, url, secret }
  const second = { ...first, secret: 'another-test-key' }
  const spec = { ...modelConfig({ ...first, model: 'same', grade: 'A' }), id: '' }
  const a = models.catalog.save({ ...first, name: '一号', rows: [spec] })
  const b = models.catalog.save({ ...second, name: '二号', rows: [{ ...spec, enabled: false, grade: 'C' }] })
  assert.equal((await models.catalog.fetch(first)).provider, a.id)
  assert.equal((await models.catalog.fetch(second)).provider, b.id)
  assert.equal(vault.values.size, 2)
  const before = JSON.stringify(store.config)
  await assert.rejects(models.catalog.fetch({ ...second, provider: a.id }), /已配置/)
  assert.throws(
    () => models.catalog.save({ ...first, version: 1, provider: a.id, rows: [store.config.models[1]] }),
    /其他上游/,
  )
  fail = true
  await assert.rejects(models.catalog.fetch({ ...second, provider: b.id }), /401/)
  assert.equal(JSON.stringify(store.config), before)
  assert.equal(vault.read(a.id), secret)
  assert.equal(vault.read(b.id), second.secret)
})
test('事务回滚 · 凭据存储失败时不写入半份模型配置', (t) => {
  const { store } = workspace(t)
  const vault = new MemoryVault()
  vault.save = () => {
    store.set('private:mock', 'pending')
    throw Error('mock vault failure')
  }
  const m = new Models(store, vault)
  const spec = {
    kind: 'chat' as const,
    url: 'https://example.invalid/v1',
    grade: 'B' as const,
    model: 'test',
  }
  assert.throws(
    () => m.catalog.save({ ...spec, secret, rows: [{ ...modelConfig(spec), id: '' }] }),
    /mock vault/,
  )
  assert.deepEqual(store.config.models, [])
  assert.deepEqual(store.get('settings')?.providers, [])
  assert.equal(store.get('private:mock'), undefined)
})
