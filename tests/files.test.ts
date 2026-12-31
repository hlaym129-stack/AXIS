import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  existsSync,
  symlinkSync,
  mkdirSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/core/store'
import { project } from '../src/core/flow'
import { Files, inRoot } from '../src/core/files'
function init(t: any) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'axis-files-'))),
    root = join(base, 'src')
  mkdirSync(root)
  const s = new Store(join(base, 'db')),
    fs = new Files(s)
  const pid = s.add(project('文件', root))
  const path = join(root, 'bill.csv')
  writeFileSync(path, '测试,100\n')
  writeFileSync(join(root, '.env'), 'NEVER_INCLUDE=abc')
  writeFileSync(join(root, 'passwd.pem'), 'NEVER_INCLUDE=def')
  symlinkSync('/etc', join(root, 'symlink'))
  fs.scan(pid, true)
  const seq = s.head(pid).cursor
  t.after(() => {
    fs.close()
    s.close()
    rmSync(base, { recursive: true, force: true })
  })
  return { root, s, pid, fs, path, seq }
}
test('敏感路径和链接安全，补写旧版本前检查并发修改', (t) => {
  const { s, pid, fs, seq, root, path } = init(t)
  assert.deepEqual(
    s.manifest(pid).map((x) => x.file),
    ['bill.csv'],
  )
  assert.throws(() => inRoot(root, 'symlink/passwd'))
  assert.throws(() => inRoot(root, '../else'))
  writeFileSync(path, '测试,200\n')
  fs.scan(pid)
  const current = s.head(pid).cursor
  const p = fs.preview(pid, { seq })
  assert.equal(p.changes.length, 1)
  assert.ok(fs.previewDiff(pid, p.key, 'bill.csv').includes('+测试,100'))
  writeFileSync(path, '测试,300\n')
  assert.throws(() => fs.apply(pid, p.key, ['bill.csv']))
  assert.equal(readFileSync(path, 'utf8'), '测试,300\n')
  const u = fs.preview(pid, { seq: current, undo: true })
  assert.equal(u.changes[0].mode, 'conflict')
  const p2 = fs.preview(pid, { seq })
  const x = fs.apply(pid, p2.key, ['bill.csv'])
  assert.equal(readFileSync(path, 'utf8'), '测试,100\n')
  assert.equal(fs.detail(pid, 'bill.csv', x.backup).body, '测试,300\n')
  const branch = fs.branch(pid, current, '旧分支', false)
  assert.equal(readFileSync(join(s.head(branch).path, 'bill.csv'), 'utf8'), '测试,200\n')
  assert.ok(!existsSync(join(s.head(branch).path, '.env')))
  assert.equal(s.entry(pid, current).type, 'file')
})
test('真实磁盘变化写入不可变版本并展示可读差异', async (t) => {
  const { fs, s, pid, path, seq } = init(t)
  fs.attach(pid)
  await once(fs.watchers.get(pid)!, 'ready')
  writeFileSync(path, '测试,25\n')
  const end = Date.now() + 4500
  while (s.head(pid).cursor === seq && Date.now() < end) await new Promise((r) => setTimeout(r, 50))
  const change = fs.detail(pid, 'bill.csv', s.head(pid).cursor)
  assert.equal(change.body, '测试,25\n')
  assert.equal(change.history[0].actor, 'external')
  assert.equal(change.history.length, 2)
})

