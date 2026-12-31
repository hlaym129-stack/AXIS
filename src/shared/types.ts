export type Id = string
export type Theme = 'light' | 'dark' | 'system'
export type Appearance = { theme: Theme; fontFamily: string }
export type Grade = 'S' | 'A' | 'B' | 'C' | 'D'
export type Ability = 'logic' | 'coding' | 'writing' | 'vision'
export const abilities: Record<Ability, string> = {
  logic: '推理',
  coding: '编程',
  writing: '文档',
  vision: '视觉',
}
export type Model = {
  id: Id
  provider?: Id
  missing?: boolean
  name: string
  kind: 'chat' | 'ollama' | 'anthropic' | 'responses'
  url: string
  model: string
  grade: Grade
  skills: Partial<Record<Ability, Grade | 'off'>>
  roles: ('assistant' | 'worker' | 'review')[]
  unitIn: number
  unitOut: number
  enabled: boolean
  hasKey?: boolean
  allowFiles: boolean
}
export type ModelProvider = Pick<Model, 'id' | 'name' | 'url' | 'kind'> & {
  hasKey: boolean
  refreshedAt: number
  version: number
}
export type ModelIndex = {
  url: string
  ids: string[]
  skipped: number
  provider?: Id
  existing: Id[]
}
export type Preferences = {
  workspace: 'hybrid' | 'shared' | 'isolated'
  sync: 'info' | 'files' | 'git'
  syncWhen: 'node' | 'manual' | 'live'
  policy: 'balanced' | 'quality' | 'cost' | 'local' | 'speed'
  models: Id[]
  daily: number
  limit: number
  launch: 'confirm' | 'auto' | 'smart'
  review: 'human' | 'auto' | 'important'
  retries: number
  keepDays: number
  storageMB: number
  pinnedHistory: boolean
  watch: boolean
  fileContext: boolean
  reminders: 'all' | 'important' | 'none'
  aiNotes: boolean
  compactContext: boolean
}
export type Settings = Appearance & {
  started: boolean
  name: string
  hub: string
  device: string
  assistant: string
  personality: string
  detail: string
  float: boolean
  floatingSize: number
  opacity: number
  top: boolean
  hideFull: boolean
  motion: boolean
  globalNotes: string[]
  defaults: Preferences
  userIcon: string
  accent: string
  models: Model[]
  providers: ModelProvider[]
  activeProject: string
  mode: 'host' | 'peer'
  deviceID: string
  bridge: boolean
  port: number
  lastNotes?: number
  assistantModel?: string
}
export const defaultPrefs: Preferences = {
  workspace: 'hybrid',
  sync: 'info',
  syncWhen: 'manual',
  policy: 'balanced',
  models: [],
  daily: 0,
  limit: 0,
  launch: 'smart',
  review: 'important',
  retries: 3,
  keepDays: 0,
  storageMB: 0,
  pinnedHistory: true,
  watch: true,
  fileContext: false,
  reminders: 'important',
  aiNotes: true,
  compactContext: true,
}
export const initialSettings: Settings = {
  theme: 'dark',
  fontFamily: '',
  started: false,
  name: '我',
  hub: '我的星枢',
  device: '本机',
  assistant: '小枢',
  personality: '沉稳亲切',
  detail: '简洁',
  float: false,
  floatingSize: 122,
  opacity: 1,
  top: true,
  hideFull: true,
  motion: true,
  globalNotes: [],
  defaults: defaultPrefs,
  userIcon: '',
  accent: '#54e6da',
  models: [],
  providers: [],
  activeProject: '',
  mode: 'host',
  deviceID: '',
  bridge: false,
  port: 0,
}
export type AgentState =
  | 'active'
  | 'waiting'
  | 'meeting'
  | 'sleeping'
  | 'archived'
  | 'offline'
  | 'error'
  | 'ready'
