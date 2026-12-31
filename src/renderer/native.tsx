import { useState, useEffect } from 'react'
import {
  Blocks,
  ChevronDown,
  FolderOpen,
  Play,
  Plus,
  RefreshCcw,
  Settings2,
  Terminal,
  Download,
  Trash2,
} from 'lucide-react'
import {
  abilitiesCLI,
  capIDs,
  clients,
  clientIDs,
  effective,
  nativeFormat,
  formats,
  type Assignment,
  type Client,
  type Installation,
  type Target,
} from '../shared/native'
import { modelLabel, type Settings } from '../shared/types'
import { Btn, Input, Options, Status, Switch, call, popup, useP, useUI, useRequest, toast } from './ui'
import { confirmStep, localHost, useLive } from './common'

const auto: Target = { client: 'codex', model: '', auto: true }
export const defaultAssignment: Assignment = { worker: auto, review: auto, files: false, gateway: true }
export const workerLabel = (a: Assignment) =>
  a.worker.auto
    ? '原生任务'
    : a.worker.framework?.startsWith('custom')
      ? '自定义框架'
      : clients[a.worker.client]

function Program({ item: x, reload }: { item: Installation; reload: () => void }) {
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [newest, setLatest] = useState('')
  const client = x.id,
    probe = x.probe
  const run = async (label: string, perform: () => Promise<unknown>) => {
    setBusy(label)
    setError('')
    try {
      await perform()
      reload()
    } catch (e: any) {
      setError(e.message || '操作失败')
    } finally {
      setBusy('')
    }
  }
  const check = () => run('正在检测', () => call('native.check', { client }))
  useEffect(() => {
    if (x.available && x.enabled && !probe) void check()
  }, [x.path, x.available, x.enabled, !!probe])
  const manage = (action: string) =>
    run(action === 'remove' ? '正在移除' : '正在下载并验证签名', async () => {
      await call('native.manage', { client, action })
      setLatest('')
      toast(action === 'remove' ? '已移除 ' + x.name : '已安装 ' + x.name)
    })
  const update = (v: object) => run('保存中', () => call('native.configure', { client, ...v }))
  const selected = Object.keys(x.overrides).length
  return (
    <article className="framework-row">
      <div className="client-entry">
        <div className="grow">
          <div className="cluster">
            <b>{x.name}</b>
            {probe && <Status color={probe.ready ? 'teal' : 'gold'}>v{probe.version}</Status>}
            {(!x.available || !x.enabled || (probe && !probe.ready)) && (
              <Status color="gold">{!x.available ? '未安装' : !x.enabled ? '已停用' : '不兼容'}</Status>
            )}
          </div>
          <small>
            {busy ||
              (x.extra
                ? '自定义 · ' + clients[x.client] + ' 协议'
                : x.managed
                  ? '星枢专用安装'
                  : x.custom
                    ? '手动指定'
                    : x.available
                      ? '外部安装'
                      : '可按需安装')}{' '}
            · {formats[nativeFormat[x.client]]}
          </small>
        </div>
        <div className="cluster">
          {x.available && (
            <Btn
              small
              tone="flat"
              title={'重新检测 ' + x.name}
              icon={RefreshCcw}
              disabled={!!busy || !x.enabled}
              onClick={check}
            />
          )}
          {!x.available && !x.extra && (
            <Btn small tone="dim" icon={Download} disabled={!!busy} onClick={() => manage('install')}>
              安装
            </Btn>
          )}
          <Btn
            small
            tone="flat"
            icon={FolderOpen}
            title={'选择 ' + x.name + ' 可执行文件'}
            disabled={!!busy}
            onClick={() => run('选择程序', () => call('native.pick', { client }))}
          >
            选择
          </Btn>
          {x.available && (
            <Switch
              title={x.name + ' 启用'}
              checked={x.enabled}
              disabled={!!busy}
              onChange={(enabled) => update({ enabled })}
            />
          )}
        </div>
      </div>
      {error && <small className="red">{error}</small>}
      {probe?.reason && <small className="gold">{probe.reason}</small>}
      {(x.available || x.custom) && (
        <details className="profile-details">
          <summary>
            <span>能力档案{selected ? ' · 已修正 ' + selected + ' 项' : ''}</span>
            <span className="cap-preview">
              {capIDs
                .filter((k) => effective(x, k))
                .map((k) => abilitiesCLI[k])
                .join(' · ') || '待检测'}
            </span>
            <ChevronDown size={13} />
          </summary>
          <div className="stack">
            <small className="path-text">{x.path}</small>
            <small>
              自动结果由程序版本和帮助信息推断。修正影响小枢选用框架，不会授予系统权限。直接执行仅开放文件工具，Codex
              还可在自身沙箱内运行命令。
            </small>
            <div className="cap-grid">
              {capIDs.map((k) => (
                <label key={k}>
                  <span>{abilitiesCLI[k]}</span>
                  <select
                    disabled={!!busy}
                    aria-label={x.name + ' · ' + abilitiesCLI[k]}
                    value={String(x.overrides[k] ?? 'auto')}
                    onChange={(e) =>
                      update({
                        overrides: {
                          ...x.overrides,
                          [k]: e.target.value === 'auto' ? undefined : e.target.value === 'true',
                        },
                      })
                    }
                  >
                    <option value="auto">
                      自动 ·{' '}
                      {probe?.detected[k] === true
                        ? '支持'
                        : probe?.detected[k] === false
                          ? '不支持'
                          : '未确认'}
                    </option>
                    <option value="true">手动 · 支持</option>
                    <option value="false">手动 · 不支持</option>
                  </select>
                </label>
              ))}
            </div>
            <div className="cluster">
              {selected > 0 && (
                <Btn small disabled={!!busy} onClick={() => update({ overrides: {} })}>
                  恢复自动检测
                </Btn>
              )}
              {x.custom && !x.extra && (
                <Btn
                  small
                  disabled={!!busy}
                  onClick={() => run('恢复中', () => call('native.reset', { client }))}
                >
                  恢复自动查找
                </Btn>
              )}
              {!x.extra && (
                <Btn
                  small
                  disabled={!!busy}
                  onClick={() =>
                    run('检查版本', async () => setLatest(await call('native.latest', { client })))
                  }
                >
                  检查更新
                </Btn>
              )}
              {newest && <small>官方稳定版 {newest}</small>}
              {x.managed && newest && newest !== probe?.version && (
                <Btn small disabled={!!busy} onClick={() => manage('update')}>
                  更新
                </Btn>
              )}
              {(x.managed || x.extra) && (
                <Btn
                  small
                  icon={Trash2}
                  tone="flat"
                  disabled={!!busy}
                  onClick={() =>
                    confirmStep(
                      '移除 ' + x.name + '？',
                      x.extra
                        ? '仅移除此框架的登记，保留磁盘上的程序。'
                        : '仅删除星枢专用的程序文件，保留项目记录及其他安装。',
                      '确认移除',
                      () => manage('remove'),
                      true,
                    )
                  }
                >
                  {x.extra ? '移除登记' : '卸载'}
                </Btn>
              )}
            </div>
            {!x.managed && !x.extra && (
              <small>外部安装由原安装渠道更新或卸载。可在这里停用或指定其他版本。</small>
            )}
          </div>
        </details>
      )}
    </article>
  )
}

