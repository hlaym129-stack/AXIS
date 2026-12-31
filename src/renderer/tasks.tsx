import { useState, useLayoutEffect, useRef } from 'react'
import {
  Bot,
  Check as TickIcon,
  CheckCheck,
  ChevronRight,
  CircleCheck,
  CircleX,
  Download,
  FileBox,
  FileCheck2,
  FilePenLine,
  GitCompare,
  History,
  Inbox as InboxIcon,
  ListChecks,
  MessageCircleQuestion,
  MessagesSquare,
  Milestone,
  PackageCheck,
  Play,
  Plus,
  RefreshCw,
  Route,
  Settings2,
  ShieldCheck,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  Undo2,
  Users,
  X,
} from 'lucide-react'
import {
  awaitingReviewer,
  abilities,
  current,
  stageNames,
  progress,
  type Audit,
  type Draft,
  type Project,
  type Thread,
  type Group,
  type Step,
  type WorkUnit,
  type Proposal,
  type NodeState,
  type LogEntry,
  type Requirement,
} from '../shared/types'
import {
  useP,
  useUI,
  stillHere,
  useRequest,
  call,
  act,
  view,
  popup,
  back,
  focus,
  ask,
  shortTime,
  label,
  hue,
  toast,
  Logs,
  Btn,
  Panel,
  Section,
  Options,
  Status,
  Switch,
  Input,
  Avatar,
  Row,
  Tabs,
  Empty,
  Clip,
  type Popup,
} from './ui'
import {
  StageLabel,
  Filter,
  Blocks,
  Check,
  Missing,
  Wait,
  Readonly,
  useLive,
  localHost,
  human,
  navigate,
  confirmStep,
  contains,
  questions,
} from './common'

const nodeLabels: Record<NodeState, string> = {
  pending: '待执行',
  active: '进行中',
  done: '已完成',
  discussion: '会议中',
  check: '检查中',
  wait: '已暂缓',
  failed: '未完成',
  handoff: '交接',
}
import { ClientPanel, defaultAssignment, AssignmentView, workerLabel } from './native'
import { type Assignment, blocked } from '../shared/native'
const origins = {
  native: '原生 Agent',
  auto: '小枢委托',
  external: '外部接入',
  demo: '演示',
  personal: '个人报备',
}
const outcomes = { pass: '通过', fail: '未通过', unknown: '无法验证' }
const kinds = { defect: '缺陷', missing: '遗漏', idea: '建议', unknown: '待验证', optimization: '改进' }
const reviews = { unit: '独立验收', integration: '整体验收', second: '复核' }
const nameOf = (p: Project, id?: string) => p.threads.find((t) => t.id === id)?.title
const auditColor = (o: string) => (o === 'pass' ? 'teal' : o === 'fail' ? 'red' : 'gold')
const initDraft = (text = ''): Draft => ({
  id: '',
  v: 0,
  at: Date.now(),
  title: text
    .split(/[。；\n]/)[0]
    .trim()
    .slice(0, 40),
  goal: text,
  standards: [],
  constraints: [],
  units: [],
  important: false,
})

