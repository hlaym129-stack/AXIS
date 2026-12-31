import { useState, useEffect, useRef } from 'react'
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Cloud,
  CloudCog,
  CloudDownload,
  CloudOff,
  Cpu,
  Network,
  Plus,
  RefreshCcw,
  Save,
  Server,
  Settings2,
  SlidersHorizontal,
  Trash,
} from 'lucide-react'
import {
  abilities,
  type Ability,
  type Grade,
  type Model,
  type ModelIndex,
  type ModelProvider,
} from '../shared/types'
import {
  useUI,
  call,
  act,
  back,
  popup,
  toast,
  Panel,
  Options,
  Switch,
  Input,
  Empty,
  Btn,
  Row,
  Status,
  Tabs,
  type Popup,
} from './ui'
import { Check, confirmStep, Filter, contains } from './common'
export const roles = { assistant: '中枢助手', worker: '任务执行', review: '独立验收' }
const services = { chat: 'Chat Completions', ollama: 'Ollama', anthropic: 'Messages', responses: 'Responses' }
const grades = ['S', 'A', 'B', 'C', 'D'].map((k) => [k, k + ' 级'])
const newModel: Model = {
  id: '',
  name: '',
  model: '',
  url: '',
  kind: 'chat',
  grade: 'B',
  skills: {},
  roles: ['assistant', 'worker', 'review'],
  unitIn: 0,
  unitOut: 0,
  enabled: true,
  allowFiles: false,
}

function ModelFields({ m, patch }: { m: Model; patch: (v: Partial<Model>) => void }) {
  return (
    <>
      <h3>可用角色</h3>
      <div className="cluster">
        {(Object.keys(roles) as Model['roles']).map((role) => (
          <Btn
            key={role}
            tone={m.roles.includes(role) ? 'dim' : 'lite'}
            icon={m.roles.includes(role) ? CircleCheck : undefined}
            onClick={() =>
              patch({
                roles: m.roles.includes(role) ? m.roles.filter((x) => x !== role) : [...m.roles, role],
              })
            }
          >
            {roles[role]}
          </Btn>
        ))}
      </div>
      <div className="grid2">
        <Input title="综合能力">
          <Options value={m.grade} options={grades} onChange={(grade) => patch({ grade })} />
        </Input>
        <small className="grade-tip">S 级最高。按专项覆盖综合等级，也可禁用某一专项。</small>
        {(Object.keys(abilities) as Ability[]).map((skill) => (
          <Input key={skill} title={abilities[skill]}>
            <Options
              value={m.skills[skill] || ''}
              options={[['', '沿用综合等级'], ...grades, ['off', '不适用']]}
              onChange={(v) => patch({ skills: { ...m.skills, [skill]: v || undefined } })}
            />
          </Input>
        ))}
      </div>
      <hr />
      <h3>价格 · 元 / 百万 Token</h3>
      <div className="grid2">
        {(['unitIn', 'unitOut'] as const).map((x) => (
          <Input key={x} title={x === 'unitIn' ? '输入' : '输出'}>
            <input
              type="number"
              step="any"
              min="0"
              value={m[x] || ''}
              placeholder="未设定"
              onChange={(e) => patch({ [x]: Math.max(0, Number(e.target.value)) })}
            />
          </Input>
        ))}
      </div>
      <Switch
        title="允许读取项目文件"
        hint="还需在相应项目单独授权。请先核对服务地址和目录内容。任务描述和生成的候选成果会作为执行与验收上下文。"
        checked={m.allowFiles}
        onChange={(allowFiles) => patch({ allowFiles })}
      />
      <Switch title="启用此模型" checked={m.enabled} onChange={(enabled) => patch({ enabled })} />
    </>
  )
}

