import { Bridge } from '../src/core/bridge'
import { Store } from '../src/core/store'
import { project, Flow } from '../src/core/flow'
import { Files } from '../src/core/files'
import test from 'node:test'
import assert from 'node:assert/strict'
import { promisify } from 'node:util'
import { execFile, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

test('本机 CLI 真实往返、掉线补交、MCP、私聊隔离与凭据撤销', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'axis-bridge-')),
    s = new Store(dir),
    pid = s.add(project('联调', ''))
  const b = new Bridge(s, new Flow(s), new Files(s))
  t.after(() => {
    b.close()
    s.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const port = await b.listen()
  const path = b.configFile(pid, { native: true })
  const cli = async (command: string, payload?: any) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, [
          '--import',
          'tsx',
          'src/agent/index.ts',
          '--config',
          path,
          command,
          JSON.stringify(payload || {}),
        ])
      ).stdout,
    )
  const c = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(b.existingConfig(pid, c.id), path)
  assert.throws(() => b.existingConfig(pid, '../unknown'))
  assert.throws(() => b.existingConfig('另一个项目', c.id))
  const joined = await cli('join', { name: 'A1' })
  assert.ok(joined.agent)
  const g = await cli('native', { title: '检查账单', goal: '核对总数', standards: ['无重复'] })
  assert.equal((await cli('inbox')).assignment.id, g.thread)
  await cli('plan', { nodes: ['检查', '输出结果'] })
  await cli('start')
  await Promise.all(Array.from({ length: 5 }, (_, i) => cli('log', { title: '并发工具 ' + i })))
  assert.equal(s.logs(pid, { type: 'operation' }).filter((l) => l.title.startsWith('并发工具')).length, 5)
  await assert.rejects(cli('handoff'), /交接事项/)
  b.close()
  const queued = await cli('finish', { result: '没有重复' })
  assert.equal(queued.pending, 1)
  await b.listen(port)
  assert.equal((await cli('flush')).flushed, 1)
  assert.equal(s.head(pid).threads[0].nodes[0].state, 'done')
  const proc = spawn(process.execPath, ['--import', 'tsx', 'src/agent/index.ts', '--config', path, 'mcp'])
  const io = createInterface({ input: proc.stdout })
  t.after(() => proc.kill())
  proc.stdin.write(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'axis_report', arguments: { command: 'info' } },
    }) + '\n',
  )
  const [msg] = await once(io, 'line')
  assert.ok(JSON.parse(msg).result.content[0].text.includes('A1'))
  proc.stdin.end()
  const user = b.issue(pid),
    other = b.issue(pid)
  const one = b.handle(user.token, { command: 'join', args: { name: '机密' } }).agent
  b.handle(other.token, { command: 'join', args: { name: '旁人' } })
  const { room } = await cli('room.create', {
    title: '保密',
    members: [one],
    private: true,
    text: '内部消息示例',
  })
  assert.throws(() => b.handle(user.token, { command: 'room.join', args: { room, listen: true } }), /私聊/)
  assert.ok(b.handle(user.token, { command: 'room', args: { room } }).private)
  assert.throws(() => b.handle(other.token, { command: 'room', args: { room } }))
  assert.ok(!JSON.stringify(b.handle(other.token, { command: 'inbox' })).includes('保密'))
  b.revoke(pid, c.id)
  assert.throws(() => b.existingConfig(pid, c.id))
  await assert.rejects(cli('info'))
})

import { writeFileSync, realpathSync } from 'node:fs'
import { hash } from '../src/core/utils'
test('文件报备先后顺序不同仍能关联到节点，内容不匹配时不认领', async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'axis-ref-'))),
    s = new Store(dir),
    fs = new Files(s),
    root = fs.allocate('test'),
    pid = s.add(project('核对', root))
  const b = new Bridge(s, new Flow(s), fs)
  t.after(() => {
    b.close()
    s.close()
    rmSync(dir, { force: true, recursive: true })
  })
  await b.listen()
  const cap = b.issue(pid, { native: true })
  const cmd = (command: string, args: any = {}) => b.handle(cap.token, { command, args })
  cmd('join')
  cmd('native', { title: '报备', goal: '改文件', standards: ['核对'] })
  cmd('plan', { nodes: ['修改'] })
  const step = cmd('start').step
  const path = join(root, 'a.txt')
  const log = (value: string) =>
    cmd('log', { title: '写入', files: [{ file: 'a.txt', sha256: hash(value) }] })
  writeFileSync(path, 'one')
  log('one')
  fs.scan(pid)
  writeFileSync(path, 'two')
  fs.scan(pid)
  log('mismatch')
  assert.equal(s.all('SELECT * FROM file_refs').length, 1)
  log('two')
  assert.equal(s.all('SELECT * FROM file_refs').length, 2)
  const p = fs.preview(pid, { step })
  assert.equal(p.changes.length, 1)
  assert.equal(p.changes[0].mode, 'remove')
})

