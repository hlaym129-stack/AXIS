import React, { useState } from 'react'
import {
  ArrowUpRight,
  ArrowUpDown,
  BookOpen,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Download,
  FileCode,
  FileClock,
  FileDiff,
  FileImage,
  FileSearch,
  Files,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitCompare,
  GitPullRequest,
  History,
  Layers,
  MessagesSquare,
  Play,
  RefreshCcw,
  RotateCcw,
  Route,
  Save,
  Search,
  ShieldCheck,
  Star,
  Trash,
  Undo2,
} from 'lucide-react'
import {
  eventLabels,
  when,
  today,
  type LogEntry,
  type FileEntry,
  type FileOp,
  type Proposal,
} from '../shared/types'
import {
  useUI,
  stillHere,
  useP,
  useRequest,
  call,
  act,
  popup,
  back,
  replace,
  replay,
  openProject,
  run,
  toast,
  label,
  hue,
  fmt,
  shortTime,
  bytes,
  Btn,
  Panel,
  Status,
  Input,
  Options,
  Switch,
  Tabs,
  Row,
  Empty,
  Clip,
  Avatar,
  type Popup,
} from './ui'
import { Check, Filter, useLive, localHost, Wait, Readonly, confirmStep, contains } from './common'

const modes = { add: '新增', edit: '修改', remove: '移除', conflict: '有冲突', skip: '跳过' }
const mc = { add: 'teal', edit: 'sky', remove: 'red', conflict: 'gold', skip: '' }
const timeText = (n: number) => today(n) + ' · ' + when(n)
const display = (v: any) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2))
export function CodeView({ value, patch = false }: { value: string; patch?: boolean }) {
  const [more, M] = useState(false)
  const lines = (value || '').split('\n')
  return (
    <div>
      <pre className="code scroll">
        {patch
          ? lines.slice(0, more ? lines.length : 1100).map((line, i) => (
              <span
                key={i}
                className={
                  line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')
                    ? 'diff-head'
                    : line.startsWith('+')
                      ? 'diff-new'
                      : line.startsWith('-')
                        ? 'diff-old'
                        : ''
                }
              >
                {line + '\n'}
              </span>
            ))
          : value || '（空）'}
      </pre>
      {patch && lines.length > 1100 && !more && (
        <Btn icon={ChevronDown} small tone="flat" onClick={() => M(true)}>
          显示全部差异
        </Btn>
      )}
    </div>
  )
}
export function RecordList({ data }: Popup) {
  const p = useP(),
    u = useUI()
  const [q, Q] = useState<string>(data?.q || ''),
    [filter, F] = useState(data?.type || ''),
    [actor, A] = useState(data?.actor || ''),
    [pin, P] = useState(false),
    [limit, L] = useState(100)
  const { value: logs, err } = useRequest<LogEntry[]>(
    'history',
    {
      thread: data?.thread,
      step: data?.step,
      group: data?.group,
      room: data?.room,
      before: u.seq,
      type: filter,
      actor,
      important: pin,
      q,
      limit: limit + 1,
    },
    [p.cursor],
  )
  const types = [['', '所有事件'], ...Object.entries(eventLabels)]
  const authors = [
    ['', '所有来源'],
    ['human', label('human')],
    ['assistant', label('assistant')],
    ['system', '星枢'],
    ['external', '外部变更'],
    ...p.agents.map((a) => [a.id, a.name]),
  ]
  const sub = data?.thread || data?.step || data?.group || data?.room
  const title = sub ? '关联记录' : '历史记录'
  return (
    <Panel
      title={title}
      icon={History}
      wide
      sub={(u.seq ? '回放至 #' + u.seq : p.name) + ' · 按报备顺序排列'}
      actions={
        <>
          {!u.seq && localHost() && !p.demo && (
            <Btn icon={Save} small tone="dim" onClick={() => popup('snapshot')}>
              保存快照
            </Btn>
          )}
          <Btn tone="flat" icon={GitBranch} small onClick={() => popup('branch')}>
            分支
          </Btn>
        </>
      }
      footer={
        <>
          {!u.seq && localHost() && (
            <Btn
              icon={Download}
              tone="flat"
              onClick={() =>
                confirmStep(
                  '导出项目档案？',
                  '包含项目、会议、成员私聊、可见模型输入输出和事件详情。文件内容不会一同导出。请妥善保管。',
                  '选择导出位置',
                  async () => {
                    if (await call('export')) toast('档案已保存')
                  },
                )
              }
            >
              导出档案
            </Btn>
          )}
          <span className="grow" />
          <Btn onClick={back}>返回</Btn>
        </>
      }
    >
      <div className="stack">
        <div className="history-filters">
          <Filter q={q} set={Q} placeholder="按事件标题检索" />
          <Options value={filter} options={types} onChange={F} />
          <Options value={actor} options={authors} onChange={A} />
          <Btn tone={pin ? 'gold' : 'lite'} onClick={() => P(!pin)} icon={Star}>
            重要
          </Btn>
        </div>
        {sub && (
          <div className="spread">
            <small>限定在所选记录范围内</small>
            <Btn small tone="flat" onClick={() => replace('logs')}>
              查看全部
            </Btn>
          </div>
        )}
        {logs ? (
          <div className="events">
            {logs.slice(0, limit).map((l, i) => (
              <React.Fragment key={l.seq}>
                {(!i || today(logs[i - 1].at) !== today(l.at)) && <h4>{today(l.at)}</h4>}
                <button className="event-row" onClick={() => popup('event', String(l.seq))}>
                  <span>#{l.seq}</span>
                  <time>{when(l.at)}</time>
                  <Status
                    color={
                      l.type === 'meeting'
                        ? 'violet'
                        : l.type === 'file'
                          ? 'sky'
                          : l.type === 'review'
                            ? 'gold'
                            : l.type === 'node'
                              ? 'teal'
                              : ''
                    }
                  >
                    {eventLabels[l.type]}
                  </Status>
                  <span className="cut" style={{ color: hue(p, l.actor) }}>
                    {label(l.actor)}
                  </span>
                  <b className="cut" title={l.title}>
                    {l.title}
                  </b>
                  {!!l.important ? <Star size={14} className="gold" /> : <ChevronRight size={14} />}
                </button>
              </React.Fragment>
            ))}
            {!logs.length && (
              <Empty icon={History} title="没有对应的事件" desc="试试切换检索范围，或清除筛选条件。" />
            )}
            {logs.length > limit && (
              <Btn tone="flat" icon={ChevronDown} onClick={() => L(limit + 150)}>
                显示更早的记录
              </Btn>
            )}
          </div>
        ) : (
          <Wait err={err} />
        )}
      </div>
    </Panel>
  )
}
function TransportDetail({ d }: { d: any }) {
  const parts = d.streams || (d.stream ? [d.stream] : [])
  if (!parts.length) return null
  const ms = (value: number) => (value < 1000 ? value + ' 毫秒' : (value / 1000).toFixed(2) + ' 秒')
  return (
    <div className="stack">
      {parts.map((s: any, i: number) => (
        <div key={i} className="cluster">
          <Status color={s.timeout || s.interrupted ? 'gold' : 'sky'}>
            {parts.length > 1 ? '#' + (i + 1) + ' · ' : ''}
            {s.mode === 'json' ? '整包 JSON' : s.mode === 'pending' ? '等待响应' : s.mode.toUpperCase()}
          </Status>
          {s.headersMs != null && <small>响应头 {ms(s.headersMs)}</small>}
          {s.firstDeltaMs != null && <small>首个有效片段 {ms(s.firstDeltaMs)}</small>}
          {s.firstTextMs != null && <small>首字 {ms(s.firstTextMs)}</small>}
          {s.textPerSec != null && <small>约 {s.textPerSec} 字/秒</small>}
          {!!s.forwardedChars && <small>实时转发 {s.forwardedChars} 字</small>}
          {(s.timeout || s.interrupted) && (
            <small className="red">
              {(
                { headers: '响应头超时', first: '首片超时', idle: '输出停滞', total: '总时长超时' } as Record<
                  string,
                  string
                >
              )[s.timeout] || '流中断'}
            </small>
          )}
        </div>
      ))}
      {d.partialText && (
        <details>
          <summary>未采用的正文片段</summary>
          <CodeView value={d.partialText} />
        </details>
      )}
    </div>
  )
}
function ModelDetail({ d }: { d: any }) {
  const [k, K] = useState('messages')
  return (
    <div className="stack">
      <div className="cluster">
        <Status color="sky">{d.model}</Status>
        {d.elapsedMs != null && <small>耗时 {(d.elapsedMs / 1000).toFixed(1)} 秒</small>}
        {d.error && <small className="red">{d.error}</small>}
        {d.attempt > 1 && (
          <Status color="gold">
            {d.fallback ? '备用模型' : '自动重试'} · 第 {d.attempt} 次
          </Status>
        )}
        {d.focus?.after != null && (
          <small>
            任务资料 {d.focus.before.toLocaleString()} → {d.focus.after.toLocaleString()} 字符
            {d.focus.snapshot ? ' · 已附候选文件全文' : ''}
          </small>
        )}
        {d.usage?.tout != null && (
          <small>
            {d.usage.reported === false && !d.usage.estimated && !d.usage.tout
              ? '输出用量未报告'
              : '输出 ' + d.usage.tout.toLocaleString() + ' Token' + (d.usage.estimated ? '（含估算）' : '')}
            {d.usage.reasoningTokens != null
              ? '（含推理 ' + d.usage.reasoningTokens.toLocaleString() + '）'
              : ''}
          </small>
        )}
        {d.usage?.工具调用 != null && (
          <small>
            工具调用 {d.usage.工具调用} 次
            {d.usage.拦截重放 ? ' · 已拦截 ' + d.usage.拦截重放 + ' 次重放' : ''}
            {d.usage.文件回执 ? ' · 即时文件回执 ' + d.usage.文件回执 + ' 次' : ''}
            {d.usage.合并读取 ? ' · 已合并 ' + d.usage.合并读取 + ' 次重复读取' : ''}
          </small>
        )}
        {d.usage?.requests != null && (
          <small>
            上游 {d.usage.requests} 次 · 已记 {((d.usage.tin || 0) + (d.usage.tout || 0)).toLocaleString()}{' '}
            Token
            {d.usage.missingReports ? ' · ' + d.usage.missingReports + ' 次用量未完整报告' : ''}
          </small>
        )}
      </div>
      <TransportDetail d={d} />
      <Tabs
        value={k}
        onChange={K}
        options={[
          ['messages', '输入上下文'],
          ['visibleOutput', '返回内容'],
          ['usage', '用量'],
        ]}
      />
      {k === 'messages' && Array.isArray(d.messages) ? (
        d.messages.map((m: any, i: number) => (
          <div key={i}>
            <div className="spread">
              <small>{m.role}</small>
              <Clip text={display(m.content)} />
            </div>
            <CodeView value={display(m.content)} />
          </div>
        ))
      ) : (
        <CodeView value={display(d[k] || '无记录')} />
      )}
      <small>
        {d.framework
          ? '显示星枢发给框架的任务资料和可见回复。用量按网关收到的上游响应汇总，实际费用以服务商为准。'
          : d.mode
            ? '这是旧版客户端任务，历史用量由客户端提供。'
            : '只记录本机可见并脱敏后的请求与返回。服务端隐藏内容不会被记录。'}
      </small>
    </div>
  )
}
export function EventView({ id }: Popup) {
  const seq = Number(id),
    p = useP(),
    live = useLive()
  const { value: l, err } = useRequest<LogEntry>('event', { seq })
  if (!l)
    return (
      <Panel title={'历史事件 #' + seq} icon={History}>
        <Wait err={err} />
      </Panel>
    )
  const d = l.detail,
    changes = (d?.changes || []) as { file: string; before?: string; after?: string; size: number }[]
  const a = p.agents.find((a) => a.id === l.actor)
  const priv = l.room && p.rooms.find((r) => r.id === l.room)?.private
  const restore = localHost() && !p.demo && !p.archive
  return (
    <Panel
      title={l.title}
      icon={l.important ? Star : FileClock}
      sub={'#' + l.seq + ' · ' + timeText(l.at) + ' · ' + label(l.actor) + ' ·  ' + eventLabels[l.type]}
      wide
      className="event-view"
      footer={
        <>
          {restore && changes.length > 0 && l.type !== 'snapshot' && (
            <Btn icon={Undo2} tone="flat" onClick={() => popup('preview', undefined, { seq, undo: true })}>
              预览撤销
            </Btn>
          )}
          {restore && (
            <Btn icon={RotateCcw} tone="flat" onClick={() => popup('preview', undefined, { seq })}>
              恢复文件
            </Btn>
          )}
          <span className="grow" />
          {localHost() && (
            <Btn icon={GitBranch} onClick={() => popup('branch', String(seq))}>
              从此处分支
            </Btn>
          )}
          <Btn tone="dim" icon={Play} onClick={() => replay(l.seq)}>
            定位回放
          </Btn>
        </>
      }
    >
      <div className="stack">
        <div className="cluster">
          {a && (
            <Btn tone="lite" small onClick={() => popup('member', a.id)}>
              <Avatar member={a} size={20} />
              {a.name}
            </Btn>
          )}
          {l.group && (
            <Btn small icon={Layers} onClick={() => popup('group', l.group)}>
              任务
            </Btn>
          )}
          {l.thread && (
            <Btn small icon={Route} onClick={() => popup('thread', l.thread)}>
              线程
            </Btn>
          )}
          {l.step && (
            <Btn small icon={CircleDot} onClick={() => popup('node', l.step, { thread: l.thread })}>
              节点
            </Btn>
          )}
          {l.room && (
            <Btn small icon={MessagesSquare} onClick={() => popup('room', l.room)}>
              {priv ? '查看私聊' : '会议室'}
            </Btn>
          )}
          {l.type === 'memory' && d?.id && (
            <Btn icon={BookOpen} small onClick={() => popup('note', d.id)}>
              记忆版本
            </Btn>
          )}
          {l.type === 'review' && d?.id && (
            <Btn icon={ShieldCheck} small onClick={() => popup('audit', d.id)}>
              验收证据
            </Btn>
          )}
          {live && !priv && !['model', 'chat', 'setting'].includes(l.type) && (
            <Btn
              small
              icon={Star}
              tone="flat"
              onClick={() =>
                popup('noteEdit', undefined, { body: l.title, source: String(l.seq), pin: true })
              }
            >
              标为不可省略
            </Btn>
          )}
        </div>
        {!!l.recorded && Math.abs(l.recorded - l.at) > 2000 && (
          <small>接收时间 · {timeText(l.recorded)}</small>
        )}
        {!!changes.length && (
          <div>
            <h3>文件变化 · {changes.length}</h3>
            {changes.map((c) => (
              <Row
                key={c.file}
                title={c.file}
                sub={bytes(c.size)}
                icon={FileDiff}
                onClick={() => popup('file', c.file, { seq: l.seq })}
              >
                <Status color={c.after ? (c.before ? 'sky' : 'teal') : 'red'}>
                  {c.after ? (c.before ? '修改' : '新增') : '移除'}
                </Status>
              </Row>
            ))}
          </div>
        )}
        {d?.backup && (
          <Btn icon={Save} onClick={() => popup('event', String(d.backup))}>
            写入前快照 #{d.backup}
          </Btn>
        )}
        {l.type === 'model' && d?.messages ? (
          <ModelDetail d={d} />
        ) : (
          !changes.length &&
          (d != null ? (
            <>
              <div className="spread">
                <h3>记录详情</h3>
                <Clip text={display(d)} />
              </div>
              <TransportDetail d={d} />
              <CodeView value={display(d)} />
            </>
          ) : (
            <small>这一事件没有更多详情。</small>
          ))
        )}
      </div>
    </Panel>
  )
}
export function Branch({ id }: Popup) {
  const u = useUI(),
    p = useP(),
    seq = Number(id) || u.seq || p.cursor
  const [name, N] = useState(p.name.slice(0, 45) + ' · 分支 ' + seq),
    [inherit, I] = useState(false)
  return (
    <Panel
      title="创建历史分支"
      icon={GitBranch}
      sub={p.name + ' · #' + seq}
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            取消
          </Btn>
          <Btn
            tone="main"
            disabled={!name.trim()}
            icon={GitBranch}
            onClick={async () => {
              const pid = await act('branch', { seq, name, inherit })
              if (!stillHere(u)) return
              await openProject(pid, 'threads')
              toast('已在独立项目中打开分支')
            }}
          >
            创建分支
          </Btn>
        </>
      }
    >
      <div className="stack">
        <Input title="新项目名">
          <input autoFocus maxLength={65} value={name} onChange={(e) => N(e.target.value)} />
        </Input>
        <Switch
          title="带入此后的公共经验"
          checked={inherit}
          onChange={I}
          hint={inherit ? '使用原项目当前的有效公共记忆。' : '仅使用所选时刻的记忆。'}
        />
        <div className="hint">
          分支会复制已记录的文件和任务状态，保留当前有效的人类约束。原项目不变。分支中的执行者归档，未完成的工作等待交接。私聊和未监测文件不会复制。
        </div>
      </div>
    </Panel>
  )
}
export function SnapshotDialog() {
  const u = useUI()
  const p = useP(),
    [name, N] = useState('工作区 · ' + shortTime(Date.now()))
  return (
    <Panel
      title="保存快照"
      icon={Save}
      sub={p.name}
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            取消
          </Btn>
          <Btn
            tone="main"
            disabled={!name.trim()}
            onClick={async () => {
              const n = await act('snapshot', { name })
              toast('快照已保存 · #' + n)
              if (stillHere(u)) back()
            }}
          >
            保存
          </Btn>
        </>
      }
    >
      <div className="stack">
        <Input title="快照名称">
          <input autoFocus value={name} maxLength={96} onChange={(e) => N(e.target.value)} />
        </Input>
        <small>会读取并记录此刻项目目录内符合监测规则的文件，忽略凭证、链接和被排除的路径。</small>
      </div>
    </Panel>
  )
}

