import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Cpu,
  Ellipsis,
  FileBox,
  FilePenLine,
  Folder,
  FolderGit2,
  GitBranch,
  History,
  House,
  Info,
  LayoutGrid,
  ListTodo,
  Maximize2,
  MessageCircle,
  MessageCircleMore,
  MessagesSquare,
  Monitor,
  Orbit,
  PanelRight,
  Pause,
  PencilLine,
  Play,
  Plus,
  Radio,
  Route,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Star,
  StepBack,
  StepForward,
  Terminal,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import { decisions, modeText, progress, stageNames, when, type Msg } from '../shared/types'
import {
  api,
  get,
  put,
  view,
  replay,
  useP,
  useUI,
  act,
  ask,
  dockDepth,
  compactDock,
  toggleSection,
  focus,
  popup,
  openProject,
  home,
  label,
  hue,
  fmt,
  toast,
  run,
  error,
  Btn,
  Row,
  Logo,
  Empty,
  Avatar,
  Logs,
  Status,
  shortTime,
  useRequest,
  Section,
} from './ui'
import { ProjectMap } from './space'
import { PanelStack } from './panels'
import { AppearanceButton } from './appearance'
import { useLive, localHost, References } from './common'
const nav: [LucideIcon, string, string][] = [
  [House, '主页', 'home'],
  [FilePenLine, '草稿', 'drafts'],
  [MessagesSquare, '会议', 'rooms'],
  [UsersRound, '成员', 'agents'],
  [BookOpen, '记忆', 'memory'],
  [FolderGit2, '文件', 'files'],
  [History, '历史', 'logs'],
  [FileBox, '交付', 'deliveries'],
]
const modes = [
  ['overview', '概览', LayoutGrid],
  ['threads', '线程', Route],
  ['space', '空间', Orbit],
  ['assistant', '对话', MessageCircleMore],
] as const
function Top({ compact }: { compact: boolean }) {
  const u = useUI(),
    p = useP(),
    c = u.snap.config
  return (
    <header className={'topbar ' + api.os}>
      <button title="全局主页" className="home-button" onClick={() => run(home)}>
        <Logo />
      </button>
      <i />
      <button className="project-dd" onClick={() => put({ projectMenu: !u.projectMenu })}>
        <span className="cut">{p.name}</span>
        {p.demo && <Status color="violet">演示</Status>}
        <ChevronDown size={14} />
      </button>
      <div className="nav-switch">
        {modes.map(([v, name, I]) => (
          <button key={v} className={u.view === v ? 'active' : ''} onClick={() => view(v, true)}>
            <I size={16} />
            {name}
          </button>
        ))}
      </div>
      <div className="right-tools">
        <button className="device-menu" onClick={() => popup('devices')} title="查看设备与连接">
          <Monitor size={15} />
          <span>
            {u.snap.network?.remote
              ? u.snap.network.readOnly
                ? '远程只读'
                : '远程工作区'
              : u.snap.network?.host?.pending.length
                ? '请求配对'
                : '本机'}
          </span>
          <i />
        </button>
        <Btn tone="flat" icon={Search} title="搜索 ⌘K" onClick={() => popup('search')} />
        <AppearanceButton />
        <Btn
          tone={u.side && u.view !== 'assistant' && !compact ? 'dim' : 'flat'}
          icon={PanelRight}
          title="显示或收起小枢"
          onClick={() =>
            u.view === 'assistant'
              ? view('space', true)
              : compact
                ? view('assistant', true)
                : put({ side: !u.side })
          }
        />
        <button className="human-circle" title="个人偏好" onClick={() => popup('settings')}>
          {c.name.slice(0, 1)}
        </button>
      </div>
      {u.projectMenu && (
        <>
          <div className="menu-catch" onClick={() => put({ projectMenu: false })} />
          <div className="drop-menu project-bubble">
            <small>项目空间</small>
            <div className="scroll">
              {u.snap.projects
                .filter((q) => !q.archive)
                .map((x) => (
                  <button key={x.id} onClick={() => run(() => openProject(x.id))}>
                    <Folder size={16} color={x.color} />
                    <span className="grow cut">{x.name}</span>
                    {x.id === p.id && <Check size={15} color="var(--c)" />}
                  </button>
                ))}
            </div>
            <hr />
            <button onClick={() => popup('project')}>
              <SlidersHorizontal size={16} />
              项目设置
            </button>
            {localHost() && (
              <button onClick={() => popup('new')}>
                <Plus size={16} />
                新建项目
              </button>
            )}
            <button onClick={() => run(home)}>
              <House size={16} />
              全部项目
            </button>
          </div>
        </>
      )}
    </header>
  )
}
function Sidebar() {
  const u = useUI(),
    p = useP()
  const active = dockDepth(u) ? u.stack[0].kind : undefined
  const badges: Record<string, number> = {
    drafts: p.drafts.length,
    rooms: p.rooms.filter((r) => r.state !== 'closed').length,
    deliveries: p.groups.filter((g) => g.stage === 'human' || g.stage === 'blocked').length,
  }
  return (
    <nav className="sidebar" aria-label="项目导航">
      <div>
        {nav.map(([I, text, k]) => (
          <button
            key={k}
            title={text}
            aria-expanded={active === k}
            aria-controls={active === k ? 'project-dock' : undefined}
            className={active === k ? 'selected' : ''}
            onClick={() => toggleSection(k)}
          >
            <I size={20} />
            <span>{text}</span>
            {badges[k] > 0 && <i className={k === 'deliveries' ? 'gold' : ''} />}
          </button>
        ))}
      </div>
      <div className="bottom-nav">
        <button title="Agent 接入" onClick={() => popup('bridge')}>
          <Terminal size={19} />
          <span>接入</span>
        </button>
        <button title="模型与设置" onClick={() => popup('settings', undefined, { tab: 'models' })}>
          <Settings2 size={19} />
          <span>设置</span>
        </button>
      </div>
    </nav>
  )
}
function ProjectDock({ width, assistant }: { width: number; assistant: boolean }) {
  const u = useUI()
  const [preference, setPreference] = useState(() => Number(localStorage.getItem('axis.dock.width')) || 0)
  const drag = useRef<{ x: number; start: number } | null>(null)
  const rail = width <= 1210 ? 64 : 73
  const right = assistant ? Math.max(307, Math.min(407, width * 0.24)) : 0
  const min = 336
  const max = Math.max(min, Math.min(620, Math.floor(width - right - rail - 520)))
  const clamp = (n: number) => Math.max(min, Math.min(max, Math.round(n)))
  const current = clamp(preference || Math.max(366, Math.min(424, width * 0.27)))
  const save = (n: number) => {
    setPreference(n)
    if (n) localStorage.setItem('axis.dock.width', String(n))
    else localStorage.removeItem('axis.dock.width')
  }
  return (
    <aside className="project-dock" id="project-dock" aria-label="项目侧栏" style={{ width: current }}>
      <PanelStack pages={u.stack.slice(0, dockDepth(u))} docked />
      <div
        className="dock-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label="侧栏宽度"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={current}
        title="拖动调整宽度，双击恢复默认"
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          drag.current = { x: e.clientX, start: current }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId))
            setPreference(clamp(drag.current.start + e.clientX - drag.current.x))
        }}
        onLostPointerCapture={() => {
          if (drag.current && drag.current.start !== current) save(current)
          drag.current = null
        }}
        onDoubleClick={() => save(0)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') save(clamp(current - 16))
          else if (e.key === 'ArrowRight') save(clamp(current + 16))
          else if (e.key === 'Home') save(min)
          else if (e.key === 'End') save(max)
          else if (e.key === 'Enter') save(0)
          else return
          e.preventDefault()
        }}
      />
    </aside>
  )
}
function PageHead() {
  const p = useP(),
    u = useUI(),
    live = useLive(),
    room = p.rooms.filter((r) => !r.private && r.state !== 'closed').length,
    alive = p.agents.filter((a) => !['archived', 'offline'].includes(a.state)).length
  const task = p.groups.find((g) => g.stage !== 'done'),
    jobs = Object.entries(u.snap.busy).filter(([k]) => k.startsWith(p.id + ':') && !k.endsWith(':chat'))
  const count = decisions(p)
  return (
    <div className="map-head">
      <div className="grow">
        <h2>
          <span className="cut">
            {u.view === 'overview'
              ? '项目概览'
              : u.view === 'assistant'
                ? '与' + u.snap.config.assistant + '对话'
                : task?.title || p.name}
          </span>
          {u.seq ? (
            <Status beacon color="gold">
              历史回放
            </Status>
          ) : p.archive ? (
            <Status>已归档</Status>
          ) : p.paused ? (
            <Status color="gold">已暂缓</Status>
          ) : p.demo ? (
            <Status color="sky">演示记录</Status>
          ) : (
            <Status beacon color="teal">
              {u.snap.streaming
                ? u.snap.streaming.textChars
                  ? '接收中 · ' + u.snap.streaming.textChars.toLocaleString() + ' 字'
                  : u.snap.streaming.generating
                    ? '生成中'
                    : '等待响应'
                : '实时'}
            </Status>
          )}
        </h2>
        <div className="map-stats">
          <button onClick={() => popup('agents')}>
            <UsersRound />
            {alive} 名成员
          </button>
          <i />
          <button onClick={() => view('threads', true)}>
            <Route />
            {p.threads.length} 条线程
          </button>
          <i />
          <button onClick={() => popup('rooms')}>
            <MessagesSquare />
            {room} 场会议
          </button>
          {count > 0 && (
            <button className="warning" onClick={() => popup('inbox')}>
              {count} 项待处理
            </button>
          )}
        </div>
      </div>
      <div className="cluster">
        {(u.view === 'assistant' || u.view === 'overview') && (
          <Btn small icon={Sparkles} onClick={() => popup('digest')}>
            项目简报
          </Btn>
        )}
        {p.demo && live && (
          <Btn
            small
            icon={Play}
            tone="dim"
            onClick={async () => {
              const msg = await act('demo.next')
              if (
                get().snap.project?.groups.some((g) => g.stage === 'human') ||
                !p.groups.some((g) => g.stage !== 'done')
              )
                popup('deliveries')
              toast(msg)
            }}
          >
            推进演示
          </Btn>
        )}
        {live && !!(jobs.length || p.paused) && (
          <Btn
            small
            icon={p.paused ? Play : Pause}
            onClick={() => act('pause', { value: !p.paused })}
            title={jobs.map((x) => x[1]).join('、')}
          >
            {p.paused ? '继续执行' : '暂缓'}
          </Btn>
        )}
        {live && (
          <Btn small icon={Plus} tone="main" onClick={() => popup('draft')}>
            新任务
          </Btn>
        )}
        {u.seq && (
          <Btn small icon={History} onClick={() => run(() => replay())}>
            返回实时
          </Btn>
        )}
        <Btn small tone="flat" icon={Ellipsis} title="项目设置" onClick={() => popup('project')} />
      </div>
    </div>
  )
}

