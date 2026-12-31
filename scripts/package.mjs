import { packager } from '@electron/packager'
import { join, dirname, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  cpSync,
  copyFileSync,
  mkdirSync,
  rmSync,
  renameSync,
  readdirSync,
  realpathSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const platform = process.platform,
  arch = process.arch,
  name = 'AXIS',
  version = pkg.devDependencies.electron
const stage = resolve('.pack', 'source'),
  out = resolve('.pack', 'products'),
  release = process.env.AXIS_STAGING === '1' ? resolve('.pack', 'verified') : resolve('release')
const input = {
  name: pkg.name,
  productName: name,
  description: pkg.description,
  version: pkg.version,
  author: pkg.author,
  main: pkg.main,
  private: true,
}
const run = (file, args) => execFileSync(file, args, { stdio: 'inherit' })
rmSync(stage, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })
mkdirSync(release, { recursive: true })
cpSync('dist', join(stage, 'dist'), { recursive: true })
writeFileSync(join(stage, 'package.json'), JSON.stringify(input))
const notices = new Map()
function licenses(dir) {
  let r
  try {
    r = realpathSync(dir)
  } catch {
    return
  }
  const p = JSON.parse(readFileSync(join(r, 'package.json'), 'utf8'))
  if (notices.has(p.name)) return
  const files = readdirSync(r).filter((k) => /^(licen[sc]e|copyright|notice)(\.[a-z0-9]+)?$/i.test(k))
  notices.set(
    p.name,
    p.name +
      ' ' +
      p.version +
      ' · ' +
      p.license +
      '\n' +
      files.map((f) => readFileSync(join(r, f), 'utf8')).join('\n'),
  )
  for (const d of Object.keys(p.dependencies || {})) {
    let root = r
    while (root !== dirname(root)) {
      const mod = join(root, 'node_modules', d)
      if (existsSync(mod)) {
        licenses(mod)
        break
      }
      root = dirname(root)
    }
  }
}
for (const k of Object.keys(pkg.dependencies)) licenses(join('node_modules', k))
writeFileSync(
  join(stage, 'THIRD-PARTY-NOTICES.txt'),
  [...notices.values()].join('\n' + '-'.repeat(80) + '\n\n'),
)
const cacheRoot = join(homedir(), 'Library', 'Caches', 'electron')
const zipName = `electron-v${version}-${platform}-${arch}.zip`
const zipDir =
  platform === 'darwin' && existsSync(cacheRoot)
    ? readdirSync(cacheRoot)
        .map((d) => join(cacheRoot, d))
        .find((d) => existsSync(join(d, zipName)))
    : undefined
const target = (
  await packager({
    dir: stage,
    out,
    name,
    arch,
    platform,
    appBundleId: 'local.axis.desktop',
    appVersion: pkg.version,
    icon: platform === 'darwin' ? resolve('build', 'axis.icns') : resolve('dist', 'assets', 'icon.png'),
    electronVersion: version,
    electronZipDir: zipDir,
    overwrite: true,
    prune: false,
    asar: { unpack: '**/axis-agent.cjs' },
    extendInfo:
      platform === 'darwin'
        ? {
            CFBundleDisplayName: 'AXIS 星枢',
            CFBundleName: 'AXIS',
            LSApplicationCategoryType: 'public.app-category.productivity',
            NSLocalNetworkUsageDescription: '连接已授权的星枢中枢，协作查看项目与同步工作副本。',
          }
        : undefined,
  })
)[0]
if (!target) throw Error('没有得到安装目录')
const isMac = platform === 'darwin'
const from = isMac ? join(target, name + '.app') : target
const dest = join(release, isMac ? 'AXIS.app' : 'AXIS-' + platform + '-' + arch)
if (isMac) {
  copyFileSync(
    join(stage, 'THIRD-PARTY-NOTICES.txt'),
    join(from, 'Contents/Resources/THIRD-PARTY-NOTICES.txt'),
  )
  copyFileSync(join(target, 'LICENSE'), join(from, 'Contents/Resources/ELECTRON-LICENSE.txt'))
  copyFileSync(
    join(target, 'LICENSES.chromium.html'),
    join(from, 'Contents/Resources/LICENSES.chromium.html'),
  )
  if (!existsSync(join(from, 'Contents/Resources/app.asar.unpacked/dist/axis-agent.cjs')))
    throw Error('Missing agent bridge')
  run('/usr/bin/xattr', ['-cr', from])
  run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', from])
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=1', from])
}
if (existsSync(dest)) {
  if (isMac && !existsSync(join(dest, 'Contents/Resources/THIRD-PARTY-NOTICES.txt')))
    throw Error('目标位置已经有其他应用')
  rmSync(dest, { recursive: true })
}
renameSync(from, dest)
console.log('AXIS · ' + dest)
if (isMac && !process.argv.includes('--no-zip')) {
  const name = 'AXIS-' + pkg.version + '-macOS-' + arch + '.zip',
    zip = join(release, name)
  run('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', dest, zip])
  const digest = createHash('sha256').update(readFileSync(zip)).digest('hex')
  writeFileSync(zip + '.sha256', digest + '  ' + name + '\n')
  console.log('打包完成 · ' + name)
}
