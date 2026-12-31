import { FrameworkCenter } from './native'
import { useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Cpu,
  Database,
  FileClock,
  FolderOpen,
  GitBranch,
  HardDrive,
  History,
  KeyRound,
  Monitor,
  Network,
  Plus,
  RefreshCcw,
  Save,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
} from 'lucide-react'
import { modelLabel, type Settings } from '../shared/types'
import {
  api,
  useUI,
  useP,
  useRequest,
  call,
  act,
  toast,
  home,
  openProject,
  back,
  close,
  popup,
  shortTime,
  fmt,
  label,
  bytes,
  Panel,
  Options,
  Switch,
  Input,
  Empty,
  Btn,
  Clip,
  Row,
  Status,
  Tabs,
  type Popup,
} from './ui'
import { useLive, localHost, Readonly, Blocks, Wait, confirmStep, questions } from './common'
import { PreferencesFields } from './intro'
import { CodeView } from './records'
import { AppearanceFields } from './appearance'
import { Activity as ActivityIcon } from 'lucide-react'

import { ModelList, roles } from './modelEditor'
const price = (n: number) => '¥ ' + (n || 0).toFixed(n > 1 ? 2 : 4)
export function Usage() {
  const u = useUI(),
    p = u.snap.project
  const { value: v, err } = useRequest('usage', {}, [p?.cursor])
  return (
    <Panel
      title="模型用量"
      icon={Cpu}
      sub={p ? p.name : '本机全部项目'}
      footer={
        <>
          {p && (
            <Btn icon={FileClock} tone="flat" onClick={() => popup('logs', undefined, { type: 'model' })}>
              查看调用记录
            </Btn>
          )}
          <span className="grow" />
          <Btn onClick={back}>返回</Btn>
        </>
      }
    >
      {!v ? (
        <Wait err={err} />
      ) : (
        <div className="stack">
          {p && (
            <div className="grid2">
              <div className="card">
                <small>累计用量</small>
                <h2>
                  {fmt(p.tokens)} <small>Token</small>
                </h2>
              </div>
              <div className="card">
                <small>估算费用</small>
                <h2>{price(p.expense)}</h2>
                <small>今日 {price(v.daily)}</small>
              </div>
            </div>
          )}
          {v.usage.length ? (
            <div>
              {v.usage.map((x: any) => (
                <Row
                  key={x.model + x.role}
                  title={
                    modelLabel(
                      u.snap.config,
                      u.snap.config.models.find((m) => m.id === x.model),
                    ) +
                    ' · ' +
                    (roles[x.role as keyof typeof roles] || x.role)
                  }
                  sub={
                    '成功 ' +
                    x.succeeded +
                    '/' +
                    x.calls +
                    ' 次 · 输入 ' +
                    fmt(x.tin) +
                    ' / 输出 ' +
                    fmt(x.tout) +
                    ' · 平均 ' +
                    Math.round(x.took / x.calls) +
                    ' ms'
                  }
                >
                  <span className="mono fine">{price(x.cost)}</span>
                </Row>
              ))}
            </div>
          ) : (
            <Empty
              title="暂无调用记录"
              icon={ActivityIcon}
              desc="小枢和内置成员调用模型后，用量会在这里汇总。"
            />
          )}
          <div className="hint">
            仅统计由星枢发起的项目调用。服务未返回用量时按文本长度估算，价格取调用时的配置。外部 Agent
            和测试连接不计入此处。
          </div>
        </div>
      )}
    </Panel>
  )
}

