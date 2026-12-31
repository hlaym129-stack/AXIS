import React, {
  useSyncExternalStore,
  useState,
  useEffect,
  type ReactNode,
  type ButtonHTMLAttributes,
} from 'react'
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CheckCircle2,
  Copy,
  LoaderCircle,
  PanelLeftClose,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  initialSettings,
  colors,
  type Snapshot,
  type Project,
  type ClientAPI,
  type Participant,
  named,
  type LogEntry,
  when,
} from '../shared/types'

declare global {
  interface Window {
    axis: ClientAPI
  }
}
export type View = 'overview' | 'threads' | 'space' | 'assistant'
export type Popup = { kind: string; id?: string; data?: any }
// A project panel and its detail pages occupy a column. A dialog opened from
// that column (e.g. a confirmation) owns only the suffix of the same history.
const sections = new Set(['home', 'drafts', 'rooms', 'agents', 'memory', 'files', 'logs', 'deliveries'])
const parentSection = new Map([
  ['room', 'rooms'],
  ['member', 'agents'],
  ['note', 'memory'],
  ['file', 'files'],
  ['event', 'logs'],
  ['group', 'deliveries'],
])
const details = new Set([
  ...parentSection.keys(),
  'draft',
  'tasks',
  'thread',
  'node',
  'audit',
  'handoff',
  'inbox',
  'help',
  'newRoom',
  'noteEdit',
  'proposal',
  'branch',
  'snapshot',
])
export function dockDepth(u: UI) {
  if (u.screen !== 'project' || !u.snap.project || !sections.has(u.stack[0]?.kind)) return 0
  const firstModal = u.stack.findIndex(({ kind }) => !sections.has(kind) && !details.has(kind))
  return firstModal < 0 ? u.stack.length : firstModal
}
export const PanelLocation = React.createContext({ docked: false, nested: false })
export type UI = {
  snap: Snapshot
  pid?: string
  seq?: number
  screen: 'loading' | 'welcome' | 'home' | 'project' | 'onboarding'
  view: View
  side: boolean
  focus?: string
  stack: Popup[]
  toast?: { type: 'error' | 'info'; message: string }
  historyVisible: boolean
  projectMenu: boolean
  input: string
  version: number
  playing: boolean
  inspectKey?: string
  openSideId?: string
}
export const api = window.axis
export const rpc = (method: string, args: any = {}) => api.call(method, args)
export const call = (method: string, v: any = {}) => rpc(method, { pid: state.pid, ...v })
let state: UI = {
  snap: { config: initialSettings, logs: [], projects: [], busy: {} },
  screen: 'loading',
  view: 'space',
  side: true,
  stack: [],
  input: '',
  version: 0,
  playing: false,
  historyVisible: true,
  projectMenu: false,
}
const listeners = new Set<() => void>()
let epoch = 0
let navigation = 0
let later = false
let background: Promise<void> | undefined
let timer = 0
export const get = () => state
// An action may finish after the user has moved to a different page or project.
export const stillHere = (u: UI) => state.pid === u.pid && state.stack.at(-1) === u.stack.at(-1)
export function put(change: Partial<UI>) {
  state = { ...state, ...change }
  listeners.forEach((fn) => fn())
}
export function useUI() {
  return useSyncExternalStore((cb) => {
    listeners.add(cb)
    return () => listeners.delete(cb)
  }, get)
}
export function useP() {
  return useUI().snap.project!
}
export function toast(message: string, err = false) {
  clearTimeout(timer)
  put({ toast: { message, type: err ? 'error' : 'info' } })
  timer = window.setTimeout(() => put({ toast: undefined }), err ? 6500 : 2900)
}
export function error(e: any) {
  console.warn(e?.message || e)
  toast(e.message || String(e), true)
}
export async function refresh(first = false, overrides: Partial<UI> = {}) {
  if (first || Object.keys(overrides).length) {
    const n = (navigation = ++epoch)
    try {
      await fetchView(n, first, overrides)
    } catch (e) {
      if (first && state.screen === 'loading') put({ screen: 'welcome' })
      throw e
    } finally {
      if (navigation === n) {
        navigation = 0
        if (later) {
          later = false
          run(() => refresh())
        }
      }
    }
    return
  }
  if (navigation) {
    later = true
    return
  }
  if (background) {
    later = true
    await background
    return
  }
  const n = epoch
  const task = fetchView(n, false, {})
  background = task
  try {
    await task
  } finally {
    if (background === task) background = undefined
    if (later && !navigation) {
      later = false
      run(() => refresh())
    }
  }
}
async function fetchView(n: number, first: boolean, overrides: Partial<UI>): Promise<void> {
  const query = { pid: state.pid, seq: state.seq, ...overrides }
  const snap: Snapshot = await rpc('state', { pid: query.pid, seq: query.seq })
  if (n !== epoch) return
  const c = snap.config
  if (first) {
    if (c.started && c.activeProject && snap.projects.some((x) => x.id === c.activeProject && !x.archive))
      return openProject(c.activeProject, undefined, false)
    overrides.screen = c.started ? 'home' : 'welcome'
  }
  if (query.pid && !snap.project) {
    Object.assign(overrides, {
      pid: undefined,
      screen: 'home',
      seq: undefined,
      playing: false,
      stack: [],
      input: '',
      focus: undefined,
    })
  }
  const mode = snap.config.motion
  document.documentElement.dataset.motion = mode ? 'on' : 'off'
  put({ snap, version: state.version + 1, ...overrides })
}
export async function act(method: string, v: any = {}, message?: string): Promise<any> {
  if (
    state.seq &&
    ![
      'branch',
      'copy',
      'open',
      'dataPath',
      'export',
      'settings',
      'model.test',
      'preview',
      'apply',
      'mini.open',
      'devices.stop',
      'devices.back',
    ].includes(method)
  )
    throw Error('正在回放只读历史。请先返回实时视图。')
  const r = await call(method, v)
  await refresh()
  if (message) toast(message)
  return r
}
export function run<T>(fn: () => Promise<T> | T) {
  try {
    Promise.resolve(fn()).catch(error)
  } catch (e) {
    error(e)
  }
}
export async function openProject(pid: string, view?: View, persist = true) {
  put({
    stack: [],
    seq: undefined,
    playing: false,
    focus: undefined,
    projectMenu: false,
    input: '',
    side: window.innerWidth > 1170,
  })
  if (persist) await rpc('settings', { changes: { activeProject: pid, started: true } })
  const v = (view || localStorage.getItem('axis.view.' + pid) || 'space') as View
  await refresh(false, {
    screen: 'project',
    pid,
    view: v,
    seq: undefined,
    stack: [],
    playing: false,
    focus: undefined,
  })
}
export async function home() {
  put({ stack: [], seq: undefined, playing: false, projectMenu: false, focus: undefined, input: '' })
  await rpc('settings', { changes: { activeProject: '', started: true } })
  await refresh(false, { pid: undefined, screen: 'home', seq: undefined, stack: [], focus: undefined })
}
export function view(v: View, keepPanel = false) {
  if (state.pid) localStorage.setItem('axis.view.' + state.pid, v)
  put({ view: v, projectMenu: false, stack: keepPanel ? state.stack.slice(0, dockDepth(state)) : [] })
}
export function toggleSection(kind: string) {
  const collapse = state.stack[0]?.kind === kind
  put({ stack: collapse ? [] : [{ kind }], projectMenu: false, playing: false })
}
export async function replay(seq?: number, playing = false) {
  if (!state.pid) return
  await refresh(false, { seq, playing, stack: [], view: state.view === 'assistant' ? 'threads' : state.view })
}
export const compactDock = (width: number) => width < 1280
export function ask(input?: string) {
  const pages = state.stack.slice(0, dockDepth(state))
  if (pages.length && compactDock(window.innerWidth)) view('assistant', true)
  put({ side: true, stack: pages, input: input ?? state.input, projectMenu: false })
  setTimeout(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus(), 50)
}
function nextStack(previous: Popup[], target: Popup) {
  const section = parentSection.get(target.kind)
  if (section && state.screen === 'project' && !previous.length) return [{ kind: section }, target]
  const last = previous.at(-1)
  if (
    last?.kind === target.kind &&
    !target.data &&
    !last.data &&
    last.id === target.id &&
    (section || sections.has(target.kind))
  )
    return previous
  return [...previous, target]
}
export function popup(kind: string, id?: string, data?: any) {
  if (state.snap.network?.remote && ['settings', 'model', 'new'].includes(kind)) {
    if (kind === 'new') {
      toast('请到主设备创建项目')
      return
    }
    kind = 'devices'
  }
  put({ stack: nextStack(state.stack, { kind, id, data }), projectMenu: false, playing: false })
}
export function replace(kind: string, id?: string, data?: any) {
  put({ stack: nextStack(state.stack.slice(0, -1), { kind, id, data }), playing: false })
}
export function navigate(kind: string, id?: string, data?: any) {
  put({ stack: nextStack([], { kind, id, data }), projectMenu: false, playing: false })
}
export function back() {
  if (state.stack.length === 1 && dockDepth(state)) focusRail()
  put({ stack: state.stack.slice(0, -1) })
}
function focusRail() {
  if (document.activeElement?.closest('.project-dock'))
    document.querySelector<HTMLButtonElement>('.sidebar .selected')?.focus({ preventScroll: true })
}
export function close() {
  const depth = dockDepth(state)
  if (depth && depth === state.stack.length) focusRail()
  put({ stack: depth < state.stack.length ? state.stack.slice(0, depth) : [], projectMenu: false })
}
export function focus(id?: string) {
  put({ focus: id })
}
export function isHistorical() {
  return !!get().seq
}
export const label = (id?: string) => named(get().snap.project, id, get().snap.config)
export const fmt = (n: number) => Number(n || 0).toLocaleString('zh-CN')
export const shortTime = (n: number) =>
  new Date(n).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
