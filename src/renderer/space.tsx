import React, { useState, useRef, useEffect, useLayoutEffect } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  Plus,
  Minus,
  Scan,
  Orbit,
  Radio,
  GitFork,
  Network,
  FilePenLine,
  MessageCircle,
} from 'lucide-react'
import { stageNames, current, progress, type Thread } from '../shared/types'
import { useUI, useP, ask, popup, focus, hue, toneOf, label, Btn, Avatar, Logo, Tabs } from './ui'
import { Stars } from './intro'
import { createWorld, type Orbiter } from './world'
function useBounds(el: React.RefObject<HTMLElement | null>) {
  const [size, set] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const node = el.current!
    if (!node) return
    const ob = new ResizeObserver(([entry]) =>
      set({ w: entry.contentRect.width, h: entry.contentRect.height }),
    )
    ob.observe(node)
    return () => ob.disconnect()
  }, [el])
  return size
}
export function useZoom() {
  const [zoom, z] = useState(1),
    [offset, O] = useState({ x: 0, y: 0 })
  const change = (k: number) => z((n) => Math.min(2.55, Math.max(0.55, n + k)))
  const pan = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)
  const reset = () => {
    z(1)
    O({ x: 0, y: 0 })
  }
  const drag = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as Element).closest('button, input, select, [role=button], textarea') || e.button !== 0)
        return
      pan.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y }
      e.currentTarget.setPointerCapture(e.pointerId)
      e.currentTarget.classList.add('dragging')
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      pan.current = null
      e.currentTarget.classList.remove('dragging')
    },
    onPointerCancel: () => {
      pan.current = null
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (pan.current) {
        const p = pan.current
        O({ x: p.ox + e.clientX - p.x, y: p.oy + e.clientY - p.y })
      }
    },
    onWheel: (e: React.WheelEvent) => {
      if (e.ctrlKey || e.metaKey) change(-e.deltaY * 0.005)
      else O((o) => ({ x: o.x - e.deltaX, y: o.y - e.deltaY }))
    },
  }
  const controls = (
    <div className="map-tools">
      <Btn icon={Minus} tone="flat" small title="缩小" onClick={() => change(-0.12)} />
      <button className="zoom-pct" title="还原大小" onClick={reset}>
        {Math.round(zoom * 100)}%
      </button>
      <Btn icon={Plus} tone="flat" small title="放大" onClick={() => change(0.12)} />
      <i />
      <Btn icon={Scan} tone="flat" title="适应画布" small onClick={reset} />
    </div>
  )
  return { zoom, offset, O, change, drag, controls, reset }
}
const placements: Record<number, number[][]> = {
  1: [[0.5, 0.52]],
  2: [
    [0.23, 0.51],
    [0.77, 0.51],
  ],
  3: [
    [0.5, 0.225],
    [0.2, 0.63],
    [0.8, 0.63],
  ],
  4: [
    [0.234, 0.265],
    [0.765, 0.265],
    [0.205, 0.703],
    [0.794, 0.703],
  ],
  5: [
    [0.5, 0.245],
    [0.194, 0.407],
    [0.806, 0.407],
    [0.296, 0.738],
    [0.704, 0.738],
  ],
  6: [
    [0.315, 0.231],
    [0.685, 0.231],
    [0.145, 0.443],
    [0.855, 0.443],
    [0.3, 0.735],
    [0.7, 0.735],
  ],
  7: [
    [0.5, 0.19],
    [0.215, 0.275],
    [0.785, 0.275],
    [0.129, 0.569],
    [0.871, 0.569],
    [0.336, 0.765],
    [0.664, 0.765],
  ],
}
export function Space({ items }: { items: Thread[]; all: boolean }) {
  const u = useUI(),
    p = useP(),
    ref = useRef<HTMLDivElement>(null),
    cv = useRef<HTMLCanvasElement>(null)
  const { w, h } = useBounds(ref)
  const world = useRef<ReturnType<typeof createWorld> | null>(null),
    [flat, noGPU] = useState(false)
  const [page, choose] = useState(0)
  const { zoom, offset, drag, controls, reset } = useZoom()
  const total = Math.ceil(items.length / 6)
  const pageNum = Math.min(page, Math.max(0, total - 1))
  const list = items.slice(pageNum * 6, pageNum * 6 + 6)
  const links = p.rooms.filter((r) => !r.private && r.state !== 'closed')
  const active = links.find((r) => r.threads.some((k) => k === u.focus)) || links[0]
  const ratio = Math.min(1.38, Math.max(0.56, Math.min(w / 870, h / 606)))
  const numeric = ratio * zoom,
    core = list.length > 1
  const pos = (a: number, b: number) => ({
    x: w * (0.5 + (a - 0.5) * zoom) + offset.x,
    y: h * (0.5 + (b - 0.5) * zoom) + offset.y,
  })
  const middle = pos(0.5, list.length === 3 ? 0.492 : list.length === 5 ? 0.5 : 0.463)
  const orbs: Orbiter[] = list.map((t, i) => {
    const xy = placements[list.length][i]
    const a = p.agents.find((x) => x.id === t.actor)
    return {
      ...pos(xy[0], xy[1]),
      key: t.id,
      color: a?.color ?? i,
      state: a?.state || t.stage,
      lit: u.focus === t.id,
      angle: (0.5 - xy[0]) * 1.08,
      size: numeric * (list.length === 1 ? 1.26 : 1) * (t.id === u.focus ? 1.12 : 1),
      linked: active?.threads.includes(t.id),
    }
  })
  if (core)
    orbs.push({
      ...middle,
      angle: 0,
      key: 'hub',
      color: active ? 2 : 0,
      lit: true,
      state: 'active',
      size: numeric * (list.length === 5 ? 0.81 : 0.97),
      center: true,
    })
  useEffect(() => {
    if (!cv.current) return
    try {
      world.current = createWorld(cv.current)
    } catch (e) {
      console.warn('3D rendering unavailable')
      noGPU(true)
    }
    return () => world.current?.destroy()
  }, [])
  useLayoutEffect(() => {
    if (w && h) world.current?.update(w, h, orbs, u.snap.config.motion && !u.seq)
  })
  useEffect(() => {
    if (u.focus) {
      const i = items.findIndex((t) => t.id === u.focus)
      if (i !== -1 && Math.floor(i / 6) !== pageNum) {
        choose(Math.floor(i / 6))
        reset()
      }
    }
  }, [u.focus])
  const s = Math.max(0.86, Math.min(1.14, numeric * 0.96))
  return (
    <div className="space-map" ref={ref} {...drag}>
      <div className="skygrid" />
      <Stars density={0.83} />
      <svg className="planet-lines" width="100%" height="100%" aria-hidden="true">
        <defs>
          <radialGradient id="disc">
            <stop stopColor="#407ce6" stopOpacity=".11" />
            <stop offset="1" stopColor="#0c2549" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="track">
            <stop stopColor="#5cdccb" stopOpacity=".23" />
            <stop offset=".48" stopColor="#6987d6" stopOpacity=".44" />
            <stop offset="1" stopColor="#9277ff" stopOpacity=".16" />
          </linearGradient>
        </defs>
        <g transform={`translate(${middle.x} ${middle.y}) scale(${zoom})`}>
          <ellipse rx={w * 0.57} ry={h * 0.54} fill="url(#disc)" />
          {[0.127, 0.228, 0.305, 0.372, 0.48, 0.587, 0.805].map((x, i) => (
            <ellipse
              key={x}
              rx={w * x}
              ry={h * x * 0.93}
              stroke="url(#track)"
              strokeWidth=".8"
              strokeDasharray={i % 2 === 0 ? '2 6' : ''}
              fill="none"
              opacity={0.5}
            />
          ))}
        </g>
        {core &&
          orbs.slice(0, -1).map((q, i) => {
            const cx = (q.x + middle.x) / 2,
              cy = (q.y + middle.y) / 2,
              d = `M${q.x},${q.y} Q${cx + (q.y - middle.y) * 0.14},${cy - (q.x - middle.x) * 0.14} ${middle.x},${middle.y}`
            const color = q.linked ? 'var(--vio)' : toneOf(q.color)
            return (
              <g key={q.key}>
                <path
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeWidth={q.linked ? 1.5 : 0.9}
                  opacity={q.linked ? 0.62 : 0.29}
                  strokeDasharray={q.linked ? undefined : '4 5'}
                />
                {q.linked && <path d={d} fill="none" stroke={color} strokeWidth={7} opacity=".1" />}
                {!u.seq && u.snap.config.motion && (q.linked || q.state === 'active') && (
                  <circle
                    r={q.linked ? 2.8 : 1.9}
                    fill={color}
                    style={{ filter: 'drop-shadow(0 0 6px ' + color + ')' }}
                  >
                    <animateMotion path={d} dur={3.8 + i * 0.44 + 's'} repeatCount="indefinite" />
                  </circle>
                )}
              </g>
            )
          })}
      </svg>
      <canvas ref={cv} className="world" />
      {orbs.map((o, i) => {
        const t = list[i],
          a = t && p.agents.find((x) => x.id === t.actor),
          c = toneOf(o.color),
          n = t && current(t)
        return (
          <div
            className="space-location"
            style={{ left: o.x, top: o.y, '--size': o.size, '--tone': c } as any}
            key={o.key}
          >
            {flat && (
              <div className="orb-fallback">{o.center ? <Logo tiny /> : <Avatar member={a} size={65} />}</div>
            )}
            <button
              className="hit"
              title={o.center ? active?.title || '协作中枢' : t.title + ' · ' + label(t.actor)}
              onClick={() => {
                if (o.center) popup(active ? 'room' : 'rooms', active?.id)
                else {
                  focus(t.id)
                  popup('thread', t.id)
                }
              }}
            />
            {o.center ? (
              <button
                className="space-hub"
                style={{ top: 37 * o.size, transform: `translateX(-50%) scale(${s})` }}
                onClick={() => popup(active ? 'room' : 'rooms', active?.id)}
              >
                {active ? (
                  <>
                    <Radio size={14} /> {active.state === 'dispute' ? '等待决策' : '会议中'} ·{' '}
                    {active.members.length} 人
                  </>
                ) : (
                  <>
                    <Orbit size={14} /> 星枢
                  </>
                )}
              </button>
            ) : (
              <div
                className="orbit-tag"
                style={{ top: 45 * o.size, transform: `translateX(-50%) scale(${s})` }}
              >
                <button
                  className="member-title"
                  onClick={() => {
                    focus(t.id)
                    popup('thread', t.id)
                  }}
                >
                  <i />
                  {a?.name || '待接手'}
                  <span>·</span>
                  <b>{t.title}</b>
                </button>
                <button
                  className="member-caption"
                  onClick={() => {
                    focus(t.id)
                    if (n) popup('node', n.id, { thread: t.id })
                    else popup('thread', t.id)
                  }}
                >
                  {a?.state === 'meeting'
                    ? '参与讨论'
                    : !a
                      ? stageNames[t.stage]
                      : n?.name || stageNames[t.stage]}
                </button>
                <div className="step-beads">
                  {t.nodes.slice(-12).map((n) => (
                    <button
                      key={n.id}
                      onClick={() => {
                        focus(t.id)
                        popup('node', n.id, { thread: t.id })
                      }}
                      className={n.state}
                      title={n.name}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )
      })}
      {controls}
      {total > 1 && (
        <div className="space-pages">
          <Btn
            small
            icon={ChevronLeft}
            tone="flat"
            title="上一组"
            disabled={!pageNum}
            onClick={() => choose(pageNum - 1)}
          />
          {pageNum + 1} / {total}
          <Btn
            icon={ChevronRight}
            small
            tone="flat"
            title="下一组"
            disabled={pageNum === total - 1}
            onClick={() => choose(pageNum + 1)}
          />
        </div>
      )}
      <div className="space-bottom">
        <span>
          <i />
          工作台 {list.length}
        </span>
        <span>
          <i />
          {links.length} 场会议
        </span>
      </div>
    </div>
  )
}

export function Threads({ items }: { items: Thread[] }) {
  const u = useUI(),
    p = useP()
  const ref = useRef<HTMLDivElement>(null)
  const { zoom, offset, drag, controls, reset, O } = useZoom()
  const [order, set] = useState('plan'),
    [showAll, show] = useState(false)
  const { w, h } = useBounds(ref)
  const size = Math.min(2, zoom)
  // Leave room for the pinned lane labels and adapt the node spacing to the
  // actual canvas. Long plans can still be panned without shrinking the text.
  const compact = w < 800 && order === 'plan'
  const steps = Math.max(...items.map((t) => t.nodes.length), 2)
  const head = (compact ? 14 : 20) + (compact ? 132 : 149) * Math.min(1, size) + (compact ? 54 : 72) * size
  const spacing =
    Math.max(compact ? 70 : 100, Math.min(164, (w - (compact ? 250 : 310)) / (steps - 1))) * size
  const nodeWidth = order === 'plan' ? Math.min(124, spacing / size - 4) : 124
  const short = compact && h < 585
  const row =
    Math.min(142, Math.max(compact ? 70 : 98, (h - (short ? 68 : 112)) / Math.min(6, items.length))) * size
  const start = p.created,
    last = u.snap.logs[0]?.at || Date.now(),
    range = Math.max(last - start, 1000),
    rangeW = Math.max(w - 255, 830) * size
  const xOf = (t: Thread, n: number) =>
    order === 'time'
      ? head + (((t.nodes[n]?.started || t.nodes[n]?.finished || last) - start) / range) * rangeW
      : head + spacing * n
  const y = (n: number) => row * n + row / 2 + (order === 'time' ? 90 : short ? 54 : 62)
  const meeting = p.rooms.filter(
    (r) => !r.private && (showAll || r.state !== 'closed' || (u.focus && r.threads.includes(u.focus))),
  )
  const width = Math.max(
    w,
    order === 'time' ? head + rangeW + 150 : head + (steps - 1) * spacing + 0.5 * nodeWidth * size + 18,
  )
  const height = items.length * row + 135
  const boundedX = Math.max(Math.min(70, offset.x), Math.min(0, w - width - 70))
  const boundedY = Math.max(Math.min(40, offset.y), Math.min(0, h - height - 60))
  useEffect(() => {
    const index = items.findIndex((t) => t.id === u.focus)
    if (index >= 0) {
      const t = items[index],
        cur = current(t),
        cx = xOf(t, cur ? t.nodes.indexOf(cur) : 0)
      O({ x: Math.min(0, w * 0.65 - cx), y: Math.min(0, h / 2 - y(index)) })
    }
  }, [u.focus])
  return (
    <div className="space-map graph" ref={ref} {...drag}>
      <div className="graph-options">
        <Tabs
          value={order}
          options={[
            ['plan', '节点顺序'],
            ['time', '真实时间'],
          ]}
          onChange={(v) => {
            set(v)
            reset()
          }}
        />
        <Btn tone={showAll ? 'dim' : 'flat'} icon={GitFork} small onClick={() => show(!showAll)}>
          {showAll ? '全部会议' : '进行中'}
        </Btn>
      </div>
      <div
        className={'graph-content' + (compact ? ' compact-lanes' : '')}
        style={{ width, height, transform: `translate(${boundedX}px,${boundedY}px)` }}
      >
        <svg width={width} height={height}>
          {order === 'time' &&
            Array.from({ length: 9 }, (_, i) => (
              <g key={i}>
                <path
                  d={`M${head + (i * rangeW) / 8},80 V${height - 10}`}
                  stroke="#7087a244"
                  strokeDasharray="3 7"
                />
                <text x={head + (i * rangeW) / 8} y={72} textAnchor="middle" fill="var(--mut)" fontSize={11}>
                  {new Date(start + (range * i) / 8).toLocaleTimeString('zh-CN', {
                    hour12: false,
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </text>
              </g>
            ))}
          {items.map((t, i) => {
            const n = t.nodes.length - 1,
              to = order === 'time' ? head + rangeW : xOf(t, Math.max(1, n))
            const index = Math.max(
              0,
              t.nodes.findLastIndex((n) => !['pending', 'wait'].includes(n.state)),
            )
            const color = hue(p, t.actor)
            return (
              <g key={t.id}>
                <path stroke="#7696b056" strokeWidth={1.5} d={`M${head - 42},${y(i)}H${to}`} />
                {n >= 0 && (
                  <path
                    stroke={color}
                    strokeWidth={2}
                    d={`M${head - 42},${y(i)}H${xOf(t, index)}`}
                    opacity=".88"
                  />
                )}
              </g>
            )
          })}
          {meeting.map((r) => {
            const pts = items
              .map((t, k) => ({ t, k }))
              .filter(({ t }) => r.threads.includes(t.id))
              .map(({ t, k }) => ({
                x: xOf(
                  t,
                  Math.max(
                    0,
                    t.nodes.findIndex((n) => n.id === current(t)?.id),
                  ),
                ),
                y: y(k),
              }))
            if (pts.length < 2) return null
            const color =
              r.state === 'closed' ? 'var(--mut)' : r.state === 'dispute' ? 'var(--gold)' : 'var(--vio)'
            return (
              <g key={r.id}>
                {pts.slice(1).map((to, k) => {
                  const from = pts[k]
                  const x = Math.min(width - 52, (from.x + to.x) / 2 + 27 * size),
                    cy = (from.y + to.y) / 2 + (compact && row < 91 ? 8 : 0)
                  return (
                    <g key={k} className="linkpath" onClick={() => popup('room', r.id)}>
                      <path
                        d={`M${from.x},${from.y} C${from.x + 45 * size} ${cy},${to.x + 45 * size} ${cy},${to.x} ${to.y}`}
                        stroke={color}
                        fill="none"
                        opacity=".6"
                        strokeWidth="1.6"
                        strokeDasharray="3 5"
                      />
                      <rect
                        x={x - 45}
                        y={cy - 12}
                        width={90}
                        height={24}
                        fill="var(--meeting-label)"
                        stroke={color}
                        strokeOpacity=".54"
                        rx="12"
                      />
                      <text x={x} y={cy + 4} textAnchor="middle" fontSize={11} fill={color}>
                        {(r.state === 'closed' ? '已结束' : r.state === 'dispute' ? '待决策' : '会议中') +
                          ' · ' +
                          r.members.length +
                          ' 人'}
                      </text>
                    </g>
                  )
                })}
              </g>
            )
          })}
        </svg>
        {items.map((t, i) => {
          const a = p.agents.find((a) => a.id === t.actor)
          const timeNodes = new Set<number>()
          return (
            <div
              key={t.id}
              className={'lane ' + (u.focus === t.id ? 'selected' : '')}
              style={{ top: y(i), '--tone': hue(p, t.actor) } as any}
            >
              <button
                className="lane-head"
                style={{
                  left: (compact ? 14 : 20) - boundedX,
                  transform: `translateY(-50%) scale(${Math.min(1, size)})`,
                }}
                onClick={() => {
                  focus(t.id)
                  popup('thread', t.id)
                }}
              >
                <Avatar member={a} size={compact ? 28 : 33} />
                <span className="grow">
                  <strong className="cut">{t.title}</strong>
                  <small>
                    <span className="cut">{a?.name || '待接手'}</span> · {progress(t)}%
                  </small>
                </span>
              </button>
              {!t.nodes.length && (
                <button
                  className="lane-none"
                  style={{ left: head + 40 }}
                  onClick={() => popup('thread', t.id)}
                >
                  等待执行者报备计划
                </button>
              )}
              {t.nodes.map((n, j) => {
                if (order === 'time' && n.state === 'pending') return null
                const x = xOf(t, j)
                let k = 0
                if (order === 'time') {
                  while (timeNodes.has(Math.round(x / (120 * size)) * 10 + k)) k++
                  timeNodes.add(Math.round(x / (120 * size)) * 10 + k)
                }
                return (
                  <button
                    title={n.name + ' · ' + n.desc}
                    key={n.id}
                    className={'plan-step ' + n.state}
                    style={{ width: nodeWidth, left: x, transform: `translate(-50%,-50%) scale(${size})` }}
                    onClick={() => {
                      focus(t.id)
                      popup('node', n.id, { thread: t.id })
                    }}
                  >
                    <i>
                      {n.state === 'done' ? (
                        <Check size={11} />
                      ) : n.state === 'handoff' ? (
                        '↔'
                      ) : n.state === 'failed' ? (
                        '!'
                      ) : null}
                    </i>
                    {zoom > 0.64 && (
                      <small
                        style={
                          k % 2
                            ? { top: 'auto', bottom: 34, opacity: k > 1 ? 0 : 1 }
                            : { opacity: k > 1 ? 0 : 1 }
                        }
                      >
                        {n.name}
                      </small>
                    )}
                    {zoom > 1.22 && n.desc && order === 'plan' && <em>{n.desc}</em>}
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
      {controls}
    </div>
  )
}
export function ProjectMap() {
  const u = useUI(),
    p = useP()
  const [show, S] = useState(false)
  const active = p.threads.filter((t) => !['done', 'archived'].includes(t.stage))
  const items = show || !active.length ? p.threads : active
  if (!p.threads.length)
    return (
      <div className="canvas-empty">
        <Stars />
        <img src="assets/shu.png" draggable={false} />
        <h2>从一个想法开始</h2>
        <p>
          这里会呈现每条任务的进度与协作关系。
          <br />
          先和{u.snap.config.assistant}聊聊，确定目标后再开始执行。
        </p>
        {!u.seq && !p.archive && !u.snap.network?.readOnly && !u.snap.network?.offline && (
          <div className="cluster">
            {!u.side && (
              <Btn tone="main" icon={MessageCircle} onClick={() => ask()}>
                和{u.snap.config.assistant}聊聊
              </Btn>
            )}
            <Btn icon={FilePenLine} tone={u.side ? 'main' : 'lite'} onClick={() => popup('draft')}>
              新建草稿
            </Btn>
            <Btn icon={Network} onClick={() => popup('bridge')}>
              接入 Agent
            </Btn>
          </div>
        )}
      </div>
    )
  return (
    <div className="map-wrap">
      {active.length > 0 && p.threads.length > active.length && (
        <button className="show-closed" onClick={() => S(!show)}>
          {show ? '收起已归档' : '已归档 ' + (p.threads.length - active.length)}
          <ChevronDown size={12} />
        </button>
      )}
      {u.view === 'space' ? <Space items={items} all={show} /> : <Threads items={items} />}
    </div>
  )
}