export function FileList() {
  const p = useP(),
    u = useUI(),
    live = useLive(),
    [q, Q] = useState(''),
    [k, K] = useState('live'),
    [count, C] = useState(90),
    [order, O] = useState('time')
  const { value: raw, err } = useRequest<FileEntry[]>('files', {}, [p.cursor])
  const files = (raw || []).filter(
    (x) => contains(q, x.file) && (k === 'live' ? x.hash : k === 'deleted' ? !x.hash : true),
  )
  if (order === 'time') files.sort((a, b) => b.seq - a.seq || a.file.localeCompare(b.file))
  const host = localHost() && !p.demo
  const canRead = localHost() || u.snap.network?.connection?.scopes.includes('files')
  const transfers = useRequest<any[]>('transfers', {}, [p.cursor], host)
  const openTransfers = transfers.value?.filter((x) => x.status === 'waiting').length || 0
  const total = files.reduce((n, x) => n + x.bytes, 0)
  const names = files.slice(0, count)
  return (
    <Panel
      title="项目文件"
      icon={FolderGit2}
      sub={p.demo ? '演示项目 · 示例快照' : !localHost() ? '已授权的远程项目' : p.path}
      wide
      actions={
        <>
          {host && <Btn icon={FolderOpen} title="在系统中显示" tone="flat" onClick={() => call('open')} />}
          {host && live && (
            <Btn
              small
              icon={RefreshCcw}
              onClick={async () => {
                const n = await act('scan')
                toast(n + ' 个文件变化已记录')
              }}
            >
              重新扫描
            </Btn>
          )}
        </>
      }
      footer={
        <>
          <Btn icon={History} tone="flat" onClick={() => popup('logs', undefined, { type: 'file' })}>
            文件事件
          </Btn>
          <span className="grow" />
          {host && live && (
            <Btn tone="dim" icon={Save} onClick={() => popup('snapshot')}>
              保存快照
            </Btn>
          )}
          {p.prefs.sync === 'git' && !p.demo && (
            <Btn tone="dim" icon={GitBranch} onClick={() => popup('git')}>
              Git 协作
            </Btn>
          )}
          {!u.seq && host && (p.prefs.sync === 'files' || openTransfers > 0) && (
            <Btn tone={openTransfers ? 'gold' : 'lite'} icon={Download} onClick={() => popup('transfers')}>
              设备提交 {openTransfers}
            </Btn>
          )}
          {!localHost() && canRead && !u.seq && p.prefs.sync === 'files' && !p.demo && (
            <Btn tone="dim" icon={Download} onClick={() => popup('mirror')}>
              工作副本
            </Btn>
          )}
          {host && u.seq && !p.archive && (
            <Btn icon={RotateCcw} tone="gold" onClick={() => popup('preview', undefined, { seq: u.seq })}>
              预览恢复
            </Btn>
          )}
          <Btn onClick={back}>返回</Btn>
        </>
      }
    >
      <div className="stack">
        <Readonly />
        {!p.prefs.watch && !p.demo && (
          <div className="hint">目录监测已关闭。只有在手动扫描、快照和预览时才会记录目录变化。</div>
        )}
        <div className="line file-tools">
          <Tabs
            options={[
              ['live', '当前版本'],
              ['deleted', '已移除'],
              ['all', '全部'],
            ]}
            value={k}
            onChange={K}
          />
          <div className="grow">
            <Filter q={q} set={Q} placeholder="查找路径或文件名" />
          </div>
          <Btn icon={ArrowUpDown} small tone="flat" onClick={() => O(order === 'time' ? 'name' : 'time')}>
            {order === 'time' ? '最近变化' : '名称'}
          </Btn>
        </div>
        <div>
          <div className="spread">
            <small>
              {fmt(files.length)} 项 · {bytes(total)}
            </small>
            <small>点击文件查看原文与版本差异</small>
          </div>
          {!canRead && <div className="hint">主设备只分享了文件信息。</div>}
          {raw ? (
            names.map((f) => (
              <Row
                key={f.file}
                icon={!f.hash ? Trash : f.kind === 'binary' ? FileImage : FileCode}
                title={f.file}
                sub={shortTime(f.at) + ' · ' + label(f.actor)}
                onClick={canRead ? () => popup('file', f.file) : undefined}
              >
                <small className="mono">{bytes(f.bytes)}</small>
                <Status color={f.hash ? 'sky' : ''}>{f.hash ? '#' + f.seq : '已移除'}</Status>
              </Row>
            ))
          ) : (
            <Wait err={err} />
          )}
          {raw && !files.length && (
            <Empty
              title={q ? '没有匹配的路径' : '这里还没有文件记录'}
              icon={Files}
              desc={
                p.demo ? '演示文件只保存在本机示例记录中。' : '工作目录里符合记录范围的文件会出现在这里。'
              }
            />
          )}
          {files.length > count && (
            <Btn small tone="flat" icon={ChevronDown} onClick={() => C(count + 150)}>
              显示更多
            </Btn>
          )}
        </div>
      </div>
    </Panel>
  )
}
type FileDetail = { cur: FileEntry; history: FileEntry[]; diff: string; body: string }
export function FileView({ id: file, data }: Popup) {
  const u = useUI(),
    p = useP(),
    [k, K] = useState('diff'),
    [ver, V] = useState<number | undefined>(data?.seq),
    [limit, L] = useState(30)
  const top = useRequest<FileDetail>('file', { file, seq: data?.seq || u.seq }, [p.cursor])
  const older = useRequest<FileDetail>('file', { file, seq: ver }, [], !!ver && ver !== data?.seq)
  const req = ver && ver !== data?.seq ? older : top
  const d = req.value
  const restore = localHost() && !p.demo && !p.archive
  const seq = d?.cur.seq
  const latest = top.value?.cur.seq
  return (
    <Panel
      title={file}
      icon={FileDiff}
      wide
      sub={
        d
          ? '#' +
            seq +
            '  ·  ' +
            bytes(d.cur.bytes) +
            (d.cur.hash ? '  ·  ' + d.cur.hash.slice(0, 16) : '  ·  已移除')
          : '正在读取版本'
      }
      footer={
        <>
          {seq && (
            <Btn icon={FileClock} tone="flat" onClick={() => popup('event', String(seq))}>
              查看事件
            </Btn>
          )}
          <span className="grow" />
          {restore && seq && (
            <Btn icon={Undo2} onClick={() => popup('preview', undefined, { seq, files: [file], undo: true })}>
              撤销此处修改
            </Btn>
          )}
          {restore && seq && (seq !== latest || !!u.seq || !!data?.seq) && (
            <Btn
              tone="gold"
              icon={RotateCcw}
              onClick={() => popup('preview', undefined, { seq, files: [file] })}
            >
              恢复此版本
            </Btn>
          )}
          <Btn onClick={back}>返回</Btn>
        </>
      }
    >
      <div className="stack">
        <div className="spread">
          <Tabs
            options={[
              ['diff', '与前一版对比'],
              ['body', '文件内容'],
              ['history', '版本记录'],
            ]}
            value={k}
            onChange={K}
          />
          {top.value && (
            <div className="version-select">
              <Options
                options={top.value.history.map((x) => [x.seq, '#' + x.seq + ' · ' + shortTime(x.at)])}
                value={ver || top.value.cur.seq}
                onChange={(x) => V(Number(x))}
              />
            </div>
          )}
        </div>
        {k === 'history' && top.value ? (
          <div>
            {top.value.history.slice(0, limit).map((f) => (
              <Row
                title={'#' + f.seq + ' · ' + timeText(f.at)}
                key={f.seq}
                sub={label(f.actor) + ' · ' + bytes(f.bytes)}
                icon={FileClock}
                onClick={() => {
                  V(f.seq)
                  K('diff')
                }}
              >
                {seq === f.seq && <Status color="teal">正在查看</Status>}
                {!f.hash && <Status>已移除</Status>}
              </Row>
            ))}
            {limit < top.value.history.length && (
              <Btn tone="flat" icon={ChevronDown} onClick={() => L(limit + 50)}>
                显示更早版本
              </Btn>
            )}
          </div>
        ) : !d ? (
          <Wait err={req.err} />
        ) : (
          <>
            <CodeView value={k === 'diff' ? d.diff : d.body} patch={k === 'diff'} />
            <div className="spread">
              <small>可见内容已按规则脱敏，较长文本仅显示开头部分。</small>
              <Clip text={k === 'diff' ? d.diff : d.body} />
            </div>
          </>
        )}
      </div>
    </Panel>
  )
}
export function ProposalView({ id }: Popup) {
  const { value: w, err } = useRequest<Proposal & { body: string; diff: string }>('proposal', { id })
  const [k, K] = useState('diff')
  return (
    <Panel
      title={w?.file || '候选版本'}
      icon={GitPullRequest}
      sub={w ? '候选版本 #' + w.seq + ' · ' + (w.base ? '基于 ' + w.base.slice(0, 13) : '新文件') : undefined}
      wide
      footer={
        <>
          <Btn icon={History} tone="flat" onClick={() => popup('event', String(w?.seq))} disabled={!w}>
            提交记录
          </Btn>
          <span className="grow" />
          <Btn onClick={back}>返回</Btn>
        </>
      }
    >
      {w ? (
        <div className="stack">
          <div className="spread">
            <Tabs
              options={[
                ['diff', '与基准对比'],
                ['body', '原文'],
              ]}
              value={k}
              onChange={K}
            />
            <Clip text={k === 'diff' ? w.diff : w.body} />
          </div>
          <CodeView value={k === 'diff' ? w.diff : w.body} patch={k === 'diff'} />
        </div>
      ) : (
        <Wait err={err} />
      )}
    </Panel>
  )
}
type PreviewResult = { key: string; label: string; changes: FileOp[] }
export function Preview({ data }: Popup) {
  const u = useUI(),
    p = useP()
  const [selected, S] = useState<string[]>([]),
    [file, F] = useState(''),
    [version, V] = useState(0),
    [ok, O] = useState(false)
  const { value: v, err } = useRequest<PreviewResult>('preview', { ...data }, [version])
  const available = (v?.changes || []).filter((x) => x.mode !== 'conflict' && x.mode !== 'skip')
  const selectedOps = available.filter((x) => selected.includes(x.file)),
    remove = selectedOps.filter((x) => x.mode === 'remove')
  const { value: text, err: failed } = useRequest<string>(
    'preview.diff',
    { key: v?.key, file },
    [],
    !!v && !!file,
  )
  const toggle = (f: string) => {
    O(false)
    S(selected.includes(f) ? selected.filter((k) => k !== f) : [...selected, f])
  }
  const apply = async () => {
    const t = await act('apply', { key: v?.key, selected: selectedOps.map((x) => x.file) })
    await replay()
    toast('已写入 ' + t.count + ' 项，操作前快照 #' + t.backup)
    popup('event', String(t.seq))
  }
  const select = (include: boolean) => {
    O(false)
    S(include ? available.filter((x) => x.mode !== 'remove').map((x) => x.file) : [])
  }
  return (
    <Panel
      title={v?.label || '预览工作目录变更'}
      icon={GitCompare}
      wide
      sub={p.path}
      actions={
        <Btn
          title="重新对比"
          icon={RefreshCcw}
          tone="flat"
          onClick={() => {
            S([])
            O(false)
            F('')
            V(version + 1)
          }}
        />
      }
      footer={
        <>
          <div className="grow">
            <small>
              选中 {selectedOps.length} 项{remove.length ? ' · 含移除 ' + remove.length + ' 项' : ''}
            </small>
          </div>
          <Btn tone="flat" onClick={back}>
            取消
          </Btn>
          <Btn
            tone={remove.length ? 'danger' : 'main'}
            icon={Save}
            onClick={apply}
            disabled={!selectedOps.length || !ok}
          >
            写入工作目录
          </Btn>
        </>
      }
    >
      {!v ? (
        <Wait err={err} />
      ) : !v.changes.length ? (
        <Empty icon={CheckCircle} title="没有需要写入的变更" desc="目标版本与本地已记录的文件内容一致。" />
      ) : (
        <div className="stack">
          <div className="hint gold">
            即将修改实时项目目录。系统会在写入前保存快照并再次校验文件。历史记录、讨论和任务状态保持不变。
            {u.seq ? '写入后将退出回放。' : ''}
          </div>
          <div className="spread">
            <small>
              {v.changes.length} 项差异 · {v.changes.length - available.length} 项冲突
            </small>
            <div className="line">
              <Btn small tone="flat" onClick={() => select(true)}>
                勾选新增与修改
              </Btn>
              <Btn small tone="flat" onClick={() => select(false)}>
                清空
              </Btn>
            </div>
          </div>
          <div className="change-items scroll">
            {v.changes.map((x) => (
              <div className={'change-item ' + (file === x.file ? 'picked' : '')} key={x.file}>
                <input
                  type="checkbox"
                  aria-label={'选择 ' + x.file}
                  disabled={x.mode === 'conflict' || x.mode === 'skip'}
                  checked={selected.includes(x.file)}
                  onChange={() => toggle(x.file)}
                />
                <button className="grow" onClick={() => F(file === x.file ? '' : x.file)}>
                  <Status color={mc[x.mode]}>{modes[x.mode]}</Status>
                  <div className="grow">
                    <span>{x.file}</span>
                    {x.why && <small>{x.why}</small>}
                  </div>
                  <small>{bytes(x.size)}</small>
                  <ChevronRight size={14} />
                </button>
              </div>
            ))}
          </div>
          {file && (
            <div key={file}>
              <h3 className="cut">{file}</h3>
              {text != null ? <CodeView value={text} patch /> : <Wait err={failed} />}
            </div>
          )}
          <Check value={ok} disabled={!selectedOps.length} onChange={O}>
            我已经核对所选文件，确认要把它们写入实时工作目录
            {remove.length ? '，包括移除 ' + remove.length + ' 项' : ''}。
          </Check>
        </div>
      )}
    </Panel>
  )
}