export const bytes = (n = 0) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
export function hue(p: Project, id?: string) {
  return toneOf(p.agents.find((x) => x.id === id)?.color ?? 0)
}
export const toneOf = (i: number) => 'var(--member-' + (i % colors.length) + ')'
export const dot = (color: string) => ({ color, '--tint': color }) as React.CSSProperties
export function useRequest<T = any>(method: string, data: any = {}, deps: any[] = [], enabled = true) {
  const u = useUI()
  const [out, set] = useState<{ id?: string; value?: T; err?: string; busy?: boolean }>({ busy: true })
  const id = JSON.stringify([
    method,
    data,
    u.pid,
    method === 'timeline' ? null : u.seq,
    u.snap.network?.connection?.id,
  ])
  const key = JSON.stringify([id, ...deps])
  useEffect(() => {
    if (!enabled) return
    let off = false
    call(method, { pid: u.pid, seq: u.seq, ...data })
      .then((value) => {
        if (!off) set({ id, value })
      })
      .catch((e) => {
        if (!off) set({ id, err: e.message })
      })
    return () => {
      off = true
    }
  }, [key, enabled])
  return out.id === id && enabled ? out : { busy: enabled }
}
type BtnProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  icon?: LucideIcon
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => any
  tone?: 'main' | 'lite' | 'flat' | 'danger' | 'gold' | 'dim'
  small?: boolean
  end?: LucideIcon
  loading?: boolean
}
export function Btn({
  children,
  onClick,
  icon: I,
  end: End,
  loading,
  tone = 'lite',
  small,
  title,
  className = '',
  disabled,
  ...rest
}: BtnProps) {
  const [busy, set] = useState(false)
  const wait = busy || loading
  return (
    <button
      type="button"
      title={title}
      aria-label={rest['aria-label'] || (!children ? title : undefined)}
      className={`btn ${tone} ${small ? 'small' : ''} ${!children ? 'ico' : ''} ${className}`}
      disabled={disabled || wait}
      onClick={(e) => {
        if (!onClick) return
        try {
          const r = onClick(e)
          if (r && typeof r.then === 'function') {
            set(true)
            r.catch(error).finally(() => set(false))
          }
        } catch (e) {
          error(e)
        }
      }}
      {...rest}
    >
      {wait ? (
        <LoaderCircle className="spin" size={16} />
      ) : (
        I && <I size={small ? 15 : 17} strokeWidth={1.7} />
      )}
      {children}
      {End && <End size={15} />}
    </button>
  )
}
export function Clip({ text, label = '复制' }: { text: string; label?: string }) {
  return (
    <Btn
      small
      icon={Copy}
      tone="lite"
      onClick={() => rpc('copy', { value: text }).then(() => toast('已复制'))}
    >
      {label}
    </Btn>
  )
}
export function Input({
  title,
  hint,
  children,
  flex,
}: {
  title: string
  hint?: ReactNode
  children: ReactNode
  flex?: boolean
}) {
  return (
    <label className={`field ${flex ? 'flex' : ''}`}>
      <span>{title}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}
export function Options({
  value,
  options,
  onChange,
  disabled,
}: {
  value: any
  options: any[][]
  onChange: (v: any) => void
  disabled?: boolean
}) {
  return (
    <div className="select">
      <select disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </div>
  )
}
export function Switch({
  title,
  hint,
  checked,
  onChange,
  disabled,
}: {
  title: string
  hint?: ReactNode
  checked: boolean
  onChange: (v: boolean) => any
  disabled?: boolean
}) {
  return (
    <div className="toggle">
      <div className="grow">
        <b>{title}</b>
        {hint && <small>{hint}</small>}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={() => run(() => onChange(!checked))}
        role="switch"
        aria-checked={checked}
        aria-label={title}
        className={checked ? 'on' : ''}
      >
        <i />
      </button>
    </div>
  )
}
export function Tabs({
  options,
  value,
  onChange,
}: {
  options: any[][]
  value: any
  onChange: (key: any) => any
}) {
  return (
    <div className="tabs">
      {options.map(([key, label]) => (
        <button
          type="button"
          className={key === value ? 'active' : ''}
          key={key}
          onClick={() => run(() => onChange(key))}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
export function Status({
  children,
  color = '',
  beacon = false,
}: {
  children: ReactNode
  color?: string
  beacon?: boolean
}) {
  return (
    <span className={'status ' + color}>
      {beacon && <i />}
      {children}
    </span>
  )
}
export function Toast() {
  const { toast: t } = useUI()
  if (!t) return null
  return (
    <button role="status" className={'toast ' + t.type} onClick={() => put({ toast: undefined })}>
      {t.type === 'error' ? <CircleAlert /> : <CheckCircle2 />}
      <span>{t.message}</span>
      <X size={15} />
    </button>
  )
}
export function Empty({
  icon: I,
  title,
  desc,
  children,
}: {
  icon?: LucideIcon
  title: string
  desc?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="empty">
      {I && <I size={36} strokeWidth={1.4} />}
      <h3>{title}</h3>
      {desc && <p>{desc}</p>}
      {children}
    </div>
  )
}
export function Panel({
  title,
  sub,
  children,
  footer,
  wide,
  icon: I,
  className = '',
  actions,
  onDismiss = close,
}: {
  title: ReactNode
  sub?: ReactNode
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  icon?: LucideIcon
  className?: string
  actions?: ReactNode
  onDismiss?: () => void
}) {
  const { docked, nested } = React.useContext(PanelLocation)
  const heading = React.useId()
  return (
    <article
      className={'panel ' + (wide ? 'wide ' : '') + className}
      role={docked ? 'region' : 'dialog'}
      tabIndex={docked ? -1 : undefined}
      aria-modal={docked ? undefined : true}
      aria-labelledby={heading}
    >
      <header className="panel-head">
        {nested && <Btn small={docked} tone="flat" icon={ArrowLeft} title="返回" onClick={back} />}
        {I && !(nested && docked) && (
          <span className="panel-icon">
            <I size={20} />
          </span>
        )}
        <div className="grow">
          <h2 id={heading}>{title}</h2>
          {sub && !docked && <p>{sub}</p>}
        </div>
        {actions}
        <Btn
          small={docked}
          icon={docked ? PanelLeftClose : X}
          tone="flat"
          title={docked ? '收起侧栏' : '关闭'}
          onClick={onDismiss}
        />
      </header>
      <div className="panel-body scroll">
        {docked && sub && <p className="dock-sub">{sub}</p>}
        {children}
      </div>
      {footer && <footer className="panel-foot">{footer}</footer>}
    </article>
  )
}
export function Section({
  title,
  children,
  action,
}: {
  title: ReactNode
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <section className="section">
      <div className="section-head">
        <h3>{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}
export function Row({
  icon: I,
  title,
  sub,
  children,
  onClick,
  color,
  art,
}: {
  icon?: LucideIcon
  title: ReactNode
  sub?: ReactNode
  children?: ReactNode
  onClick?: () => any
  color?: string
  art?: ReactNode
}) {
  return (
    <div
      className={'list-row ' + (onClick ? 'click' : '')}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick ? () => run(onClick) : undefined}
      onKeyDown={(e) => {
        if (e.currentTarget === e.target && onClick && e.key === 'Enter') run(onClick)
      }}
    >
      {art ||
        (I && (
          <span className="row-icon" style={{ color }}>
            <I size={18} />
          </span>
        ))}
      <div className="grow">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </div>
      {children}
      {onClick && <ChevronRight size={15} className="muted" />}
    </div>
  )
}
export function Logo({ tiny = false }: { tiny?: boolean }) {
  return (
    <span className="brand">
      <img src="assets/axis.svg" alt="" />
      {!tiny && <>AXIS</>}
    </span>
  )
}
export function Avatar({
  member: a,
  size = 31,
  idx = 0,
}: {
  member?: Participant
  size?: number
  idx?: number
}) {
  const i = a?.color ?? idx
  return (
    <span
      className={'avatar av' + (i % 5)}
      style={{ '--face': colors[i % colors.length], fontSize: size, width: size, height: size } as any}
    >
      <i>
        <em />
      </i>
    </span>
  )
}
export function IntroShield({ children }: { children: ReactNode }) {
  return <div className="hint">{children}</div>
}
export function Logs({ list, slim = false }: { list: LogEntry[]; slim?: boolean }) {
  const p = useP()
  if (!list.length) return <p className="muted fine">这里还没有记录</p>
  return (
    <div className={'logs ' + (slim ? 'slim' : '')}>
      {list.map((l) => (
        <button key={l.seq} onClick={() => popup('event', String(l.seq))}>
          <i style={dot(l.important ? 'var(--gold)' : hue(p, l.actor))} />
          <time>{when(l.at)}</time>
          <span>{label(l.actor)}</span>
          <b>{l.title}</b>
          <ChevronRight size={13} />
        </button>
      ))}
    </div>
  )
}
