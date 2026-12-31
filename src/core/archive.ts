import { DatabaseSync } from 'node:sqlite'
import { join, dirname, basename, sep } from 'node:path'
import { lstatSync, realpathSync } from 'node:fs'
import { open as create, rename, unlink } from 'node:fs/promises'
import { type Project } from '../shared/types'
import { open, must, uid } from './utils'
import { type Store } from './store'

// A separate SQLite read transaction fixes one point in the WAL. Changes and new messages may continue while exporting.
export async function exportRecords(s: Store, pid: string, output: string, report?: string) {
  const dir = realpathSync(dirname(output)),
    data = realpathSync(s.dir)
  const path = join(dir, basename(output))
  must(dir !== data && !dir.startsWith(data + sep), '请将报告保存到应用数据目录之外')
  const tmp = join(dir, '.axis-' + uid() + '.tmp')
  const stat = () => lstatSync(path, { throwIfNoEntry: false })
  const previous = stat()
  must(!previous || previous.isFile(), '请选择一个普通文件')
  const out = await create(tmp, 'wx', 0o600)
  let written = 0,
    done = false
  try {
    if (report !== undefined) await out.writeFile(report, 'utf8')
    else {
      const db = new DatabaseSync(join(s.dir, 'axis.db'), { readOnly: true })
      try {
        db.exec('BEGIN')
        const row = db.prepare('SELECT data,count FROM projects WHERE id=?').get(pid)
        must(row, '找不到要导出的项目')
        const project = open<Project>(row.data as Uint8Array)
        const head = { source: 'AXIS', schema: 1, at: Date.now(), through: project.cursor, project }
        await out.writeFile(JSON.stringify(head).slice(0, -1) + ',\n"events":[\n', 'utf8')
        const query = db.prepare(
          'SELECT seq,pid,at,type,actor,title,thread,step,room,grp AS "group",important,recorded,detail FROM events WHERE pid=? ORDER BY seq',
        )
        let block = ''
        for (const item of query.iterate(pid)) {
          block +=
            (written ? ',\n' : '') + JSON.stringify({ ...item, detail: open(item.detail as Uint8Array) })
          if (++written % 128 === 0 || block.length >= 250000) {
            await out.writeFile(block, 'utf8')
            block = ''
          }
        }
        must(written === row.count, '记录计数不一致，已中止导出')
        await out.writeFile(block + '\n]}\n', 'utf8')
        db.exec('COMMIT')
      } finally {
        db.close()
      }
    }
    await out.sync()
    await out.close()
    const current = stat()
    must(
      current?.ino === previous?.ino &&
        current?.mtimeMs === previous?.mtimeMs &&
        current?.size === previous?.size,
      '导出期间目标文件发生变化，请另选位置',
    )
    await rename(tmp, path)
    done = true
    return written
  } finally {
    if (!done) {
      await out.close().catch(() => {})
      await unlink(tmp).catch(() => {})
    }
  }
}
