import { contextBridge, ipcRenderer } from 'electron'
import { version } from '../../package.json'
import type { ClientAPI } from '../shared/types'
const api: ClientAPI = {
  call: async (method, data = {}) => {
    const r = await ipcRenderer.invoke('hub', method, data)
    if (!r?.ok) throw Error(r?.error || '星枢暂时无法连接')
    return r.data
  },
  on: (cb) => {
    const listener = (_: unknown, event: string, payload: any) => cb(event, payload)
    ipcRenderer.on('axis', listener)
    return () => ipcRenderer.removeListener('axis', listener)
  },
  os: process.platform,
  version,
  bootTheme: process.argv.includes('--axis-theme=light')
    ? 'light'
    : process.argv.includes('--axis-theme=system')
      ? 'system'
      : 'dark',
  mini: process.argv.includes('--axis-mini'),
}
contextBridge.exposeInMainWorld('axis', api)
