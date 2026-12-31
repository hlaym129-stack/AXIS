import { useState, type ReactNode } from 'react'
import {
  BookOpen,
  BookCheck,
  Bot,
  CheckCheck,
  Contact,
  Edit3,
  History,
  Lock,
  MessagesSquare,
  MessageSquarePlus,
  Plus,
  Route,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Terminal,
  UserPlus,
  Users,
  UsersRound,
  Vote,
} from 'lucide-react'
import {
  agentStates,
  modelLabel,
  noteTypes,
  when,
  type Memory,
  type Room,
  type LogEntry,
  type Project,
} from '../shared/types'
import {
  useUI,
  get,
  stillHere,
  useP,
  useRequest,
  act,
  ask,
  popup,
  replace,
  back,
  label,
  put,
  shortTime,
  focus,
  Btn,
  Panel,
  Input,
  Options,
  Switch,
  Tabs,
  Status,
  Avatar,
  Row,
  Clip,
  Logs,
  Empty,
  type Popup,
} from './ui'
import {
  useLive,
  localHost,
  Readonly,
  Missing,
  Filter,
  Check,
  Wait,
  human,
  navigate,
  confirmStep,
  contains,
  References,
} from './common'
import { ThreadRow, AuditRow } from './tasks'

const roomLabels = { open: '讨论中', voting: '确认中', closed: '已结束', dispute: '有分歧' }
const roomColor = { open: 'violet', voting: 'sky', closed: '', dispute: 'gold' }
const memoryStates = { valid: '生效中', candidate: '待核实', obsolete: '有更新', resolved: '已结束' }
const roles = { worker: '执行成员', review: '独立验收', human: '人类', audit: '专项复核' }
const toggle = (array: string[], id: string) =>
  array.includes(id) ? array.filter((k) => k !== id) : [...array, id]
const eligible = (p: Project) =>
  p.agents.filter((a) => !['archived', 'offline'].includes(a.state) && a.role === 'worker')