export const agentStates: Record<AgentState, string> = {
  active: '工作中',
  waiting: '等待中',
  meeting: '讨论中',
  sleeping: '休眠',
  archived: '已归档',
  offline: '离线',
  error: '需关注',
  ready: '就绪',
}
export type Participant = {
  id: Id
  name: string
  source: string
  role: 'worker' | 'review' | 'audit' | 'human'
  expertise: string
  color: number
  state: AgentState
  connected: number
  thread?: Id
  watches: string[]
  seen: number
  last?: number
  model?: Id
  device?: string
  skill?: Ability
  internal?: boolean
  controlled?: boolean
  history?: string[]
  badges?: string[]
  ack?: Id[]
}
export type NodeState = 'pending' | 'active' | 'done' | 'wait' | 'failed' | 'discussion' | 'handoff' | 'check'
export type Step = {
  id: Id
  name: string
  desc: string
  criteria?: string
  /** Safe to execute before pending decisions and earlier unfinished nodes. */
  independent?: boolean
  /** Preparation using only supplied material. Never grants file access. */
  briefOnly?: boolean
  state: NodeState
  result?: string
  started?: number
  finished?: number
  by?: Id
  path?: string
  superseded?: boolean
}
export type Stage =
  | 'ready'
  | 'running'
  | 'blocked'
  | 'handoff'
  | 'review'
  | 'rework'
  | 'sleeping'
  | 'human'
  | 'done'
  | 'archived'
