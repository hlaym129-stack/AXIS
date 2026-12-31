import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const req = createRequire(import.meta.url),
  binary = req('electron')
const testDir = mkdtempSync(join(tmpdir(), 'axis-preview-'))
const env = { ...process.env, AXIS_TEST_DIR: testDir }
delete env.ELECTRON_RUN_AS_NODE
const dir = join(process.cwd(), 'tmp', 'previews')
mkdirSync(dir, { recursive: true })
const app = await electron.launch({
  executablePath: binary,
  args: ['.', '--no-first-run'],
  env,
  timeout: 18000,
})
app.process().stdout.on('data', (s) => console.log(String(s).slice(0, 600)))
app.process().stderr.on('data', (s) => {
  if (!String(s).includes('DevTools listening')) console.error(String(s).slice(0, 800))
})
const p = await app.firstWindow()
p.on('pageerror', (e) => console.error(e))
p.on('console', (m) => {
  if (m.type() === 'error') console.log('ERR:', m.text().slice(0, 500))
})
p.setDefaultTimeout(4500)
const sleep = (ms) => p.waitForTimeout(ms)
async function snap(name) {
  await sleep(650)
  const file = join(dir, name + '.png')
  await p.screenshot({ path: file, scale: 'css' })
  writeFileSync(
    file + '.view.png',
    Buffer.from(
      await app.evaluate(
        ({ nativeImage }, file) =>
          nativeImage.createFromPath(file).resize({ width: 1100 }).toPNG().toString('base64'),
        file,
      ),
      'base64',
    ),
  )
  console.log(name, (await p.locator('body').innerText()).slice(0, 95))
}
async function size(w, h) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h),
    [w, h],
  )
  await sleep(200)
}
const click = async (x) => p.getByText(x, { exact: true }).first().click()
const btn = async (x) => p.getByRole('button', { name: x, exact: true }).first().click()
try {
  await sleep(220)
  if (process.env.WIDTH) await size(+process.env.WIDTH, +process.env.HEIGHT || 756)
  if (process.argv[2]) {
    const a = Function('return (async ({snap,p,app,click,btn,sleep,size})=>{' + process.argv[2] + '})')()
    await a({ snap, p, app, click, btn, sleep, size })
  } else await snap('welcome')
} catch (e) {
  await snap('error')
  console.error(e)
  process.exitCode = 1
} finally {
  await app.close()
  rmSync(testDir, { recursive: true, force: true })
}
