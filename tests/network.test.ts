import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { Devices, post } from '../src/core/network'
import { Hub } from '../src/core/hub'
import { MemoryVault } from '../src/core/models'
async function setup(t: any) {
  const dir = mkdtempSync(join(tmpdir(), 'axis-net-'))
  const hub = new Hub(join(dir, 'primary')),
    remote = new Hub(join(dir, 'other'))
  const a = new Devices(hub, new MemoryVault()),
    b = new Devices(remote, new MemoryVault())
  const p = await hub.create({ name: '已授权' }),
    hidden = await hub.create({ name: '独享' })
  const port = await a.host.listen(0, true)
  const target = '127.0.0.1:' + port
  hub.settings({ globalNotes: ['测试用偏好不共享'] })
  t.after(async () => {
    a.close()
    b.close()
    await hub.close()
    await remote.close()
    rmSync(dir, { force: true, recursive: true })
  })
  const pair = async (edit = false, files = false, agents = false) => {
    const invite = a.host.invite({ allowed: [p], edit, files, agents, address: target })
    const connect = await b.begin(invite.text)
    const pending = a.info().host.pending[0]
    assert.equal(pending.pin, connect?.pin)
    assert.equal(await b.check(), false)
    a.host.decide(pending.id, true)
    assert.equal(await b.check(), true)
    return { pending, invite }
  }
  return { a, b, p, hidden, hub, remote, target, pair }
}
test('两个独立中枢经回环 HTTPS 配对，主机确认，项目隔离、只读授权与撤销即时生效', async (t) => {
  const { a, b, p, hidden, hub, pair } = await setup(t)
  const { pending, invite } = await pair()
  const sn = await b.call('state', { pid: p })
  assert.equal(sn.project.name, '已授权')
  assert.equal(sn.project.path, '')
  assert.equal(sn.config.mode, 'peer')
  assert.equal(sn.network.readOnly, true)
  assert.equal(sn.projects.length, 1)
  assert.ok(!JSON.stringify(sn).includes('测试用偏好不共享'))
  await b.call('settings', { changes: { activeProject: p } })
  assert.equal(hub.s.config.activeProject, hidden)
  await assert.rejects(b.call('history', { pid: hidden }))
  await assert.rejects(b.call('archive', { pid: p }))
  await assert.rejects(b.call('draft.save', { pid: p, draft: { title: '尝试改动' } }))
  await assert.rejects(b.call('settings', { changes: { defaults: {} } }))
  await assert.rejects(b.call('file', { pid: p, file: 'README.md' }))
  const c = b.connected!
  a.host.revoke(pending.id)
  await assert.rejects(post(c, c.token, 'state', { pid: p }))
  await b.poll()
  assert.equal(b.info().remote, false)
  await assert.rejects(b.begin(invite.text))
})
test('协作终端可以修改指定项目但不能控制主设备，离线保留最后画面，连接恢复后可核对状态', async (t) => {
  const { a, b, p, hub, pair } = await setup(t)
  await pair(true, true)
  const path = join(hub.s.head(p).path, 'abc.txt')
  writeFileSync(path, '示例')
  hub.files.scan(p)
  const creation = await b.call('draft.save', { pid: p, draft: { title: '通过配对保存的草稿' } })
  assert.ok(hub.s.head(p).drafts.some((d) => d.id === creation.id))
  assert.equal((await b.call('file', { pid: p, file: 'abc.txt' })).body, '示例')
  await assert.rejects(b.call('apply', { pid: p, key: 'unused' }))
  await assert.rejects(b.call('model.save', { pid: p, model: {} }))
  await assert.rejects(b.call('picker', {}))
  for (const method of [
    'native.configure',
    'native.latest',
    'native.manage',
    'native.tools',
    'native.preference',
    'native.chat',
    'native.launch',
    'native.check',
    'native.update',
    'native.list',
    'native.reset',
    'native.pick',
  ]) {
    await assert.rejects(b.call(method, { pid: p, client: 'codex' }))
  }
  await assert.rejects(b.call('launch', { pid: p, method: 'native', draft: creation.id }))
  await assert.rejects(b.call('mirror.read', { pid: p, file: 'abc.txt' }))
  const before = await b.call('state', { pid: p }),
    port = a.host.port
  a.host.stop()
  await b.poll()
  const after = await b.call('state', { pid: p })
  assert.equal(after.network.offline, true)
  assert.equal(before.project.cursor, after.project.cursor)
  await assert.rejects(b.call('draft.save', { pid: p, draft: { title: '不能离线修改' } }))
  await a.host.listen(port, true)
  await b.poll()
  assert.equal(b.info().offline, false)
  const id = b.connected!.id
  b.disconnect()
  await b.reconnect(id)
  assert.equal((await b.call('state', { pid: p })).project.drafts[0].title, '通过配对保存的草稿')
})