export const stageNames: Record<Stage, string> = {
  ready: '待接手',
  running: '执行中',
  blocked: '等待中',
  handoff: '交接中',
  review: '验收中',
  rework: '返工中',
  sleeping: '休眠',
  human: '待确认',
  done: '已完成',
  archived: '已归档',
}
export type Handoff = { id: Id; from: Id; to?: Id; at: number; note: string; urgent?: boolean }
export type Thread = {
  id: Id
  group: Id
  title: string
  scope: string
  stage: Stage
  nodes: Step[]
  actor?: Id
  past: Id[]
  revision: number
  skill: Ability
  handoffs: Handoff[]
  digest: string
  updated: number
  result?: string
  baseSeq?: number
  output?: number
  reviewer?: Id
  criteria?: string[]
  link?: Id
  reason?: string
  managed?: boolean
  priority?: Grade
  considered?: Id[]
  upgradedAt?: Id
  waitingRequest?: Id
  waitFor?: Id
  parentThread?: Id
  nextModel?: Id
  incoming?: Id
}
export type Requirement = { id: Id; text: string; manual: boolean }
export type WorkUnit = { title: string; scope: string; skill: Ability; priority?: Grade; criteria?: string[] }
export type Draft = {
  id: Id
  title: string
  goal: string
  units: WorkUnit[]
  standards: Requirement[]
  constraints: string[]
  important: boolean
  at: number
  v: number
  shared?: boolean
  source?: Id
  personal?: string[]
}
export type ReviewNote = {
  at: number
  action: 'approve' | 'retry' | 'rework'
  text: string
  version: number
  output: number
  thread?: string
}
export type Group = Draft & {
  managedReview?: boolean
  threads: Id[]
  stage: Stage
  summary?: string
  reviewer?: Id
  end?: number
  created: number
  method: 'auto' | 'external' | 'demo' | 'personal' | 'native'
  native?: import('./native').Assignment
  version: number
  applied?: number
  target?: string
  feedback?: ReviewNote[]
}
export type Finding = {
  kind: 'defect' | 'missing' | 'optimization' | 'idea' | 'unknown'
  text: string
  evidence?: string
  thread?: Id
}
export type Audit = {
  id: Id
  by: Id
  group: Id
  thread?: Id
  version: number
  at: number
  round: number
  level: 'unit' | 'integration' | 'second'
  outcome: 'pass' | 'fail' | 'unknown'
  evidence: string
  findings: Finding[]
  standards: string[]
  output: number
  checks?: { label: string; state: 'pass' | 'fail' | 'unknown'; detail?: string }[]
  revisit?: boolean
}
export type Msg = {
  proposalVersion?: number
  // Offset of the author's own words after the ballot and the verified quotation.
  replyStart?: number
  discussion?: 'view' | 'reply' | 'unresolved'
  id: Id
  from: Id
  text: string
  at: number
  important?: boolean
  links?: Id[]
  source?: Id
  model?: string
}
export type Room = {
  id: Id
  title: string
  threads: Id[]
  private: boolean
  members: Id[]
  invitees: Id[]
  audience: Id[]
  messages: Msg[]
  v: number
  proposal: string
  votes: Record<Id, 'yes' | 'no'>
  at: number
  state: 'open' | 'voting' | 'dispute' | 'closed'
  conclusion?: string
  notes?: string
  review?: Id
  /** All formal participants defer dependent steps until this room is settled. */
  hold?: boolean
  blocked?: Id[]
  ended?: number
}
export type Memory = {
  id: Id
  kind:
    | 'decision'
    | 'rule'
    | 'fact'
    | 'experience'
    | 'tentative'
    | 'request'
    | 'alert'
    | 'news'
    | 'note'
    | 'help'
  body: string
  scope: string
  source?: Id
  by: Id
  pin: boolean
  persist: boolean
  receipt: boolean
  ack: Id[]
  at: number
  status: 'valid' | 'obsolete' | 'candidate' | 'resolved'
  parent?: Id
  to?: Id
  version: number
}
export const noteTypes: Record<Memory['kind'], string> = {
  decision: '会议决议',
  rule: '人类约束',
  fact: '项目事实',
  experience: '经验',
  tentative: '待验证',
  request: '合作请求',
  alert: '风险提示',
  news: '成果共享',
  note: '公告',
  help: '协助申请',
}
export type Request = {
  id: Id
  agent: Id
  thread: Id
  kind: 'assist' | 'transfer' | 'clarify' | 'upgrade'
  reason: string
  at: number
  respond?: string
  step?: Id
  result?: Id
}
export type GitHead = { branch: string; commit: string }
export type GitRecord = GitHead & {
  origin: 'host' | 'peer' | 'agent'
  id: string
  name: string
  seq: number
  at: number
}
export type Project = {
  refs?: GitRecord[]
  id: Id
  name: string
  desc: string
  color: string
  path: string
  prefs: Preferences
  demo: boolean
  created: number
  branch?: { id: Id; name: string; seq: number; inherit: boolean }
  agents: Participant[]
  threads: Thread[]
  rooms: Room[]
  memory: Memory[]
  drafts: Draft[]
  groups: Group[]
  chat: Msg[]
  audits: Audit[]
  requests: Request[]
  mode: 'discuss' | 'plan' | 'execute' | 'observe'
  expense: number
  tokens: number
  paused?: boolean
  archive?: boolean
  cursor: number
  notesAt?: number
  scope?: string
  lastSeen?: number
}
export type EventType =
  | 'project'
  | 'task'
  | 'plan'
  | 'node'
  | 'operation'
  | 'agent'
  | 'review'
  | 'deliver'
  | 'meeting'
  | 'memory'
  | 'chat'
  | 'model'
  | 'file'
  | 'snapshot'
  | 'restore'
  | 'handoff'
  | 'request'
  | 'setting'
  | 'notice'
