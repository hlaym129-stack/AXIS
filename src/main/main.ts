import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  clipboard,
  safeStorage,
  shell,
  nativeImage,
  nativeTheme,
  Tray,
  screen,
  globalShortcut,
  Notification,
  type WebContents,
} from 'electron'
import { dirname, basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { mkdirSync, existsSync, realpathSync } from 'node:fs'
import { Hub } from '../core/hub'
import { must, compact, scrub } from '../core/utils'
import { MemoryVault } from '../core/models'
import { Devices } from '../core/network'
import { readHead } from '../core/git'
import { exportRecords } from '../core/archive'
import { cleanName } from '../shared/types'

const testPath = process.env.AXIS_TEST_DIR
const testing =
  !!testPath &&
  (!app.isPackaged ||
    (process.argv.includes('--axis-testing') &&
      /^axis-(e2e|smoke)-[a-zA-Z0-9]+$/.test(basename(testPath)) &&
      realpathSync(dirname(testPath)) === realpathSync(tmpdir())))
if (process.argv.includes('--axis-testing') && !testing) throw Error('Need a temporary test directory')
const base = testing ? resolve(process.env.AXIS_TEST_DIR!) : join(app.getPath('appData'), 'AXIS')
mkdirSync(base, { recursive: true, mode: 0o700 })
app.setName('AXIS')
app.setPath('userData', base)
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => reveal())
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      console.error(e)
      if (!testing) dialog.showErrorBox('AXIS 无法启动', String(e.message))
      app.quit()
    })
}
let main: BrowserWindow | null = null,
  mini: BrowserWindow | null = null,
  tray: Tray | undefined,
  quitting = false,
  closing = false
let hub: Hub
let devices: Devices
let miniKey = '',
  updateTimer: NodeJS.Timeout | undefined