export function FrameworkCenter({ project = false }: { project?: boolean }) {
  const u = useUI(),
    p = u.snap.project,
    live = useLive()
  const [tick, setTick] = useState(0),
    [name, setName] = useState(''),
    [kind, setKind] = useState<Client>('codex')
  const { value: entries, err } = useRequest<Installation[]>('native.list', {}, [tick], localHost())
  const canStart = project && p && !p.demo && live && localHost()
  const { value: pref } = useRequest<boolean>('native.preference', {}, [tick], !!canStart)
  const reload = () => setTick((t) => t + 1)
  if (!localHost()) return <small>请在主设备管理框架。</small>
  return (
    <section className="client-panel framework-hub">
      <div className="spread">
        <div className="cluster">
          <Blocks size={17} />
          <b>Agent 框架</b>
          <Status color="teal">
            {entries?.filter((x) => x.enabled && x.available && x.probe?.ready).length || 0} 可用
          </Status>
        </div>
        <div className="cluster">
          <Btn small tone="flat" icon={RefreshCcw} title="刷新安装状态" onClick={reload} />
          {canStart && (
            <Btn small icon={Play} tone="dim" onClick={() => popup('draft', undefined, { method: 'native' })}>
              新建原生任务
            </Btn>
          )}
        </div>
      </div>
      <small>
        按需选装框架，统一使用「模型与资源」里的模型。选择可信的命令行程序后，星枢会运行版本和帮助命令检测能力。
      </small>
      {err && <small className="red">{err}</small>}
      <div className="client-table">
        {entries?.map((x) => (
          <Program key={x.id} item={x} reload={reload} />
        ))}
      </div>
      <details className="add-framework">
        <summary>＋ 添加自定义框架</summary>
        <div className="stack">
          <small>仅适用于兼容下列命令行参数、网关配置和事件格式的程序。外部程序以本机用户身份运行。</small>
          <div className="grid2">
            <Input title="框架名称">
              <input maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
            </Input>
            <Input title="兼容协议">
              <Options value={kind} options={clientIDs.map((id) => [id, clients[id]])} onChange={setKind} />
            </Input>
          </div>
          <Btn
            small
            icon={Plus}
            disabled={!name.trim()}
            onClick={async () => {
              if (await call('native.pick', { add: true, name, client: kind })) {
                setName('')
                reload()
              }
            }}
          >
            选择程序并添加
          </Btn>
        </div>
      </details>
      {canStart && (
        <Switch
          title="小枢自动发起时选用原生框架"
          hint="仅限此项目在主设备的执行对话。遵循项目发起策略，默认不复制已有文本。关闭时沿用内置执行方式。"
          checked={!!pref}
          onChange={async (enabled) => {
            await call('native.preference', { enabled })
            reload()
          }}
        />
      )}
      <small>安装包来自官方 npm 发布，星枢校验完整性和开发者签名。仅管理自己的安装目录。</small>
    </section>
  )
}
function targetLabel(t: Target, c: Settings, entries?: Installation[]) {
  const m = c.models.find((x) => x.id === t.model)
  return (
    (entries?.find((x) => x.id === t.framework)?.name || clients[t.client]) +
    ' · ' +
    (m ? modelLabel(c, m) : t.model ? '模型已移除' : '自动选模')
  )
}
export function AssignmentView({ value }: { value: Assignment }) {
  const c = useUI().snap.config
  const { value: list } = useRequest<Installation[]>('native.list', {}, [], localHost())
  if (!value.gateway) return <small>旧版客户端任务。继续前请先在暂缓状态下调整框架与模型。</small>
  return (
    <div className="native-summary">
      {value.routes?.map((r, i) => (
        <div key={i} className="cluster">
          <Status color="teal">执行 · {targetLabel(r.worker, c, list)}</Status>
          <Status color="sky">验收 · {targetLabel(r.review, c, list)}</Status>
        </div>
      ))}
      {value.integration && <small>整体验收 · {targetLabel(value.integration, c, list)}</small>}
      <small>{value.files ? '项目文本与候选文件' : '仅任务资料与候选文件'} · 星枢模型网关</small>
    </div>
  )
}