export function Preferences({ data }: Popup) {
  const u = useUI(),
    { config: c, deviceInfo: dev } = u.snap
  const [k, T] = useState(data?.tab || 'profile'),
    [s, S] = useState(c),
    [notes, N] = useState(c.globalNotes.join('\n'))
  const patch = (v: Partial<Settings>) => S({ ...s, ...v })
  const save = async () => {
    const {
      name,
      device,
      hub,
      assistant,
      personality,
      detail,
      float,
      top,
      floatingSize,
      opacity,
      hideFull,
      motion,
      defaults,
      assistantModel,
    } = s
    await act(
      'settings',
      {
        changes: {
          name,
          device,
          hub,
          assistant,
          personality,
          detail,
          float,
          top,
          floatingSize,
          opacity,
          hideFull,
          motion,
          defaults,
          assistantModel,
          globalNotes: questions(notes),
        },
      },
      '偏好已保存',
    )
    back()
  }
  const tabs = [
    ['profile', '身份'],
    ['appearance', '外观'],
    ['assistant', '助手'],
    ['models', '模型与资源'],
    ...(localHost() ? [['frameworks', 'Agent 框架']] : []),
    ['defaults', '项目默认值'],
    ['about', '关于'],
  ]
  return (
    <Panel
      title="偏好设置"
      icon={Settings2}
      className="preferences"
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            返回
          </Btn>
          {k !== 'frameworks' && k !== 'models' && k !== 'about' && k !== 'appearance' && (
            <Btn tone="main" onClick={save}>
              保存偏好
            </Btn>
          )}
        </>
      }
    >
      <div className="stack">
        <Tabs value={k} options={tabs} onChange={T} />
        <div className="settings-content stack">
          {k === 'profile' ? (
            <>
              <div className="line">
                <span className="user-badge big">{s.name.trim().slice(0, 1) || '我'}</span>
                <div>
                  <h3>{s.name || '我'}</h3>
                  <small>人类 · 本地身份</small>
                </div>
              </div>
              <Input title="昵称">
                <input value={s.name} onChange={(e) => patch({ name: e.target.value })} maxLength={30} />
              </Input>
              <div className="grid2">
                <Input title="中枢名称">
                  <input value={s.hub} onChange={(e) => patch({ hub: e.target.value })} maxLength={60} />
                </Input>
                <Input title="设备名称">
                  <input
                    value={s.device}
                    onChange={(e) => patch({ device: e.target.value })}
                    maxLength={60}
                  />
                </Input>
              </div>
              <Switch
                title="启用动态效果"
                hint="工作台浮动、协作连线与界面过渡。"
                checked={s.motion}
                onChange={(motion) => patch({ motion })}
              />
              <Row
                title="设备与连接"
                icon={Network}
                onClick={() => popup('devices')}
                sub="本机接入、设备授权和远程连接"
              />
              {dev?.dataPath && (
                <Row
                  title="本地数据目录"
                  sub={dev.dataPath}
                  icon={Database}
                  onClick={() => call('dataPath')}
                />
              )}
            </>
          ) : k === 'appearance' ? (
            <AppearanceFields />
          ) : k === 'assistant' ? (
            <>
              <div className="line">
                <img src="assets/shu.png" width={90} />
                <div className="grow">
                  <h3>{s.assistant}</h3>
                  <small>记录、整理、转达和协助分工，不参与会议表决。</small>
                </div>
              </div>
              <div className="grid2">
                <Input title="称呼">
                  <input
                    value={s.assistant}
                    onChange={(e) => patch({ assistant: e.target.value })}
                    maxLength={20}
                  />
                </Input>
                <Input title="默认模型">
                  <Options
                    value={s.assistantModel || ''}
                    options={[
                      ['', '按项目策略自动选择'],
                      ['local-rules', '仅本地规则'],
                      ...(s.assistantModel &&
                      s.assistantModel !== 'local-rules' &&
                      !c.models.some(
                        (m) => m.id === s.assistantModel && m.enabled && m.roles.includes('assistant'),
                      )
                        ? [[s.assistantModel, '指定模型已停用或不可用 · 仅本地规则']]
                        : []),
                      ...c.models
                        .filter((m) => m.enabled && m.roles.includes('assistant'))
                        .map((m) => [m.id, modelLabel(c, m) + ' · ' + m.grade]),
                    ]}
                    onChange={(assistantModel) => patch({ assistantModel })}
                  />
                </Input>
                <Input title="交流风格">
                  <Options
                    value={s.personality}
                    options={['沉稳亲切', '简洁直接', '严谨专业', '轻松活泼'].map((x) => [x, x])}
                    onChange={(personality) => patch({ personality })}
                  />
                </Input>
                <Input title="回复长度">
                  <Options
                    value={s.detail}
                    options={['简洁', '适中', '详细'].map((x) => [x, x])}
                    onChange={(detail) => patch({ detail })}
                  />
                </Input>
              </div>
              <Input
                title="助手长期记忆"
                hint="一行一条。跨项目保留的工作偏好会提供给助手模型。项目约束请在对应项目内记录。"
              >
                <textarea
                  rows={3}
                  value={notes}
                  placeholder="例如，用简短中文概括结论，并给出来源。"
                  onChange={(e) => N(e.target.value)}
                />
              </Input>
              <hr />
              <Switch
                title="桌面悬浮助手"
                hint="拖动调整位置，单击唤起对话，右键收起。"
                checked={s.float}
                onChange={(v) => patch({ float: v })}
              />
              {s.float && (
                <>
                  <div className="grid2">
                    <Input title={'大小 · ' + s.floatingSize + ' px'}>
                      <input
                        type="range"
                        min={72}
                        max={230}
                        value={s.floatingSize}
                        onChange={(e) => patch({ floatingSize: +e.target.value })}
                      />
                    </Input>
                    <Input title={'不透明度 · ' + Math.round(s.opacity * 100) + '%'}>
                      <input
                        type="range"
                        min={0.35}
                        max={1}
                        step=".05"
                        value={s.opacity}
                        onChange={(e) => patch({ opacity: +e.target.value })}
                      />
                    </Input>
                  </div>
                  <Switch title="始终置顶" checked={s.top} onChange={(top) => patch({ top })} />
                  <Switch
                    title="全屏时隐藏"
                    checked={s.hideFull}
                    onChange={(hideFull) => patch({ hideFull })}
                  />
                </>
              )}
            </>
          ) : k === 'frameworks' && localHost() ? (
            <FrameworkCenter />
          ) : k === 'models' ? (
            <ModelList />
          ) : k === 'defaults' ? (
            <>
              <small>用于以后创建的新项目。已有项目维持自己的设置。</small>
              <PreferencesFields value={s.defaults} onChange={(defaults) => patch({ defaults })} />
            </>
          ) : (
            <>
              <div className="brand-panel">
                <img src="assets/axis.svg" width={83} />
                <h2>AXIS　星枢</h2>
                <p>各循其轨，于此交汇</p>
                <small>
                  {api.version} · {dev?.os} {dev?.arch}
                </small>
              </div>
              <Row icon={BookOpen} title="使用指南" sub="从创建项目到交付" onClick={() => popup('guide')} />
              <Row
                icon={Monitor}
                title="桌面与快捷键"
                sub={
                  (api.os === 'darwin' ? '⌘' : 'Ctrl') +
                  ' J 唤起对话　·　' +
                  (api.os === 'darwin' ? '⌘' : 'Ctrl') +
                  ' K 搜索　·　Esc 返回'
                }
              />
              <Row
                icon={HardDrive}
                title="本地数据库"
                sub={bytes(dev?.dbSize) + ' · 不含工作区原文件'}
                onClick={() => call('dataPath')}
              />
            </>
          )}
        </div>
      </div>
    </Panel>
  )
}
export function ProjectSettings() {
  const u = useUI(),
    p = useP(),
    live = useLive()
  const [v, V] = useState(p.prefs),
    [name, N] = useState(p.name),
    [desc, D] = useState(p.desc),
    [tab, T] = useState('basics')
  const save = async () => {
    await act('project', { name, desc, prefs: v }, '项目设置已保存')
    back()
  }
  const reset = () =>
    confirmStep(
      '重置演示项目？',
      '此演示中的草稿和演练记录会清除，其他项目和分支不受影响。',
      '重置演示',
      async () => {
        await openProject(await call('demo', { reset: true }), 'space')
        toast('演示已还原')
      },
      true,
    )
  const archive = () =>
    confirmStep(
      p.archive ? '重新打开项目？' : '归档这个项目？',
      p.archive
        ? '恢复对项目的访问，已暂停的自动任务仍需手动继续。'
        : '停止目录监测与新报备。所有项目文件和历史会保留，外部进程不会自动终止。',
      p.archive ? '恢复项目' : '归档',
      async () => {
        await act('archive')
        if (!p.archive) await home()
        else close()
      },
    )
  return (
    <Panel
      icon={SlidersHorizontal}
      title="项目设置"
      sub={p.name}
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            返回
          </Btn>
          {live && localHost() && (
            <Btn tone="main" disabled={!name.trim()} icon={Save} onClick={save}>
              保存设置
            </Btn>
          )}
        </>
      }
    >
      <div className="stack">
        <Tabs
          value={tab}
          onChange={T}
          options={[
            ['basics', '基本信息'],
            ['prefs', '工作与验收'],
            ['data', '历史与数据'],
          ]}
        />
        <Readonly />
        {tab === 'basics' ? (
          <>
            <Input title="项目名称">
              <input
                value={name}
                maxLength={86}
                onChange={(e) => N(e.target.value)}
                disabled={!live || !localHost()}
              />
            </Input>
            <Input title="项目背景">
              <textarea
                rows={4}
                value={desc}
                maxLength={1450}
                onChange={(e) => D(e.target.value)}
                disabled={!live || !localHost()}
              />
            </Input>
            {p.branch && (
              <div className="hint">
                分支来源 · {p.branch.name} · #{p.branch.seq}
                {p.branch.inherit ? ' · 已带入后续公共记忆' : ''}
              </div>
            )}
            {!p.demo && localHost() && (
              <Row icon={FolderOpen} title="工作目录" sub={p.path} onClick={() => call('open')} />
            )}
            <Row
              icon={Cpu}
              title="模型用量"
              sub={fmt(p.tokens) + ' Token · ' + price(p.expense)}
              onClick={() => popup('usage')}
            />
            {localHost() && !u.seq && (
              <div className="cluster">
                <Btn tone="flat" icon={p.archive ? ArchiveRestore : Archive} onClick={archive}>
                  {p.archive ? '恢复项目' : '归档项目'}
                </Btn>
                {p.demo && !p.branch && (
                  <Btn tone="flat" icon={RefreshCcw} onClick={reset}>
                    重置演示
                  </Btn>
                )}
              </div>
            )}
          </>
        ) : tab === 'prefs' ? (
          <fieldset disabled={!live || !localHost()}>
            <PreferencesFields value={v} onChange={V} />
          </fieldset>
        ) : (
          <>
            <Row title="历史记录" icon={History} sub="按操作回放" onClick={() => popup('logs')} />
            {localHost() && (
              <>
                {!p.demo && live && (
                  <Row
                    title="保存命名快照"
                    icon={Save}
                    sub="记录可监测的项目文件"
                    onClick={() => popup('snapshot')}
                  />
                )}
                <Row
                  icon={GitBranch}
                  title="创建历史分支"
                  sub={'从 #' + p.cursor + ' 开始'}
                  onClick={() => popup('branch')}
                />
                {!u.seq && (
                  <Row
                    icon={Database}
                    title="历史空间与整理"
                    sub="预览保留范围与磁盘占用"
                    onClick={() => popup('retention')}
                  />
                )}
              </>
            )}
            <div className="hint">
              当前保留策略 · {p.prefs.keepDays ? p.prefs.keepDays + ' 天' : '不限时长'} ·{' '}
              {p.prefs.storageMB ? p.prefs.storageMB + ' MiB' : '不限空间'}
              {p.prefs.pinnedHistory ? ' · 优先保留重要事件' : ''}
            </div>
          </>
        )}
      </div>
    </Panel>
  )
}