test('独立副本首次选择后跟进更新，保留本地修改，回传经主机确认，有冲突和删除不自动覆盖', async (t) => {
  const { b, p, hub, pair } = await setup(t)
  await hub.call('project', { pid: p, prefs: { sync: 'files', syncWhen: 'live' } })
  const root = hub.s.head(p).path,
    path = join(root, '测试.txt')
  writeFileSync(path, '来自主机')
  writeFileSync(join(root, '.env'), 'NEVER_REMOTE')
  hub.files.scan(p)
  await pair(true, true)
  const copy = await b.call('mirror.start', { pid: p, name: '副本', mode: 'live' })
  const view = await b.call('mirror.plan', { pid: p })
  assert.equal(view.items.length, 1)
  assert.equal(view.items[0].direction, 'pull')
  assert.match(await b.call('mirror.diff', { pid: p, file: '测试.txt' }), /\+来自主机/)
  assert.equal(await b.call('mirror.pull', { pid: p, selected: ['测试.txt'] }), 1)
  const dest = join(copy.dir, '测试.txt')
  assert.equal(readFileSync(dest, 'utf8'), '来自主机')
  writeFileSync(path, '主机追加')
  hub.files.scan(p)
  await b.poll()
  assert.equal(readFileSync(dest, 'utf8'), '主机追加')
  writeFileSync(dest, '副本修改')
  let x = (await b.call('mirror.plan', { pid: p })).items[0]
  assert.equal(x.direction, 'send')
  const id = await b.call('mirror.send', { pid: p, file: '测试.txt' })
  assert.equal(hub.files.transfers(p)[0].id, id)
  assert.equal(readFileSync(path, 'utf8'), '主机追加')
  const prev = hub.files.preview(p, { transfer: id })
  assert.equal(prev.changes[0].mode, 'edit')
  hub.files.apply(p, prev.key, ['测试.txt'])
  assert.equal(readFileSync(path, 'utf8'), '副本修改')
  assert.equal(hub.files.transfers(p)[0].status, 'applied')
  await b.poll()
  writeFileSync(dest, '本机改动')
  writeFileSync(path, '主机另有改动')
  hub.files.scan(p)
  await b.poll()
  assert.equal(readFileSync(dest, 'utf8'), '本机改动')
  x = (await b.call('mirror.plan', { pid: p })).items[0]
  assert.equal(x.direction, 'conflict')
  await assert.rejects(b.call('mirror.send', { pid: p, file: '测试.txt' }))
  writeFileSync(dest, '主机另有改动')
  await b.call('mirror.plan', { pid: p })
  rmSync(path)
  hub.files.scan(p)
  await b.poll()
  assert.equal(readFileSync(dest, 'utf8'), '主机另有改动')
  assert.equal((await b.call('mirror.plan', { pid: p })).items[0].mode, 'remove')
})

test('经授权的配对设备可独立接入本机 Agent，撤销后停止报备', async (t) => {
  const { a, b, p, hub, remote, pair } = await setup(t)
  await remote.call('bridge.start', { enabled: true })
  const { pending } = await pair(true, true, true)
  const path = await b.agentConfig(p, { name: '设备 B 的执行者', native: true })
  const conf = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(await b.agentConfig(p, { existing: conf.id }), path)
  await assert.rejects(a.agentConfig(p, { existing: conf.id }))
  const send = async (command: string, args: any = {}) => {
    const r = await fetch(conf.url, {
      method: 'POST',
      body: JSON.stringify({ command, args }),
      headers: { authorization: 'Bearer ' + conf.token, 'content-type': 'application/json' },
    })
    return (await r.json()) as any
  }
  const join = await send('join')
  assert.ok(join.ok)
  const run = await send('native', { title: '远程委托', goal: '整理说明', standards: ['有标题'] })
  assert.ok(run.ok)
  assert.equal(hub.s.head(p).threads[0].id, run.result.thread)
  assert.ok((await send('plan', { nodes: ['拟标题', '完善文字'] })).ok)
  assert.ok((await send('start')).ok)
  assert.ok((await send('finish', { result: '已生成标题' })).ok)
  assert.equal(hub.s.head(p).threads[0].nodes[0].state, 'done')
  assert.throws(() => hub.bridge.handle(conf.token, { command: 'start' }))
  a.host.revoke(pending.id)
  assert.ok(!(await send('start')).ok)
  assert.equal(hub.bridge.access(p)[0].active, false)
})