const uiPath = join(__dirname, 'index.html')
const volatileKeys = new MemoryVault()
const pickerPaths = new Set<string>()
const trusted = new Set<WebContents>()
function send(event: string, data?: any) {
  for (const w of trusted) if (!w.isDestroyed()) w.send('axis', event, data)
}
function vault() {
  return {
    read(k: string) {
      const saved = hub.s.get<string>('private:' + k)
      if (saved)
        try {
          return safeStorage.decryptString(Buffer.from(saved, 'base64'))
        } catch {
          return ''
        }
      return volatileKeys.read(k)
    },
    save(k: string, v: string) {
      if (
        !testing &&
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
      ) {
        hub.s.set('private:' + k, safeStorage.encryptString(v).toString('base64'))
        return true
      }
      hub.s.set('private:' + k, undefined)
      return volatileKeys.save(k, v)
    },
    del(k: string) {
      volatileKeys.del(k)
      hub.s.set('private:' + k, undefined)
    },
  }
}
function secure(win: BrowserWindow, small = false) {
  const wc = win.webContents
  trusted.add(wc)
  wc.once('destroyed', () => trusted.delete(wc))
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-attach-webview', (e) => e.preventDefault())
  // The primary window can enumerate installed family names only from the packaged UI.
  const fonts = (web: WebContents | null, permission: string) =>
    permission === 'local-fonts' &&
    !!web &&
    web === main?.webContents &&
    trusted.has(web) &&
    web.getURL() === pathToFileURL(uiPath).href
  wc.session.setPermissionRequestHandler((web, permission, cb, info) =>
    cb(info.isMainFrame && fonts(web, permission)),
  )
  wc.session.setPermissionCheckHandler((web, permission) => fonts(web, permission))
  wc.on('render-process-gone', (_e, d) => console.error('renderer exited', d.reason))
  if (testing)
    wc.on('console-message', ({ level, message }) => {
      if (['warning', 'error'].includes(level)) console.log('renderer:', message)
    })
  wc.on('did-finish-load', () => {
    if (!small) wc.setZoomFactor(1)
  })
  void win.loadFile(uiPath)
}
function createWindow() {
  const area = screen.getPrimaryDisplay().workArea
  const theme = hub.s.config.theme
  const opts: Electron.BrowserWindowConstructorOptions = {
    title: 'AXIS · 星枢',
    width: Math.min(area.width, 1480),
    height: Math.min(area.height, 950),
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor:
      theme === 'light' || (theme === 'system' && !nativeTheme.shouldUseDarkColors) ? '#f3f7fc' : '#080d16',
    icon: join(__dirname, 'assets/icon.png'),
    autoHideMenuBar: true,
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 17, y: 20 } }
      : {}),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      additionalArguments: ['--axis-theme=' + theme],
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  }
  const win = (main = new BrowserWindow(opts))
  secure(win)
  win.once('ready-to-show', () => win.show())
  win.on('close', (e) => {
    if (!quitting && (process.platform === 'darwin' || hub.s.config.float)) {
      e.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => {
    main = null
  })
  win.on('enter-full-screen', () => {
    if (hub.s.config.hideFull) mini?.hide()
  })
  win.on('leave-full-screen', () => mini?.showInactive())
  return win
}
function reveal(view?: string) {
  if (!app.isReady()) return
  if (!main || main.isDestroyed()) createWindow()
  if (main?.isMinimized()) main.restore()
  main?.show()
  main?.focus()
  if (view) main?.webContents.send('axis', 'go', view)
}
function configureMini() {
  const cfg = hub.s.config
  if (!cfg.float || !cfg.started) {
    mini?.destroy()
    mini = null
    miniKey = ''
    return
  }
  const key = JSON.stringify([cfg.floatingSize, cfg.opacity, cfg.top, cfg.hideFull])
  if (miniKey === key && mini && !mini.isDestroyed()) return
  miniKey = key
  const size = Math.round(cfg.floatingSize),
    h = Math.round(size * 0.8)
  if (mini) mini.destroy()
  const area = screen.getPrimaryDisplay().workArea
  const saved = hub.s.get<{ x: number; y: number }>('mini-position')
  const pos =
    saved &&
    screen
      .getAllDisplays()
      .some(
        ({ workArea: r }) =>
          saved.x + size >= r.x + 40 &&
          saved.x < r.x + r.width - 30 &&
          saved.y + h >= r.y + 35 &&
          saved.y < r.y + r.height - 30,
      )
      ? saved
      : { x: area.x + area.width - size - 32, y: area.y + area.height - h - 62 }
  const w = (mini = new BrowserWindow({
    title: '小枢',
    ...pos,
    width: size,
    height: h,
    hasShadow: false,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    frame: false,
    show: false,
    resizable: false,
    transparent: true,
    alwaysOnTop: cfg.top,
    fullscreenable: false,
    opacity: cfg.opacity,
    acceptFirstMouse: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: ['--axis-mini'],
    },
  }))
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: !cfg.hideFull })
  secure(w, true)
  w.once('ready-to-show', () => {
    if (!w.isDestroyed()) w.showInactive()
  })
  w.on('moved', () => {
    const [x, y] = w.getPosition()
    hub.s.set('mini-position', { x, y })
  })
  w.webContents.on('context-menu', () =>
    Menu.buildFromTemplate([
      { label: '唤起' + cfg.assistant, click: () => reveal('assistant') },
      { label: '回到星枢', click: () => reveal() },
      { label: '收起悬浮助手', click: () => hub.settings({ float: false }) },
    ]).popup({ window: w }),
  )
}
function initMenus() {
  const mac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    {
      label: '工作区',
      submenu: [
        { label: '全局主页', accelerator: 'CmdOrCtrl+0', click: () => reveal('home') },
        { label: '新建项目', accelerator: 'CmdOrCtrl+N', click: () => reveal('new') },
        { label: '快速查找', accelerator: 'CmdOrCtrl+K', click: () => reveal('search') },
        { label: '偏好设置', accelerator: 'CmdOrCtrl+,', click: () => reveal('settings') },
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: '视图',
      submenu: [
        { label: '外观与字体', click: () => reveal('appearance') },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      label: '帮助',
      role: 'help',
      submenu: [{ label: '星枢手册', accelerator: 'CmdOrCtrl+/', click: () => reveal('manual') }],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  let img = nativeImage.createFromPath(join(__dirname, 'assets/icon.png')).resize({ width: 20 })
  tray = new Tray(img)
  tray.setToolTip('AXIS · 星枢')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示 AXIS · 星枢', click: () => reveal() },
      { label: '与小枢对话', click: () => reveal('assistant') },
      { label: '显示 / 隐藏悬浮助手', click: () => hub.settings({ float: !hub.s.config.float }) },
      { type: 'separator' },
      { label: '退出星枢', click: () => app.quit() },
    ]),
  )
  tray.on('click', () => reveal())
}
const quoted = (x: string) => "'" + x.replaceAll("'", "'\\''") + "'"
async function agentConfig(v: any) {
  const conf = await devices.agentConfig(v.pid, v)
  const command = process.execPath
  const helper = app.isPackaged
    ? join(process.resourcesPath, 'app.asar.unpacked', 'dist', 'axis-agent.cjs')
    : join(__dirname, 'axis-agent.cjs')
  const env = { ELECTRON_RUN_AS_NODE: '1' }
  const args = [helper, '--config', conf]
  const tokenName = basename(conf, '.json')
  const mcp = { mcpServers: { ['axis-' + tokenName]: { command, args: [...args, 'mcp'], env } } }
  const cli =
    process.platform === 'win32'
      ? '$env:ELECTRON_RUN_AS_NODE="1"; & "' + command + '" "' + helper + '" --config "' + conf + '"'
      : 'ELECTRON_RUN_AS_NODE=1 ' + quoted(command) + ' ' + quoted(helper) + ' --config ' + quoted(conf)
  return { conf, cli, mcp, tokenName, role: v.role, native: v.native, claim: v.claim }
}
function report(pid: string, gid: string) {
  const s = hub.s,
    p = s.head(pid),
    g = p.groups.find((x) => x.id === gid)
  must(g, '没有该交付项')
  return [
    '# ' + g.title,
    '',
    g.goal,
    '',
    '## 验收标准',
    '',
    ...g.standards.map((x) => '- ' + x.text),
    '',
    '## 任务成果',
    ...p.threads
      .filter((t) => t.group === gid)
      .flatMap((t) => [
        '',
        '### ' + t.title,
        '',
        t.result || t.digest,
        '',
        ...t.nodes.map((n) => '- ' + n.name + ' · ' + (n.result || n.state)),
      ]),
    '',
    '## 独立验收记录',
    ...p.audits
      .filter((r) => r.group === gid)
      .flatMap((r) => [
        '',
        '### ' + r.level + ' · ' + r.outcome + ' · #' + r.output,
        '',
        r.evidence,
        '',
        ...r.findings.map((f) => '- ' + f.text),
      ]),
    '',
    '## 人工核对记录',
    '',
    ...(g.feedback || []).map(
      (x) =>
        '- V' +
        x.version +
        ' · ' +
        { approve: '确认交付', retry: '补充证据', rework: '要求返工' }[x.action] +
        ' · ' +
        x.text,
    ),
    '',
    '## 文件版本',
    '',
    ...hub.files.latest(pid, gid).map((w) => '- ' + w.file + ' · #' + w.seq + ' · ' + w.hash),
    '',
    '由 AXIS · 星枢导出',
  ].join('\n')
}
async function nativeCall(method: string, v: any, src: WebContents): Promise<any> {
  const s = hub.s
  // Device display preferences never travel to the host of a remote workspace.
  if (method === 'appearance') return hub.call(method, { theme: v.theme, fontFamily: v.fontFamily })
  if (devices.connected && method.startsWith('native.')) throw Error('请在主设备管理原生客户端')
  if (method === 'native.pick') {
    const picked = await dialog.showOpenDialog(main!, {
      title: '选择可信的命令行程序',
      message: '请选择已安装的客户端可执行文件。验证版本或启动任务时，程序将以你的身份运行。',
      properties: ['openFile', 'showHiddenFiles'],
    })
    if (picked.canceled) return
    must(!devices.connected, '请在主设备选择原生客户端')
    if (v.add) return hub.engine.native.installs.add(v.name, v.client, picked.filePaths[0])
    return hub.engine.native.installs.select(v.client, picked.filePaths[0])
  }
  if (devices.connected && method.startsWith('model.')) throw Error('请在主设备管理模型')
  if (method === 'devices.listen' && testing) return devices.host.listen(v.port, true)
  if (method === 'git.choose') {
    const c = devices.connected
    must(c && typeof v.pid === 'string' && v.pid.length < 90, '请先连接到远程工作区')
    const picked = await dialog.showOpenDialog(main!, {
      title: '选择这台设备上的 Git 仓库',
      properties: ['openDirectory'],
    })
    if (picked.canceled) return false
    must(devices.connected === c, '连接状态已变化')
    const dir = realpathSync(picked.filePaths[0])
    readHead(dir)
    s.set('checkout:' + c.device + ':' + v.pid, dir)
    return true
  }
  if (method === 'bridge.config') return agentConfig(v)
  if (method === 'bridge.start') return hub.call(method, v)
  if (method === 'mirror.show' && devices.mirror) {
    shell.showItemInFolder(devices.mirror.path(v.pid))
    return
  }
  if (
    method === 'state' ||
    method.startsWith('devices.') ||
    (devices.connected && !['copy', 'mini.open', 'mini.drag'].includes(method))
  )
    return devices.call(method, v)
  switch (method) {
    case 'picker': {
      const result = await dialog.showOpenDialog(main!, {
        title: '选择项目目录',
        properties: ['openDirectory', 'createDirectory'],
      })
      if (result.canceled) return ''
      const path = realpathSync(result.filePaths[0])
      pickerPaths.add(path)
      return path
    }
    case 'open': {
      const p = s.head(v.pid)
      must(p.path && !p.demo && existsSync(p.path), '目录不存在')
      shell.showItemInFolder(p.path)
      return
    }
    case 'dataPath':
      shell.showItemInFolder(s.dir)
      return
    case 'copy':
      clipboard.writeText(String(v.value).slice(0, 1e6))
      return
    case 'mini.open':
      return reveal(v.view || 'assistant')
    case 'mini.drag': {
      if (mini && src === mini.webContents && Number.isFinite(v.dx) && Number.isFinite(v.dy)) {
        const [x, y] = mini.getPosition()
        mini.setPosition(x + Math.round(v.dx), y + Math.round(v.dy))
      }
      return
    }
    case 'create':
      if (v.path) must(pickerPaths.has(v.path), '请使用系统目录选择器')
      break
    case 'export': {
      const p = s.head(v.pid)
      const data = v.group ? report(p.id, v.group) : undefined
      const file = await dialog.showSaveDialog(main!, {
        title: '导出到本地',
        defaultPath: cleanName(p.name) + (v.group ? '-交付报告.md' : '-历史档案.json'),
      })
      if (!file.filePath || file.canceled) return false
      const path = file.filePath
      await exportRecords(s, p.id, path, data)
      shell.showItemInFolder(path)
      return true
    }
  }
  return hub.call(method === 'chat' ? 'native.chat' : method, v)
}
async function start() {
  hub = new Hub(join(base, 'Workspace'), vault())
  devices = new Devices(hub, hub.models.vault)
  await hub.boot()
  hub.onConfig = () => configureMini()
  hub.s.listeners.add((pid, seq) => {
    if (!updateTimer)
      updateTimer = setTimeout(() => {
        updateTimer = undefined
        send('change', {})
      }, 100)
    if (!seq || seq < 0 || !pid || main?.isFocused() || testing) return
    const p = hub.s.heads.get(pid)
    if (!p || p.demo || p.archive || p.prefs.reminders === 'none' || !Notification.isSupported()) return
    const e = hub.s.entry(pid, seq)
    if (
      p.prefs.reminders === 'all' ||
      (e.important &&
        ['meeting', 'memory', 'handoff', 'notice', 'request', 'review', 'deliver'].includes(e.type))
    ) {
      const n = new Notification({ title: 'AXIS · ' + p.name, body: compact(e.title, 80), silent: true })
      n.on('click', () => reveal('assistant'))
      n.show()
    }
  })
  ipcMain.handle('hub', async (event, method: string, v: any) => {
    try {
      must(trusted.has(event.sender) && event.senderFrame?.url === pathToFileURL(uiPath).href, '未知窗口')
      return { ok: true, data: await nativeCall(method, v || {}, event.sender) }
    } catch (e: any) {
      return { ok: false, error: scrub(String(e.message || '操作失败')).slice(0, 1000) }
    }
  })
  initMenus()
  createWindow()
  configureMini()
  if (!testing) globalShortcut.register('CommandOrControl+Shift+Space', () => reveal('assistant'))
  app.on('activate', () => reveal())
}
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !quitting) app.quit()
})
app.on('before-quit', (e) => {
  if (!hub || quitting) return
  e.preventDefault()
  if (closing) return
  closing = true
  globalShortcut.unregisterAll()
  devices?.close()
  hub.close().finally(() => {
    quitting = true
    tray?.destroy()
    app.quit()
  })
})