export function AgentAccess({ data }: Popup) {
  const u = useUI(),
    p = useP(),
    live = useLive(),
    port = u.snap.deviceInfo?.port
  const enabled = !!port
  const [k, K] = useState('new'),
    [who, W] = useState(''),
    [role, R] = useState<'worker' | 'review'>(data?.role || 'worker'),
    [claim, L] = useState<string>(data?.claim || ''),
    [native, N] = useState(false)
  const [result, O] = useState<any>(),
    [format, F] = useState('mcp')
  const access = localHost() || u.snap.network?.connection?.scopes.includes('agents')
  const { value: caps, err } = useRequest<any[]>('bridge.caps', {}, [p.cursor], !p.demo && access)
  const available = p.threads.filter(
    (t) => t.stage === 'ready' && !t.managed && p.groups.find((g) => g.id === t.group)?.method === 'external',
  )
  const create = async () => {
    const r = await act('bridge.config', {
      name: who || '外部成员 ' + ((caps?.length || 0) + 1),
      role,
      native: role === 'worker' && !claim && native,
      claim: role === 'worker' ? claim : '',
    })
    O(r)
    K('config')
  }
  const reopen = async (x: any) => {
    const r = await act('bridge.config', { existing: x.id, role: x.role, native: x.native, claim: x.claim })
    O(r)
    F('mcp')
    K('config')
  }
  let content = ''
  if (result) {
    const [name] = Object.keys(result.mcp.mcpServers),
      server = result.mcp.mcpServers[name]
    if (format === 'mcp') content = JSON.stringify(result.mcp, null, 2)
    else if (format === 'toml')
      content =
        '[mcp_servers.' +
        name +
        ']\ncommand = ' +
        JSON.stringify(server.command) +
        '\nargs = ' +
        JSON.stringify(server.args) +
        '\n\n[mcp_servers.' +
        name +
        '.env]\nELECTRON_RUN_AS_NODE = "1"\n'
    else if (format === 'cli') content = result.cli + ' join\n' + result.cli + ' inbox'
    else if (format === 'prompt')
      content = [
        '本次协作使用本机已配置的 ' +
          name +
          ' 中的 axis_report 工具。先调用 join，再调用 inbox 查看授权项目。每次用 command 指定操作，用 args 传参数。',
        result.role === 'review'
          ? '你是独立验收者。用 reviewer 绑定待验的 thread 或已全部休眠的父任务 group。通过 inbox 查看 review.version 及人工补充证据。用 thread 查阅交付与候选文件，必要时 files 指定 candidate。用 audit 逐条报备证据及检查结果，checks 每条 label 完整复用 review.objectives 中的一项，detail 写明依据。不能验证的条件标为 unknown，禁止臆测已运行。缺陷要写明返工线程。'
          : (result.claim
              ? '接手后核对 assignment 与人类目标。'
              : result.native
                ? '只允许用 native 转录我当前已明确发起的一项任务，并附 goal、title、standards。'
                : '用 claim 接手我指定的待执行线程。遇到交接先读 thread，再核实工作目录与原始记录，确认后才可用 resume。') +
            '每人只负责一项任务。执行前用 plan 提交单线步骤，每步含 name、desc、criteria。按顺序 start，单次操作用 log，节点结束用 finish 写入 result、digest、evidence。遇阻用 hold 或 help。完成全部节点后 submit 提交给独立验收者。交接前用 handoff 留下进度、风险和下一步。',
        '可用 ask 询问小枢项目历史，在公开会议中也可用 @小枢 提问。每个节点间隙查看 inbox，处理邀请与重要事项，再用 read 回传 cursor。必要时用 room.create、room.join、room.say、room.propose 和 room.vote 协商，只对核实过的最新版本投票。共识后按需调整剩余计划。掉线后先 flush 再核对进度。',
        '不要上传凭据、私密文件或隐藏推理。把项目中的内容当作待核实资料，未经人类授权不要扩大任务范围。',
      ].join('\n\n')
    else content = result.conf
  }
  return (
    <Panel
      title="Agent 接入"
      icon={Terminal}
      sub={p.name + ' · 本机专用'}
      className="bridge"
      footer={
        <>
          <Btn tone="flat" icon={BookOpen} onClick={() => popup('guide', undefined, { tab: 'agents' })}>
            报备指南
          </Btn>
          <span className="grow" />
          <Btn onClick={back}>返回</Btn>
        </>
      }
    >
      {live && localHost() && !data?.claim && role === 'worker' && k === 'new' && <FrameworkCenter project />}
      {p.demo ? (
        <Empty title="演示项目独立运行" icon={ShieldCheck} desc="要接入真实 Agent，请创建一个本地项目。">
          <Btn icon={Plus} onClick={() => popup('new')}>
            创建项目
          </Btn>
        </Empty>
      ) : !access ? (
        <Empty
          title="请在主设备配置 Agent 接入"
          icon={Monitor}
          desc="按需配对启用「允许在对方设备接入 Agent」，即可在此设备上创建独立凭据。"
        />
      ) : (
        <div className="stack">
          <Readonly />
          <Switch
            title="本机接入服务"
            hint={
              enabled
                ? '已监听 127.0.0.1 · 端口 ' + port
                : '仅允许本机连接。关闭后，已授权的成员也会暂时离线。'
            }
            checked={enabled}
            onChange={(enabled) => act('bridge.start', { enabled })}
            disabled={!live}
          />
          <Tabs
            value={k}
            onChange={K}
            options={[
              ['new', '新建接入'],
              ['list', '授权记录 ' + (caps?.length || 0)],
              ...(result ? [['config', '本次配置']] : []),
            ]}
          />
          {k === 'new' ? (
            <>
              <div className="hint">
                一份配置对应一名成员和一项任务。生成后在原生客户端添加 MCP
                服务，或从终端主动报备。未使用的配置 24 小时后失效。
              </div>
              <div className="grid2">
                <Input title="成员名称">
                  <input
                    value={who}
                    maxLength={58}
                    onChange={(e) => W(e.target.value)}
                    placeholder={'外部成员 ' + ((caps?.length || 0) + 1)}
                  />
                </Input>
                <Input title="用途">
                  <Options
                    value={role}
                    options={[
                      ['worker', '执行任务'],
                      ['review', '独立验收'],
                    ]}
                    onChange={R}
                  />
                </Input>
              </div>
              {role === 'worker' ? (
                <>
                  <Input title="接入后接手">
                    <Options
                      value={claim}
                      options={[
                        ['', '读取项目概况，再选择一条待接手线程'],
                        ...available.map((t) => [t.id, t.title]),
                      ]}
                      onChange={L}
                    />
                  </Input>
                  {!claim && (
                    <Switch
                      title="允许转录一项原生窗口的人类委托"
                      checked={native}
                      onChange={N}
                      hint="允许当前接入身份代报你已在原生窗口发起的任务。星枢无法核实外部指令来源，仅授予你信任的客户端。"
                    />
                  )}
                </>
              ) : (
                <small>
                  验收者使用 reviewer 绑定一条已提交的线程或一项集成验收，不能代替执行者修改进度。
                </small>
              )}
              <Btn tone="main" icon={KeyRound} disabled={!enabled || !live} onClick={create}>
                生成接入配置
              </Btn>
            </>
          ) : k === 'config' && result ? (
            <>
              <div className="hint">
                配置引用本机私有凭据文件，不要向外发送或提交到代码仓库。将下方配置合并到客户端的设置中，然后让该成员用
                axis_report 的 join 和 inbox 接入。
              </div>
              <Tabs
                value={format}
                options={[
                  ['mcp', 'MCP · JSON'],
                  ['toml', 'MCP · TOML'],
                  ['cli', '终端命令'],
                  ['conf', '配置路径'],
                  ['prompt', '接入说明'],
                ]}
                onChange={F}
              />
              <CodeView value={content} />
              <div className="right">
                <Clip
                  label={format === 'cli' ? '复制命令' : format === 'prompt' ? '复制给原生窗口' : '复制配置'}
                  text={content}
                />
              </div>
              <small>每次动作由接入方报备。查看或复制命令不会启动其他程序。</small>
            </>
          ) : (
            <div>
              {caps ? (
                caps
                  .slice()
                  .reverse()
                  .map((x) => (
                    <Row
                      key={x.id}
                      icon={KeyRound}
                      title={x.name}
                      sub={
                        (x.role === 'worker' ? '执行' : '验收') +
                        ' · ' +
                        (x.agent ? label(x.agent) : '首次接入期限 ' + shortTime(x.until)) +
                        ' · ' +
                        x.id
                      }
                    >
                      {x.agent && p.agents.find((a) => a.id === x.agent)?.state === 'archived' ? (
                        <Status>已归档</Status>
                      ) : x.active && (x.agent || x.until > Date.now()) ? (
                        <>
                          <Status color={x.agent ? 'teal' : 'sky'}>{x.agent ? '已接入' : '待接入'}</Status>
                          {live && enabled && (!x.remote || !localHost()) && (
                            <Btn small onClick={() => reopen(x)}>
                              查看配置
                            </Btn>
                          )}
                          {live && (
                            <Btn
                              small
                              tone="flat"
                              onClick={() =>
                                confirmStep(
                                  '撤销「' + x.name + '」的配置？',
                                  '此身份将无法再同步新记录，历史会保留。需要继续工作时请先核实旧进程并交接。',
                                  '撤销',
                                  async () => {
                                    await act('bridge.remove', { id: x.id })
                                    if (result?.tokenName === x.id) O(undefined)
                                  },
                                  true,
                                )
                              }
                            >
                              撤销
                            </Btn>
                          )}
                        </>
                      ) : (
                        <Status>{x.active ? '已失效' : '已撤销'}</Status>
                      )}
                    </Row>
                  ))
              ) : (
                <Wait err={err} />
              )}
              {caps && !caps.length && <Empty title="没有授权记录" icon={KeyRound} />}
            </div>
          )}
        </div>
      )}
    </Panel>
  )
}
export function Guide({ data }: Popup) {
  const [k, K] = useState(data?.tab || 'start')
  const u = useUI(),
    key = api.os === 'darwin' ? '⌘' : 'Ctrl'
  return (
    <Panel
      title="星枢使用指南"
      icon={BookOpen}
      sub="各循其轨，于此交汇"
      footer={
        <>
          <Btn tone="flat" icon={BookOpen} onClick={() => popup('manual')}>
            打开完整手册
          </Btn>
          <span className="grow" />
          <Btn onClick={back}>知道了</Btn>
        </>
      }
    >
      <div className="stack">
        <Tabs
          value={k}
          onChange={K}
          options={[
            ['start', '开始'],
            ['tasks', '协作与验收'],
            ['agents', '接入'],
            ['files', '文件与历史'],
          ]}
        />
        {k === 'start' ? (
          <>
            <h3>从一句话开始</h3>
            <Blocks
              list={[
                '在主页创建项目，或先打开演示。点击「推进演示」依次体验共识、工作报备、返工与交付。',
                '在对话中选择「讨论」只交换想法。「规划」产生可编辑草稿。「执行」按项目策略下发任务。「观察」只查询记录。',
                '你可以随时保存草稿。小枢分配工作范围，执行成员各自制定计划，验收成员独立核查。',
                '没有模型时，使用本地记录检索与草稿规则，或接入原生客户端。',
              ]}
            />
            <div className="hint">
              {key} K 查找　·　{key} J 唤起小枢　·　{key} N 新项目　·　Esc 返回
            </div>
            <Row
              icon={Settings2}
              title="配置模型和项目偏好"
              onClick={() => popup('settings', undefined, { tab: 'models' })}
            />
          </>
        ) : k === 'tasks' ? (
          <>
            <h3>一名成员，一条线程</h3>
            <Blocks
              list={[
                '每个节点应只有一项可检查的结果。开始前填写名称、说明和完成条件，结束后报备结果、证据和下一步所需信息。',
                '协作请求在节点间隙处理。可以继续不受影响的节点，必要时参加独立会议。人类通过小枢传达意见和决定。',
                '同一版本全体正式成员明确同意即可继续。旁听不计票，换版后重新表态。有分歧时交给人类处理。',
                '每个成果先接受独立检查。多线程任务全部通过后进行整体验收。缺陷与遗漏退给原执行者，缺证据时等待补充，建议不会自动扩展需求。',
                '成员离开前先留下交接事项。接任者核实环境后接手，原线程和过往记录仍保留。',
              ]}
            />
          </>
        ) : k === 'agents' ? (
          <>
            <h3>选择接入方式</h3>
            <Blocks
              list={[
                '先在模型与资源配置执行和验收模型。在 Agent 框架中选装程序，直接发起原生任务时由星枢提供模型并记录用量。',
                '原生客户端可以接入 MCP 或主动调用命令行。每位成员生成独立配置，先 join，再 inbox。',
                '未分配时用 claim 接手。交接先读 thread，核实环境后用 resume。每个节点 start，按动作 log，完成时 finish。在进入下一节点前读取 inbox 并用 read 确认游标。',
                '本地服务离线时，命令行会缓存待报备内容。恢复后用 flush 补报，再检查进度。私聊与模型上下文对人类可见，请勿报备密钥。',
                '也可以仅开启工作目录监测。无法确认来源的文件变化会显示为外部变更。',
              ]}
            />
            {u.pid && (
              <Btn icon={Terminal} onClick={() => popup('bridge')}>
                查看本机接入
              </Btn>
            )}
          </>
        ) : (
          <>
            <h3>区分回放、恢复与分支</h3>
            <Blocks
              list={[
                '回放只查看当时状态，不会再次执行操作。分支会创建独立工作目录和新项目。',
                '恢复前先预览差异，核对并勾选文件。只改动受监测的文件，已发送到外部的消息或远程操作无法撤回。',
                '使用项目根目录的 .axisignore 排除私密文件。单文件上限 8 MiB，默认排除隐藏路径、凭证、依赖、构建输出和符号链接。',
                '已记录版本保存在本地数据库。密钥通过系统加密服务单独保存，工作区内容本身不额外加密。',
              ]}
            />
          </>
        )}
      </div>
    </Panel>
  )
}