// Keep edits private to the current local window until the human explicitly saves.
type EditBuffer = {
  key: string
  pid: string
  draft: Draft
  limits: string
  method: string
  assignment?: Assignment
  personal: string
  at: number
}
const unfinished = new Map<string, EditBuffer>()
function edits(pid: string) {
  return localHost() ? [...unfinished.values()].filter((x) => x.pid === pid).sort((a, b) => b.at - a.at) : []
}
export function Drafts() {
  const p = useP(),
    live = useLive(),
    [q, Q] = useState('')
  const list = p.drafts.filter((d) => contains(q, d.title, d.goal)).reverse()
  const buffers = live ? edits(p.id).filter((b) => contains(q, b.draft.title, b.draft.goal)) : []
  return (
    <Panel
      title="任务草稿"
      icon={FilePenLine}
      sub="存放想法和待确认的方案。只有发起后才会执行。"
      actions={
        live && (
          <Btn icon={Plus} small tone="main" onClick={() => popup('draft')}>
            新建草稿
          </Btn>
        )
      }
      footer={
        <>
          <Btn icon={Route} tone="flat" onClick={() => popup('tasks')}>
            已发起的任务
          </Btn>
          <span className="grow" />
          <Btn onClick={back}>返回</Btn>
        </>
      }
    >
      {(p.drafts.length + edits(p.id).length > 4 || q) && <Filter q={q} set={Q} placeholder="搜索草稿" />}
      {!!buffers.length && (
        <Section title="尚未保存 · 仅保留到退出应用">
          {buffers.map((b) => (
            <div className="line" key={b.key}>
              <div className="grow">
                <Row
                  icon={FilePenLine}
                  title={b.draft.title || b.draft.goal.slice(0, 80) || '未命名的草稿'}
                  sub={'继续编辑 · ' + shortTime(b.at)}
                  onClick={() => popup('draft', undefined, { buffer: b })}
                />
              </div>
              <Btn
                icon={Trash2}
                small
                tone="flat"
                title="丢弃临时编辑"
                onClick={() =>
                  confirmStep(
                    '丢弃临时编辑？',
                    '不会改动已保存的草稿。',
                    '丢弃',
                    () => unfinished.delete(b.key),
                    true,
                  )
                }
              />
            </div>
          ))}
        </Section>
      )}
      {list.map((d) => (
        <Row
          key={d.id}
          icon={FilePenLine}
          title={d.title}
          sub={shortTime(d.at) + ' · V' + d.v + ' · ' + d.standards.length + ' 条标准'}
          onClick={() => popup('draft', d.id)}
        >
          {d.important && <Star className="gold" size={15} />}
          <Status color={d.units.length ? 'sky' : ''}>{d.units.length ? '已规划' : '想法'}</Status>
        </Row>
      ))}
      {!buffers.length && !list.length && (
        <Empty
          icon={FilePenLine}
          title={q ? '没有符合条件的草稿' : '暂时没有草稿'}
          desc="先和小枢讨论，也可以在此记录一个新想法。"
        />
      )}
    </Panel>
  )
}
export function DraftEdit({ id, data }: Popup) {
  const p = useP(),
    u = useUI(),
    live = useLive(),
    c = u.snap.config,
    shu = c.assistant
  const buffer = live && localHost() && data?.buffer?.pid === p.id ? (data.buffer as EditBuffer) : undefined
  const [bufferKey] = useState(() => buffer?.key || crypto.randomUUID())
  const [originalID] = useState(() => id || buffer?.draft.id)
  const first = p.drafts.find((d) => d.id === originalID)
  const changedVersion = !!buffer?.draft.id && first?.v !== buffer.draft.v
  const [d, D] = useState<Draft>(() => {
    const original = buffer?.draft || first || initDraft(data?.text)
    const draft = changedVersion
      ? { ...original, id: '', v: 0, title: original.title.slice(0, 110) + ' · 副本' }
      : original
    return draft.standards.length ? draft : { ...draft, standards: [{ id: '', text: '', manual: false }] }
  })
  const [limits, L] = useState(buffer?.limits ?? d.constraints.join('\n'))
  const [assignment, assign] = useState<Assignment>(buffer?.assignment || defaultAssignment)
  const [method, M] = useState(
    buffer?.method ??
      (data?.method === 'native' && localHost() && !p.demo ? 'native' : undefined) ??
      (d.personal
        ? 'personal'
        : c.models.some((m) => m.enabled && m.roles.includes('worker'))
          ? 'auto'
          : 'external'),
  )
  const [personal, Y] = useState(buffer?.personal ?? (d.personal || []).join('\n'))
  const [more, More] = useState(false)
  const signature = JSON.stringify([d, limits, method, personal, assignment])
  const savedState = useRef(buffer ? '' : signature)
  useLayoutEffect(() => {
    if (!live || !localHost()) return
    if (savedState.current === signature) {
      unfinished.delete(bufferKey)
      return
    }
    unfinished.set(bufferKey, {
      key: bufferKey,
      pid: p.id,
      draft: { ...d, source: d.source || data?.source },
      limits,
      assignment,
      method,
      personal,
      at: Date.now(),
    })
  }, [live, signature, bufferKey, p.id])
  const ready = !!d.goal.trim() || !!d.title.trim()
  const hasModel = !!u.snap.assistantSource
  const patch = (v: Partial<Draft>) => D({ ...d, ...v })
  const update = (i: number, change: Partial<Requirement>) =>
    patch({ standards: d.standards.map((x, k) => (k === i ? { ...x, ...change } : x)) })
  const unit = (i: number, change: Partial<WorkUnit>) =>
    patch({ units: d.units.map((x, k) => (k === i ? { ...x, ...change } : x)) })
  function prepared() {
    const goal = d.goal.trim() || d.title.trim(),
      title = d.title.trim() || goal.split(/[。；\n]/)[0].slice(0, 48)
    const standards = d.standards.filter((s) => s.text.trim())
    return { ...d, title, goal, constraints: questions(limits), standards, source: d.source || data?.source }
  }
  async function save(launch = false) {
    const raw = prepared()
    if (launch && !p.demo && (method === 'auto' || method === 'native') && !raw.units.length && hasModel) {
      const plan: Draft = await act('draft.outline', { draft: raw })
      if (!stillHere(u)) return
      raw.units = plan.units
      if (!raw.standards.length) raw.standards = plan.standards
      raw.important = raw.important || plan.important
      raw.constraints = [...new Set([...raw.constraints, ...plan.constraints])]
      D(raw)
      L(raw.constraints.join('\n'))
    }
    if (launch && !raw.units.length)
      raw.units = [
        {
          title: raw.title,
          scope: raw.goal.slice(0, 4600),
          skill: /开发|代码|接口|文件/.test(raw.goal) ? 'coding' : 'logic',
        },
      ]
    raw.personal = method === 'personal' ? questions(personal) : undefined
    if (launch && method !== 'personal' && !raw.standards.length)
      throw Error('请写下至少一项验收标准，也可以让小枢整理')
    if (launch && method === 'personal' && !raw.personal?.length) throw Error('请写下要亲自完成的步骤')
    const saved: Draft = await act('draft.save', { draft: raw })
    savedState.current = JSON.stringify([saved, limits, method, personal, assignment])
    unfinished.delete(bufferKey)
    D(saved)
    if (!stillHere(u)) {
      toast('已保存至草稿区')
      return
    }
    if (!launch) {
      back()
      toast('已保存至草稿区')
      return
    }
    const r =
      method === 'personal'
        ? await act('personal', { draft: saved.id, nodes: saved.personal })
        : method === 'native'
          ? await act('native.launch', {
              draft: saved.id,
              assignment: { ...assignment, files: assignment.files && p.prefs.fileContext },
            })
          : await act('launch', { draft: saved.id, method })
    if (!stillHere(u)) return
    focus(r.threads[0])
    if (method === 'personal') {
      view('threads')
      popup('thread', r.threads[0])
      toast('你的个人线程已建立')
    } else if (method === 'external' && !p.demo) {
      navigate('group', r.group)
      toast('任务已就绪，可以让外部 Agent 接手')
    } else {
      view('threads')
      toast(
        p.demo
          ? '已创建演示任务，点击「推进演示」继续'
          : method === 'native'
            ? '已委托 ' + workerLabel(assignment) + ' 执行任务'
            : '小枢已接收委托',
      )
    }
  }
  async function plan() {
    const raw = prepared()
    const next = await act('draft.outline', { draft: raw })
    D({ ...raw, units: next.units, standards: next.standards, important: raw.important || next.important })
    L([...new Set([...raw.constraints, ...next.constraints])].join('\n'))
    More(true)
    toast('已整理工作范围和验收标准，尚未下发')
  }
  if (id && !first) return <Missing what="草稿" />
  return (
    <Panel
      title={first && !changedVersion ? '编辑草稿' : '新任务'}
      sub={
        first && !changedVersion
          ? 'V' + first.v + ' · 更新于 ' + shortTime(first.at)
          : '记录需求，整理好后再发起'
      }
      icon={FilePenLine}
      className="draft-editor"
      footer={
        live ? (
          <>
            {first && !changedVersion && (
              <Btn
                icon={Trash2}
                tone="flat"
                onClick={() =>
                  confirmStep(
                    '移除这份草稿？',
                    '原始讨论和历史版本会保留。',
                    '移除草稿',
                    async () => {
                      await act('draft.remove', { id: first.id })
                      unfinished.delete(bufferKey)
                      navigate('drafts')
                    },
                    true,
                  )
                }
              >
                移除
              </Btn>
            )}
            <span className="grow" />
            <Btn onClick={() => save()} disabled={!ready}>
              保存草稿
            </Btn>
            <Btn
              icon={Play}
              tone="main"
              disabled={!ready || (method === 'native' && !!blocked(p))}
              onClick={() => save(true)}
            >
              {p.demo
                ? '发起演示'
                : method === 'native'
                  ? '启动 ' + workerLabel(assignment)
                  : method === 'auto'
                    ? '确认委托'
                    : '发起任务'}
            </Btn>
          </>
        ) : (
          <Btn onClick={back}>返回</Btn>
        )
      }
    >
      <Readonly />
      {live && changedVersion && (
        <div className="hint">对应的草稿已经变更或移除，当前内容将保存成独立副本。</div>
      )}
      {live &&
        !buffer &&
        !id &&
        !data?.text &&
        savedState.current === signature &&
        edits(p.id).length > 0 && (
          <div className="hint">
            草稿区里还有本次未保存的内容。
            <Btn tone="flat" small onClick={() => navigate('drafts')}>
              查看临时编辑
            </Btn>
          </div>
        )}
      <fieldset disabled={!live} className="stack">
        <div className={p.demo ? '' : 'grid2'}>
          {' '}
          <Input title="任务名称">
            <input
              autoFocus
              value={d.title}
              maxLength={120}
              onChange={(e) => patch({ title: e.target.value })}
              placeholder="例如，给账单增加导出功能"
            />
          </Input>
          {!p.demo && (
            <Input title="执行方式">
              <Options
                options={[
                  ['auto', '委托小枢 · 创建执行与验收 Agent'],
                  ...(localHost() ? [['native', '原生 Agent · 由星枢统一选模']] : []),
                  ['external', '外部接入 · 在原生窗口中接手'],
                  ['personal', '个人线程 · 由我自己完成'],
                ]}
                value={method}
                onChange={M}
              />
            </Input>
          )}
        </div>{' '}
        {!p.demo ? (
          <>
            {method === 'native' && localHost() ? (
              <ClientPanel choice={assignment} set={assign} />
            ) : method === 'personal' ? (
              <Input title="我的步骤" hint="每行一个节点，由你逐项开始和报备。最后一步完成后归档为人工成果。">
                <textarea
                  value={personal}
                  onChange={(e) => Y(e.target.value)}
                  placeholder="核对需求&#10;检查外观&#10;提供意见"
                />
              </Input>
            ) : method === 'auto' ? (
              <div className="hint">
                将按项目设置调用模型，可能产生费用。候选文件由你预览后写入。
                <Btn
                  small
                  icon={Settings2}
                  tone="flat"
                  onClick={() => popup('settings', undefined, { tab: 'models' })}
                >
                  模型设置
                </Btn>
              </div>
            ) : (
              <small>发起后会等待原生窗口的 Agent 接手。</small>
            )}
          </>
        ) : (
          <div className="hint">演示项目只推进示例流程，不会调用模型或写入现有目录。</div>
        )}
        <Input title="想要达成什么？">
          <textarea
            rows={4}
            value={d.goal}
            maxLength={11000}
            placeholder="写下预期成果、已知条件和需要协作的地方……"
            onChange={(e) => patch({ goal: e.target.value, units: [] })}
          />
        </Input>
        <Input title="不可省略的约束" hint="一行一条。发起后，小枢会把它们加入项目记忆。">
          <textarea
            rows={2}
            value={limits}
            onChange={(e) => L(e.target.value)}
            placeholder="例如，保留原始账单，导出时不能改动它。"
          />
        </Input>
        {method !== 'personal' && (
          <>
            {' '}
            {live && (
              <div className="spread">
                <small>{hasModel ? '由助手分析所需的专项分工' : '本地规则整理 · 不调用模型'}</small>
                <Btn
                  tone="dim"
                  icon={Sparkles}
                  onClick={() =>
                    d.standards.some((s) => s.text)
                      ? confirmStep(
                          '重新整理工作范围？',
                          '将根据当前目标更新分工和验收标准，保留不可省略的约束。',
                          '重新整理',
                          plan,
                        )
                      : plan()
                  }
                  disabled={!ready}
                >
                  让{shu}整理
                </Btn>
              </div>
            )}
            <div className="stack standards">
              <div className="spread">
                <h3>验收标准</h3>
                <Btn
                  small
                  icon={Plus}
                  tone="flat"
                  disabled={d.standards.length >= 60}
                  onClick={() => patch({ standards: [...d.standards, { id: '', text: '', manual: false }] })}
                >
                  添加标准
                </Btn>
              </div>
              {d.standards.length ? (
                d.standards.map((s, i) => (
                  <div key={i} className="line">
                    <input
                      placeholder="写下可验证的结果"
                      aria-label={'标准 ' + (i + 1)}
                      maxLength={700}
                      value={s.text}
                      onChange={(e) => update(i, { text: e.target.value })}
                    />
                    <Check value={s.manual} onChange={(manual) => update(i, { manual })}>
                      人工
                    </Check>
                    <Btn
                      icon={X}
                      small
                      tone="flat"
                      title="移除此条"
                      onClick={() => patch({ standards: d.standards.filter((_, k) => k !== i) })}
                    />
                  </div>
                ))
              ) : (
                <small>可先保存想法，发起前需要至少一条验收标准。</small>
              )}
            </div>
            {d.units.length > 0 && method !== 'personal' && (
              <div className="card">
                <div className="spread">
                  <h3>工作范围 · {d.units.length} 项</h3>
                  <Btn small tone="flat" onClick={() => More(!more)}>
                    {more ? '收起' : '查看分工'}
                  </Btn>
                </div>
                <small>成员数量由{shu}根据范围确定。每位执行者自行制定节点。</small>
                {more &&
                  d.units.map((w, i) => (
                    <div className="unit" key={i}>
                      <div className="line">
                        <input
                          value={w.title}
                          aria-label="范围名称"
                          onChange={(e) => unit(i, { title: e.target.value })}
                        />
                        <Status color="teal">{abilities[w.skill]}</Status>
                      </div>
                      <textarea
                        aria-label="工作范围"
                        rows={2}
                        value={w.scope}
                        onChange={(e) => unit(i, { scope: e.target.value })}
                      />
                      {w.criteria?.length ? <Blocks list={w.criteria} /> : null}
                    </div>
                  ))}
              </div>
            )}
            <Switch
              title="标记为重要任务"
              checked={d.important}
              onChange={(important) => patch({ important })}
              hint={
                p.prefs.review === 'important'
                  ? '重要任务或含人工标准的任务，在技术验收后交给你确认。'
                  : p.prefs.review === 'human'
                    ? '项目要求每次交付前由你确认。'
                    : '技术通过即交付。单独勾选了「人工」的标准仍会交给你确认。'
              }
            />
          </>
        )}{' '}
      </fieldset>
    </Panel>
  )
}

