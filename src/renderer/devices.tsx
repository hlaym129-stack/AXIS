import { useState } from 'react'
import { Database, Monitor, Network, Server, ShieldCheck, Terminal } from 'lucide-react'
import {
  useUI,
  get,
  put,
  call,
  act,
  useRequest,
  popup,
  back,
  toast,
  refresh,
  bytes,
  Btn,
  Panel,
  Switch,
  Row,
  Tabs,
  Status,
  Clip,
  type Popup,
} from './ui'
import { useLive } from './common'
export function LocalDevice() {
  const u = useUI(),
    { config: c, deviceInfo: dev } = u.snap
  return (
    <div className="stack">
      <div className="card line">
        <span className="panel-icon">
          <Monitor size={21} />
        </span>
        <div className="grow">
          <h3>{c.device}</h3>
          <small>
            {dev?.os} · {dev?.arch} · {bytes(dev?.total)} 内存
          </small>
        </div>
        <Status color="teal" beacon>
          本机
        </Status>
      </div>
      <Row title={c.hub} sub={c.deviceID} icon={Server}>
        <Clip text={c.deviceID} />
      </Row>
      <Switch
        title="允许本机 Agent 接入"
        checked={!!dev?.port}
        hint={dev?.port ? '127.0.0.1 · 端口 ' + dev.port : '关闭时不接收本机主动报备。'}
        onChange={(enabled) => act('bridge.start', { enabled })}
      />
      {u.pid && (
        <Row
          title="项目接入配置"
          sub="MCP、命令行与授权记录"
          icon={Terminal}
          onClick={() => popup('bridge')}
        />
      )}
      <Row title="打开本地数据目录" sub={dev?.dataPath} icon={Database} onClick={() => call('dataPath')} />
    </div>
  )
}

import { Link, ArrowRight, CheckCircle, ChevronRight, KeyRound, Unplug, Wifi, WifiOff, X } from 'lucide-react'
import { useEffect } from 'react'
import { Input, Options } from './ui'
import { Check, confirmStep } from './common'
const labels: Record<string, string> = { read: '查看', edit: '协作', files: '文件', agents: '成员接入' }
const caps = (ls: string[]) =>
  ls
    .map((k) => labels[k])
    .filter(Boolean)
    .join('、')
const names = (ids: string[]) =>
  get()
    .snap.projects.filter((p) => ids.includes(p.id))
    .map((p) => p.name)
    .join('、')