function MemberBadge({ id, children, extra }: { id: string; children?: ReactNode; extra?: string }) {
  const p = useP(),
    a = p.agents.find((a) => a.id === id)
  return (
    <button className="member-token" onClick={() => popup('member', id)}>
      <Avatar size={23} member={a} />
      {label(id)}
      {extra && <small>{extra}</small>}
      {children}
    </button>
  )
}
function RoomRow({ r }: { r: Room }) {
  return (
    <Row
      title={r.title}
      icon={r.private ? Lock : MessagesSquare}
      sub={
        r.members.length +
        ' 名参与者 · ' +
        r.messages.length +
        ' 条消息 · ' +
        shortTime(r.messages.at(-1)?.at || r.at)
      }
      onClick={() => popup('room', r.id)}
    >
      <Status color={roomColor[r.state]}>{r.private ? '私聊' : roomLabels[r.state]}</Status>
    </Row>
  )
}
export function Rooms() {
  const p = useP(),
    live = useLive(),
    [q, Q] = useState(''),
    [tab, T] = useState('all')
  const list = p.rooms
    .slice()
    .sort(
      (a, b) =>
        Number(a.state === 'closed') - Number(b.state === 'closed') ||
        (b.messages.at(-1)?.at || b.at) - (a.messages.at(-1)?.at || a.at),
    )
    .filter(
      (r) =>
        (tab === 'private'
          ? r.private
          : !r.private &&
            (tab === 'all' || (tab === 'active' ? r.state !== 'closed' : r.state === 'closed'))) &&
        contains(q, r.title, r.proposal, r.conclusion, ...r.messages.map((m) => m.text)),
    )
  return (
    <Panel
      icon={MessagesSquare}
      title="会议室"
      sub="按议题记录讨论，成员可以在节点间隙加入。"
      actions={
        live && (
          <Btn icon={Plus} tone="main" small onClick={() => popup('newRoom')}>
            发起会议
          </Btn>
        )
      }
    >
      <div className="stack">
        <Tabs
          options={[
            ['all', '公共会议'],
            ['active', '进行中'],
            ['closed', '已结束'],
            ['private', '成员私聊'],
          ]}
          value={tab}
          onChange={T}
        />
        <Filter q={q} set={Q} placeholder="查找议题、发言和决议" />
        {tab === 'private' && (
          <div className="hint">私聊原文仅供参与者和人类查看，小枢不会据此整理公开纪要。</div>
        )}
        <div>
          {list.map((r) => (
            <RoomRow key={r.id} r={r} />
          ))}
          {!list.length && (
            <Empty
              icon={tab === 'private' ? Lock : MessagesSquare}
              title={q ? '未找到对应记录' : '这里还没有记录'}
              desc={tab === 'all' ? '成员发现协作机会后，可以主动发起会议。' : ''}
            />
          )}
        </div>
      </div>
    </Panel>
  )
}
export function NewRoom({ data }: Popup) {
  const p = useP(),
    u = useUI()
  const [title, T] = useState(data?.title || ''),
    [text, S] = useState(data?.text || ''),
    [agents, A] = useState<string[]>([]),
    [threads, L] = useState<string[]>([])
  const create = async () => {
    const links = [
      ...new Set([
        ...threads,
        ...p.threads.filter((t) => t.actor && agents.includes(t.actor)).map((t) => t.id),
      ]),
    ]
    const r = await human('room.create', { title, text, members: agents, threads: links })
    if (stillHere(u)) replace('room', r.room)
  }
  return (
    <Panel
      title="发起公共会议"
      icon={MessageSquarePlus}
      sub={'由' + u.snap.config.assistant + '转达，讨论不打断正在执行的节点。'}
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            取消
          </Btn>
          <Btn tone="main" icon={Send} disabled={!title.trim()} onClick={create}>
            发起会议
          </Btn>
        </>
      }
    >
      <div className="stack">
        <Input title="议题">
          <input
            autoFocus
            placeholder="需要一起确认什么？"
            value={title}
            maxLength={145}
            onChange={(e) => T(e.target.value)}
          />
        </Input>
        <Input title="背景与问题">
          <textarea
            value={text}
            maxLength={8000}
            onChange={(e) => S(e.target.value)}
            rows={4}
            placeholder="说明要协调的内容和期望结果……"
          />
        </Input>
        <h3>邀请成员</h3>
        <small>不指定参与者时，项目成员可以按需加入。已邀请成员需要明确加入、旁听或退出。</small>
        <div className="cluster">
          {eligible(p).map((a) => (
            <Btn
              key={a.id}
              tone={agents.includes(a.id) ? 'dim' : 'lite'}
              onClick={() => A(toggle(agents, a.id))}
            >
              <Avatar size={23} member={a} />
              {a.name}
            </Btn>
          ))}
        </div>
        {!!p.threads.length && (
          <>
            <h3>关联线程</h3>
            <div className="grid2">
              {p.threads
                .filter((t) => t.stage !== 'done')
                .map((t) => (
                  <Check
                    key={t.id}
                    value={threads.includes(t.id) || (!!t.actor && agents.includes(t.actor))}
                    disabled={!!t.actor && agents.includes(t.actor)}
                    onChange={() => L(toggle(threads, t.id))}
                  >
                    {t.title}
                  </Check>
                ))}
            </div>
          </>
        )}
      </div>
    </Panel>
  )
}
export function RoomDetail({ id }: Popup) {
  const u = useUI(),
    p = useP(),
    live = useLive(),
    r = p.rooms.find((r) => r.id === id),
    c = u.snap.config
  const [tab, T] = useState('messages'),
    [entry, E] = useState(''),
    [decision, D] = useState(false),
    [v, V] = useState(r?.v)
  const [answer, A] = useState(''),
    [pick, P] = useState(''),
    [invite, I] = useState(false)
  if (!r) return <Missing what="会议" />
  const pending = r.state !== 'closed',
    active = live && !r.private && pending
  const canReopen =
    active &&
    r.state === 'dispute' &&
    r.v === 0 &&
    !r.proposal &&
    !Object.keys(r.votes).length &&
    r.messages.some((m) => m.discussion === 'unresolved') &&
    !r.messages.some((m) => m.from === 'human' && m.text === '重新讨论 · 保留原有异议，由成员继续协商。')
  const allowed = eligible(p).filter((a) => !r.members.includes(a.id) && !r.invitees.includes(a.id))
  const yes = Object.values(r.votes).filter((x) => x === 'yes').length
  const members = (ids: string[], voting = false) => (
    <div className="cluster">
      {ids.map((i) => (
        <MemberBadge id={i} key={i}>
          {voting && r.proposal && (
            <Status color={r.votes[i] === 'yes' ? 'teal' : r.votes[i] === 'no' ? 'gold' : ''}>
              {r.votes[i] === 'yes' ? '同意' : r.votes[i] === 'no' ? '异议' : '待表态'}
            </Status>
          )}
        </MemberBadge>
      ))}
    </div>
  )
  const decide = async () => {
    if (v !== r.v) throw Error('方案已变化，请重新确认')
    await human('room.resolve', { room: id, text: answer, version: v }, '决定已写入公共记忆')
    D(false)
    T('summary')
  }
  const send = async () => {
    await act('room.relay', { room: id, text: entry }, '已转达至会议室')
    E('')
  }
  const footer = active ? (
    decision ? (
      <>
        <Btn tone="flat" onClick={() => D(false)}>
          取消
        </Btn>
        <Btn tone="main" disabled={v !== r.v || !answer.trim()} icon={CheckCheck} onClick={decide}>
          确认决定并结束
        </Btn>
      </>
    ) : (
      <>
        <Btn tone="flat" icon={UserPlus} disabled={!allowed.length} onClick={() => I(!invite)}>
          邀请
        </Btn>
        <Btn tone="flat" icon={History} onClick={() => popup('logs', undefined, { room: r.id })}>
          记录
        </Btn>
        <span className="grow" />
        <Btn
          tone={r.state === 'dispute' ? 'gold' : 'lite'}
          icon={Vote}
          onClick={() => {
            V(r.v)
            A(r.proposal)
            D(true)
          }}
        >
          由我决定
        </Btn>
      </>
    )
  ) : (
    <>
      <Btn icon={History} tone="flat" onClick={() => popup('logs', undefined, { room: r.id })}>
        记录
      </Btn>
      <span className="grow" />
      <Btn onClick={back}>返回</Btn>
    </>
  )
  return (
    <Panel
      title={r.title}
      icon={r.private ? Lock : MessagesSquare}
      sub={shortTime(r.at) + ' · ' + r.members.length + ' 位成员 · ' + r.messages.length + ' 条消息'}
      actions={<Status color={roomColor[r.state]}>{r.private ? '私聊' : roomLabels[r.state]}</Status>}
      footer={footer}
      className="room-detail"
    >
      <div className="stack">
        <Readonly />
        {r.private ? (
          <div className="hint">这是成员私聊。你可以查看全部原文，其他成员无法读取。</div>
        ) : (
          <div className="card meeting-card stack">
            <div className="spread">
              <h3>{r.conclusion ? '会议结论' : r.proposal ? '当前方案 · V' + r.v : '正在交换意见'}</h3>
              {!r.conclusion && r.proposal && (
                <small>
                  {yes} / {r.members.length} 人同意
                </small>
              )}
            </div>
            {(r.conclusion || r.proposal) && <div className="readable">{r.conclusion || r.proposal}</div>}
            {members(r.members, pending)}
            {pending && r.invitees.length > 0 && <small>等待回应 · {r.invitees.map(label).join('、')}</small>}
            {pending && r.audience.length > 0 && <small>旁听 · {r.audience.map(label).join('、')}</small>}
            {r.state === 'dispute' && (
              <div className="hint gold">
                {canReopen && !decision ? (
                  <div className="spread">
                    <span>尚未形成方案。可保留异议，让成员再讨论一次。</span>
                    <Btn
                      tone="lite"
                      icon={MessagesSquare}
                      onClick={() => human('room.reopen', { room: id, version: 0 }, '已重新打开讨论')}
                    >
                      重新讨论
                    </Btn>
                  </div>
                ) : (
                  '当前仍有异议。可以继续讨论新的方案，也可以由你作出决定。'
                )}
              </div>
            )}
          </div>
        )}
        {active && invite && allowed.length > 0 && (
          <div className="line">
            <div className="grow">
              <Options
                value={pick || allowed[0].id}
                onChange={P}
                options={allowed.map((a) => [a.id, a.name + ' · ' + a.expertise])}
              />
            </div>
            <Btn
              tone="dim"
              onClick={async () => {
                await human('room.invite', { invitee: pick || allowed[0].id, room: id }, '已邀请')
                I(false)
                P('')
              }}
            >
              发出邀请
            </Btn>
          </div>
        )}
        {decision && active ? (
          <>
            <Input title="最终决定" hint="作为人类决定单独记录。会议结束后，将结论写入项目公共记忆。">
              <textarea
                autoFocus
                rows={6}
                value={answer}
                onChange={(e) => A(e.target.value)}
                maxLength={6000}
              />
            </Input>
            {v !== r.v && <div className="hint gold">新的方案已提交，请取消后重新查看。</div>}
          </>
        ) : (
          <>
            {!r.private && (
              <Tabs
                options={[
                  ['messages', '讨论线程'],
                  ['summary', '纪要'],
                  ['threads', '关联任务 ' + r.threads.length],
                ]}
                value={tab}
                onChange={T}
              />
            )}
            {tab === 'messages' && (
              <>
                <div className="dialogue">
                  {r.messages.map((m) => (
                    <div className="speech" key={m.id}>
                      {m.from === 'human' ? (
                        <div className="user-badge">{c.name[0]}</div>
                      ) : m.from === 'assistant' ? (
                        <img src="assets/shu.png" width={38} />
                      ) : (
                        <Avatar member={p.agents.find((a) => a.id === m.from)} />
                      )}
                      <div className="grow">
                        <div className="line">
                          <b>{label(m.from)}</b>
                          {m.discussion && (
                            <small className={m.discussion === 'unresolved' ? 'gold' : 'teal'}>
                              {m.discussion === 'view'
                                ? '独立判断'
                                : m.discussion === 'reply'
                                  ? '回应与表决'
                                  : '待裁定'}
                            </small>
                          )}
                          <small>{when(m.at)}</small>
                          {m.important && <Star size={13} className="gold" />}
                        </div>
                        <p className="readable">{m.text}</p>
                        <References ids={m.links} />
                      </div>
                    </div>
                  ))}
                  {!r.messages.length && <small>新消息会按时间出现在这里。</small>}
                </div>
                {active && (
                  <div className="relay">
                    <textarea
                      placeholder={'通过' + c.assistant + '补充会议背景或传达意见……'}
                      aria-label="传达意见"
                      value={entry}
                      onChange={(e) => E(e.target.value)}
                      maxLength={6000}
                    />
                    <div className="right">
                      <Btn
                        icon={Sparkles}
                        small
                        tone="flat"
                        onClick={async () => {
                          await act(
                            'room.summary',
                            { room: r.id, ask: entry.trim() || '结合当前记录，给出建议和理由。' },
                            '已邀请小枢参与',
                          )
                          E('')
                        }}
                      >
                        请{c.assistant}分析
                      </Btn>
                      <Btn small icon={Send} tone="dim" onClick={send} disabled={!entry.trim()}>
                        转达
                      </Btn>
                    </div>
                  </div>
                )}
              </>
            )}
            {tab === 'summary' && (
              <>
                <div className="spread">
                  <small>纪要只供参考，不参与表决。</small>
                  {live && (
                    <Btn
                      icon={Sparkles}
                      tone="dim"
                      small
                      onClick={() => act('room.summary', { room: id }, '纪要已更新')}
                    >
                      {r.notes ? '重新整理' : '整理纪要'}
                    </Btn>
                  )}
                </div>
                <div className="readable">{r.notes || r.conclusion || '还没有生成纪要。'}</div>
              </>
            )}
            {tab === 'threads' && (
              <div>
                {p.threads
                  .filter((t) => r.threads.includes(t.id))
                  .map((t) => (
                    <ThreadRow key={t.id} t={t} />
                  ))}
                {!r.threads.length && <Empty title="尚未关联任务" icon={Route} />}
              </div>
            )}
          </>
        )}
      </div>
    </Panel>
  )
}

