import { useState, useEffect, useRef } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GraduationCap,
  History,
  House,
  Monitor,
  Network,
  Orbit,
  Play,
  Plus,
  Settings2,
  ShieldCheck,
} from 'lucide-react'
import {
  call,
  api,
  popup,
  useUI,
  openProject,
  put,
  home,
  close,
  Btn,
  Tabs,
  Switch,
  Options,
  Panel,
  Input,
  Row,
  Status,
  Logo,
  Empty,
  run,
  shortTime,
  IntroShield,
} from './ui'
import { modelLabel, type Preferences, type Settings } from '../shared/types'
import { SavedModels } from './modelEditor'
import { AppearanceButton } from './appearance'
export function Stars({ density = 1 }: { density?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    function render() {
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        d = Math.min(window.devicePixelRatio, 2)
      canvas.width = w * d
      canvas.height = h * d
      const ctx = canvas.getContext('2d')!
      ctx.scale(d, d)
      let seed = 55013
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
      for (let i = 0; i < ((w * h) / 1560) * density; i++) {
        const x = w * rnd(),
          y = h * rnd(),
          t = rnd(),
          s = 0.2 + 0.88 * rnd() ** 2
        ctx.fillStyle = `rgba(${t < 0.12 ? '107,247,229' : '185,213,249'},${rnd() * 0.62 + 0.16})`
        ctx.beginPath()
        ctx.arc(x, y, s, 0, Math.PI * 2)
        ctx.fill()
        if (rnd() > 0.991) {
          const g = ctx.createRadialGradient(x, y, 0, x, y, 6)
          g.addColorStop(0, '#bbeeff60')
          g.addColorStop(1, '#1fadc700')
          ctx.fillStyle = g
          ctx.fillRect(x - 7, y - 7, 14, 14)
        }
      }
    }
    const ob = new ResizeObserver(render)
    ob.observe(canvas)
    return () => ob.disconnect()
  }, [density])
  return <canvas ref={ref} className="stars" />
}
function WindowHead() {
  const { snap } = useUI()
  return (
    <header className={'intro-bar ' + api.os}>
      <Logo />
      <span>星枢</span>
      <span className="grow" />
      <button onClick={() => popup('devices')} className="intro-device">
        <Monitor size={15} />
        {snap.network?.remote ? '远程 · ' : ''}
        {snap.config.device}
        {!!snap.network?.host?.pending.length && <Status color="gold">请求配对</Status>}
      </button>
      <AppearanceButton />
      <Btn tone="flat" title="偏好设置" icon={Settings2} onClick={() => popup('settings')} />
    </header>
  )
}
export function OrbitArt({ small }: { small?: boolean }) {
  return (
    <div className={'orbits ' + (small ? 'compact' : '')}>
      <div className="glint" />
      <svg viewBox="0 0 740 740">
        <defs>
          <linearGradient id="orb" x2=".95" y2=".37">
            <stop stopColor="#85e8ea" stopOpacity="0.07" />
            <stop offset=".48" stopColor="#95cff3" stopOpacity=".34" />
            <stop offset="1" stopColor="#779dff" stopOpacity=".12" />
          </linearGradient>
          <radialGradient id="ball" fx=".35" fy=".3">
            <stop stopColor="#efffff" />
            <stop offset=".45" stopColor="#77f9e6" />
            <stop offset="1" stopColor="#30adae" />
          </radialGradient>
        </defs>
        {[268, 299, 340, 402].map((r, i) => (
          <circle
            key={r}
            cx="370"
            cy="370"
            r={r}
            stroke="url(#orb)"
            fill="none"
            opacity={i % 2 ? 0.56 : 1}
            strokeWidth=".75"
            strokeDasharray={i === 1 ? '2 7' : ''}
          />
        ))}
        <g transform="rotate(-21 370 370)" stroke="url(#orb)" fill="none">
          <ellipse cx="370" cy="370" rx="438" ry="180" />
          <ellipse cx="370" cy="370" rx="489" ry="213" opacity=".48" />
        </g>
        <path
          strokeWidth="1.4"
          d="M 72 176 L 89 188 M 622 146 L 637 131 M 80 562 L 97 550"
          stroke="#577390"
        />
        {[
          [177, 184, 3.7],
          [613, 553, 4],
          [316, 34, 2],
          [654, 274, 2.6],
          [176, 649, 2.5],
          [101, 370, 2],
          [355, 641, 2.4],
        ].map(([x, y, r]) => (
          <circle
            key={x}
            cx={x}
            cy={y}
            r={r}
            fill="url(#ball)"
            style={{ filter: 'drop-shadow(0 0 7px #31debc)' }}
          />
        ))}
      </svg>
      <img src="assets/shu.png" draggable={false} alt="小枢" />
    </div>
  )
}
export async function enterDemo(reset = false) {
  const pid = await call('demo', { reset })
  await openProject(pid, 'space')
}
export function Welcome() {
  const { snap } = useUI()
  const c = snap.config
  const [step, go] = useState(0),
    [user, set] = useState({ ...c })
  const patch = (v: Partial<Settings>) => set({ ...user, ...v })
  const finish = async (create = false) => {
    await call('settings', {
      changes: {
        name: user.name.trim() || '我',
        hub: user.hub,
        device: user.device,
        assistant: user.assistant,
        float: user.float,
        globalNotes: user.globalNotes,
        personality: user.personality,
        defaults: user.defaults,
        started: true,
      },
    })
    await home()
    if (create) popup('new')
  }
  return (
    <main className="welcome">
      <Stars density={1.3} />
      <WindowHead />
      {step === 0 ? (
        <div className="welcome-layout">
          <section className="hello">
            <div className="brand-kicker">
              <i /> 各循其轨，于此交汇
            </div>
            <h1>
              你好，我是<span>{c.assistant}</span>
              <b>。</b>
            </h1>
            <p>
              这里是星枢，属于你和 Agent 的协作空间。
              <br />
              带上完整的计划，或是一个刚刚冒出的想法。
            </p>
            <div className="line welcome-actions">
              <Btn tone="main" end={ArrowRight} onClick={() => go(1)}>
                创建我的中枢
              </Btn>
              <Btn icon={Play} onClick={() => enterDemo()}>
                体验演示项目
              </Btn>
            </div>
            <Btn
              tone="flat"
              icon={Network}
              end={ChevronRight}
              onClick={() => popup('devices', undefined, { join: true })}
            >
              连接已有中枢
            </Btn>
          </section>
          <div className="hello-art">
            <OrbitArt />
          </div>
        </div>
      ) : (
        <div className="init-layout">
          <div className="init-nav">
            <Btn tone="flat" icon={ArrowLeft} onClick={() => go(step - 1)}>
              上一步
            </Btn>
            <nav>
              {['本地身份', '认识小枢', '模型接入', '工作偏好'].map((s, i) => (
                <button
                  key={s}
                  className={i + 1 === step ? 'here' : ''}
                  disabled={step < i + 1}
                  onClick={() => go(i + 1)}
                >
                  <span>{step > i + 1 ? <Check size={16} /> : i + 1}</span>
                  {s}
                </button>
              ))}
            </nav>
            <img src="assets/shu.png" />
          </div>
          <section className="init card">
            <div className="scroll stack" key={step}>
              {step === 1 ? (
                <>
                  <h1>怎么称呼你？</h1>
                  <p className="muted">身份、工作记录和项目历史保存在这台设备上。</p>
                  <Input title="你的名字">
                    <input
                      autoFocus
                      placeholder="输入昵称"
                      value={user.name === '我' ? '' : user.name}
                      maxLength={30}
                      onChange={(e) => patch({ name: e.target.value })}
                    />
                  </Input>
                  <Input title="中枢名称">
                    <input value={user.hub} maxLength={60} onChange={(e) => patch({ hub: e.target.value })} />
                  </Input>
                  <Input title="这台设备">
                    <input
                      value={user.device}
                      maxLength={60}
                      onChange={(e) => patch({ device: e.target.value })}
                    />
                  </Input>
                  <small>数据位置　{snap.deviceInfo?.dataPath}</small>
                </>
              ) : step === 2 ? (
                <>
                  <h1>设定你的助手</h1>
                  <p className="muted">不同项目之间，始终是熟悉的伙伴。</p>
                  <Input title="助手称呼">
                    <input
                      value={user.assistant}
                      maxLength={12}
                      onChange={(e) => patch({ assistant: e.target.value })}
                    />
                  </Input>
                  <Input title="交流风格">
                    <Options
                      value={user.personality}
                      options={['沉稳亲切', '简洁直接', '严谨专业', '轻松活泼'].map((s) => [s, s])}
                      onChange={(personality) => patch({ personality })}
                    />
                  </Input>
                  <Input title="想让助手长期记住的工作偏好（可选）">
                    <textarea
                      placeholder="例如，重要决定附上原始记录。"
                      value={user.globalNotes.join('\n')}
                      onChange={(e) => patch({ globalNotes: e.target.value.split('\n') })}
                    />
                  </Input>
                  <Switch
                    title="启用桌面悬浮助手"
                    hint="收起主窗口后，仍可以从桌面唤起对话。"
                    checked={user.float}
                    onChange={(v) => patch({ float: v })}
                  />
                </>
              ) : step === 3 ? (
                <>
                  <h1>选择可用模型</h1>
                  <p className="muted">
                    可以先跳过。未配置时仍可记录文件、接入外部窗口、整理草稿和回放历史。
                  </p>
                  <SavedModels />
                  <Btn icon={Plus} onClick={() => popup('model')}>
                    添加模型服务
                  </Btn>
                  <IntroShield>
                    支持聊天兼容服务、本地 Ollama、Responses 和
                    Messages。填写地址和凭据后，可获取上游列表并为每个模型单独设置等级。
                  </IntroShield>
                </>
              ) : (
                <>
                  <h1>工作偏好</h1>
                  <p className="muted">创建项目时可以独立调整这些设置。</p>
                  <PreferencesFields
                    value={user.defaults}
                    onChange={(defaults) => patch({ defaults })}
                    compact
                  />
                </>
              )}
            </div>
            <div className="spread">
              <Btn tone="flat" onClick={() => finish()}>
                使用当前设置进入主页
              </Btn>
              {step === 4 ? (
                <Btn tone="main" end={ArrowRight} onClick={() => finish(true)}>
                  创建第一个项目
                </Btn>
              ) : (
                <Btn
                  tone="main"
                  end={ArrowRight}
                  disabled={!user.hub.trim() || !user.assistant.trim() || !user.device.trim()}
                  onClick={() => go(step + 1)}
                >
                  {step === 3 && !c.models.length ? '暂时跳过' : '下一步'}
                </Btn>
              )}
            </div>
          </section>
        </div>
      )}
      <footer className="intro-foot">
        <span>
          <ShieldCheck size={15} /> 本地优先　·　无需注册
        </span>
        <span>AXIS　{api.version}</span>
      </footer>
    </main>
  )
}
export function PreferencesFields({
  value: v,
  onChange,
  compact = false,
}: {
  value: Preferences
  onChange: (next: Preferences) => any
  compact?: boolean
}) {
  const { snap } = useUI(),
    patch = (s: Partial<Preferences>) => onChange({ ...v, ...s })
  const [search, q] = useState('')
  const available = snap.config.models.filter((m) => m.enabled || v.models.includes(m.id))
  const shown = available.filter((m) =>
    (m.model + ' ' + modelLabel(snap.config, m)).toLowerCase().includes(search.toLowerCase().trim()),
  )
  const fields: (keyof Preferences)[] = ['workspace', 'sync', 'policy', 'launch', 'review', 'reminders']
  const options: any = {
    workspace: [
      '工作环境',
      ['hybrid', '混合 · 按任务隔离'],
      ['isolated', '隔离 · 独立候选版本'],
      ['shared', '共享 · 最新快照'],
    ],
    sync: ['跨设备文件协作', ['info', '仅同步信息'], ['files', '同步项目文件'], ['git', '通过 Git 协作']],
    policy: [
      '模型偏好',
      ['balanced', '平衡'],
      ['quality', '质量优先'],
      ['cost', '成本优先'],
      ['speed', '速度优先'],
      ['local', '仅本机服务'],
    ],
    launch: ['任务下发', ['smart', '根据明确意图'], ['confirm', '每次确认'], ['auto', '执行模式自动下发']],
    review: [
      '最终验收',
      ['important', '重要任务人工确认'],
      ['human', '全部人工确认'],
      ['auto', '技术通过即交付'],
    ],
    reminders: ['提醒范围', ['important', '仅重要事项'], ['all', '全部变动'], ['none', '不提醒']],
  }
  return (
    <div className="stack">
      <div className="grid2">
        {fields.map((k) => (
          <Input key={k} title={options[k][0]}>
            <Options value={v[k]} options={options[k].slice(1)} onChange={(x) => patch({ [k]: x })} />
          </Input>
        ))}
        {v.sync === 'files' && (
          <Input title="文件同步时机">
            <Options
              value={v.syncWhen}
              options={[
                ['manual', '人工预览'],
                ['node', '节点完成'],
                ['live', '实时变更'],
              ]}
              onChange={(syncWhen) => patch({ syncWhen })}
            />
          </Input>
        )}
      </div>
      {!compact && (
        <>
          <Switch
            title="自动整理项目简报"
            hint="重要事件发生后更新，普通变化每分钟汇总。仅在本机整理，不消耗模型用量。关闭后可手动查看。"
            checked={v.aiNotes}
            onChange={(aiNotes) => patch({ aiNotes })}
          />
          <Switch
            title="监测工作目录"
            checked={v.watch}
            hint="排除隐藏路径、凭证、构建目录、忽略规则、符号链接及超过 8 MiB 的文件。"
            onChange={(watch) => patch({ watch })}
          />
          <Switch
            title="精简 Agent 上下文"
            checked={v.compactContext !== false}
            hint="会议保留当前方案、各方依据和异议，省去重复引文。原生 Agent 还会合并重复记忆，在讨论时停用文件工具。"
            onChange={(compactContext) => patch({ compactContext })}
          />
          <Switch
            title="允许模型按需读取项目文件"
            checked={v.fileContext}
            hint="仅向获授权的模型提供。原生任务须单独开启文本复制。未开启时仍会提供需求、项目记忆和候选成果。"
            onChange={(fileContext) => patch({ fileContext })}
          />
          {(available.length > 0 || v.models.length > 0) && (
            <div className="stack">
              <h3>限定可用模型</h3>
              <small>未勾选时使用符合策略的全部已启用模型。停用的模型不会被调用。</small>
              {v.models.some((id) => !snap.config.models.some((m) => m.id === id && m.enabled)) && (
                <div className="hint">
                  当前限定中有停用或已移除的模型。
                  <Btn
                    small
                    tone="flat"
                    onClick={() =>
                      patch({
                        models: v.models.filter((id) =>
                          snap.config.models.some((m) => m.enabled && m.id === id),
                        ),
                      })
                    }
                  >
                    清理不可用项
                  </Btn>
                </div>
              )}
              {available.length > 10 && (
                <input placeholder="搜索已配置模型" value={search} onChange={(e) => q(e.target.value)} />
              )}
              <div className="cluster scroll project-models">
                {shown.map((m) => (
                  <Btn
                    key={m.id}
                    tone={v.models.includes(m.id) ? 'dim' : 'lite'}
                    onClick={() =>
                      patch({
                        models: v.models.includes(m.id)
                          ? v.models.filter((id) => id !== m.id)
                          : [...v.models, m.id],
                      })
                    }
                  >
                    {modelLabel(snap.config, m)} · {m.grade}
                    {!m.enabled ? '（停用）' : ''}
                  </Btn>
                ))}
              </div>
            </div>
          )}
          <hr />
          <div className="grid2">
            {(
              [
                ['retries', '返工提醒阈值（轮）'],
                ['keepDays', '历史保留天数'],
                ['daily', '每日模型预算（元）'],
                ['limit', '项目模型总预算（元）'],
                ['storageMB', '历史空间预算（MiB）'],
              ] as const
            ).map(([key, text]) => (
              <Input key={key} title={text}>
                <input
                  min={key === 'retries' ? 1 : 0}
                  type="number"
                  value={v[key] || ''}
                  placeholder="不限制"
                  onChange={(e) => patch({ [key]: Math.max(0, Number(e.target.value)) })}
                />
              </Input>
            ))}
          </div>
          <Switch
            title="优先保留重要事件"
            checked={v.pinnedHistory}
            onChange={(pinnedHistory) => patch({ pinnedHistory })}
          />
          <small>历史以压缩增量与去重文件版本存储。超出保留范围时会提示整理，执行清理前由你确认。</small>
        </>
      )}
    </div>
  )
}