function testMessage(ms: number) {
  return '收到响应 · ' + ms + ' ms'
}
const limitName = (name: string) => (name.length > 70 ? name.slice(0, 69) + '…' : name)
type IndexDraft = {
  provider?: ModelProvider
  rows: Model[]
  url: string
  fetched: boolean
  status?: string
  merged?: number
}
const columns = 20
export function ModelDetail({ data }: Popup) {
  const [m, M] = useState<Model>(data.model),
    [ok, O] = useState('')
  const patch = (change: Partial<Model>) => {
    O('')
    M({ ...m, ...change })
  }
  return (
    <Panel
      title="模型详情"
      onDismiss={back}
      icon={SlidersHorizontal}
      sub={m.model}
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            取消
          </Btn>
          <small className="teal grow">{ok}</small>
          <Btn
            icon={RefreshCcw}
            disabled={!m.enabled || !m.roles.length}
            onClick={async () => O(testMessage(await data.test(m)))}
          >
            测试连接
          </Btn>
          <Btn
            tone="main"
            icon={CircleCheck}
            disabled={!m.roles.length}
            onClick={() => {
              data.apply(m)
              back()
            }}
          >
            应用到列表
          </Btn>
        </>
      }
    >
      <div className="stack">
        <Input title="显示名称" hint="仅在本机显示，模型请求仍使用原始标识。">
          <input
            value={m.name}
            placeholder={m.model}
            maxLength={70}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </Input>
        <ModelFields m={m} patch={patch} />
        <small>测试会发送简短请求，可能计费。应用后请在上游列表保存。</small>
      </div>
    </Panel>
  )
}
function CatalogTable({
  draft,
  change,
  edit,
}: {
  draft: IndexDraft
  change: (rows: Model[]) => void
  edit: (m: Model) => void
}) {
  const [search, Q] = useState(''),
    [show, F] = useState('all'),
    [position, P] = useState(0)
  const { rows } = draft
  const visible = rows.filter(
    (m) =>
      contains(search, m.model, m.name) &&
      (show === 'on' ? m.enabled : show === 'off' ? !m.enabled : show === 'missing' ? m.missing : true),
  )
  const all = visible.length
  const pageCount = Math.ceil(all / columns)
  const page = Math.min(position, Math.max(0, pageCount - 1))
  const batch = (v: Partial<Model>) => {
    const targets = new Set(visible.map((x) => x.model))
    change(rows.map((m) => (targets.has(m.model) ? { ...m, ...v } : m)))
  }
  const patch = (m: Model, v: Partial<Model>) =>
    change(rows.map((x) => (m.model === x.model ? { ...x, ...v } : x)))
  const anyMissing = rows.some((m) => m.missing)
  const enabled = visible.filter((m) => m.enabled).length
  return (
    <div className="catalog-table">
      <div className="spread">
        <Filter
          q={search}
          set={(s) => {
            Q(s)
            P(0)
          }}
          placeholder="搜索模型名称或标识"
        />
        <Tabs
          value={show}
          onChange={(s) => {
            F(s)
            P(0)
          }}
          options={[
            ['all', '全部'],
            ['on', '已启用'],
            ['off', '已停用'],
            ...(anyMissing ? [['missing', '未返回']] : []),
          ]}
        />
      </div>
      <div className="catalog-tools">
        <small className="grow">
          {search || show !== 'all' ? '筛选结果' : '全部模型'} · {all} 项
        </small>
        <label className="bulk-grade">
          <select
            aria-label="批量设置筛选结果的等级"
            value=""
            disabled={!all}
            onChange={(e) => batch({ grade: e.target.value as Grade })}
          >
            <option disabled value="">
              批量定级
            </option>
            {grades.map(([g, label]) => (
              <option value={g} key={g}>
                {label}
              </option>
            ))}
          </select>
          <ChevronDown size={13} />
        </label>
        <Btn small disabled={all === enabled} onClick={() => batch({ enabled: true })}>
          {show === 'all' && !search ? '全部启用' : '启用筛选项'}
        </Btn>
        <Btn small disabled={!enabled} onClick={() => batch({ enabled: false })}>
          {show === 'all' && !search ? '全部停用' : '停用筛选项'}
        </Btn>
      </div>
      <div className="catalog-grid">
        <div className="catalog-line catalog-head">
          <span>模型标识</span>
          <span>综合等级</span>
          <span>启用</span>
          <span>详情</span>
        </div>
        <div className="catalog-items scroll" key={page + ':' + show + ':' + search}>
          {visible.slice(page * columns, (page + 1) * columns).map((m) => (
            <div
              key={m.model}
              data-model={m.model}
              className={'catalog-line ' + (m.enabled ? 'enabled' : '')}
            >
              <div className="catalog-id">
                <span title={m.model}>{m.model}</span>
                {m.missing && <Status color="gold">未返回</Status>}
                {m.name && m.name !== m.model && <small className="cut">{m.name}</small>}
              </div>
              <label className={'grade-pick grade-' + m.grade}>
                <select
                  aria-label={m.model + ' 的等级'}
                  value={m.grade}
                  onChange={(e) => patch(m, { grade: e.target.value as Grade })}
                >
                  {grades.map(([g, text]) => (
                    <option key={g} value={g}>
                      {text}
                    </option>
                  ))}
                </select>
                <ChevronDown size={13} />
              </label>
              <div className="toggle">
                <button
                  role="switch"
                  type="button"
                  className={m.enabled ? 'on' : ''}
                  aria-label={'启用 ' + m.model}
                  aria-checked={m.enabled}
                  title={m.enabled ? '点击停用' : '点击启用'}
                  onClick={() => patch(m, { enabled: !m.enabled })}
                >
                  <i />
                </button>
              </div>
              <Btn
                small
                tone="flat"
                icon={SlidersHorizontal}
                title={'设置 ' + m.model}
                onClick={() => edit(m)}
              />
            </div>
          ))}
          {!all && <Empty title="没有匹配的模型" desc="换一个关键词或筛选条件。" />}
        </div>
      </div>
      {pageCount > 1 && (
        <div className="right pager">
          <small className="grow">批量操作会影响全部 {all} 个匹配项，包含其他页。</small>
          <Btn
            tone="flat"
            small
            icon={ChevronLeft}
            title="上一页"
            disabled={page === 0}
            onClick={() => P(page - 1)}
          />
          <small>
            {page + 1} / {pageCount}
          </small>
          <Btn
            tone="flat"
            small
            icon={ChevronRight}
            title="下一页"
            disabled={page === pageCount - 1}
            onClick={() => P(page + 1)}
          />
        </div>
      )}
      {anyMissing && (
        <small>「未返回」表示本次目录没有列出，已保留原设置。可切换到「未返回」批量停用。</small>
      )}
    </div>
  )
}