function TaskRow({ g }: { g: Group }) {
  const p = useP(),
    ts = p.threads.filter((t) => t.group === g.id),
    done = ts.filter((t) => ['done', 'sleeping'].includes(t.stage)).length
  return (
    <Row
      icon={g.stage === 'done' ? PackageCheck : Route}
      title={g.title}
      color={g.stage === 'done' ? 'var(--c)' : undefined}
      sub={
        shortTime(g.end || g.created) +
        ' · ' +
        origins[g.method] +
        ' · ' +
        done +
        '/' +
        ts.length +
        ' 条线程已验收'
      }
      onClick={() => popup('group', g.id)}
    >
      {g.important && <Star size={14} className="gold" />}
      <StageLabel value={g.stage} />
    </Row>
  )
}
export function Tasks({ delivery = false }: { delivery?: boolean }) {
  const p = useP(),
    live = useLive()
  const [q, Q] = useState(''),
    [k, K] = useState('all')
  const list = p.groups.filter((g) => contains(q, g.title, g.goal)).reverse()
  const pending = list.filter((g) => g.stage === 'human' || g.stage === 'blocked' || awaitingReviewer(p, g)),
    running = list.filter((g) => !pending.includes(g) && g.stage !== 'done'),
    over = list.filter((g) => g.stage === 'done')
  const sections = [
    { id: 'pending', name: '等待你的决定', items: pending },
    { id: 'done', name: '已交付', items: over },
    { id: 'running', name: '进行中', items: running },
  ]
  if (!delivery) sections.reverse()
  const shown = sections.filter((s) => s.items.length && (k === 'all' || s.id === k))
  return (
    <Panel
      title={delivery ? '交付中心' : '项目任务'}
      sub={delivery ? '保留每轮验收证据、返工记录与交付成果。' : p.name + ' · ' + p.groups.length + ' 项'}
      icon={delivery ? FileBox : ListChecks}
      actions={
        live && (
          <Btn tone="dim" small icon={Plus} onClick={() => popup('draft')}>
            新任务
          </Btn>
        )
      }
    >
      <div className="stack">
        <Tabs
          value={k}
          onChange={K}
          options={[
            ['all', '全部'],
            ['pending', '待决定 ' + pending.length],
            ['running', '进行中 ' + running.length],
            ['done', '已交付 ' + over.length],
          ]}
        />
        {p.groups.length > 5 && <Filter q={q} set={Q} placeholder="按任务目标搜索" />}
      </div>
      {shown.map(({ id, name, items }) => (
        <Section key={id} title={name}>
          {items.map((g) => (
            <TaskRow key={g.id} g={g} />
          ))}
        </Section>
      ))}
      {!shown.length && (
        <Empty
          icon={delivery ? FileBox : Route}
          title={p.groups.length ? '这里暂无任务' : '从一份草稿开始'}
          desc={p.groups.length ? '换个条件查看其他任务。' : '发起后可以在这里跟踪任务和验收结果。'}
        >
          <Btn onClick={() => popup('drafts')}>查看草稿</Btn>
        </Empty>
      )}
    </Panel>
  )
}
export function ThreadRow({ t }: { t: Thread }) {
  const p = useP(),
    a = p.agents.find((a) => a.id === t.actor)
  return (
    <Row
      title={t.title}
      art={
        a ? (
          <Avatar member={a} size={36} />
        ) : (
          <span className="row-icon">
            <Bot size={18} />
          </span>
        )
      }
      sub={(a?.name || '待接手') + ' · ' + (current(t)?.name || stageNames[t.stage])}
      onClick={() => {
        focus(t.id)
        popup('thread', t.id)
      }}
    >
      <small className="mono">{progress(t)}%</small>
      <StageLabel value={t.stage} />
    </Row>
  )
}
export function AuditRow({ a }: { a: Audit }) {
  const p = useP()
  return (
    <Row
      icon={a.outcome === 'pass' ? CircleCheck : a.outcome === 'fail' ? CircleX : MessageCircleQuestion}
      title={(nameOf(p, a.thread) || reviews[a.level]) + ' · 第 ' + a.round + ' 轮'}
      sub={label(a.by) + ' · 成果 #' + a.output + ' · ' + shortTime(a.at)}
      onClick={() => popup('audit', a.id)}
    >
      <Status color={auditColor(a.outcome)}>{outcomes[a.outcome]}</Status>
    </Row>
  )
}
function AuditContent({ list }: { list: Audit[] }) {
  return list.length ? (
    <>
      {list
        .slice()
        .reverse()
        .map((a) => (
          <AuditRow key={a.id} a={a} />
        ))}
    </>
  ) : (
    <Empty
      icon={ShieldCheck}
      title="正在等待提交"
      desc="每条线程由独立的验收成员检查，多条线程全部通过后，再进行整体验收。"
    />
  )
}
export function AuditView({ id }: Popup) {
  const p = useP(),
    a = p.audits.find((a) => a.id === id)
  if (!a) return <Missing />
  return (
    <Panel
      title={reviews[a.level] + ' · ' + outcomes[a.outcome]}
      icon={ShieldCheck}
      sub={
        (nameOf(p, a.thread) || p.groups.find((g) => g.id === a.group)?.title) +
        ' · 第 ' +
        a.round +
        ' 轮 · ' +
        shortTime(a.at)
      }
      footer={
        <>
          <Btn
            icon={History}
            tone="flat"
            onClick={() => popup('logs', undefined, { group: a.group, type: 'review' })}
          >
            验收历史
          </Btn>
          <span className="grow" />
          <Btn onClick={() => popup('group', a.group)}>查看任务</Btn>
        </>
      }
    >
      <Row
        title={label(a.by)}
        art={<Avatar member={p.agents.find((b) => b.id === a.by)} size={43} />}
        sub={'独立验收者 · 成果版本 #' + a.output}
        onClick={() => popup('member', a.by)}
      >
        <Status color={auditColor(a.outcome)}>{outcomes[a.outcome]}</Status>
      </Row>
      <Section title="验收依据">
        {a.checks?.length ? (
          a.checks.map((v, i) => (
            <Row key={i} title={v.label} sub={v.detail}>
              <Status color={auditColor(v.state)}>{outcomes[v.state]}</Status>
            </Row>
          ))
        ) : (
          <Blocks list={a.standards} />
        )}
      </Section>
      <Section title="证据">
        <div className="card readable">{a.evidence}</div>
      </Section>
      {!!a.findings.length && (
        <Section title="发现与建议">
          {a.findings.map((f, i) => (
            <Row key={i} title={f.text} sub={[nameOf(p, f.thread), f.evidence].filter(Boolean).join(' · ')}>
              <Status color={['defect', 'missing'].includes(f.kind) ? 'red' : 'sky'}>{kinds[f.kind]}</Status>
            </Row>
          ))}
        </Section>
      )}
    </Panel>
  )
}
export function Decision({ g }: { g: Group }) {
  const u = useUI()
  const p = useP(),
    [note, N] = useState(''),
    [id, I] = useState(''),
    [rework, R] = useState(false)
  const threads = p.threads.filter((t) => t.group === g.id && t.actor)
  const ready = g.stage === 'human'
  const decide = async (action: string) => {
    await human(
      'decision',
      { group: g.id, action, thread: id || threads[0]?.id, note: note.trim(), version: g.version },
      action === 'approve' ? '已确认交付' : action === 'retry' ? '已重新提交验收' : '已交回原执行者',
    )
    if (stillHere(u)) navigate('group', g.id)
  }
  return (
    <div className="card decide stack">
      <h3>{rework ? '要求返工' : ready ? '技术验收通过，请确认成果' : '需要补充验收条件'}</h3>
      {ready && !rework && g.standards.some((s) => s.manual) && (
        <Section title="请你亲自核对">
          <Blocks list={g.standards.filter((s) => s.manual).map((s) => s.text)} />
        </Section>
      )}
      {!rework && (
        <small>
          {ready
            ? '人工标准和主观偏好由你最终判断。确认不会自动写入你的项目目录。'
            : '查看验收证据后，补齐环境再试，或向原执行者说明需要修改的内容。'}
        </small>
      )}
      {rework && (
        <Input title="返工范围">
          <Options options={threads.map((t) => [t.id, t.title])} value={id || threads[0]?.id} onChange={I} />
        </Input>
      )}
      <textarea
        aria-label="决定说明"
        value={note}
        placeholder={
          rework
            ? '具体问题、证据和期待的结果……'
            : ready
              ? '补充说明（可选）'
              : '补充实测步骤、环境和结果，随当前成果版本交给验收者……'
        }
        maxLength={7800}
        onChange={(e) => N(e.target.value)}
      />
      <div className="right">
        {rework ? (
          <>
            <Btn tone="flat" onClick={() => R(false)}>
              取消
            </Btn>
            <Btn
              tone="gold"
              icon={Undo2}
              disabled={!note.trim() || !threads.length}
              onClick={() => decide('rework')}
            >
              交回原执行者
            </Btn>
          </>
        ) : (
          <>
            {threads.length > 0 && (
              <Btn tone="flat" onClick={() => R(true)}>
                要求返工
              </Btn>
            )}
            {ready ? (
              <Btn tone="main" icon={CheckCheck} onClick={() => decide('approve')}>
                确认交付
              </Btn>
            ) : (
              <Btn tone="dim" icon={RefreshCw} onClick={() => decide('retry')}>
                重新验收
              </Btn>
            )}
          </>
        )}
      </div>
    </div>
  )
}
function Proposals({ items, group }: { items: Proposal[]; group: Group }) {
  const p = useP(),
    live = useLive()
  if (!items.length) return null
  return (
    <Section
      title={'候选文件 · ' + items.length}
      action={
        live &&
        localHost() &&
        group.stage === 'done' &&
        !p.demo && (
          <Btn small icon={GitCompare} onClick={() => popup('preview', undefined, { group: group.id })}>
            预览合入
          </Btn>
        )
      }
    >
      {items.map((w) => (
        <Row
          key={w.id}
          icon={FileCheck2}
          title={w.file}
          sub={'#' + w.seq + ' · ' + nameOf(p, w.thread)}
          onClick={() => popup('proposal', w.id)}
        >
          <Status color={w.applied ? 'teal' : 'sky'}>{w.applied ? '已合入' : '候选'}</Status>
        </Row>
      ))}
    </Section>
  )
}
function PausedClients({ id, value }: { id: string; value: Assignment }) {
  const p = useP()
  const [choice, set] = useState(value.gateway ? value : defaultAssignment)
  return (
    <details className="paused-clients">
      <summary>调整客户端与模型</summary>
      <ClientPanel choice={choice} set={set} />
      <div className="spread">
        <small>保留已完成节点。保存后，回到项目顶栏继续执行。</small>
        <Btn
          small
          tone="main"
          disabled={!!blocked(p)}
          onClick={() =>
            act(
              'native.update',
              { group: id, assignment: { ...choice, files: choice.files && p.prefs.fileContext } },
              '已更新原生任务设置',
            )
          }
        >
          保存调整
        </Btn>
      </div>
    </details>
  )
}
export function GroupView({ id, data }: Popup) {
  const p = useP(),
    u = useUI(),
    live = useLive(),
    g = p.groups.find((g) => g.id === id)
  const [tab, T] = useState(data?.tab || 'task')
  const { value: items = [], err } = useRequest<Proposal[]>('proposals', { group: id }, [p.cursor], !!g)
  if (!g) return <Missing what="任务" />
  const ts = p.threads.filter((t) => t.group === g.id),
    audits = p.audits.filter((a) => a.group === g.id)
  const rooms = p.rooms.filter((r) => r.threads.some((i) => g.threads.includes(i)))
  const outstanding = g.stage === 'blocked' || g.stage === 'human',
    done = g.stage === 'done'
  const needsWorker =
    g.method === 'external' && ts.some((t) => !t.managed && (t.stage === 'ready' || t.stage === 'handoff'))
  const needsReview = awaitingReviewer(p, g)
  const busy = u.snap.busy[p.id + ':' + g.id]
  return (
    <Panel
      title={g.title}
      sub={origins[g.method] + ' · ' + shortTime(g.created) + ' · V' + g.version}
      icon={done ? PackageCheck : ListChecks}
      actions={<StageLabel value={g.stage} />}
      className="task-panel"
      footer={
        <>
          <Btn icon={History} tone="flat" onClick={() => popup('logs', undefined, { group: g.id })}>
            活动记录
          </Btn>
          <span className="grow" />
          {done && !u.seq && localHost() && (
            <Btn icon={Download} onClick={() => call('export', { group: g.id })}>
              导出报告
            </Btn>
          )}
          {live && localHost() && (needsWorker || needsReview) ? (
            <Btn
              icon={Terminal}
              tone="main"
              onClick={() =>
                popup('bridge', undefined, {
                  role: needsWorker ? 'worker' : 'review',
                  claim: needsWorker ? ts.find((t) => t.stage === 'ready' && !t.managed)?.id : undefined,
                })
              }
            >
              {needsWorker ? '接入执行者' : '接入验收者'}
            </Btn>
          ) : done && items.length && localHost() && !p.demo && live ? (
            <Btn tone="main" icon={GitCompare} onClick={() => popup('preview', undefined, { group: g.id })}>
              预览合入
            </Btn>
          ) : (
            <Btn
              icon={Route}
              tone="dim"
              onClick={() => {
                focus(ts[0]?.id)
                view('threads')
              }}
            >
              查看线程
            </Btn>
          )}
        </>
      }
    >
      <div className="stack">
        <Tabs
          options={[
            ['task', '任务'],
            ['review', '验收 ' + audits.length],
            ['result', '成果' + (items.length ? ' ' + items.length : '')],
            ['linked', '协作 ' + rooms.length],
          ]}
          value={tab}
          onChange={T}
        />
        <Readonly />
        {busy && <div className="hint">{busy}</div>}
        {tab === 'task' && (
          <>
            <p className="readable">{g.goal}</p>
            {g.native && <AssignmentView value={g.native} />}
            {live && localHost() && g.native && p.paused && !done && !busy && (
              <PausedClients key={g.id} id={g.id} value={g.native} />
            )}
            {outstanding && audits.length > 0 && (
              <div className="card">
                <small>最近一次验收</small>
                <AuditRow a={audits.at(-1)!} />
                <p className="readable">{audits.at(-1)!.evidence}</p>
              </div>
            )}
            {outstanding && live && <Decision g={g} />}
            {done && (
              <div className="hint success">
                已交付于 {shortTime(g.end!)}，
                {g.method === 'personal' ? '由本人完成并记录。' : '原执行者和验收者已归档。'}
                {items.length > 0 ? '成果保存在候选版本中。' : ''}
              </div>
            )}
            {needsWorker && (
              <div className="hint">
                正在等待外部 Agent。用「接入执行者」生成该项目的配置，每个执行者只接手一条线程。
              </div>
            )}
            {needsReview && (
              <div className="hint">
                成果已提交。你可以接入独立验收者，也可以委托{u.snap.config.assistant}安排。
                {live && localHost() && (
                  <div className="cluster">
                    <Btn
                      small
                      tone="dim"
                      icon={ShieldCheck}
                      onClick={() =>
                        confirmStep(
                          '为这个任务安排独立验收？',
                          '原生执行者继续负责返工。' +
                            u.snap.config.assistant +
                            ' 会为本任务尚未分配的验收和后续复验调用项目允许的模型，可能产生费用。',
                          '委托验收',
                          () => act('review.arrange', { group: g.id }, '已委托验收'),
                        )
                      }
                    >
                      请{u.snap.config.assistant}安排验收
                    </Btn>
                    {needsWorker && (
                      <Btn
                        small
                        icon={Terminal}
                        onClick={() => popup('bridge', undefined, { role: 'review' })}
                      >
                        接入验收者
                      </Btn>
                    )}
                    <Btn
                      small
                      tone="flat"
                      icon={Settings2}
                      onClick={() => popup('settings', undefined, { tab: 'models' })}
                    >
                      模型设置
                    </Btn>
                  </div>
                )}
              </div>
            )}
            {g.managedReview && !done && (
              <div className="hint">
                已委托{u.snap.config.assistant}安排独立验收。需要返工时，会将原因交回原生执行者。
              </div>
            )}
            <div>
              <h3>任务线程 · {ts.length}</h3>
              {ts.map((t) => (
                <ThreadRow key={t.id} t={t} />
              ))}
            </div>
            <div>
              <h3>验收标准</h3>
              <Blocks list={g.standards.map((s) => (s.manual ? '人工 · ' : '') + s.text)} />
            </div>
            {!!g.constraints.length && (
              <div>
                <h3 className="gold">不可省略的约束</h3>
                <Blocks list={g.constraints} />
              </div>
            )}
          </>
        )}
        {tab === 'review' && (
          <>
            <div>
              <AuditContent list={audits} />
            </div>
            {!!g.feedback?.length && (
              <Section title="人工核对记录">
                {g.feedback
                  .slice()
                  .reverse()
                  .map((x, i) => (
                    <div className="card" key={i}>
                      <small>
                        V{x.version} · {shortTime(x.at)} ·{' '}
                        {{ approve: '确认交付', retry: '复验说明', rework: '要求返工' }[x.action]}
                      </small>
                      <p className="readable">{x.text}</p>
                    </div>
                  ))}
              </Section>
            )}
            {outstanding && live && <Decision g={g} />}
          </>
        )}
        {tab === 'result' && (
          <>
            {!!g.summary && <p className="readable">{g.summary}</p>}
            {err && <Wait err={err} />}
            <Proposals items={items} group={g} />
            {ts
              .filter((t) => t.result)
              .map((t) => (
                <div key={t.id} className="card">
                  <div className="spread">
                    <h3>{t.title}</h3>
                    <Clip text={t.result!} />
                  </div>
                  <p className="readable">{t.result}</p>
                </div>
              ))}
            {!items.length && !ts.some((t) => t.result) && (
              <Empty title="还没有提交成果" icon={FileBox} desc="执行成员提交后可以在这里查看。" />
            )}
          </>
        )}
        {tab === 'linked' && (
          <div>
            {rooms.map((r) => (
              <Row
                key={r.id}
                icon={MessagesSquare}
                title={r.title}
                sub={r.conclusion || r.proposal || '讨论中'}
                onClick={() => popup('room', r.id)}
              />
            ))}
            {!rooms.length && <Empty icon={MessagesSquare} title="没有关联会议" />}
          </div>
        )}
      </div>
    </Panel>
  )
}