export function Create() {
  const u = useUI(),
    { config: c } = u.snap
  const [name, N] = useState(''),
    [path, P] = useState(''),
    [desc, D] = useState(u.stack.at(-1)?.data?.description || ''),
    [kind, K] = useState('empty'),
    [repo, R] = useState('')
  const [prefs, set] = useState(c.defaults),
    [more, M] = useState(false)
  const submit = async () => {
    const pid = await call('create', {
      name: name.trim(),
      desc,
      prefs,
      path: kind === 'dir' ? path : '',
      repo: kind === 'git' ? repo : undefined,
    })
    await openProject(pid)
    if (desc.trim()) put({ input: desc, side: true })
  }
  const choose = async () => {
    const dir = await call('picker')
    if (dir) {
      P(dir)
      if (!name) N(dir.split(/[/\\]/).at(-1))
    }
  }
  return (
    <Panel
      title="创建项目"
      icon={FolderPlus}
      sub="每个项目都有独立的任务、记忆与历史"
      footer={
        <>
          <Btn tone="flat" onClick={close}>
            取消
          </Btn>
          <Btn
            tone="main"
            end={ArrowRight}
            disabled={!name.trim() || (kind === 'dir' && !path) || (kind === 'git' && !repo)}
            onClick={submit}
          >
            进入项目
          </Btn>
        </>
      }
    >
      <div className="stack">
        <Tabs
          value={kind}
          onChange={K}
          options={[
            ['empty', '从零开始'],
            ['dir', '导入文件夹'],
            ['git', 'Git 仓库'],
            ['branch', '历史分支'],
          ]}
        />
        {kind === 'branch' ? (
          <>
            <IntroShield>选择项目，在底部时间轴定位到你想保留的时刻，点击「创建分支」。</IntroShield>
            {u.snap.projects
              .filter((x) => !x.archive)
              .map((p) => (
                <Row
                  icon={GitBranch}
                  title={p.name}
                  key={p.id}
                  onClick={async () => {
                    await openProject(p.id)
                    popup('branch')
                  }}
                />
              ))}
          </>
        ) : (
          <>
            {kind === 'dir' && (
              <Btn icon={FolderOpen} className="chooseDir" onClick={choose}>
                <span className="cut">{path || '选择项目文件夹'}</span>
              </Btn>
            )}
            {kind === 'git' && (
              <Input title="公开仓库的 HTTPS 地址">
                <input
                  type="url"
                  placeholder="https://…/project.git"
                  value={repo}
                  onChange={(e) => R(e.target.value)}
                />
              </Input>
            )}
            <Input title="项目名称">
              <input
                value={name}
                autoFocus
                maxLength={70}
                placeholder="为你的想法取个名字"
                onChange={(e) => N(e.target.value)}
              />
            </Input>
            <Input title="项目背景（可选）" hint="这段描述会作为项目上下文。默认进入讨论模式。">
              <textarea
                placeholder="可以先记下一些想法……"
                value={desc}
                onChange={(e) => D(e.target.value)}
                maxLength={980}
              />
            </Input>
            <div className="spread">
              <h3>项目设置</h3>
              <Btn small tone="flat" onClick={() => M(!more)} end={ChevronRight}>
                {more ? '精简' : '更多设置'}
              </Btn>
            </div>
            <PreferencesFields value={prefs} onChange={set} compact={!more} />
            {kind !== 'empty' && prefs.watch && (
              <IntroShield>
                进入项目时会在本机保存文件基准，并持续记录可监测的改动。用 .axisignore
                排除私有目录。接入模型前请检查授权范围。
              </IntroShield>
            )}
          </>
        )}
      </div>
    </Panel>
  )
}
export function ProjectList() {
  const u = useUI()
  const [tab, setTab] = useState('recent')
  const list = u.snap.projects.filter((p) => !!p.archive === (tab === 'archive'))
  return (
    <Panel
      icon={House}
      title="项目主页"
      sub={u.snap.config.hub + ' · ' + u.snap.projects.length + ' 个项目'}
      actions={
        !u.snap.network?.remote && (
          <Btn small tone="main" icon={Plus} onClick={() => popup('new')}>
            新建项目
          </Btn>
        )
      }
      footer={
        <Btn tone="dim" icon={ArrowUpRight} onClick={() => home()}>
          打开完整主页
        </Btn>
      }
    >
      <div className="stack">
        <Tabs
          options={[
            ['recent', '我的项目'],
            ['archive', '已归档'],
          ]}
          value={tab}
          onChange={setTab}
        />
        <div>
          {list.map((p) => (
            <Row
              key={p.id}
              icon={p.branch ? GitBranch : p.demo ? Orbit : Folder}
              color={p.color}
              title={p.name}
              sub={p.threads + ' 条线程 · ' + p.done + ' 项交付'}
              onClick={p.id === u.pid ? close : () => openProject(p.id)}
            >
              {p.id === u.pid ? (
                <Status beacon color="teal">
                  当前
                </Status>
              ) : (
                p.pending > 0 && <Status color="gold">{p.pending} 项待处理</Status>
              )}
            </Row>
          ))}
          {!list.length && <Empty icon={History} title={tab === 'archive' ? '没有归档项目' : '暂无项目'} />}
        </div>
      </div>
    </Panel>
  )
}
export function Home() {
  const {
      snap: { projects, config: c, network },
    } = useUI(),
    remote = network?.remote
  const [arch, set] = useState(false),
    [text, edit] = useState(''),
    [reply, answer] = useState('')
  const active = projects.filter((x) => !x.archive)
  const send = async () => {
    if (!text.trim()) return
    if (remote || /汇报|情况|状态|进度|概况|所有项目|总结/.test(text)) answer(await call('overview'))
    else {
      answer('可以先把它建成一个独立项目。我会把你的想法放进讨论区。')
    }
  }
  return (
    <main className="home">
      <Stars density={0.5} />
      <WindowHead />
      <div className="home-body scroll">
        <div className="home-content">
          <div className="home-head">
            <div>
              <div className="brand-kicker">
                <i />
                {c.hub}
              </div>
              <h1>{c.name === '我' ? (projects.length ? '欢迎回来' : '欢迎来到星枢') : c.name + '，你好'}</h1>
              <p>
                {remote
                  ? network.offline
                    ? '离线 · '
                    : network.readOnly
                      ? '远程只读 · '
                      : '远程协作 · '
                  : ''}
                {active.length
                  ? '当前有 ' +
                    active.length +
                    ' 个项目，' +
                    active.reduce((n, p) => n + p.pending, 0) +
                    ' 项待确认。'
                  : remote
                    ? '当前没有可访问的项目。'
                    : '创建一个项目，或从一次讨论开始。'}
              </p>
            </div>
            <div className="home-art">
              <OrbitArt small />
            </div>
          </div>
          <div className="home-input">
            <input
              placeholder={
                remote ? '输入「项目进度」查看已授权的项目' : '问小枢所有项目的进度，或说说新想法…'
              }
              value={text}
              onChange={(e) => edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) run(send)
              }}
            />
            <Btn tone="main" icon={ArrowRight} title="发送" disabled={!text.trim()} onClick={send} />
          </div>
          {reply && (
            <div className="card readable">
              {reply}{' '}
              {reply.startsWith('可以') && (
                <Btn small onClick={() => popup('new', undefined, { description: text })}>
                  建立项目
                </Btn>
              )}
            </div>
          )}
          <div className="spread home-projects">
            <Tabs
              options={[
                [false, '工作中的项目'],
                [true, '已归档'],
              ]}
              value={arch}
              onChange={set}
            />
            {remote ? (
              <Btn icon={Network} onClick={() => popup('devices')}>
                远程连接
              </Btn>
            ) : (
              <div className="line">
                {!active.find((x) => x.demo) && (
                  <Btn icon={Play} onClick={() => enterDemo()}>
                    演示项目
                  </Btn>
                )}
                <Btn icon={Plus} tone="main" onClick={() => popup('new')}>
                  新建项目
                </Btn>
              </div>
            )}
          </div>
          <div className="project-grid">
            {projects
              .filter((p) => !!p.archive === arch)
              .map((p) => (
                <button className="project-card" key={p.id} onClick={() => run(() => openProject(p.id))}>
                  <div className="spread">
                    <span className="projGlyph" style={{ color: p.color }}>
                      {p.branch ? <GitBranch /> : p.demo ? <Orbit /> : <Folder />}
                    </span>
                    {p.demo ? (
                      <Status color="violet">演示</Status>
                    ) : p.pending ? (
                      <Status color="gold">{p.pending} 项待处理</Status>
                    ) : (
                      <ArrowUpRight size={17} className="muted" />
                    )}
                  </div>
                  <h3 className="cut">{p.name}</h3>
                  <p className="cut">{p.desc || p.path || '未添加背景'}</p>
                  <div className="spread">
                    <span>
                      {p.threads} 条线程　{p.done} 项交付
                    </span>
                    <time>{shortTime(p.at)}</time>
                  </div>
                </button>
              ))}
            {!arch && !remote && (
              <button className="project-card add" onClick={() => popup('new')}>
                <FolderPlus size={24} />
                新建项目
              </button>
            )}
          </div>
          {!projects.some((p) => !!p.archive === arch) && arch && (
            <Empty title="没有归档项目" icon={History} />
          )}
          <div className="cluster bottom-links">
            <Btn tone="flat" icon={Network} onClick={() => popup('devices')}>
              设备与连接
            </Btn>
            {!remote && (
              <Btn
                tone="flat"
                icon={Settings2}
                onClick={() => popup('settings', undefined, { tab: 'models' })}
              >
                模型与资源
              </Btn>
            )}
            <Btn tone="flat" icon={BookOpen} onClick={() => popup('guide')}>
              使用指南
            </Btn>
            {!remote && (
              <Btn tone="flat" icon={GraduationCap} onClick={() => put({ screen: 'welcome' })}>
                重新打开引导
              </Btn>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