import { Retention } from '../src/core/retention'
test('历史整理保留每个幸存时刻的内容和文件，预览失效时不修改记录', (t) => {
  const { s, pid, fs, seq, root, path } = init(t),
    history = new Retention(s)
  const marks: number[] = []
  for (let i = 0; i < 38; i++) {
    writeFileSync(path, '第 ' + i + ' 版\n')
    if (i % 5 === 0) writeFileSync(join(root, 'extra.md'), '说明 ' + i)
    fs.scan(pid)
    s.commit(
      pid,
      { type: 'operation', actor: 'human', title: '项目调整 #' + i, important: i % 9 === 1 },
      (p) => {
        p.name = '名称 ' + i
      },
    )
    if (i % 7 === 0) marks.push(fs.snapshot(pid, '基准 ' + i))
  }
  const stale = history.plan(pid, 0, 0.001).plan
  s.commit(pid, { type: 'notice', title: '又一条记录', actor: 'system' })
  assert.throws(() => history.apply(pid, stale), /重新预览/)
  const { plan, rows, removed } = history.plan(pid, 0, 0.001)
  assert.ok(plan.affected > 0 && plan.count > 30)
  const kept = rows
    .filter((e) => !removed.has(e.seq))
    .map((e) => ({ id: e.seq, p: s.history(pid, e.seq), files: s.manifest(pid, e.seq) }))
  assert.ok([seq, ...marks].every((n) => !removed.has(n)))
  const result = history.apply(pid, plan)
  assert.equal(result.count, removed.size)
  for (const e of kept) {
    assert.deepEqual(s.history(pid, e.id), e.p)
    assert.deepEqual(s.manifest(pid, e.id), e.files)
    for (const f of e.files) assert.ok(s.blob(f.hash))
  }
  assert.equal(readFileSync(path, 'utf8'), '第 37 版\n')
})

test('排除规则变更立即影响后续共享、分支与模型输入。完整基准建立之前不允许批量恢复', async (t) => {
  const { s, pid, fs, seq, root, path } = init(t)
  const initial = s.logs(pid, { type: 'project' })[0].seq
  assert.throws(() => fs.preview(pid, { seq: initial }), /目录基准/)
  assert.throws(() => fs.preview(pid, { seq, undo: true }), /不能作为新增操作撤销/)
  const internal = join(s.dir, 'agents')
  mkdirSync(internal)
  assert.throws(() => fs.validateRoot(internal), /内部数据/)
  fs.attach(pid)
  await once(fs.watchers.get(pid)!, 'ready')
  writeFileSync(join(root, '.axisignore'), 'bill.csv\n')
  writeFileSync(path, 'excluded')
  assert.deepEqual(fs.visible(pid), [])
  assert.equal(fs.permitted(s.head(pid))('bill.csv'), false)
  const branch = fs.branch(pid, seq, '排除规则测试', false)
  assert.ok(!existsSync(join(s.head(branch).path, 'bill.csv')))
  const until = Date.now() + 3400
  while (Date.now() < until && !s.logs(pid, { type: 'setting' }).length)
    await new Promise((r) => setTimeout(r, 50))
  assert.match(s.logs(pid, { type: 'setting' })[0]?.title || '', /排除规则/)
  assert.equal(s.version(pid, 'bill.csv')!.seq, seq)
  assert.notEqual(s.blob(s.version(pid, 'bill.csv')!.hash).toString(), 'excluded')
})

import { execFileSync } from 'node:child_process'
import { readHead, GitWatch, reportHead } from '../src/core/git'
test('Git 协作读取实际仓库、压缩引用与独立提交，不采集远程地址，也不重复报备', async (t) => {
  const { s, pid, root } = init(t)
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'user.name=AXIS Test',
        '-c',
        'user.email=test@localhost',
        ...args,
      ],
      {
        cwd: root,
        env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
        encoding: 'utf8',
      },
    ).trim()
  git('init', '-q', '-b', 'main')
  assert.deepEqual(readHead(root), { branch: 'main', commit: '' })
  git('add', 'bill.csv')
  git('commit', '-q', '-m', 'test')
  const commit = git('rev-parse', 'HEAD')
  git('pack-refs', '--all')
  assert.deepEqual(readHead(root), { branch: 'main', commit })
  s.commit(pid, { type: 'setting', actor: 'human', title: '使用 Git' }, (p) => {
    p.prefs.sync = 'git'
  })
  const g = new GitWatch(s)
  const first = g.refresh(pid).head!
  assert.equal(first.commit, commit)
  assert.equal(g.refresh(pid).head!.seq, first.seq)
  git('checkout', '-q', '--detach')
  assert.equal(g.refresh(pid).head!.branch, '')
  g.close()
  assert.throws(
    () =>
      reportHead(s, pid, { origin: 'peer', id: 'test', name: '设备 B' }, { branch: '../../fake', commit }),
    /核实/,
  )
  assert.equal(s.history(pid, first.seq).refs![0].branch, 'main')
  assert.equal(s.head(pid).refs!.length, 1)
})
