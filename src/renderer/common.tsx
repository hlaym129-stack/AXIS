import { type ReactNode } from 'react'
import { AlertTriangle, Info, LoaderCircle, Search, X } from 'lucide-react'
import { type Stage, stageNames } from '../shared/types'
import { useUI, Btn, Panel, popup, act, back, get, navigate, Empty, Status } from './ui'

export function useLive() {
  const u = useUI()
  return !u.seq && !u.snap.project?.archive && !u.snap.network?.readOnly && !u.snap.network?.offline
}
export const localHost = () => !get().snap.network?.remote
export const human = (command: string, input: any, message?: string) =>
  act('human', { command, input }, message)
export const questions = (t: string) =>
  t
    .trim()
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
export const contains = (q: string, ...values: (string | undefined)[]) =>
  !q.trim() || values.some((x) => x?.toLowerCase().includes(q.trim().toLowerCase()))
export { navigate }
export const done = (kind: string, id?: string) => (get().stack.length > 1 ? back() : navigate(kind, id))
export function StageLabel({ value }: { value: Stage }) {
  return (
    <Status
      color={
        value === 'done'
          ? 'teal'
          : ['blocked', 'human', 'rework'].includes(value)
            ? 'gold'
            : value === 'running'
              ? 'sky'
              : ['review', 'handoff'].includes(value)
                ? 'violet'
                : ''
      }
    >
      {stageNames[value]}
    </Status>
  )
}
export function Prompt({ data }: { data: any }) {
  return (
    <Panel
      title={data.title}
      icon={data.danger ? AlertTriangle : Info}
      className="short-panel"
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            取消
          </Btn>
          <Btn
            tone={data.danger ? 'danger' : 'main'}
            onClick={async () => {
              await data.perform()
              if (get().stack.at(-1)?.data === data) back()
            }}
          >
            {data.ok || '确认'}
          </Btn>
        </>
      }
    >
      <div className="readable">{data.text}</div>
    </Panel>
  )
}
export function confirmStep(title: string, text: ReactNode, ok: string, perform: () => any, danger = false) {
  popup('confirm', undefined, { title, text, perform, ok, danger })
}
export function Filter({
  q,
  set,
  placeholder = '搜索',
  focus = false,
}: {
  q: string
  set: (q: string) => void
  placeholder?: string
  focus?: boolean
}) {
  return (
    <div className="filter">
      <Search size={16} />
      <input
        type="text"
        autoFocus={focus}
        value={q}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(e) => set(e.target.value)}
      />
      {q && <Btn small tone="flat" icon={X} title="清空" onClick={() => set('')} />}
    </div>
  )
}
export function Check({
  value,
  onChange,
  children,
  disabled,
}: {
  value: boolean
  onChange: (value: boolean) => any
  children: ReactNode
  disabled?: boolean
}) {
  return (
    <label className="tick">
      <input
        type="checkbox"
        checked={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{children}</span>
    </label>
  )
}
export function Missing({ what = '记录' }: { what?: string }) {
  return (
    <Panel title="记录不可用">
      <Empty icon={Info} title={'此处没有这项' + what} desc="可能已被移除，或不在当前时间点。">
        <Btn onClick={back}>返回</Btn>
      </Empty>
    </Panel>
  )
}
export function Wait({ err }: { err?: string }) {
  return err ? (
    <div className="hint red">{err}</div>
  ) : (
    <div className="mini-wait">
      <LoaderCircle className="spin" size={17} />
      正在读取
    </div>
  )
}
export function Blocks({ list }: { list: string[] }) {
  return (
    <ul className="bullets">
      {list.map((t, i) => (
        <li key={i}>{t}</li>
      ))}
    </ul>
  )
}
export function InputLine({ title, sub, action }: { title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="line">
      <div className="grow">
        <h3>{title}</h3>
        {sub && <small>{sub}</small>}
      </div>
      {action}
    </div>
  )
}
export function Readonly() {
  const u = useUI(),
    p = u.snap.project
  if (useLive() || !p) return null
  return (
    <div className="hint muted">
      {u.seq
        ? '历史回放中，项目内容只读。'
        : p.archive
          ? '这是已归档的项目。'
          : u.snap.network?.offline
            ? '连接暂时中断，显示最近同步的内容。'
            : '当前设备拥有只读权限。'}
    </div>
  )
}

export function References({ ids }: { ids?: string[] }) {
  const p = useUI().snap.project
  if (!p || !ids?.length) return null
  const targets = ids.flatMap((id) => {
    const r = p.rooms.find((x) => x.id === id && !x.private),
      t = p.threads.find((x) => x.id === id),
      m = p.memory.find((x) => x.id === id && !x.to)
    const item = r || t || m
    if (!item) return []
    const title = r?.title || t?.title || m!.body
    return [{ kind: r ? 'room' : t ? 'thread' : 'note', id, title }]
  })
  return targets.length ? (
    <div className="cluster refs">
      {targets.map(({ kind, id, title }, i) => (
        <Btn key={id} tone="dim" small onClick={() => popup(kind, id)} title={'查看来源 · ' + title}>
          {targets.length > 1 ? i + 1 + ' · ' : ''}
          {title.length > 18 ? title.slice(0, 18) + '…' : title}
        </Btn>
      ))}
    </div>
  ) : null
}