export function SearchPanel() {
  const u = useUI(),
    p = u.snap.project,
    [q, Q] = useState('')
  const files = useRequest<FileEntry[]>('files', {}, [p?.cursor], !!p)
  const logs = useRequest<LogEntry[]>('history', { q, before: u.seq, limit: 10 }, [p?.cursor], !!p && !!q)
  const items: { name: string; sub: string; open: () => any }[] = []
  const add = (name: string, sub: string, open: () => any, ...keys: string[]) => {
    if (items.length < 70 && contains(q, name, sub, ...keys)) items.push({ name, sub, open })
  }
  if (!p || q)
    u.snap.projects
      .filter((x) => !x.archive && x.id !== p?.id)
      .forEach((x) => add(x.name, '项目', () => openProject(x.id), x.desc))
  if (p) {
    if (!q) {
      for (const [name, key] of [
        ['任务草稿', 'drafts'],
        ['会议室', 'rooms'],
        ['交付中心', 'deliveries'],
        ['公共记忆', 'memory'],
        ['项目文件', 'files'],
        ['操作记录', 'logs'],
      ])
        add(name, '项目入口', () => replace(key))
    } else {
      for (const t of p.threads) {
        add(t.title, '线程 · ' + label(t.actor), () => replace('thread', t.id), t.scope)
        for (const n of t.nodes)
          add(
            n.name,
            '节点 · ' + t.title,
            () => replace('node', n.id, { thread: t.id }),
            n.desc,
            n.result || '',
          )
      }
      for (const g of p.groups) add(g.title, '项目任务', () => replace('group', g.id), g.goal)
      for (const d of p.drafts) add(d.title, '草稿', () => replace('draft', d.id), d.goal)
      for (const a of p.agents) add(a.name, '成员 · ' + a.source, () => replace('member', a.id), a.expertise)
      for (const r of p.rooms)
        add(
          r.title,
          r.private ? '私聊' : '公共会议',
          () => replace('room', r.id),
          ...r.messages.map((m) => m.text),
        )
      for (const m of p.memory.slice().reverse())
        add(m.body, '记忆 · ' + label(m.by), () => replace('note', m.id))
      for (const f of files.value || []) add(f.file, '文件', () => replace('file', f.file))
      for (const l of logs.value || []) add(l.title, '事件 #' + l.seq, () => replace('event', String(l.seq)))
    }
  }
  return (
    <Panel title="快速查找" icon={Search} sub={p ? p.name + ' · 当前项目与其他项目名称' : '全部项目'}>
      <div className="stack">
        <div
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && items[0]) run(items[0].open)
          }}
        >
          <Filter
            q={q}
            set={Q}
            focus
            placeholder={p ? '搜索任务、成员、讨论、记忆、文件和事件' : '查找项目'}
          />
        </div>
        <div>
          {items.slice(0, 60).map(({ name, sub, open }, i) => (
            <Row
              icon={ArrowUpRight}
              title={<span className="cut search-result">{name}</span>}
              sub={sub}
              key={i}
              onClick={open}
            />
          ))}
          {!items.length && <Empty title="没有匹配的结果" icon={FileSearch} />}
        </div>
      </div>
    </Panel>
  )
}
