import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../src/core/store'
import { project } from '../src/core/flow'
import { exportRecords } from '../src/core/archive'
import { pack } from '../src/core/utils'

test('档案导出包含超过三万条事件的全部保留历史，避免链接和内部路径', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'axis-export-'))),
    s = new Store(join(root, 'db'))
  t.after(() => {
    s.close()
    rmSync(root, { recursive: true, force: true })
  })
  const pid = s.add(project('长项目', ''))
  const insert = s.db.prepare(
    "INSERT INTO events(pid,type,actor,title,at,recorded,detail,patch,frame) VALUES(?,'operation','system','操作',?,?,?,?,0)",
  )
  const d = pack({ text: '测试说明' }),
    patch = pack([]),
    now = Date.now()
  s.db.exec('BEGIN')
  for (let i = 0; i < 30010; i++) insert.run(pid, now + i, now + i, d, patch)
  s.run('UPDATE projects SET count=count+30010 WHERE id=?', pid)
  s.db.exec('COMMIT')
  s.commit(pid, { type: 'deliver', actor: 'human', title: '最后一条', detail: { password: 'noexport' } })
  const path = join(root, 'records.json')
  const count = await exportRecords(s, pid, path)
  assert.equal(count, 30012)
  const doc = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(doc.events.length, count)
  assert.equal(doc.events[0].title, '创建项目')
  assert.equal(doc.events.at(-1).title, '最后一条')
  assert.equal(doc.events.at(-1).seq, doc.through)
  assert.equal(doc.events.at(-1).detail.password, '[已隐藏]')
  const link = join(root, 'link.json')
  symlinkSync(path, link)
  await assert.rejects(exportRecords(s, pid, link), /普通文件/)
  await assert.rejects(exportRecords(s, pid, join(s.dir, 'axis.db')), /应用数据/)
  const report = join(root, 'report.md')
  await exportRecords(s, pid, report, '# 简要报告')
  assert.equal(readFileSync(report, 'utf8'), '# 简要报告')
})