export function Agents() {
  const p = useP(),
    live = useLive(),
    u = useUI(),
    [q, Q] = useState(''),
    [k, K] = useState('all')
  const list = p.agents.filter(
    (a) =>
      contains(q, a.name, a.source, a.expertise, a.id) &&
      (k === 'all' ||
        (k === 'archived'
          ? a.state === 'archived'
          : k === 'active'
            ? a.state !== 'archived'
            : a.role === 'review')),
  )
  return (
    <Panel
      title="项目成员"
      icon={UsersRound}
      sub={
        '执行者 ' +
        p.agents.filter((a) => a.role === 'worker').length +
        ' · 验收者 ' +
        p.agents.filter((a) => a.role === 'review').length
      }
      actions={
        live &&
        localHost() &&
        !p.demo && (
          <Btn small tone="dim" icon={Terminal} onClick={() => popup('bridge')}>
            接入
          </Btn>
        )
      }
    >
      {k === 'all' && !q && (
        <div className="role-strip grid2">
          <button onClick={() => popup('settings')}>
            <span className="user-badge">{u.snap.config.name.slice(0, 1)}</span>
            <div>
              <h3>{u.snap.config.name}</h3>
              <small>人类 · 项目发起者</small>
            </div>
          </button>
          <button onClick={() => popup('settings', undefined, { tab: 'assistant' })}>
            <img width={46} src="assets/shu.png" />
            <div>
              <h3>{u.snap.config.assistant}</h3>
              <small>助手 · 不参与表决</small>
            </div>
          </button>
        </div>
      )}
      <div className="stack">
        <Tabs
          options={[
            ['all', '全部'],
            ['active', '未归档'],
            ['review', '验收成员'],
            ['archived', '已归档'],
          ]}
          value={k}
          onChange={K}
        />
        {p.agents.length > 6 && <Filter q={q} set={Q} placeholder="按名称、来源或专长查找" />}
      </div>
      {list.map((a) => (
        <Row
          key={a.id}
          title={a.name}
          sub={roles[a.role] + ' · ' + a.source + (a.expertise ? ' · ' + a.expertise.slice(0, 64) : '')}
          art={<Avatar member={a} size={42} />}
          onClick={() => popup('member', a.id)}
        >
          <Status
            color={
              a.state === 'active'
                ? 'teal'
                : a.state === 'meeting'
                  ? 'violet'
                  : a.state === 'waiting'
                    ? 'gold'
                    : ''
            }
            beacon={a.state === 'active'}
          >
            {agentStates[a.state]}
          </Status>
        </Row>
      ))}
      {!list.length && (
        <Empty
          icon={Users}
          title={q ? '未找到成员' : '暂无成员'}
          desc="发起任务后，小枢会根据工作范围创建成员。"
        />
      )}
    </Panel>
  )
}
export function Member({ id }: Popup) {
  const u = useUI(),
    p = useP(),
    live = useLive(),
    a = p.agents.find((a) => a.id === id)
  const { value: logs, err } = useRequest<LogEntry[]>('history', { actor: id, before: u.seq, limit: 25 }, [
    p.cursor,
  ])
  const [tab, T] = useState('work')
  if (!a) return <Missing what="成员" />
  const t = p.threads.find((t) => t.id === a.thread || t.past.includes(a.id))
  const model = u.snap.config.models.find((m) => m.id === a.model)
  const audits = p.audits.filter((v) => v.by === a.id),
    rooms = p.rooms.filter(
      (r) => r.members.includes(a.id) || r.audience.includes(a.id) || r.invitees.includes(a.id),
    )
  const linked = p.groups.find((g) => g.reviewer === a.id)
  return (
    <Panel
      title={a.name}
      icon={Contact}
      sub={a.id}
      actions={<Status color={a.state === 'active' ? 'teal' : 'sky'}>{agentStates[a.state]}</Status>}
      footer={
        <>
          <Btn tone="flat" icon={History} onClick={() => popup('logs', undefined, { actor: a.id })}>
            全部记录
          </Btn>
          <span className="grow" />
          {live && (
            <Btn
              icon={Sparkles}
              tone="dim"
              onClick={() => {
                focus(a.thread)
                ask('请概括 ' + a.name + ' 的工作和最新进展。')
              }}
            >
              向{u.snap.config.assistant}了解
            </Btn>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="card profile">
          <div className="line">
            <Avatar member={a} size={68} />
            <div className="grow">
              <h3>
                {roles[a.role]} · {a.source}
              </h3>
              <p className="readable">{a.expertise || '未填写专长'}</p>
              <small>
                {model
                  ? modelLabel(u.snap.config, model) + ' · ' + model.grade + ' 级'
                  : a.internal
                    ? '由小枢创建'
                    : '外部接入'}
                {a.device ? ' · ' + a.device : ''}
              </small>
            </div>
          </div>
          <div className="grid2">
            <small>加入于 {shortTime(a.connected)}</small>
            {a.last && <small>最近报备 {shortTime(a.last)}</small>}
          </div>
          <div className="cluster">
            <small>自主关注</small>
            {a.watches.length ? (
              a.watches.map((x) => (
                <Status key={x} color="teal">
                  {x}
                </Status>
              ))
            ) : (
              <small>项目重要事项与关联动态</small>
            )}
          </div>
        </div>
        <Tabs
          value={tab}
          onChange={T}
          options={[
            ['work', '当前与历史职责'],
            ['rooms', '会议 ' + rooms.length],
            ['log', '近期操作'],
          ]}
        />
        {tab === 'work' && (
          <div>
            {t && <ThreadRow t={t} />}
            {linked && (
              <Row
                icon={ShieldCheck}
                title={linked.title}
                sub="集成验收"
                onClick={() => popup('group', linked.id)}
              />
            )}
            {audits.map((v) => (
              <AuditRow key={v.id} a={v} />
            ))}
            {!t && !audits.length && !linked && (
              <Empty title={a.state === 'archived' ? '已归档' : '尚未接手任务'} icon={Bot} />
            )}
          </div>
        )}
        {tab === 'rooms' && (
          <div>
            {rooms.map((r) => (
              <RoomRow r={r} key={r.id} />
            ))}
            {!rooms.length && <Empty title="暂未参与会议" icon={MessagesSquare} />}
          </div>
        )}
        {tab === 'log' && (logs ? <Logs list={logs} /> : <Wait err={err} />)}
      </div>
    </Panel>
  )
}
export function MemoryList() {
  const p = useP(),
    live = useLive(),
    [q, Q] = useState(''),
    [tab, T] = useState('valid')
  const items = p.memory
    .filter(
      (n) =>
        contains(q, n.body, n.scope, noteTypes[n.kind], label(n.by)) &&
        (tab === 'valid'
          ? n.status === 'valid'
          : tab === 'candidate'
            ? n.status === 'candidate'
            : tab === 'old'
              ? ['resolved', 'obsolete'].includes(n.status)
              : tab === 'pinned'
                ? n.pin && n.status === 'valid'
                : n.kind === 'request' && n.status === 'valid'),
    )
    .sort((a, b) => Number(b.pin) - Number(a.pin) || b.at - a.at)
  return (
    <Panel
      icon={BookOpen}
      title="公共记忆"
      sub="项目决议、约束和协作需求。修订时保留原版本。"
      actions={
        live && (
          <Btn small tone="main" icon={Plus} onClick={() => popup('noteEdit')}>
            记录
          </Btn>
        )
      }
    >
      <div className="stack">
        <Tabs
          value={tab}
          onChange={T}
          options={[
            ['valid', '生效中'],
            ['pinned', '不可省略'],
            ['requests', '合作'],
            ['candidate', '待核实'],
            ['old', '已结束'],
          ]}
        />
        <Filter q={q} set={Q} placeholder="查找记忆、作者或适用范围" />
        <div>
          {items.map((m) => (
            <button className="memory-entry" key={m.id} onClick={() => popup('note', m.id)}>
              <div className="spread">
                <div className="line">
                  {m.pin && <Star className="gold" size={14} />}
                  <Status color={m.kind === 'rule' ? 'gold' : m.kind === 'decision' ? 'violet' : 'sky'}>
                    {noteTypes[m.kind]}
                  </Status>
                  <small>
                    {label(m.by)} · V{m.version}
                  </small>
                  {m.to && <Lock size={12} />}
                </div>
                <small>{shortTime(m.at)}</small>
              </div>
              <p>{m.body}</p>
              {m.receipt && <small>{m.ack.length} 人已确认收到</small>}
            </button>
          ))}
          {!items.length && (
            <Empty
              title="暂无相符记录"
              icon={BookOpen}
              desc={
                tab === 'candidate'
                  ? '未经核实的信息会先保留在这里。'
                  : '可由小枢转达约束和公告，成员还能发布合作请求。'
              }
            />
          )}
        </div>
      </div>
    </Panel>
  )
}
function scopeText(p: Project, s: string) {
  return !s
    ? '整个项目'
    : s
        .split(',')
        .map((id) => p.threads.find((t) => t.id === id)?.title || id)
        .join('、')
}
export function Note({ id }: Popup) {
  const p = useP(),
    live = useLive(),
    m = p.memory.find((n) => n.id === id)
  if (!m) return <Missing what="记忆" />
  const current = m.status === 'valid' || m.status === 'candidate'
  const next = p.memory.find((n) => n.parent === m.id),
    source = p.rooms.find((r) => r.id === m.source),
    task = p.groups.find((g) => g.id === m.source)
  return (
    <Panel
      title={noteTypes[m.kind] + ' · V' + m.version}
      sub={label(m.by) + ' · ' + shortTime(m.at)}
      icon={m.pin ? Star : BookOpen}
      actions={<Status color={current ? 'teal' : ''}>{memoryStates[m.status]}</Status>}
      footer={
        live && current ? (
          <>
            <Btn
              tone="flat"
              onClick={() =>
                confirmStep(
                  '结束生效？',
                  '历史和原文将保留，后续摘要不再把它当作生效事项。',
                  '确认结束',
                  async () => {
                    await human('note.close', { id })
                    navigate('memory')
                  },
                  true,
                )
              }
            >
              结束生效
            </Btn>
            <span className="grow" />
            {m.receipt && !m.ack.includes('human') && (
              <Btn icon={CheckCheck} onClick={() => human('note.ack', { id }, '已确认收到')}>
                已收到
              </Btn>
            )}
            <Btn icon={Edit3} tone="dim" onClick={() => popup('noteEdit', m.id)}>
              {m.status === 'candidate' ? '核实并确认' : '修订'}
            </Btn>
          </>
        ) : (
          <Btn onClick={back}>返回</Btn>
        )
      }
    >
      <div className="stack">
        <div className="cluster">
          {m.pin && <Status color="gold">不可省略</Status>}
          {m.persist && <Status color="violet">长期保留</Status>}
          {m.to && <Status>定向转达给 {label(m.to)}</Status>}
        </div>
        <p className="card readable">{m.body}</p>
        <small>适用范围 · {scopeText(p, m.scope)}</small>
        {m.receipt && <div className="hint">确认收到 · {m.ack.map(label).join('、') || '暂无回执'}</div>}
        {source && <RoomRow r={source} />}
        {p.chat
          .filter((t) => t.id === m.source)
          .map((t) => (
            <details key={t.id}>
              <summary>
                来源对话 · {label(t.from)} · {shortTime(t.at)}
              </summary>
              <p className="card readable">{t.text}</p>
            </details>
          ))}
        {task && (
          <Row title={task.title} sub="任务来源" icon={Route} onClick={() => popup('group', task.id)} />
        )}
        {!source && !task && m.source && /^\d+$/.test(m.source) && !p.branch && (
          <Btn icon={History} onClick={() => popup('event', m.source)}>
            打开来源事件
          </Btn>
        )}
        <div className="line">
          {m.parent && <Btn onClick={() => replace('note', m.parent)}>前一版</Btn>}
          {next && <Btn onClick={() => replace('note', next.id)}>后一版</Btn>}
          <span className="grow" />
          <Clip text={m.body} />
        </div>
      </div>
    </Panel>
  )
}
export function EditNote({ id, data }: Popup) {
  const u = useUI(),
    p = useP(),
    m = p.memory.find((m) => m.id === id)
  const [body, B] = useState<string>(m?.body || data?.body || ''),
    [scope, S] = useState(m?.scope || ''),
    [kind, K] = useState<Memory['kind']>(m?.kind || data?.kind || 'note')
  const [pin, P] = useState(m?.pin ?? !!data?.pin),
    [long, L] = useState(m?.persist ?? false),
    [receipt, R] = useState(!!m?.receipt)
  const [to, To] = useState(m?.to || '')
  const save = async () => {
    const nid = await human(
      m ? 'note.update' : 'note',
      { id, body, kind, scope, pin, persist: long, receipt, to: to || undefined, source: data?.source },
      to ? '已交由' + u.snap.config.assistant + '定向转达' : '已保存至项目记忆',
    )
    if (!stillHere(u)) return
    if (data?.relay && get().input === data.body) put({ input: '' })
    replace('note', nid)
  }
  return (
    <Panel
      title={m ? '修订记忆' : data?.relay ? '请' + u.snap.config.assistant + '转达' : '添加项目记忆'}
      icon={BookCheck}
      sub={m ? '将保留之前的版本和回执。' : '由' + u.snap.config.assistant + '传达给项目成员。'}
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            取消
          </Btn>
          <Btn icon={CheckCheck} tone="main" disabled={!body.trim()} onClick={save}>
            {m?.status === 'candidate' ? '确认为事实' : '保存'}
          </Btn>
        </>
      }
    >
      <div className="stack">
        {!m && data?.relay && (
          <Input
            title="传达给"
            hint={
              to
                ? '只在该成员的动态中提供，人类可查阅。执行者会在获取动态后看到此消息。'
                : '项目内所有成员均可查看。'
            }
          >
            <Options
              value={to}
              options={[
                ['', '整个项目'],
                ...p.agents
                  .filter((a) => !['human', 'review', 'audit'].includes(a.role) && a.state !== 'archived')
                  .map((a) => [a.id, a.name + ' · ' + (a.expertise || a.source)]),
              ]}
              onChange={(x) => {
                To(x)
                if (x) R(true)
              }}
            />
          </Input>
        )}
        {!m && (
          <>
            <Input title="类型">
              <Options
                value={kind}
                options={['note', 'rule', 'request', 'alert', 'fact', 'experience', 'tentative', 'news'].map(
                  (k) => [k, noteTypes[k as Memory['kind']]],
                )}
                onChange={(v) => {
                  K(v)
                  if (v === 'rule') {
                    P(true)
                    L(true)
                  }
                }}
              />
            </Input>
            <Input title="适用范围（可选）">
              <input
                value={scope}
                maxLength={290}
                placeholder="整个项目"
                onChange={(e) => S(e.target.value)}
              />
            </Input>
          </>
        )}
        {!m && p.chat.some((t) => t.id === data?.source) && (
          <div className="hint">
            请先核实、纠正或删去不便公开的内容。保存后会在项目内共享。
            {p.chat.find((t) => t.id === data.source)!.text.length > 7800
              ? '长消息仅带入前 7800 字，原文仍保留在对话中。'
              : ''}
          </div>
        )}
        <Input title="原文">
          <textarea
            rows={5}
            value={body}
            maxLength={8000}
            autoFocus
            onChange={(e) => B(e.target.value)}
            placeholder="输入内容或说明来源……"
          />
        </Input>
        <Switch title="不可省略" hint="每次项目摘要和成员交接都要保留原文。" checked={pin} onChange={P} />
        <Switch
          title="长期保留"
          hint="作为跨任务的项目记忆，直到你结束其效力。"
          checked={long}
          onChange={L}
        />
        <Switch title="需要回执" hint="分别记录已确认收到的成员。" checked={receipt} onChange={R} />
      </div>
    </Panel>
  )
}