function Compatibility({ target, role }: { target: Target; role: 'worker' | 'review' }) {
  const [result, mark] = useState<{ ok: boolean; info: string }>()
  const [sending, set] = useState(false)
  const run = async () => {
    set(true)
    try {
      mark(
        await call('native.tools', {
          framework: target.framework || target.client,
          model: target.model,
          role,
        }),
      )
    } catch (e: any) {
      mark({ ok: false, info: e.message })
    } finally {
      set(false)
    }
  }
  return (
    <div className="gateway-check">
      <Btn
        small
        tone="flat"
        disabled={sending}
        loading={sending}
        onClick={() =>
          confirmStep(
            '测试工具兼容性？',
            '通过星枢网关向所选模型发送一次固定测试，可能计费。不附带项目资料，也不执行实际工具。',
            '发送测试',
            run,
          )
        }
      >
        测试工具兼容性
      </Btn>
      {result && <small className={result.ok ? '' : 'gold'}>{result.info}</small>}
    </div>
  )
}

export function ClientPanel({ choice, set }: { choice: Assignment; set: (v: Assignment) => void }) {
  const p = useP(),
    u = useUI(),
    c = u.snap.config
  const { value: list, err } = useRequest<Installation[]>('native.list', {}, [u.stack.length])
  const entries = list?.filter((x) => x.enabled && x.available && x.probe?.ready !== false) || []
  const options = [['auto', c.assistant + '自动匹配'], ...entries.map((x) => [x.id, x.name])]
  return (
    <section className="client-panel">
      <div className="spread">
        <div className="cluster">
          <Terminal size={16} />
          <b>框架与模型</b>
          <Status color="teal">星枢网关</Status>
        </div>
        <div className="cluster">
          <Btn
            small
            tone="flat"
            icon={Blocks}
            onClick={() => popup('settings', undefined, { tab: 'frameworks' })}
          >
            管理框架
          </Btn>
          <Btn
            small
            tone="flat"
            icon={Settings2}
            onClick={() => popup('settings', undefined, { tab: 'models' })}
          >
            模型与资源
          </Btn>
        </div>
      </div>
      {err && <small className="red">{err}</small>}
      {list && !entries.length && <small className="gold">请先安装或启用兼容的 Agent 框架。</small>}
      <div className="grid2">
        {(['worker', 'review'] as const).map((key) => {
          const t = choice[key],
            id = t.auto ? 'auto' : t.framework || t.client
          const role = key === 'worker' ? '执行者' : '独立验收者'
          const pool = c.models.filter(
            (m) =>
              m.enabled &&
              m.roles.includes(key) &&
              (!p.prefs.models.length || p.prefs.models.includes(m.id)) &&
              (!p.prefs.fileContext || m.allowFiles) &&
              (p.prefs.policy !== 'local' ||
                ['localhost', '127.0.0.1', '[::1]'].includes(new URL(m.url).hostname)),
          )
          const current = pool.find((m) => m.id === t.model)
          const available = id === 'auto' || entries.some((x) => x.id === id)
          return (
            <div key={key} className="client-choice">
              <Input title={role}>
                <Options
                  options={available ? options : [...options, [id, '当前框架不可用']]}
                  value={id}
                  onChange={(framework) => {
                    const x = entries.find((x) => x.id === framework)
                    set({
                      ...choice,
                      [key]: { ...t, auto: !x, client: x?.client || 'codex', framework: x?.id },
                    })
                  }}
                />
              </Input>
              <Input title={role + '模型'}>
                <Options
                  value={t.model}
                  options={[
                    ['', '自动 · 按能力和策略'],
                    ...pool.map((m) => [m.id, modelLabel(c, m) + ' · ' + m.grade]),
                    ...(!current && t.model ? [[t.model, '当前模型不可用']] : []),
                  ]}
                  onChange={(model) => set({ ...choice, [key]: { ...t, model } })}
                />
              </Input>
              {!pool.length ? (
                <small className="gold">暂无符合项目权限的{role}模型</small>
              ) : (
                current && (
                  <small>
                    {formats[current.kind]}
                    {!t.auto && (current.kind === nativeFormat[t.client] ? ' · 同协议' : ' · 网关转换')}
                  </small>
                )
              )}
              {current && available && !t.auto && (
                <Compatibility key={id + '-' + t.model} target={t} role={key} />
              )}
            </div>
          )
        })}
      </div>
      <Switch
        title="复制已记录的项目文本"
        checked={choice.files && p.prefs.fileContext}
        disabled={!p.prefs.fileContext}
        hint={
          p.prefs.fileContext
            ? '仅复制允许范围内的文本。关闭时仍会提供任务资料及本任务候选文件。'
            : '当前仅提供任务资料和候选文件。要修改已有文件，请在项目设置允许模型读取项目文件。'
        }
        onChange={(files) => set({ ...choice, files })}
      />
      <small>
        无需在框架里登录。按上游用量计费，模型须支持工具调用。工作副本不隔离系统权限，候选文件由你预览后写回。
      </small>
      {!p.prefs.fileContext && (
        <div>
          <Btn small tone="flat" icon={Settings2} onClick={() => popup('project')}>
            项目设置
          </Btn>
        </div>
      )}
    </section>
  )
}
