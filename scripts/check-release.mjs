// Exercise the actual archive in a fresh directory, independent of the development app.
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
process.chdir(fileURLToPath(new URL('..', import.meta.url)))
if (process.platform !== 'darwin') throw Error('此验证脚本需要 macOS')
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const archive = 'AXIS-' + pkg.version + '-macOS-' + process.arch + '.zip'
const release = process.env.AXIS_STAGING === '1' ? join('.pack', 'verified') : 'release'
execFileSync('/usr/bin/shasum', ['-a', '256', '-c', archive + '.sha256'], {
  cwd: release,
  stdio: 'inherit',
})
const temp = mkdtempSync(join(tmpdir(), 'axis-check-'))
const app = join(temp, 'AXIS.app')
try {
  execFileSync('/usr/bin/ditto', ['-x', '-k', join(release, archive), temp])
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=1', app], {
    stdio: 'inherit',
  })
  assert.deepEqual(
    readFileSync(join(app, 'Contents/Resources/electron.icns')),
    readFileSync('build/axis.icns'),
  )
  const env = { ...process.env, AXIS_E2E_BINARY: join(app, 'Contents/MacOS/AXIS') }
  const tests = ['e2e.mjs', 'e2e-dock.mjs', 'e2e-preferences.mjs', 'e2e-native.mjs', 'e2e-network.mjs']
  if (process.env.AXIS_PREVIOUS_BINARY) tests.push('e2e-upgrade.mjs')
  for (const test of tests) {
    execFileSync(process.execPath, [join('tests', test)], { stdio: 'inherit', env })
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}