export function Timeline() {
  const u = useUI(),
    p = useP()
  const state = useRequest<{ seq: number; title: string; at: number; type: string; important: number }[]>(
    'timeline',
    {},
    [u.snap.projects.find((x) => x.id === p.id)?.cursor],
  )
  const list = state.value || [],
    last = list.length - 1
  const idx = u.seq ? list.findLastIndex((x) => x.seq <= u.seq!) : last
  const [speed, S] = useState(1),
    [over, H] = useState<{ i: number; x: number } | null>(null)
  const [drag, D] = useState<number | null>(null)
  const here = list[drag ?? idx],
    pct = last > 0 ? ((drag ?? idx) * 100) / last : 100
  const seek = (id: number, auto = false) => {
    const next = list[Math.min(last, Math.max(id, 0))]
    if (!next) return
    return replay(next.seq, auto)
  }
  useEffect(() => {
    if (!u.playing || !list.length) return
    const h = window.setTimeout(
      () => {
        if (idx >= last) put({ playing: false })
        else run(() => seek(idx + 1, true))
      },
      Math.max(60, 980 / speed),
    )
    return () => clearTimeout(h)
  }, [u.playing, u.seq, speed, list.length])
  const marks = list
    .filter(
      (l, i) =>
        i === 0 ||
        i === last ||
        l.important ||
        l.type === 'meeting' ||
        i % Math.max(1, Math.round(last / 72)) === 0,
    )
    .slice(-240)
  return (
    <div className={'timeline ' + (u.seq ? 'reviewing' : '')}>
      <div className="spread">
        <button onClick={() => popup('logs')}>
          <History size={15} />
          历史时间轴<span>{u.snap.projects.find((x) => x.id === p.id)?.events || list.length} 条记录</span>
        </button>
        <div className="tl-right">
          {u.seq && localHost() && (
            <Btn small icon={GitBranch} tone="flat" onClick={() => popup('branch')}>
              从这里分支
            </Btn>
          )}
          <button className={'tl-time ' + (u.seq ? 'past' : '')} onClick={() => run(() => replay())}>
            <i />
            {u.seq ? '回放' : '实时'}
            <span>{here ? shortTime(here.at) + ' : ' + when(here.at).slice(-2) : '—'}</span>
          </button>
          <button
            className="tl-coll"
            onClick={() => put({ historyVisible: !u.historyVisible })}
            title="收展时间轴"
          >
            {u.historyVisible ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
        </div>
      </div>
      {u.historyVisible && (
        <div className="playback">
          <div className="transport">
            <Btn
              icon={StepBack}
              title="上一个事件"
              small
              tone="flat"
              disabled={idx <= 0}
              onClick={() => seek(idx - 1)}
            />
            <Btn
              icon={u.playing ? Pause : Play}
              title={u.playing ? '暂停回放' : '播放历史'}
              small
              tone="lite"
              disabled={!list.length}
              onClick={() =>
                !u.playing ? seek(idx === last ? 0 : Math.max(idx, 0), true) : put({ playing: false })
              }
            />
            <Btn
              icon={StepForward}
              title="下一个事件"
              small
              tone="flat"
              disabled={idx >= last}
              onClick={() => seek(idx + 1)}
            />
            <button
              title="按事件加速回放"
              className="speed"
              onClick={() => S(speed === 1 ? 5 : speed === 5 ? 20 : 1)}
            >
              {speed}×
            </button>
          </div>
          <div
            className="scrub"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect(),
                x = (e.clientX - rect.left) / rect.width
              H({ i: Math.min(last, Math.max(0, Math.round(x * last))), x })
            }}
            onMouseLeave={() => H(null)}
          >
            <div className="ruler" />
            <div className="groove">
              <b style={{ width: pct + '%' }} />
              {marks.map((l) => (
                <i
                  key={l.seq}
                  className={l.type + (l.important ? ' strong' : '')}
                  style={{ left: Math.max(0, (list.indexOf(l) * 100) / Math.max(1, last)) + '%' }}
                />
              ))}
              <em style={{ left: pct + '%' }} />
            </div>
            <input
              type="range"
              aria-label="历史事件"
              min={0}
              max={Math.max(0, last)}
              value={Math.max(0, drag ?? idx)}
              onInput={(e) => {
                D(Number(e.currentTarget.value))
                put({ playing: false })
              }}
              onPointerUp={(e) => {
                D(null)
                run(() => seek(Number(e.currentTarget.value)))
              }}
              onKeyUp={(e) => {
                D(null)
                run(() => seek(Number(e.currentTarget.value)))
              }}
            />
            <div className="ticks">
              {[0, 0.25, 0.5, 0.75, 1].map((n) => (
                <span key={n}>
                  {list[Math.round(n * last)] ? when(list[Math.round(n * last)].at).slice(0, 5) : '--'}
                </span>
              ))}
            </div>
            {over && list[over.i] && (
              <div className="rangeTip" style={{ left: Math.max(14, Math.min(86, over.x * 100)) + '%' }}>
                <time>{when(list[over.i].at)}</time>
                <p>{list[over.i].title}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Message({ m }: { m: Msg }) {
  const p = useP(),
    human = m.from === 'human',
    live = useLive()
  const link = m.links?.[0],
    draft = p.drafts.find((d) => d.id === link),
    g = p.groups.find((g) => g.id === link)
  return (
    <div className={'chat-row ' + (human ? 'mine' : 'theirs')}>
      <div className="speaker">
        {!human && <img src="assets/shu.png" />}
        <b>{label(m.from)}</b>
        <span>{when(m.at).slice(0, -3)}</span>
      </div>
      <div className="bubble readable">{m.text}</div>
      <div className="cluster bubble-actions">
        {human && live && (
          <button
            className="follow"
            onClick={() => popup('draft', undefined, { text: m.text, source: m.id })}
          >
            <FilePenLine size={13} />
            存为草稿
          </button>
        )}
        {live && (
          <button
            className="follow"
            onClick={() =>
              popup('noteEdit', undefined, {
                body: m.text.slice(0, 7800),
                source: m.id,
                pin: true,
                kind: human ? 'note' : 'fact',
              })
            }
          >
            {human ? <Star size={13} /> : <PencilLine size={13} />}
            {human ? '标为重要' : '核对并记住'}
          </button>
        )}
        {draft && (
          <Btn small tone="dim" icon={PencilLine} end={ArrowUpRight} onClick={() => popup('draft', draft.id)}>
            查看草稿
          </Btn>
        )}
        <References ids={m.links} />
        {g && (
          <Btn small tone="dim" icon={ListTodo} onClick={() => popup('group', g.id)}>
            查看任务
          </Btn>
        )}
      </div>
    </div>
  )
}
export function Assistant({ full = false }: { full?: boolean }) {
  const u = useUI(),
    p = useP(),
    c = u.snap.config,
    body = useRef<HTMLDivElement>(null)
  const [menu, M] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const working = u.snap.busy[p.id + ':chat']
  const preview = working && u.snap.streaming?.preview
  const last = p.chat.at(-1)
  const active = p.threads.find((t) => t.id === u.focus)
  const pending = decisions(p)
  const readonly = !useLive()
  useEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight
  }, [last?.id, working, preview, full])
  useEffect(() => {
    if (!input.current) return
    input.current.style.height = 'auto'
    input.current.style.height = Math.min(input.current.scrollHeight, 124) + 'px'
  }, [u.input])
  const send = async (text = u.input, query = false) => {
    if (!text.trim() || working || readonly) return
    M(false)
    if (!query) put({ input: '' })
    try {
      const r = await act('chat', { text, focus: u.focus, intent: query ? 'query' : undefined })
      if (r?.plan && p.id === get().pid) popup('draft', r.plan)
    } catch (e) {
      if (!query && p.id === get().pid && !get().input) put({ input: text })
      error(e)
    }
  }
  const suggestions = active
    ? ['这个任务现在做到哪了？', '最近有什么变化？']
    : p.threads.length
      ? ['汇报项目进展', '有哪些重要约束？', '查看会议情况']
      : ['整理当前进展', '查看文件变化']
  const questions = p.chat.length > 1 ? p.chat : []
  const msgs = full ? questions : questions.slice(-12)
  return (
    <div className={full ? 'assistant full' : 'assistant'}>
      {!full && (
        <header>
          <div className="line">
            <span className="assistant-dot">
              <Sparkles size={16} />
            </span>
            <b>{c.assistant}</b>
            <i />
          </div>
          <div className="right">
            <Btn title="项目简报" small tone="flat" icon={ListTodo} onClick={() => popup('digest')} />
            <Btn
              title="放大对话"
              small
              tone="flat"
              icon={Maximize2}
              onClick={() => view('assistant', true)}
            />
            <Btn small title="收起助手" tone="flat" icon={PanelRight} onClick={() => put({ side: false })} />
          </div>
        </header>
      )}
      <div className="conversation scroll" ref={body}>
        {!questions.length && (
          <div className="assistant-intro">
            <img src="assets/shu.png" />
            <h2>你好，我是{c.assistant}</h2>
            <p>{p.chat[0]?.text || '从一个想法开始，讨论清楚后再执行。'}</p>
          </div>
        )}
        {msgs.map((m) => (
          <Message key={m.id} m={m} />
        ))}
        {preview && (
          <div className="chat-row theirs">
            <div className="speaker">
              <img src="assets/shu.png" />
              <b>{c.assistant}</b>
              <span>正在生成</span>
            </div>
            <div className="bubble readable">{preview}</div>
          </div>
        )}
        {working && !preview && (
          <div className="typing">
            <i />
            <i />
            <i />
            {working}
          </div>
        )}
        {pending > 0 && (
          <button className="pending-chip" onClick={() => popup('inbox')}>
            <CircleAlert size={16} />
            {pending} 项需要你处理
            <ChevronRight size={14} />
          </button>
        )}
      </div>
      {readonly ? (
        <div className="history-lock">
          <History size={17} />
          {u.seq ? '回放中，对话只读' : p.archive ? '项目归档中' : '远程只读'}
          {u.seq && (
            <Btn small onClick={() => replay()}>
              返回实时
            </Btn>
          )}
        </div>
      ) : (
        <div className="compose-area">
          {active && (
            <div className="focusline">
              <Route size={14} />
              <span className="cut">{active.title}</span>
              <Btn tone="flat" icon={X} title="清除焦点" small onClick={() => focus(undefined)} />
            </div>
          )}
          <div className="quick-chips">
            {suggestions.slice(0, full ? 3 : 2).map((q) => (
              <button key={q} disabled={!!working} onClick={() => run(() => send(q, true))}>
                {q}
              </button>
            ))}
          </div>
          <div className="composer">
            <textarea
              aria-label="与小枢对话"
              disabled={!!working}
              ref={input}
              rows={2}
              placeholder={
                p.mode === 'discuss'
                  ? '和' + c.assistant + '聊聊…'
                  : p.mode === 'plan'
                    ? '描述目标，先生成草稿…'
                    : p.mode === 'observe'
                      ? '查询项目动态…'
                      : '描述想交给 Agent 的工作…'
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  run(() => send())
                }
              }}
              value={u.input}
              onChange={(e) => put({ input: e.target.value })}
            />
            <div className="spread composer-bar">
              <div className="line">
                <button title="切换工作模式" className="mode-pick" onClick={() => M(!menu)}>
                  <MessageCircle size={14} />
                  {modeText[p.mode]}模式
                  <ChevronDown size={12} />
                </button>
                <Btn
                  small
                  icon={FilePenLine}
                  tone="flat"
                  title="将输入整理成草稿"
                  onClick={() => popup('draft', undefined, { text: u.input })}
                />
                <Btn
                  small
                  icon={Radio}
                  tone="flat"
                  title={'请' + c.assistant + '转达'}
                  onClick={() => popup('noteEdit', undefined, { body: u.input, relay: true })}
                />
              </div>
              <Btn
                title="发送"
                tone="main"
                icon={ArrowUp}
                disabled={!u.input.trim() || !!working}
                onClick={() => send()}
              />
            </div>
            {menu && (
              <>
                <div className="menu-catch" onClick={() => M(false)} />
                <div className="drop-menu mode-pop">
                  {(Object.keys(modeText) as (keyof typeof modeText)[]).map((k, i) => (
                    <button
                      key={k}
                      onClick={() =>
                        run(async () => {
                          M(false)
                          await act('mode', { mode: k })
                        })
                      }
                    >
                      <div className="grow">
                        <b>{modeText[k]}</b>
                        <small>
                          {
                            [
                              '只交流，不创建执行者',
                              '整理目标与验收草稿',
                              '按项目偏好下发委托',
                              '查看进展和重要事项',
                            ][i]
                          }
                        </small>
                      </div>
                      {p.mode === k && <Check size={14} />}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="compose-note">
            {p.demo ? (
              '演示空间 · 不调用模型'
            ) : u.snap.assistantSource ? (
              <span className="cut" title={u.snap.assistantSource}>
                {u.snap.assistantSource} · 请核实重要决定
              </span>
            ) : (
              '本地检索 · 规则整理'
            )}
            <button title="助手模型设置" onClick={() => popup('settings', undefined, { tab: 'models' })}>
              <SlidersHorizontal size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
function Overview() {
  const u = useUI(),
    p = useP(),
    logs = u.snap.logs
  const live = useLive()
  return (
    <div className="overview scroll">
      <div className="stats-strip">
        {(
          [
            ['任务线程', p.threads.length + '', 'tasks', Route],
            ['待处理', decisions(p) + '', 'inbox', CircleAlert],
            ['已交付', p.groups.filter((g) => g.stage === 'done').length + '', 'deliveries', FileBox],
            ['模型用量', fmt(p.tokens), 'usage', Cpu],
          ] as const
        ).map(([text, num, to, I]) => (
          <button key={to} onClick={() => popup(to)}>
            <div>
              <I size={16} />
              {text}
            </div>
            <strong>{num}</strong>
          </button>
        ))}
      </div>
      <div className="ov-grid">
        <div className="card">
          <Section
            title="任务进度"
            action={
              <Btn tone="flat" small end={ArrowUpRight} onClick={() => popup('tasks')}>
                全部
              </Btn>
            }
          >
            {!p.groups.length && (
              <Empty icon={Route} title="还没有任务" desc="可以先记录想法，把它整理成可执行的工作。">
                {live && (
                  <Btn small onClick={() => popup('draft')}>
                    创建草稿
                  </Btn>
                )}
              </Empty>
            )}
            {p.groups
              .slice(-3)
              .reverse()
              .map((g) => (
                <div key={g.id} className="ov-group">
                  <button onClick={() => popup('group', g.id)}>
                    <b className="cut">{g.title}</b>
                    <Status color="teal">{stageNames[g.stage]}</Status>
                  </button>
                  {p.threads
                    .filter((t) => t.group === g.id)
                    .slice(0, 7)
                    .map((t) => (
                      <button
                        className="ov-thread"
                        key={t.id}
                        onClick={() => {
                          focus(t.id)
                          popup('thread', t.id)
                        }}
                      >
                        <Avatar size={26} member={p.agents.find((a) => a.id === t.actor)} />
                        <div className="grow">
                          <h4>{t.title}</h4>
                          <div className="meter">
                            <i style={{ width: progress(t) + '%', background: hue(p, t.actor) }} />
                          </div>
                        </div>
                        <small>{progress(t)}%</small>
                      </button>
                    ))}
                </div>
              ))}
          </Section>
        </div>
        <div className="card">
          <Section
            title="会议与决策"
            action={
              <Btn small tone="flat" end={ArrowUpRight} onClick={() => popup('rooms')}>
                查看
              </Btn>
            }
          >
            {!p.rooms.length && <p className="fine muted">当前暂无讨论。</p>}
            {p.rooms
              .slice(-4)
              .reverse()
              .map((r) => (
                <Row
                  icon={MessagesSquare}
                  key={r.id}
                  title={r.title}
                  sub={r.members.length + ' 位成员 · ' + r.messages.length + ' 条消息'}
                  onClick={() => popup('room', r.id)}
                >
                  <Status color={r.state === 'closed' ? '' : 'violet'}>
                    {r.state === 'closed' ? '已结束' : r.state === 'dispute' ? '分歧' : '进行中'}
                  </Status>
                </Row>
              ))}
          </Section>
          <Section
            title="生效中的重要事项"
            action={
              <Btn tone="flat" small onClick={() => popup('memory')}>
                公共记忆
              </Btn>
            }
          >
            {p.memory
              .filter((x) => x.status === 'valid' && x.pin)
              .slice(-3)
              .map((n) => (
                <div key={n.id} className="pin-text">
                  <Star size={14} />
                  {n.body}
                </div>
              ))}
            {!p.memory.some((n) => n.pin) && <small>可将约束和决策标记为不可省略。</small>}
          </Section>
        </div>
      </div>
      <div className="card">
        <Section
          title="最近动态"
          action={
            <Btn small tone="flat" end={ArrowUpRight} onClick={() => popup('logs')}>
              历史记录
            </Btn>
          }
        >
          <Logs list={logs.slice(0, 9)} />
        </Section>
      </div>
    </div>
  )
}
export function Workspace() {
  const u = useUI(),
    p = useP()
  const [width, setWidth] = useState(window.innerWidth)
  useEffect(() => {
    const resize = () => setWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const docked = dockDepth(u) > 0
  const compact = docked && compactDock(width)
  const show = u.view !== 'assistant' && u.side && !compact
  return (
    <div className={'workspace ' + (u.seq ? 'historical' : '')}>
      <Top compact={compact} />
      <div className="main-frame">
        <Sidebar />
        {docked && <ProjectDock width={width} assistant={show} />}
        <section className="workspace-mid">
          {(u.snap.warnings || []).map((w) => (
            <button key={w} className="banner" onClick={() => popup('project')}>
              <Info size={15} />
              {w}
            </button>
          ))}
          {u.snap.lastError && (
            <button className="banner" onClick={() => popup('devices')}>
              {u.snap.lastError}
            </button>
          )}
          {p.archive && (
            <button className="banner" onClick={() => run(() => act('archive'))}>
              该项目已归档，点击重新打开
            </button>
          )}
          <PageHead />
          {u.view === 'overview' ? (
            <Overview />
          ) : u.view === 'assistant' ? (
            <Assistant full />
          ) : (
            <ProjectMap />
          )}
          {u.view !== 'assistant' && <Timeline />}
        </section>
        {show && <Assistant />}
        {!docked && !u.side && u.view !== 'assistant' && (p.threads.length > 0 || u.view === 'overview') && (
          <button className="summon" title={'唤起' + u.snap.config.assistant} onClick={() => ask()}>
            <img src="assets/shu.png" />
          </button>
        )}
      </div>
    </div>
  )
}