test('定向传达只有目标成员能看到及回执。交接后旧凭据不能读取新动态', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'axis-private-')),
    s = new Store(dir),
    pid = s.add(project('隐私', ''))
  const b = new Bridge(s, new Flow(s), new Files(s))
  t.after(() => {
    b.close()
    s.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await b.listen()
  const a = b.issue(pid, { native: true }),
    c = b.issue(pid)
  const send = (token: string, command: string, args: any = {}) => b.handle(token, { command, args })
  const id = send(a.token, 'join', { name: '甲' }).agent
  send(a.token, 'native', { title: '确认', goal: '核对来源', standards: ['清晰'] })
  send(c.token, 'join', { name: '乙' })
  const mid = b.f.command(pid, 'human', 'note', { kind: 'note', body: '甲的专属消息', receipt: true, to: id })
  const seq = s.head(pid).cursor
  assert.ok(JSON.stringify(send(a.token, 'inbox')).includes('甲的专属消息'))
  assert.ok(!JSON.stringify(send(c.token, 'inbox')).includes('甲的专属消息'))
  assert.throws(() => send(c.token, 'event', { seq }))
  assert.throws(() => send(c.token, 'note.ack', { id: mid }))
  send(a.token, 'note.ack', { id: mid })
  assert.deepEqual(s.head(pid).memory[0].ack, [id])
  send(a.token, 'handoff', { note: '已核对信息' })
  assert.throws(() => send(a.token, 'inbox'))
})

test('小枢按源引用公开记录，治理纠错和私密范围，会议提问不会变更表决', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'axis-ask-')),
    s = new Store(dir),
    pid = s.add(project('检索', ''))
  const f = new Flow(s),
    b = new Bridge(s, f, new Files(s))
  t.after(() => {
    b.close()
    s.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await b.listen()
  const A = b.issue(pid),
    B = b.issue(pid),
    C = b.issue(pid)
  const member =
    (token: string) =>
    (command: string, args: any = {}, id?: string) =>
      b.handle(token, { command, args, id })
  const a = member(A.token),
    other = member(B.token),
    c = member(C.token)
  const aid = a('join', { name: '一号' }).agent,
    bid = other('join', { name: '二号' }).agent
  c('join', { name: '三号' })
  const secret = a('room.create', {
    title: 'CSV 不公开',
    private: true,
    members: [bid],
    text: 'CSV 临时私聊',
  }).room
  assert.throws(() => other('ask', { question: 'CSV', room: secret }))
  f.command(pid, 'human', 'note', { to: aid, body: 'CSV 定向消息' })
  const old = f.command(pid, 'human', 'note', { kind: 'fact', body: 'CSV 旧版规则' })
  const updated = f.command(pid, 'human', 'note.update', { id: old, body: 'CSV 修订规则' })
  const prev = a('room.create', { title: 'CSV 格式', members: [bid] }).room
  other('room.join', { room: prev })
  a('room.propose', { room: prev, text: 'CSV 使用 UTF-8 编码' })
  a('room.vote', { room: prev, version: 1, vote: 'yes' })
  other('room.vote', { room: prev, version: 1, vote: 'yes' })
  const lookup = c('ask', { question: '之前讨论过 CSV 编码吗？' })
  assert.ok(lookup.sources.some((x: any) => x.id === prev))
  assert.ok(lookup.sources.some((x: any) => x.id === updated))
  assert.match(lookup.answer, /UTF-8/)
  assert.doesNotMatch(JSON.stringify(lookup), /旧版|定向|临时私聊|不公开/)
  const id = a('room.create', { title: '对齐字段', members: [bid] }).room
  assert.throws(() => c('ask', { room: id, question: 'CSV' }))
  a('room.propose', { room: id, text: '待确认' })
  const q = { room: id, text: '@小枢，之前讨论过 CSV 编码吗？' }
  a('room.say', q, 'ask-same')
  a('room.say', q, 'ask-same')
  const latest = other('room', { room: id })
  assert.deepEqual(latest.votes, {})
  assert.deepEqual(latest.members, [aid])
  assert.equal(latest.v, 1)
  assert.equal(latest.messages.length, 3)
  assert.equal(latest.messages[2].from, 'assistant')
  assert.ok(latest.messages[2].links.includes(prev))
  assert.equal(s.logs(pid, { type: 'model' }).length, 0)
})
