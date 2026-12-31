import { join } from 'node:path'
import { lstatSync, realpathSync, openSync, readFileSync, fstatSync, closeSync, constants } from 'node:fs'
import type { GitHead, GitRecord } from '../shared/types'
import { type Store, type Meta } from './store'
import { must, str, compact } from './utils'

// Read just reference data. Never evaluate repository configuration, hooks or remote URLs.
const commit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const branchName = (n: string) =>
  !!n &&
  !/[\\\x00-\x20\x7F~^:?*\[]/.test(n) &&
  !n.includes('..') &&
  !n.includes('@{') &&
  n.split('/').every((x) => !!x && !x.startsWith('.') && !x.endsWith('.lock') && !x.endsWith('.'))
export function checkHead(value: GitHead): GitHead {
  const id = str(value.commit, 64, false).toLowerCase(),
    branch = str(value.branch, 280, false)
  must(
    (id ? commit.test(id) : branch) && (branch ? branchName(branch) : !!id),
    '请核实 Git 分支名和完整提交编号',
  )
  return { branch, commit: id }
}
export function readHead(root: string): GitHead {
  must(realpathSync(root) === root, '仓库路径已更改，请重新选择')
  const dir = join(root, '.git')
  must(lstatSync(dir, { throwIfNoEntry: false })?.isDirectory(), '请选择含 .git 目录的普通工作区')
  const read = (path: string, size = 512) => {
    let current = dir
    for (const part of path.split('/')) {
      current = join(current, part)
      const st = lstatSync(current, { throwIfNoEntry: false })
      if (!st) return ''
      must(!st.isSymbolicLink(), '无法通过链接读取 Git 引用')
    }
    const fd = openSync(current, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const s = fstatSync(fd)
      must(s.isFile() && s.size <= size, '无法读取过大的 Git 引用文件')
      return readFileSync(fd, 'utf8').trim()
    } finally {
      closeSync(fd)
    }
  }
  const value = read('HEAD')
  if (commit.test(value)) return { branch: '', commit: value }
  const branch = value.match(/^ref: refs\/heads\/(.+)$/)?.[1]
  must(branch && branchName(branch), '无法识别 HEAD，请在 Git 工具中检查仓库')
  const full = 'refs/heads/' + branch
  const id =
    read(full) ||
    read('packed-refs', 6 * 1024 * 1024)
      .split('\n')
      .find((x) => x.endsWith(' ' + full))
      ?.split(' ')[0] ||
    ''
  return checkHead({ branch, commit: id })
}
export function reportHead(
  s: Store,
  pid: string,
  source: Pick<GitRecord, 'origin' | 'id' | 'name'>,
  v: GitHead,
  opts: Partial<Meta> = {},
) {
  const p = s.head(pid)
  must(!p.demo && !p.archive && p.prefs.sync === 'git', '项目没有启用 Git 协作')
  const head = checkHead(v)
  const prior = p.refs?.find((x) => x.id === source.id && x.origin === source.origin)
  if (prior && prior.branch === head.branch && prior.commit === head.commit && source.name === prior.name)
    return prior
  const label =
    source.name +
    ' · ' +
    compact(head.branch || '独立提交', 64) +
    ' · ' +
    (head.commit.slice(0, 10) || '未提交')
  return s.commit(
    pid,
    {
      type: 'operation',
      actor: source.origin === 'agent' ? source.id : 'system',
      title: 'Git 报备 · ' + label,
      ...opts,
    },
    (p, seq, m) => {
      const report = { ...source, ...head, seq, at: Date.now() }
      p.refs = [...(p.refs || []).filter((x) => x.id !== source.id || x.origin !== source.origin), report]
      m.detail = report
      return report
    },
  )
}
export class GitWatch {
  private timer: NodeJS.Timeout
  constructor(private s: Store) {
    this.timer = setInterval(() => {
      for (const p of s.heads.values())
        if (!p.demo && !p.archive && p.prefs.sync === 'git' && p.prefs.watch) this.refresh(p.id)
    }, 12000)
    this.timer.unref()
  }
  refresh(pid: string) {
    const p = this.s.head(pid)
    try {
      const head = readHead(p.path)
      return {
        head: reportHead(this.s, pid, { id: 'host', origin: 'host', name: this.s.config.device }, head),
      }
    } catch (e: any) {
      return { error: e.code ? '无法读取仓库，请检查位置与访问权限' : String(e.message) }
    }
  }
  close() {
    clearInterval(this.timer)
  }
}
