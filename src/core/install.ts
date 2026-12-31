import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import {
  mkdirSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  rmSync,
  renameSync,
  createWriteStream,
  unlinkSync,
  writeFileSync,
  readdirSync,
  chmodSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import type { Client } from '../shared/native'
import type { Store } from './store'
import { must } from './utils'

const packages = {
  codex: { name: '@openai/codex', member: 'vendor/aarch64-apple-darwin/bin/codex', team: '2DC432GLL2' },
  claude: { name: '@anthropic-ai/claude-code-darwin-arm64', member: 'claude', team: 'Q6L2SF6YDW' },
  opencode: { name: '@opencode/cli-darwin-arm64', member: 'bin/opencode', team: '5NZ4Q7NXJ4' },
}
const registry = 'https://registry.npmjs.org/'
export const managedPath = (s: Store, id: Client) => join(dirname(s.dir), 'Clients', id, id)
function directory(path: string) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 })
  must(lstatSync(path).isDirectory(), '专用安装目录不可为链接')
}
async function get(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(300000), redirect: 'error' })
  must(r.ok && r.body, '下载失败 · HTTP ' + r.status)
  return r
}
export async function latest(id: Client) {
  const { name } = packages[id]
  const record: any = await (await get(registry + name.replace('/', '%2f') + '/latest')).json()
  must(record.name === name && /^\d+\.\d+\.\d+$/.test(record.version), '官方包版本无效')
  return record.version as string
}
export async function installPackage(s: Store, id: Client, update: boolean) {
  must(
    process.platform === 'darwin' && process.arch === 'arm64',
    '自动安装目前支持 Apple 芯片 Mac，请手动选择已安装的程序',
  )
  const { name, member, team } = packages[id]
  const dest = managedPath(s, id),
    folder = dirname(dest),
    base = dirname(folder)
  directory(base)
  directory(folder)
  must(update === existsSync(dest), '安装状态已变化，请刷新')
  const version = await latest(id)
  const suffix = version + (id === 'codex' ? '-darwin-arm64' : '')
  const meta: any = await (await get(registry + name.replace('/', '%2f') + '/' + suffix)).json()
  const url = registry + name + '/-/' + name.split('/')[1] + '-' + suffix + '.tgz'
  must(
    meta.name === name &&
      meta.version === suffix &&
      meta.dist.tarball === url &&
      /^sha512-/.test(meta.dist.integrity),
    '官方包来源或校验信息异常',
  )
  const temp = mkdtempSync(join(base, '.install-'))
  const file = join(temp, id),
    archive = join(temp, 'package.tgz')
  try {
    const r = await get(url)
    const hash = createHash('sha512')
    async function* bytes() {
      let total = 0
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        total += chunk.length
        must(total <= 350 * 1024 * 1024, '安装包过大')
        hash.update(chunk)
        yield chunk
      }
    }
    await pipeline(bytes(), createWriteStream(archive, { flags: 'wx', mode: 0o600 }))
    must('sha512-' + hash.digest('base64') === meta.dist.integrity, '安装包校验失败')
    // Only stream the named executable. No package scripts or archive paths are executed.
    const child = spawn('/usr/bin/tar', ['-xOf', archive, 'package/' + member], {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 60000,
    })
    const [[code]] = await Promise.all([
      once(child, 'close'),
      pipeline(child.stdout, createWriteStream(file, { flags: 'wx', mode: 0o600 })),
    ])
    must(code === 0 && lstatSync(file).size > 0, '无法提取此版本，请手动安装')
    const run = promisify(execFile)
    await run(
      '/usr/bin/codesign',
      [
        '--verify',
        '--strict',
        '-R',
        '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '"',
        file,
      ],
      { timeout: 30000 },
    )
    chmodSync(file, 0o700)
    if (update) {
      must(lstatSync(dest).isFile(), '只更新星枢专用的普通文件')
      const old = s.get<string>('installed:' + id)
      if (old && old.split('.').every((x) => /^\d+$/.test(x)))
        must(version.localeCompare(old, 'en', { numeric: true }) >= 0, '已安装版本更新')
    }
    writeFileSync(
      join(temp, 'package.json'),
      JSON.stringify({ name, version: suffix, license: meta.license, dist: meta.dist }, null, 2),
      { mode: 0o600 },
    )
    renameSync(join(temp, 'package.json'), join(folder, 'package.json'))
    renameSync(file, dest)
    s.set('installed:' + id, version)
    return version
  } finally {
    rmSync(temp, { force: true, recursive: true })
  }
}
export function removePackage(s: Store, id: Client) {
  const file = managedPath(s, id),
    dir = dirname(file)
  directory(dirname(dir))
  directory(dir)
  must(lstatSync(file).isFile(), '只移除星枢专用的普通文件')
  unlinkSync(file)
  for (const name of ['package.json', 'LICENSE.md']) {
    const path = join(dir, name)
    if (existsSync(path) && lstatSync(path).isFile()) unlinkSync(path)
  }
  if (!readdirSync(dir).length) rmSync(dir, { recursive: true })
  s.set('installed:' + id, undefined)
}
