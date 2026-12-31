import esbuild from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { Resvg } from '@resvg/resvg-js'
import { join } from 'node:path'
const base = fileURLToPath(new URL('../', import.meta.url))
process.chdir(base)
mkdirSync('dist/assets', { recursive: true })
const brand = readFileSync('assets/axis.svg', 'utf8')
const icon = `<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
<defs><linearGradient id="deep" x1="0.15" y1="0" x2="0.6" y2="1"><stop stop-color="#1b3046"/><stop offset="0.56" stop-color="#0a1426"/><stop offset="1" stop-color="#060c19"/></linearGradient></defs>
<rect x="94" y="94" width="836" height="836" rx="190" ry="190" fill="url(#deep)" stroke="#445463" stroke-width="4"/>
<g transform="translate(213 213) scale(2.335)">${brand.slice(brand.indexOf('<defs'), brand.indexOf('</svg>'))}</g></svg>`
const set = 'build/axis.iconset'
mkdirSync(set, { recursive: true })
for (const n of [16, 32, 128, 256, 512])
  for (const scale of [1, 2]) {
    const bytes = new Resvg(icon, { fitTo: { mode: 'width', value: n * scale } }).render().asPng()
    writeFileSync(join(set, 'icon_' + n + 'x' + n + (scale === 2 ? '@2x' : '') + '.png'), bytes)
    if (n === 512 && scale === 1) writeFileSync('dist/assets/icon.png', bytes)
  }
if (process.platform === 'darwin')
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', 'build/axis.icns', set])
copyFileSync('assets/axis.svg', 'dist/assets/axis.svg')
copyFileSync('品牌概念/02-小枢/小枢-桌面透明底.png', 'dist/assets/shu.png')
copyFileSync('品牌概念/02-小枢/小枢-主形象.png', 'dist/assets/shu-hero.png')
const node = {
  platform: 'node',
  bundle: true,
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  logLevel: 'warning',
}
await esbuild.build({
  ...node,
  entryPoints: ['src/agent/index.ts'],
  outfile: 'dist/axis-agent.cjs',
  banner: { js: '#!/usr/bin/env node' },
})
if (process.argv.includes('--agent')) process.exit()
await esbuild.build({
  ...node,
  entryPoints: ['src/main/main.ts', 'src/main/preload.ts'],
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
})
await esbuild.build({
  entryPoints: ['src/renderer/index.tsx'],
  outfile: 'dist/app.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  minify: true,
  target: 'chrome136',
  legalComments: 'linked',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'file', '.md': 'text' },
  assetNames: 'assets/[name]-[hash]',
})
copyFileSync('src/renderer/index.html', 'dist/index.html')
console.log('AXIS • 构建完成')