function combine(index: ModelIndex, all: Model[], m: Model, prior?: IndexDraft) {
  const existing = new Set(index.existing)
  const rows = all.filter((x) => existing.has(x.id) || (index.provider && x.provider === index.provider))
  const lookup = new Map(rows.map((x) => [x.model, x]))
  if (prior) for (const row of prior.rows) lookup.set(row.model, row)
  if (m.id && existing.has(m.id) && !prior && lookup.get(m.model)?.id === m.id) lookup.set(m.model, m)
  const ids = new Set(index.ids)
  const merged = Array.from(ids, (model) => {
    const previous = lookup.get(model)
    return previous
      ? { ...previous, missing: false }
      : {
          ...newModel,
          kind: m.kind,
          url: index.url,
          model,
          name: limitName(model),
          enabled: false,
          grade: m.id ? ('B' as const) : m.grade,
          roles: !m.id && m.roles.length ? m.roles : newModel.roles,
        }
  })
  for (const row of lookup.values()) {
    if (!ids.has(row.model)) merged.push({ ...row, missing: true })
  }
  return merged
}
export function ModelEdit({ id, kind }: Popup) {
  const {
    snap: { config: c },
  } = useUI()
  const firstProvider = kind === 'provider' ? c.providers.find((x) => x.id === id) : undefined
  const old = kind === 'model' ? c.models.find((m) => m.id === id) : undefined
  const [m, M] = useState<Model>(
    old ||
      (firstProvider
        ? { ...newModel, name: firstProvider.name, url: firstProvider.url, kind: firstProvider.kind }
        : newModel),
  )
  const [index, J] = useState<IndexDraft | undefined>(() =>
    firstProvider
      ? {
          provider: firstProvider,
          rows: c.models.filter((x) => x.provider === firstProvider.id),
          url: firstProvider.url,
          fetched: false,
        }
      : undefined,
  )
  const [key, K] = useState(''),
    [clear, C] = useState(false),
    [ok, O] = useState(''),
    [error, E] = useState('')
  const [busy, B] = useState(false),
    [expanded, H] = useState(false),
    request = useRef('')
  const source = index?.provider
  const patch = (v: Partial<Model>) => {
    O('')
    E('')
    M({ ...m, ...v })
  }
  const connection = () => ({
    provider: source?.id,
    from: old?.id,
    kind: m.kind,
    url: index?.url || m.url.trim(),
    name: m.name.trim(),
    secret: key.trim(),
    clearKey: clear,
  })
  const payload = () => ({ model: { ...m, secret: key.trim(), clearKey: clear } })
  const cancel = () => {
    const r = request.current
    request.current = ''
    if (r) void call('model.cancel', { request: r }).catch(() => {})
  }
  useEffect(() => () => cancel(), [])
  const fetchList = async () => {
    if (request.current) return
    const ticket = crypto.randomUUID()
    request.current = ticket
    O('')
    E('')
    B(true)
    try {
      const r: ModelIndex = await call('model.discover', { ...connection(), request: ticket })
      if (request.current !== ticket) return
      const provider = r.provider ? c.providers.find((p) => p.id === r.provider) : undefined
      const rows = combine(r, c.models, m, index)
      const fresh = rows.filter((x) => !x.id && !x.missing).length
      const status =
        '获取到 ' +
        r.ids.length +
        ' 个模型' +
        (r.skipped ? ' · 忽略 ' + r.skipped + ' 条无效记录' : '') +
        (fresh ? ' · 新模型默认停用' : ' · 已保留原有设置')
      if (provider && !index) M({ ...m, name: provider.name })
      J({ provider, rows, url: r.url, fetched: true, status, merged: r.existing.length })
      H(false)
    } catch (e: any) {
      if (request.current === ticket) E(e.message)
    } finally {
      if (request.current === ticket) {
        request.current = ''
        B(false)
      }
    }
  }
  const check = async () => {
    O('')
    E('')
    const ms = await call('model.test', payload())
    O(testMessage(ms))
  }
  const save = async () => {
    const res = index
      ? await act('model.catalog', {
          ...connection(),
          version: source?.version,
          rows: index.rows,
          fetched: index.fetched,
        })
      : await act('model.save', payload())
    back()
    const summary = index ? '已保存 ' + res.total + ' 个模型，启用 ' + res.enabled + ' 个' : '模型已保存'
    toast(res.persisted ? summary : summary + ' · 密钥仅保留至退出', !res.persisted)
  }
  const remove = () => {
    if (!old && !firstProvider) return
    confirmStep(
      firstProvider ? '移除上游「' + firstProvider.name + '」？' : '移除「' + old!.name + '」？',
      (firstProvider
        ? '此服务的 ' + index!.rows.length + ' 个模型和共用密钥将从本机移除。'
        : '本机将停用并移除此模型。') + '任务与调用记录会保留。依赖该服务的任务可能需要重新配置。',
      '确认移除',
      async () => {
        if (firstProvider)
          await act('model.removeProvider', { provider: firstProvider.id, version: source?.version })
        else await act('model.remove', { id: old!.id })
        back()
        back()
      },
      true,
    )
  }
  const hasKey = source?.hasKey || old?.hasKey
  const keyField = (
    <>
      <Input title="访问密钥（可选）" hint="通过系统加密服务保存在本机。同一上游的模型共用这份密钥。">
        <input
          type="password"
          autoComplete="new-password"
          value={key}
          maxLength={3900}
          onChange={(e) => {
            K(e.target.value)
            C(false)
            O('')
            E('')
          }}
          placeholder={hasKey && !clear ? '已保存 · 留空沿用' : '本机免密服务可留空'}
        />
      </Input>
      {hasKey && !key && (
        <Check
          value={clear}
          onChange={(v) => {
            C(v)
            O('')
            E('')
          }}
        >
          清除已保存的密钥
        </Check>
      )}
    </>
  )
  const nameField = (
    <Input title="服务名称">
      <input
        placeholder="例如，书房的本地模型"
        value={m.name}
        onChange={(e) => patch({ name: e.target.value })}
        autoFocus={!index}
        maxLength={68}
      />
    </Input>
  )
  const failure = error && (
    <div className="hint model-alert" role="alert">
      {error}
    </div>
  )
  const getList = busy ? (
    <Btn
      small
      tone="flat"
      onClick={() => {
        cancel()
        B(false)
      }}
    >
      取消获取
    </Btn>
  ) : null

  if (index) {
    const active = index.rows.filter((x) => x.enabled).length
    const change = (rows: Model[]) => J({ ...index, rows })
    const edit = (row: Model) =>
      popup('modelDetail', row.model, {
        model: row,
        test: (candidate: Model) =>
          call('model.test', { model: { ...candidate, ...connection(), name: candidate.name } }),
        apply: (candidate: Model) =>
          change(index.rows.map((x) => (x.model === candidate.model ? candidate : x))),
      })
    return (
      <Panel
        title="上游模型"
        className="catalog-editor"
        onDismiss={back}
        icon={CloudCog}
        sub="等级仅代表模型能力，S 级最高。停用后，小枢和 Agent 都不会选用此模型。"
        footer={
          <>
            {firstProvider ? (
              <Btn tone="flat" icon={Trash} onClick={remove} disabled={busy}>
                移除服务
              </Btn>
            ) : (
              <Btn
                tone="flat"
                icon={ArrowLeft}
                disabled={busy}
                onClick={() => {
                  J(undefined)
                  E('')
                }}
              >
                返回手动填写
              </Btn>
            )}
            <span className="grow" />
            <small>
              共 {index.rows.length} 个 · <strong className="teal">启用 {active} 个</strong>
            </small>
            <Btn
              icon={Save}
              tone="main"
              disabled={busy || index.rows.some((row) => !row.roles.length)}
              onClick={save}
            >
              保存列表
            </Btn>
          </>
        }
      >
        <div className="stack catalog-content">
          <div className="catalog-source">
            <div className="line">
              <span className="row-icon">
                <Server size={19} />
              </span>
              <div className="grow">
                <h3 className="cut">{m.name.trim() || new URL(index.url).host}</h3>
                <small className="cut" title={index.url}>
                  {services[m.kind]} · {index.url}
                </small>
              </div>
              <Btn small tone="flat" icon={Settings2} disabled={busy} onClick={() => H(!expanded)}>
                {expanded ? '收起' : '连接设置'}
              </Btn>
              {getList}
              <Btn small tone="dim" icon={RefreshCcw} loading={busy} onClick={fetchList}>
                {busy ? '正在获取' : '刷新列表'}
              </Btn>
            </div>
            {expanded && (
              <fieldset className="stack" disabled={busy}>
                <div className="grid2">
                  {nameField}
                  {keyField}
                </div>
                <small>新密钥会用于这个上游下的所有模型。接入不同地址时，请单独添加服务。</small>
              </fieldset>
            )}
            {failure}
            {!error && (
              <small className="catalog-status" role="status">
                {index.status || '上次获取于 ' + new Date(source!.refreshedAt).toLocaleString('zh-CN')}
                {index.merged ? ' · 将合并 ' + index.merged + ' 项手动配置，保留原有项目关联' : ''}
              </small>
            )}
          </div>
          <fieldset className="catalog-fieldset" disabled={busy}>
            <CatalogTable draft={index} change={change} edit={edit} />
          </fieldset>
        </div>
      </Panel>
    )
  }
  const valid = m.roles.length > 0 && !!m.url.trim() && !!m.model.trim() && !busy
  const apiHint = {
    chat: '/chat/completions',
    ollama: '/api/chat',
    anthropic: '/v1/messages',
    responses: '/responses',
  }[m.kind]
  return (
    <Panel
      title={old ? '模型配置' : '添加模型服务'}
      icon={CloudCog}
      className="model-editor"
      onDismiss={back}
      sub="填写地址和密钥后，可从上游获取模型列表，也可直接输入单个模型标识。"
      footer={
        <>
          {old && (
            <Btn tone="flat" icon={Trash} disabled={busy} onClick={remove}>
              移除
            </Btn>
          )}
          <span className="grow" />
          <small className="teal">{ok}</small>
          <Btn
            icon={RefreshCcw}
            disabled={!valid || !m.enabled}
            onClick={check}
            title="向服务发一条很短的测试请求，可能计费"
          >
            测试连接
          </Btn>
          <Btn icon={Save} tone="main" onClick={save} disabled={!valid}>
            保存模型
          </Btn>
        </>
      }
    >
      <div className="stack">
        <fieldset className="stack" disabled={busy}>
          <div className="grid2">
            {nameField}
            <Input title="接口类型">
              <Options
                value={m.kind}
                options={Object.entries(services)}
                onChange={(kind) =>
                  patch({ kind, url: m.url || (kind === 'ollama' ? 'http://127.0.0.1:11434' : '') })
                }
              />
            </Input>
          </div>
          <Input title="服务地址" hint={'填写基础地址或以 ' + apiHint + ' 结尾的完整地址。仅本机允许 HTTP。'}>
            <input
              spellCheck={false}
              type="url"
              value={m.url}
              onChange={(e) => patch({ url: e.target.value })}
              placeholder={m.kind === 'ollama' ? 'http://127.0.0.1:11434' : 'https://…/v1'}
            />
          </Input>
          {keyField}
        </fieldset>
        <div className="model-discover line">
          <div className="grow">
            <b>从上游选择</b>
            <small>仅获取模型列表，可逐个定级、启用或停用。</small>
          </div>
          {getList}
          <Btn icon={CloudDownload} tone="main" loading={busy} disabled={!m.url.trim()} onClick={fetchList}>
            {busy ? '正在获取模型' : '获取上游模型'}
          </Btn>
        </div>
        {failure}
        <fieldset className="stack" disabled={busy}>
          <Input title="模型标识" hint="手动添加单个模型时填写。">
            <input
              spellCheck={false}
              value={m.model}
              maxLength={180}
              onChange={(e) => patch({ model: e.target.value })}
              placeholder="输入服务端使用的模型 ID"
            />
          </Input>
          <hr />
          <ModelFields m={m} patch={patch} />
          <small>测试连接会向所填地址发送一条简短请求，可能计费。项目预算按设置的价格估算。</small>
        </fieldset>
      </div>
    </Panel>
  )
}