function Personal({ t, n }: { t: Thread; n: Step }) {
  const [text, T] = useState('')
  const report = async (start = false) => {
    const stage = await act('personal.report', { thread: t.id, step: n.id, text, start })
    T('')
    toast(start ? '已开始当前步骤' : stage === 'done' ? '个人成果已归档' : '已记录当前步骤')
  }
  return (
    <div className="card stack">
      <h3>我的进度 · {n.name}</h3>
      {n.state === 'active' ? (
        <>
          <textarea
            aria-label="我的报备"
            rows={3}
            value={text}
            onChange={(e) => T(e.target.value)}
            placeholder="结果和下一步需要的信息……"
          />
          <Btn tone="main" disabled={!text.trim()} onClick={() => report()}>
            完成并报备
          </Btn>
        </>
      ) : (
        <Btn tone="main" icon={Play} onClick={() => report(true)}>
          开始这一步
        </Btn>
      )}
    </div>
  )
}
function Steps({ t }: { t: Thread }) {
  if (!t.nodes.length)
    return <Empty title="正在等待计划" desc="执行者接手后会报备一条有序计划。" icon={Route} />
  return (
    <div className="steplist">
      {t.nodes.map((n, i) => (
        <button
          className={'step-row ' + n.state}
          key={n.id}
          onClick={() => popup('node', n.id, { thread: t.id })}
        >
          <i>{n.state === 'done' ? <TickIcon size={13} /> : i + 1}</i>
          <div className="grow">
            <b>{n.name}</b>
            <small>{n.desc || n.result || nodeLabels[n.state]}</small>
          </div>
          <Status
            color={
              ['active', 'done'].includes(n.state)
                ? 'teal'
                : n.state === 'discussion'
                  ? 'violet'
                  : ['wait', 'failed'].includes(n.state)
                    ? 'gold'
                    : ''
            }
          >
            {nodeLabels[n.state]}
          </Status>
          <ChevronRight size={16} />
        </button>
      ))}
    </div>
  )
}
export function ThreadView({ id }: Popup) {
  const p = useP(),
    u = useUI(),
    live = useLive(),
    [tab, T] = useState('steps')
  const t = p.threads.find((t) => t.id === id)
  const logs = useRequest<LogEntry[]>('history', { thread: id, before: u.seq, limit: 40 }, [p.cursor])
  if (!t) return <Missing what="线程" />
  const a = p.agents.find((a) => a.id === t.actor),
    n = current(t)
  const rooms = p.rooms.filter((r) => r.threads.includes(t.id)),
    g = p.groups.find((g) => g.id === t.group)!
  const audits = p.audits.filter((v) => v.thread === id)
  const canHandoff = live && a && !a.internal && ['running', 'rework', 'blocked'].includes(t.stage)
  return (
    <Panel
      title={t.title}
      sub={abilities[t.skill] + ' · 计划 V' + t.revision + ' · ' + shortTime(t.updated)}
      icon={Route}
      actions={<StageLabel value={t.stage} />}
      footer={
        <>
          <Btn icon={ListChecks} tone="flat" onClick={() => popup('group', t.group)}>
            所属任务
          </Btn>
          <span className="grow" />
          {live && localHost() && !t.managed && ['ready', 'handoff'].includes(t.stage) && !p.demo && (
            <Btn
              icon={Terminal}
              onClick={() => popup('bridge', undefined, { claim: t.stage === 'ready' ? t.id : undefined })}
            >
              接入成员
            </Btn>
          )}
          {live && (
            <Btn
              tone="dim"
              icon={Sparkles}
              onClick={() => {
                focus(t.id)
                ask('「' + t.title + '」进展怎么样，有什么需要注意的？')
              }}
            >
              问{u.snap.config.assistant}
            </Btn>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="card thread-summary">
          {a ? (
            <div className="spread">
              <button className="mini-user" onClick={() => popup('member', a.id)}>
                <Avatar member={a} />
                {a.name}
                <ChevronRight size={14} />
              </button>
              <small className="mono">{progress(t)}%</small>
            </div>
          ) : (
            <h3>{t.stage === 'handoff' ? '等待核实并接任' : '待接手'}</h3>
          )}
          <div className="meter">
            <i style={{ width: progress(t) + '%', background: hue(p, t.actor) }} />
          </div>
          <p className="readable">{t.scope}</p>
          {n && <div className="fine highlight">当前 · {n.name}</div>}
          <div className="fine muted">{t.digest || '尚未收到节点报备'}</div>
          {t.reason && <div className="hint gold">{t.reason}</div>}
          {t.waitingRequest && (
            <Btn icon={MessageCircleQuestion} tone="gold" onClick={() => popup('help', t.waitingRequest)}>
              查看待答复的申请
            </Btn>
          )}
          {t.waitFor && (
            <Btn icon={Route} onClick={() => popup('thread', t.waitFor)}>
              等待专项协助 · {nameOf(p, t.waitFor)}
            </Btn>
          )}
          {t.parentThread && (
            <Btn icon={Route} onClick={() => popup('thread', t.parentThread)}>
              正在协助 · {nameOf(p, t.parentThread)}
            </Btn>
          )}
          {live &&
            localHost() &&
            !t.managed &&
            !p.demo &&
            ['ready', 'handoff'].includes(t.stage) &&
            g.method === 'external' && (
              <Btn
                icon={Sparkles}
                tone="dim"
                onClick={() =>
                  confirmStep(
                    '让' + u.snap.config.assistant + '安排执行者？',
                    '将沿用当前目标、工作范围和计划记录。新执行者会读取交接事项并核实可见的项目环境，使用你已配置的模型，可能产生费用。',
                    '委托接续',
                    async () => {
                      await act(
                        'adopt',
                        { thread: id },
                        p.paused ? '已记录委托，继续执行后开始' : '已交给小枢安排',
                      )
                    },
                  )
                }
              >
                委托{u.snap.config.assistant}接续
              </Btn>
            )}
        </div>
        <Tabs
          value={tab}
          onChange={T}
          options={[
            ['steps', '计划节点'],
            ['events', '报备'],
            ['review', '验收 ' + audits.length],
            ['handoffs', '交接 ' + t.handoffs.length],
            ['rooms', '会议 ' + rooms.length],
          ]}
        />
        {tab === 'steps' && (
          <>
            {live && n && g.method === 'personal' && <Personal t={t} n={n} key={n.id} />}
            <Steps t={t} />
            {!!t.result && (
              <div className="card">
                <div className="spread">
                  <h3>成果</h3>
                  <Clip text={t.result} />
                </div>
                <p className="readable">{t.result}</p>
              </div>
            )}
            <div>
              <h3>验收依据</h3>
              <Blocks list={t.criteria?.length ? t.criteria : g.standards.map((x) => x.text)} />
            </div>
          </>
        )}
        {tab === 'events' && (
          <>
            {logs.value ? <Logs list={logs.value} /> : <Wait err={logs.err} />}
            <Btn tone="flat" icon={History} onClick={() => popup('logs', undefined, { thread: t.id })}>
              全部记录
            </Btn>
          </>
        )}
        {tab === 'review' && (
          <div>
            <AuditContent list={audits} />
          </div>
        )}
        {tab === 'handoffs' && (
          <>
            {t.handoffs
              .slice()
              .reverse()
              .map((h) => (
                <div key={h.id} className="card">
                  <h3>
                    {label(h.from)} → {h.to ? label(h.to) : '等待接手'}
                  </h3>
                  <small>
                    {shortTime(h.at)}
                    {h.urgent ? ' · 人类补充' : ''}
                  </small>
                  <p className="readable">{h.note}</p>
                </div>
              ))}
            {!t.handoffs.length && (
              <Empty
                title="暂无交接"
                icon={Users}
                desc="离开前由原执行者提交交接事项。接任者保留原任务线程，阅读记录并核对工作环境。"
              />
            )}
            {canHandoff && (
              <Btn tone="gold" onClick={() => popup('handoff', id)}>
                执行者意外离线，补充交接事项
              </Btn>
            )}
          </>
        )}
        {tab === 'rooms' && (
          <div>
            {rooms.map((r) => (
              <Row
                key={r.id}
                icon={MessagesSquare}
                title={r.title}
                onClick={() => popup('room', r.id)}
                sub={r.conclusion || r.proposal || '讨论中'}
              />
            ))}
            {!rooms.length && <Empty icon={MessagesSquare} title="没有关联会议" />}
          </div>
        )}
      </div>
    </Panel>
  )
}
export function Handoff({ id }: Popup) {
  const u = useUI()
  const p = useP(),
    t = p.threads.find((t) => t.id === id),
    [ok, O] = useState(false),
    [note, N] = useState(t?.digest || '')
  if (!t?.actor) return <Missing />
  return (
    <Panel
      icon={Users}
      title="补充交接"
      sub={label(t.actor) + ' · ' + t.title}
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            取消
          </Btn>
          <Btn
            tone="gold"
            disabled={!ok || !note.trim()}
            onClick={async () => {
              await human(
                'handoff',
                { thread: id, confirm: true, note, expected: t.actor },
                '原成员已归档，接任者须核实环境',
              )
              if (stillHere(u)) back()
            }}
          >
            提交交接
          </Btn>
        </>
      }
    >
      <div className="stack">
        <div className="hint">
          仅在原成员意外退出时使用。交接不会终止外部进程，原成员的操作权限会在此工作区终止。
        </div>
        <Input title="已完成的内容、未完成的步骤和风险">
          <textarea rows={6} maxLength={15000} value={note} onChange={(e) => N(e.target.value)} />
        </Input>
        <Check value={ok} onChange={O}>
          确认旧执行进程已停止，允许新成员接任
        </Check>
      </div>
    </Panel>
  )
}
export function NodeView({ id, data }: Popup) {
  const p = useP(),
    u = useUI(),
    live = useLive()
  const t = p.threads.find((t) => t.id === data?.thread || t.nodes.some((n) => n.id === id)),
    n = t?.nodes.find((n) => n.id === id)
  const { value: list, err } = useRequest<LogEntry[]>('history', { step: id, before: u.seq, limit: 80 }, [
    p.cursor,
  ])
  const related = useRequest<{ file: string; seq: number; actor: string }[]>('node.files', { step: id }, [
    p.cursor,
  ])
  if (!t || !n) return <Missing what="节点" />
  const versioned = list?.some((l) => l.type === 'file') || !!related.value?.length
  return (
    <Panel
      title={n.name}
      sub={
        t.title +
        ' · 节点 ' +
        (t.nodes.indexOf(n) + 1) +
        ' / ' +
        t.nodes.length +
        ' · ' +
        label(n.by || t.actor)
      }
      icon={Milestone}
      actions={<Status color="teal">{nodeLabels[n.state]}</Status>}
      footer={
        <>
          {versioned && live && localHost() && !p.demo && (
            <Btn icon={Undo2} tone="flat" onClick={() => popup('preview', undefined, { step: id })}>
              预览撤销
            </Btn>
          )}
          <span className="grow" />
          <Btn icon={Route} onClick={() => popup('thread', t.id)}>
            任务线程
          </Btn>
          {live && (
            <Btn
              icon={Sparkles}
              tone="dim"
              onClick={() => {
                focus(t.id)
                ask('「' + t.title + '」的「' + n.name + '」节点做了什么？')
              }}
            >
              询问{u.snap.config.assistant}
            </Btn>
          )}
        </>
      }
    >
      <div className="stack">
        <p className="readable">{n.desc || n.name}</p>
        <div className="grid2">
          {n.started && <small>开始于 {shortTime(n.started)}</small>}
          {n.finished && <small>结束于 {shortTime(n.finished)}</small>}
        </div>
        {n.criteria && <div className="hint">完成条件 · {n.criteria}</div>}
        {n.result && (
          <div className="card">
            <div className="spread">
              <h3>节点报备</h3>
              <Clip text={n.result} />
            </div>
            <p className="readable">{n.result}</p>
          </div>
        )}
      </div>
      {!!related.value?.length && (
        <Section title="已核对内容的文件报备">
          {related.value.map((x) => (
            <Row
              key={x.seq + x.file}
              title={x.file}
              icon={FileCheck2}
              sub={'#' + x.seq + ' · ' + label(x.actor) + ' 报备，内容摘要一致'}
              onClick={() => popup('event', String(x.seq))}
            />
          ))}
        </Section>
      )}
      <Section
        title="操作记录"
        action={
          <Btn small icon={History} tone="flat" onClick={() => popup('logs', undefined, { step: id })}>
            全部
          </Btn>
        }
      >
        {list ? <Logs list={list} /> : <Wait err={err} />}
      </Section>
    </Panel>
  )
}
export function Inbox() {
  const p = useP(),
    g = p.groups.filter((g) => ['human', 'blocked'].includes(g.stage) || awaitingReviewer(p, g)),
    r = p.rooms.filter((r) => r.state === 'dispute'),
    q = p.requests.filter((q) => !q.respond)
  return (
    <Panel icon={InboxIcon} title="待处理" sub="有异议的方案、协助申请，以及等待确认的交付">
      {!g.length && !r.length && !q.length && <Empty icon={CircleCheck} title="当前没有待处理事项" />}
      {r.map((it) => (
        <Row
          key={it.id}
          title={it.title}
          icon={MessagesSquare}
          sub={it.proposal}
          onClick={() => popup('room', it.id)}
        >
          <Status color="gold">有异议</Status>
        </Row>
      ))}
      {q.map((x) => (
        <Row
          key={x.id}
          title={label(x.agent) + ' 发来协助申请'}
          sub={x.reason}
          icon={MessageCircleQuestion}
          onClick={() => popup('help', x.id)}
        />
      ))}
      {g.map((t) => (
        <TaskRow key={t.id} g={t} />
      ))}
    </Panel>
  )
}
export function HelpRequest({ id }: Popup) {
  const p = useP(),
    u = useUI(),
    live = useLive(),
    r = p.requests.find((x) => x.id === id)
  const [reason, R] = useState('')
  if (!r) return <Missing />
  const t = p.threads.find((t) => t.id === r.thread)!,
    g = p.groups.find((g) => g.id === t.group)!
  const allow = !p.demo && g.stage === 'running' && !u.snap.busy[p.id + ':' + r.id]
  return (
    <Panel
      icon={MessageCircleQuestion}
      title={label(r.agent) + ' 的协助申请'}
      sub={t.title + ' · ' + shortTime(r.at)}
      footer={
        <>
          <Btn onClick={() => popup('thread', r.thread)}>查看线程</Btn>
          <span className="grow" />
          {live && !r.respond && (
            <>
              <Btn
                disabled={!allow}
                tone="dim"
                onClick={async () => {
                  await act('help.answer', { id }, '已处理申请')
                  if (stillHere(u)) back()
                }}
                icon={Sparkles}
              >
                请{u.snap.config.assistant}分析
              </Btn>
              <Btn
                tone="main"
                disabled={!reason.trim()}
                onClick={async () => {
                  await act('help.answer', { id, decision: 'note', reason }, '已记录答复')
                  if (stillHere(u)) back()
                }}
              >
                由小枢转达
              </Btn>
            </>
          )}
        </>
      }
    >
      <div className="stack">
        <div>
          <Status color="sky">
            {
              {
                assist: '申请专项协助',
                transfer: '申请交接',
                clarify: '澄清需求',
                upgrade: '申请更高能力模型',
              }[r.kind]
            }
          </Status>
        </div>
        <p className="readable">{r.reason}</p>
        {r.respond ? (
          <div className="hint">{r.respond}</div>
        ) : (
          live && (
            <>
              <Input title="你的答复">
                <textarea rows={4} value={reason} onChange={(e) => R(e.target.value)} />
              </Input>
              <small>小枢可在原委托范围内分析并安排专项协助。原生工具的模型与交接仍由原生窗口处理。</small>
            </>
          )
        )}
      </div>
    </Panel>
  )
}
