import type { Project, Model } from './types'
export const clients = { codex: 'Codex', claude: 'Claude Code', opencode: 'OpenCode' } as const
export type Client = keyof typeof clients
export const clientIDs = Object.keys(clients) as Client[]
export const abilitiesCLI = {
  terminal: '终端命令',
  files: '文件编辑',
  browser: '浏览器',
  vision: '图片输入',
  mcp: 'MCP',
  resume: '会话恢复',
  switchModel: '会话内换模',
} as const
export type Capability = keyof typeof abilitiesCLI
export type Caps = Partial<Record<Capability, boolean>>
export const capIDs = Object.keys(abilitiesCLI) as Capability[]
export type Probe = {
  version: string
  path: string
  stamp: string
  detected: Caps
  concise?: boolean
  ready: boolean
  reason: string
}
export type Installation = {
  id: string
  client: Client
  name: string
  path: string
  available: boolean
  custom: boolean
  extra: boolean
  managed: boolean
  enabled: boolean
  overrides: Caps
  probe?: Probe
}
export type Target = { client: Client; model: string; framework?: string; auto?: boolean }
export type Pair = { worker: Target; review: Target }
export type Assignment = Pair & { files: boolean; gateway?: boolean; routes?: Pair[]; integration?: Target }
export const formats: Record<Model['kind'], string> = {
  chat: 'Chat',
  responses: 'Responses',
  anthropic: 'Messages',
  ollama: 'Ollama',
}
export const nativeFormat: Record<Client, Model['kind']> = {
  codex: 'responses',
  claude: 'anthropic',
  opencode: 'chat',
}
export const effective = (x: Installation, k: Capability) => x.overrides[k] ?? x.probe?.detected[k]
export function blocked(p: Project) {
  return p.demo || p.archive ? '请选择可编辑的真实项目' : ''
}