async function switchMode() {
  put({
    seq: undefined,
    playing: false,
    stack: [],
    focus: undefined,
    screen: 'loading',
    input: '',
    pid: undefined,
    projectMenu: false,
  })
  await refresh(true)
}
export function Devices({ data }: Popup) {
  const u = useUI(),
    v = u.snap.network || {},
    c = v.connection,
    h = v.host
  const [k, K] = useState(data?.join ? 'join' : h?.pending?.length ? 'requests' : 'local')
  const [code, C] = useState(''),
    [agents, G] = useState(false)
  const [address, A] = useState(''),
    [port, P] = useState<string>(String(h?.defaultPort || '')),
    [allowed, L] = useState<string[]>(u.pid ? [u.pid] : []),
    [edit, E] = useState(false),
    [files, F] = useState(false)
  const [invite, I] = useState<{ text: string; until: number }>()
  const [time, setTime] = useState(Date.now())
  const waiting = v.pending
  useEffect(() => {
    if (!waiting && !invite && !h?.pending?.length) return
    const timer = window.setInterval(() => setTime(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [!!waiting, !!invite, h?.pending?.length])
  const expiry = (until: number) => {
    const t = Math.max(0, Math.ceil((until - time) / 1000))
    return t ? Math.floor(t / 60) + ' 分 ' + (t % 60) + ' 秒' : '已过期'
  }
  const accept = async () => {
    if (await call('devices.check')) await switchMode()
    else toast('请在主设备核对数字并接受配对')
  }
  const start = async (enabled: boolean) => {
    if (!enabled) {
      await call('devices.stop')
      I(undefined)
      A('')
    } else {
      const n = await call('devices.listen', { port: port ? Number(port) : 0 })
      P(String(n))
      toast('中枢共享已开启')
    }
    await refresh()
  }
  const make = async () => {
    const i = await call('devices.invite', {
      address: address || h.addresses[0],
      allowed,
      edit,
      files,
      agents: agents && edit && files,
    })
    I(i)
    setTime(Date.now())
  }
  const leave = async () => {
    await call('devices.back')
    await switchMode()
  }
  const addresses: string[] = h?.addresses || []
  return (
    <Panel
      icon={Network}
      title={c ? '远程工作区' : '设备与连接'}
      sub={c ? c.name + ' · ' + c.url : '默认仅在本机运行'}
      className="preferences"
      footer={
        <>
          {!!c && (
            <Btn tone="flat" icon={Unplug} onClick={leave}>
              断开并回到本机
            </Btn>
          )}
          <span className="grow" />
          <Btn onClick={back}>返回</Btn>
        </>
      }
    >
      {c ? (
        <div className="stack">
          <div className="card">
            <div className="spread">
              <div className="line">
                {v.offline ? <WifiOff /> : <Wifi />}
                <h3>{c.name}</h3>
              </div>
              <Status beacon color={v.offline ? 'gold' : 'teal'}>
                {v.offline ? '暂时离线' : '已连接'}
              </Status>
            </div>
            <br />
            <small>
              权限 · {caps(c.scopes)}　　授权项目 · {u.snap.projects.length} 个
            </small>
          </div>
          <p className="readable">
            {v.offline
              ? '正在尝试重新连接。已打开的页面会保留最近收到的状态，暂不提交新操作。'
              : v.readOnly
                ? '此设备只有查看权限。可以在授权的项目中切换视图、查阅原始记录和回放历史。'
                : '你可以通过小枢发起任务、查看和参与决策。模型执行与最终文件合入在主设备完成。'}
          </p>
          {!c.persistent && <div className="hint">连接凭据只保存在当前进程。退出应用后需要重新配对。</div>}
          <small>共享记录可能包含私聊、任务说明和活动详情。只在你自己的受信设备上打开。</small>
          {c.scopes.includes('agents') && u.pid && (
            <Btn icon={Terminal} onClick={() => popup('bridge')}>
              在此设备接入 Agent
            </Btn>
          )}
        </div>
      ) : (
        <div className="stack">
          <Tabs
            value={k}
            onChange={K}
            options={[
              ['local', '本机'],
              ['host', '共享中枢'],
              ['join', '连接已有中枢'],
              ['requests', '设备授权' + (h?.pending?.length ? ' · ' + h.pending.length : '')],
            ]}
          />
          {k === 'local' ? (
            <LocalDevice />
          ) : k === 'host' ? (
            <>
              <Switch
                title="允许其他设备连接"
                hint={
                  h.port ? '正在监听本机 IPv4 · 端口 ' + h.port : '按需开启，退出后停止。配对前无法访问项目。'
                }
                checked={!!h.port}
                onChange={start}
              />
              {!h.port ? (
                <>
                  <Input title="监听端口" hint="留空自动选择。跨网络需要可达的专用网络地址。">
                    <input
                      type="number"
                      value={port}
                      placeholder="自动"
                      min={1024}
                      max={65535}
                      onChange={(e) => P(e.target.value)}
                    />
                  </Input>
                  <div className="hint">
                    开启后，此电脑会在所有 IPv4
                    接口上提供加密连接。请仅在受信网络中使用，程序不会调整路由器、防火墙或开放公网转发。
                  </div>
                </>
              ) : (
                <>
                  <Input
                    title="其他设备可达的地址"
                    hint="可以使用局域网、专用网络 IP 或已配置的主机名，可附外部端口。"
                  >
                    <input
                      list="addresses"
                      value={address}
                      placeholder={addresses[0] || '主机名或 IP'}
                      onChange={(e) => {
                        A(e.target.value)
                        I(undefined)
                      }}
                    />
                    <datalist id="addresses">
                      {addresses.map((x) => (
                        <option key={x} value={x} />
                      ))}
                    </datalist>
                  </Input>
                  <h3>共享哪些项目？</h3>
                  <div className="grid2">
                    {u.snap.projects
                      .filter((p) => !p.archive)
                      .map((p) => (
                        <Check
                          key={p.id}
                          value={allowed.includes(p.id)}
                          onChange={(ok) => {
                            L(ok ? [...allowed, p.id] : allowed.filter((x) => x !== p.id))
                            I(undefined)
                          }}
                        >
                          {p.name}
                        </Check>
                      ))}
                    {!u.snap.projects.length && <small>请先在主页建立项目。</small>}
                  </div>
                  <div className="hint">
                    适用于你自己的设备。授权包括项目记录、成员私聊、任务说明和产出文本。请只把邀请交给可信设备。
                  </div>
                  <Switch
                    title="参与项目协作"
                    hint="允许经助手创建和发起任务、追加记忆、决定交付，可能产生模型费用。"
                    checked={edit}
                    onChange={(v) => {
                      E(v)
                      I(undefined)
                    }}
                  />
                  <Switch
                    title="允许读取文件和调用上下文"
                    hint="允许查看历史与候选文件的内容。项目设为文件同步时也允许下载已记录版本。"
                    checked={files}
                    onChange={(v) => {
                      F(v)
                      I(undefined)
                    }}
                  />
                  {files && edit && (
                    <Switch
                      title="允许在对方设备接入 Agent"
                      hint="允许该设备为指定项目建立独立成员配置，报备内容经加密连接送达本机。"
                      checked={agents}
                      onChange={(x) => {
                        G(x)
                        I(undefined)
                      }}
                    />
                  )}
                  {invite && invite.until > time ? (
                    <div className="card stack">
                      <div className="spread">
                        <h3>邀请 · 剩余 {expiry(invite.until)}</h3>
                        <Clip text={invite.text} label="复制邀请" />
                      </div>
                      <small>
                        在另一台设备粘贴邀请并发起配对，然后回到「设备授权」确认。每份邀请只能使用一次。
                      </small>
                    </div>
                  ) : (
                    <Btn
                      tone="main"
                      icon={KeyRound}
                      disabled={!allowed.length || !(address || addresses[0])}
                      onClick={make}
                    >
                      生成 5 分钟邀请
                    </Btn>
                  )}
                  <small>主机证书 · {h.cert}</small>
                </>
              )}
            </>
          ) : k === 'join' ? (
            <>
              {waiting ? (
                <div className="card stack">
                  <h3>正在与「{waiting.name}」配对</h3>
                  <div className="pair-code">{waiting.pin}</div>
                  <small>
                    在主设备的「设备授权」中核对相同的 6 位数字并允许连接。剩余 {expiry(waiting.until)}。
                  </small>
                  <div className="right">
                    <Btn tone="flat" onClick={() => act('devices.back')}>
                      取消配对
                    </Btn>
                    <Btn tone="main" icon={ArrowRight} onClick={accept}>
                      已确认，进入中枢
                    </Btn>
                  </div>
                </div>
              ) : (
                <>
                  <Input title="配对邀请" hint="由主设备生成。配对前请核对中枢名称和两端数字。">
                    <textarea
                      rows={3}
                      value={code}
                      autoFocus
                      onChange={(e) => C(e.target.value)}
                      placeholder="粘贴以 axis1. 开头的完整邀请……"
                    />
                  </Input>
                  <Btn
                    icon={Link}
                    tone="main"
                    disabled={!code.trim()}
                    onClick={async () => {
                      await act('devices.begin', { code: code.trim() })
                      C('')
                      setTime(Date.now())
                    }}
                  >
                    请求配对
                  </Btn>
                  {!!v.recent?.length && (
                    <div>
                      <h3>已配对中枢</h3>
                      {v.recent.map((x: any) => (
                        <Row title={x.name} key={x.id} sub={x.url} icon={Server}>
                          <Btn
                            small
                            tone="dim"
                            onClick={async () => {
                              await call('devices.reconnect', { id: x.id })
                              await switchMode()
                            }}
                          >
                            连接
                          </Btn>
                          <Btn
                            icon={X}
                            title="忘记连接"
                            tone="flat"
                            small
                            onClick={() =>
                              confirmStep(
                                '忘记这个连接？',
                                '仅清除本机保存的访问凭据。',
                                '忘记',
                                () => act('devices.forget', { id: x.id }),
                                true,
                              )
                            }
                          />
                        </Row>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              {h.pending.map((x: any) => (
                <div className="card stack" key={x.id}>
                  <div className="spread">
                    <h3>{x.name} 请求访问</h3>
                    <small>{expiry(x.until)}</small>
                  </div>
                  <div className="pair-code">{x.pin}</div>
                  <small>
                    仅在两台设备的数字相同时允许。授权包括 {names(x.allowed)} · {caps(x.permissions)}。
                  </small>
                  <div className="right">
                    <Btn tone="flat" onClick={() => act('devices.accept', { id: x.id, allow: false })}>
                      拒绝
                    </Btn>
                    <Btn
                      icon={ShieldCheck}
                      tone="main"
                      onClick={async () => {
                        await act('devices.accept', { id: x.id, allow: true }, '设备已授权')
                        I(undefined)
                      }}
                    >
                      核对并允许
                    </Btn>
                  </div>
                </div>
              ))}
              {!h.pending.length && (
                <div className="hint">没有等待确认的设备。使用「共享中枢」为自己的其他设备生成邀请。</div>
              )}
              <h3>受信设备 · {h.peers.length}</h3>
              <div>
                {h.peers.map((x: any) => (
                  <Row
                    title={x.name}
                    key={x.id}
                    sub={names(x.allowed) + ' · ' + caps(x.permissions)}
                    icon={Monitor}
                  >
                    {x.last && Date.now() - x.last < 8000 && <Status color="teal">在线</Status>}
                    <Btn
                      tone="flat"
                      small
                      onClick={() =>
                        confirmStep(
                          '撤销「' + x.name + '」的访问？',
                          '该设备将无法继续获取记录或提交操作。已下载的数据不会远程删除。',
                          '撤销授权',
                          () => act('devices.revoke', { id: x.id }),
                          true,
                        )
                      }
                    >
                      撤销
                    </Btn>
                  </Row>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </Panel>
  )
}

import {
  FileDiff,
  FileUp,
  FolderOpen,
  GitCompare,
  RefreshCw,
  ArrowDown,
  CloudDownload,
  FileInput,
} from 'lucide-react'
import { useP, shortTime, Empty } from './ui'
import { Wait } from './common'
import { CodeView } from './records'
export function MirrorPanel() {
  const u = useUI(),
    p = useP()
  const [mode, M] = useState(p.prefs.syncWhen),
    [ver, V] = useState(0),
    [file, F] = useState(''),
    [list, L] = useState<string[]>([])
  const sn = useRequest('mirror.status', {}, [u.version, ver])
  const rec = sn.value
  const { value: v, err } = useRequest('mirror.plan', {}, [p.cursor, ver, rec?.at], !!rec)
  const patch = useRequest<string>('mirror.diff', { file }, [p.cursor, ver], !!file && !!rec)
  const start = async () => {
    await call('mirror.start', { name: p.name, mode })
    V(ver + 1)
    toast('副本已准备好，请核对后同步')
  }
  const available: any[] = v?.items || [],
    pull = available.filter((x) => x.direction === 'pull')
  const selected = pull.filter((x) => list.includes(x.file)),
    anyRemove = selected.some((x) => x.mode === 'remove')
  const push = async (x: any) => {
    await call('mirror.send', { file: x.file })
    toast('已提交至主设备，等待确认')
  }
  const update = async () => {
    const n = await call('mirror.pull', { selected: selected.map((x) => x.file) })
    F('')
    V(ver + 1)
    L([])
    toast('工作副本已更新 · ' + n + ' 项')
  }
  return (
    <Panel
      title="跨设备文件同步"
      sub={p.name + ' · 独立副本'}
      icon={CloudDownload}
      wide
      footer={
        <>
          {rec && (
            <Btn tone="flat" icon={FolderOpen} onClick={() => call('mirror.show')}>
              显示副本
            </Btn>
          )}
          <span className="grow" />
          <Btn tone="flat" onClick={back}>
            返回
          </Btn>
          {rec && v && (
            <Btn
              tone={anyRemove ? 'danger' : 'main'}
              icon={ArrowDown}
              disabled={rec.busy || (!!rec.at && !selected.length)}
              onClick={() =>
                anyRemove
                  ? confirmStep(
                      '副本将移除所选的文件',
                      '请确认这些文件在副本中不再需要。',
                      '继续更新',
                      update,
                      true,
                    )
                  : update()
              }
            >
              {!selected.length ? '确认基准' : '更新副本 · ' + selected.length}
            </Btn>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="hint">
          文件保存在本机独立副本中。自动同步会接收后续新增与修改，跳过你未勾选的文件，直到你手动更新它们。不会自动删除或覆盖本地改动。文本文件须逐项确认后回传。
        </div>
        {rec && (
          <small>
            {rec.dir}　{rec.at ? '更新于 ' + shortTime(rec.at) : '等待首次同步'}
          </small>
        )}
        <div className="line">
          <div className="grow">
            <Input title="此副本的同步时机">
              <Options
                value={mode}
                onChange={M}
                options={[
                  ['manual', '仅手动'],
                  ['node', '节点报备后'],
                  ['live', '主设备有变更时'],
                ]}
              />
            </Input>
          </div>
          <Btn tone="dim" onClick={start} disabled={!!rec && mode === rec.mode}>
            {rec ? '调整方式' : '准备工作副本'}
          </Btn>
        </div>
        {rec?.lastError && <div className="hint gold">{rec.lastError}</div>}
        {sn.err && <Wait err={sn.err} />}
        {rec &&
          (v ? (
            <>
              <div className="spread">
                <h3>{available.length} 项差异</h3>
                <div className="line">
                  <Btn
                    icon={RefreshCw}
                    small
                    tone="flat"
                    onClick={() => {
                      V(ver + 1)
                      L([])
                      F('')
                    }}
                  >
                    重新检查
                  </Btn>
                  <Btn
                    tone="lite"
                    small
                    disabled={!pull.length}
                    onClick={() => L(pull.filter((x) => x.mode !== 'remove').map((x) => x.file))}
                  >
                    选择新增与修改
                  </Btn>
                </div>
              </div>
              <div className="change-items scroll">
                {available.map((x) => (
                  <div className="change-item" key={x.file}>
                    <input
                      aria-label={'选择 ' + x.file}
                      checked={list.includes(x.file) && x.direction === 'pull'}
                      type="checkbox"
                      disabled={x.direction !== 'pull'}
                      onChange={() =>
                        L(list.includes(x.file) ? list.filter((k) => k !== x.file) : [...list, x.file])
                      }
                    />
                    <button className="grow" onClick={() => F(file === x.file ? '' : x.file)}>
                      <Status
                        color={
                          x.direction === 'send'
                            ? 'sky'
                            : x.direction === 'conflict'
                              ? 'gold'
                              : x.mode === 'remove'
                                ? 'red'
                                : 'teal'
                        }
                      >
                        {x.direction === 'send'
                          ? '待回传'
                          : x.direction === 'conflict'
                            ? '手动处理'
                            : x.mode === 'remove'
                              ? '移除'
                              : '下载'}
                      </Status>
                      <div className="grow">
                        {x.file}
                        <small>{x.why}</small>
                      </div>
                      <ChevronRight size={14} />
                    </button>
                    {x.direction === 'send' && !u.snap.network.readOnly && (
                      <Btn
                        small
                        icon={FileUp}
                        onClick={() =>
                          confirmStep(
                            '向主设备提交「' + x.file + '」？',
                            '会将此文件的完整内容发送给主设备，由主设备审核与合入。',
                            '提交文件',
                            () => push(x),
                          )
                        }
                      >
                        回传
                      </Btn>
                    )}
                  </div>
                ))}
                {!available.length && <Empty title="两端记录一致" icon={CheckCircle} />}
              </div>
              {file && (
                <div>
                  <h3>{file}</h3>
                  {patch.value != null ? <CodeView value={patch.value} patch /> : <Wait err={patch.err} />}
                </div>
              )}
            </>
          ) : (
            <Wait err={err} />
          ))}
      </div>
    </Panel>
  )
}
export function Transfers() {
  const p = useP(),
    live = useLive()
  const { value: list, err } = useRequest<any[]>('transfers', {}, [p.cursor])
  return (
    <Panel
      icon={FileInput}
      title="其他设备提交的文件"
      sub="只有你确认的文件才会写入主目录。"
      footer={<Btn onClick={back}>返回</Btn>}
    >
      {list ? (
        <div>
          {list.map((x) => (
            <Row key={x.id} icon={FileDiff} title={x.file} sub={x.name + ' · ' + shortTime(x.at)}>
              {x.status === 'waiting' && live ? (
                <>
                  <Btn
                    small
                    tone="flat"
                    onClick={() =>
                      confirmStep('不采纳这个文件？', '不会修改项目目录。提交记录会保留。', '不采纳', () =>
                        act('transfer.dismiss', { id: x.id }),
                      )
                    }
                  >
                    不采纳
                  </Btn>
                  <Btn
                    small
                    tone="dim"
                    icon={GitCompare}
                    onClick={() => popup('preview', undefined, { transfer: x.id })}
                  >
                    对比
                  </Btn>
                </>
              ) : (
                <Status color={x.status === 'applied' ? 'teal' : ''}>
                  {x.status === 'applied' ? '已写入' : x.status === 'waiting' ? '待处理' : '未采纳'}
                </Status>
              )}
            </Row>
          ))}
          {!list.length && (
            <Empty icon={FileUp} title="还未收到文件" desc="已授权的另一台设备可以从副本回传文件。" />
          )}
        </div>
      ) : (
        <Wait err={err} />
      )}
    </Panel>
  )
}