export type LogEntry = {
  seq: number
  pid: Id
  at: number
  type: EventType
  actor: Id
  title: string
  detail?: any
  thread?: Id
  step?: Id
  room?: Id
  group?: Id
  important?: boolean
  recorded?: number
}
export const eventLabels: Record<EventType, string> = {
  project: '项目',
  task: '任务',
  plan: '计划',
  node: '节点',
  operation: '操作',
  agent: '成员',
  review: '验收',
  deliver: '交付',
  meeting: '会议',
  memory: '记忆',
  chat: '对话',
  model: '模型',
  file: '文件',
  snapshot: '快照',
  restore: '恢复',
  handoff: '交接',
  request: '申请',
  setting: '设置',
  notice: '提醒',
}
export type ProjectIndex = {
  id: Id
  name: string
  desc: string
  path: string
  demo: boolean
  archive?: boolean
  threads: number
  running: number
  pending: number
  done: number
  active: number
  events: number
  at: number
  cursor: number
  expense: number
  tokens: number
  color: string
  branch?: string
}
export type FileEntry = {
  file: string
  hash: string | null
  bytes: number
  seq: number
  at: number
  actor: string
  kind?: string
}
export type Proposal = {
  id: string
  pid: string
  group: string
  thread: string
  file: string
  base: string | null
  hash: string
  seq: number
  applied?: number
}
export type FileOp = {
  file: string
  mode: 'add' | 'edit' | 'remove' | 'conflict' | 'skip'
  from: string | null
  to: string | null
  size: number
  why?: string
}
export type Peer = {
  id: string
  name: string
  permissions: string[]
  since: number
  last?: number
  allowed: string[]
}
export type Snapshot = {
  config: Settings
  projects: ProjectIndex[]
  project?: Project
  logs: LogEntry[]
  busy: Record<string, string>
  streaming?: { count: number; generating: number; textChars: number; preview?: string }
  lastError?: string
  deviceInfo?: any
  warnings?: string[]
  historical?: number
  network?: any
  assistantSource?: string
}
export const modeText = { discuss: '讨论', plan: '规划', execute: '执行', observe: '观察' }
export interface ClientAPI {
  call: (method: string, args?: any) => Promise<any>
  on: (cb: (name: string, data: any) => void) => () => void
  os: string
  version: string
  bootTheme: Theme
  mini: boolean
}
export const human = 'human',
  assistant = 'assistant'
export const colors = ['#4adfc6', '#79afff', '#b89afc', '#f5b565', '#ff91a6', '#79dbf5', '#afe091', '#fdb488']
export function modelLabel(config: Settings, m?: Model) {
  if (!m) return '已移除的模型'
  const source = m.provider && config.providers.find((item) => item.id === m.provider)
  return source && source.name !== m.name ? source.name + ' / ' + m.name : m.name
}
export function named(p: Project | undefined, who?: string, c?: Settings) {
  return who === 'human'
    ? c?.name || '我'
    : who === 'assistant'
      ? c?.assistant || '小枢'
      : who === 'system'
        ? '星枢'
        : who === 'external'
          ? '外部变更'
          : p?.agents.find((x) => x.id === who)?.name || who || '未分配'
}
export const current = (t: Thread) =>
  t.nodes.find((n) => ['active', 'discussion', 'check'].includes(n.state)) ||
  t.nodes.find((n) => n.state === 'wait') ||
  t.nodes.find((n) => n.state === 'pending')
export const progress = (t: Thread) => {
  const work = t.nodes.filter((n) => !n.superseded && n.state !== 'handoff')
  return work.length ? Math.round((work.filter((n) => n.state === 'done').length * 100) / work.length) : 0
}
export function awaitingReviewer(p: Project, g: Group) {
  if (g.method !== 'external' || g.managedReview || !['running', 'review'].includes(g.stage)) return false
  const ts = p.threads.filter((t) => t.group === g.id)
  return (
    ts.some((t) => !t.managed && t.stage === 'review' && !t.reviewer) ||
    (g.stage === 'review' && ts.length > 1 && ts.every((t) => t.stage === 'sleeping') && !g.reviewer)
  )
}
export const decisions = (p: Project) =>
  p.rooms.filter((r) => r.state === 'dispute').length +
  p.groups.filter((g) => g.stage === 'human' || g.stage === 'blocked' || awaitingReviewer(p, g)).length +
  p.requests.filter((x) => !x.respond).length
export const when = (date: number) => new Date(date).toLocaleTimeString('zh-CN', { hour12: false })
export const today = (date: number) =>
  new Date(date).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
export function cleanName(s: string) {
  return (
    s
      .replace(/[\u0000-\u001f\\/:*?"<>|]/g, '-')
      .trim()
      .slice(0, 70) || '未命名'
  )
}

export type BriefItem = {
  kind: 'room' | 'group' | 'thread' | 'note' | 'help' | 'event' | 'audit'
  id: string
  title: string
  text: string
}
export type Briefing = {
  cursor: number
  seen: number
  at: number
  changes: number
  files: number
  headline: string
  actions: BriefItem[]
  risks: BriefItem[]
  pins: BriefItem[]
  recent: LogEntry[]
}