export function SavedModels() {
  const { models, providers } = useUI().snap.config
  return (
    <div>
      {providers.map((provider) => {
        const rows = models.filter((x) => x.provider === provider.id)
        const enabled = rows.filter((x) => x.enabled)
        return (
          <Row
            key={provider.id}
            icon={enabled.length ? Server : CloudOff}
            title={provider.name}
            sub={
              <span className="provider-summary">
                <span>
                  {services[provider.kind]} · {provider.url}
                </span>
                {enabled.length > 0 && (
                  <span className="cluster">
                    {enabled.slice(0, 3).map((m) => (
                      <span className="cut" key={m.id} title={m.model}>
                        {m.name} · {m.grade}
                      </span>
                    ))}
                    {enabled.length > 3 && <span>+{enabled.length - 3}</span>}
                  </span>
                )}
              </span>
            }
            onClick={() => popup('provider', provider.id)}
          >
            <Status color={enabled.length ? 'teal' : ''}>
              {enabled.length} / {rows.length} 启用
            </Status>
          </Row>
        )
      })}
      {models
        .filter((x) => !x.provider)
        .map((m) => (
          <Row
            key={m.id}
            icon={m.enabled ? Cloud : CloudOff}
            title={m.name}
            sub={m.model + ' · ' + m.roles.map((r) => roles[r]).join(' / ')}
            onClick={() => popup('model', m.id)}
          >
            <Status color={m.enabled ? 'teal' : ''}>{m.enabled ? m.grade + ' 级' : '停用'}</Status>
          </Row>
        ))}
    </div>
  )
}

export function ModelList() {
  const {
    snap: { config: c },
  } = useUI()
  return (
    <div className="stack">
      <div className="spread">
        <h3>模型服务 · {c.providers.length + c.models.filter((m) => !m.provider).length}</h3>
        <Btn icon={Plus} tone="main" small onClick={() => popup('model')}>
          添加模型服务
        </Btn>
      </div>
      {!c.models.length ? (
        <Empty
          title="还没有接入模型"
          desc="可以添加你信任的本地或远程服务。支持从上游获取列表，也可以手动添加。"
          icon={CloudOff}
        />
      ) : (
        <SavedModels />
      )}
      <div className="hint">
        按服务管理模型，点开服务可刷新列表或调整等级。小枢只会从已启用且符合项目策略的模型中挑选。
      </div>
      <Row title="用量与费用估算" sub="按模型和角色汇总" icon={Cpu} onClick={() => popup('usage')} />
      <Row title="设备与接入" sub="本地 Agent 和跨设备连接" icon={Network} onClick={() => popup('devices')} />
    </div>
  )
}
