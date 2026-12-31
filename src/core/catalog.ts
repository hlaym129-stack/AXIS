import type { Model, ModelIndex, ModelProvider } from '../shared/types'
import type { Vault } from './models'
import type { Store } from './store'
import { catalogLimit, discover, serviceBase, validModelId } from './upstream'
import { compact, must, one, str, uid } from './utils'

type Scope = Pick<Model, 'id' | 'url' | 'kind' | 'hasKey'>
type Connection = {
  provider?: string
  from?: string
  url: string
  kind: Model['kind']
  secret?: string
  clearKey?: boolean
}
function sameAddress(s: Scope, base: string, kind: Model['kind']) {
  return s.kind === kind && serviceBase(s.url, s.kind) === base
}

// Only the main process deals with credentials. A provider owns one credential,
// while its children keep stable model IDs, grades, role choices and price history.
export class Catalog {
  private pending = new Map<string, AbortController>()
  constructor(
    private s: Store,
    private vault: Vault,
    private validate: (v: any, old?: Model) => Model,
  ) {}
  private source(v: Connection): Scope | undefined {
    const { providers, models } = this.s.config
    if (v.provider) return one(providers, v.provider, '上游已移除，请重新打开')
    if (v.from) {
      const m = one(models, v.from, '模型已移除，请重新打开')
      must(!m.provider, '请从所属服务管理模型')
      return m
    }
  }
  key(v: Connection, kind = v.kind) {
    const prev = this.source(v)
    if (v.secret?.trim()) return str(v.secret, 4000)
    if (v.clearKey || !prev?.hasKey) return ''
    must(
      sameAddress(prev, serviceBase(v.url, kind), kind),
      '更改服务地址或接口类型时，请重新输入密钥或清除旧密钥',
    )
    const key = this.vault.read(prev.id)
    must(key, '当前设备无法读取已保存的密钥，请重新输入')
    return key
  }
  private sameKey(item: Scope, key: string) {
    return item.hasKey ? !!key && this.vault.read(item.id) === key : !key
  }
  cancel(id?: string) {
    if (id) this.pending.get(id)?.abort()
    else for (const c of this.pending.values()) c.abort()
  }
  async fetch(v: Connection & { request?: string }): Promise<ModelIndex> {
    const key = this.key(v),
      id = str(v.request || uid('list'), 100)
    must(!this.pending.has(id), '已在获取上游模型')
    const abort = new AbortController()
    this.pending.set(id, abort)
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(24000)])
    try {
      const result = await discover(v.url, v.kind, key, signal, !!this.source(v))
      const { providers, models } = this.s.config
      const found = providers.find((p) => sameAddress(p, result.url, v.kind) && this.sameKey(p, key))
      if (v.provider && found && found.id !== v.provider)
        throw Error('该上游已配置，请打开「' + found.name + '」管理')
      const provider = v.provider || found?.id
      const newIds = new Set(result.ids)
      const occupied = new Set(models.filter((m) => provider && m.provider === provider).map((m) => m.model))
      const existing: string[] = []
      // Only merge a manual model when service, account, protocol and model all agree.
      // Editing a single configuration explicitly can also promote it to a catalog.
      const manual = models
        .filter((m) => !m.provider)
        .sort((a, b) => Number(b.id === v.from) - Number(a.id === v.from))
      for (const m of manual) {
        if (!sameAddress(m, result.url, v.kind)) continue
        const followed = m.id === v.from
        if (!followed && (!newIds.has(m.model) || !this.sameKey(m, key))) continue
        if (occupied.has(m.model)) {
          if (followed) throw Error('上游已有此模型，请在对应的模型服务中修改')
          continue
        }
        occupied.add(m.model)
        existing.push(m.id)
      }
      return { ...result, provider, existing }
    } catch (e: any) {
      if (abort.signal.aborted) throw Error('已取消获取')
      if (signal.aborted) throw Error('获取上游模型超时，请检查服务状态后重试')
      if (e instanceof TypeError) throw Error('读取模型列表失败，请检查上游服务')
      throw e
    } finally {
      this.pending.delete(id)
    }
  }
  save(v: Connection & { version?: number; name?: string; rows: Model[]; fetched?: boolean }) {
    const { models, providers } = this.s.config
    const prev = v.provider ? one(providers, v.provider, '上游配置已变更，请重新打开') : undefined
    must(!prev || prev.version === v.version, '上游配置已变更，请重新打开')
    const kind = v.kind,
      url = serviceBase(v.url, kind)
    must(!prev || sameAddress(prev, url, kind), '切换上游地址时请单独添加服务')
    const keep = !!prev && sameAddress(prev, url, kind) && !v.secret?.trim() && !v.clearKey
    const key = keep ? '' : this.key(v)
    if (!keep)
      must(
        !providers.some((p) => p.id !== prev?.id && sameAddress(p, url, kind) && this.sameKey(p, key)),
        '此服务已保存，请刷新原有的上游列表',
      )
    const provider: ModelProvider = {
      id: prev?.id || uid('source'),
      name: str(v.name?.trim() || compact(new URL(url).host, 70), 70),
      url,
      kind,
      hasKey: keep ? prev!.hasKey : !!key,
      refreshedAt: v.fetched || !prev ? Date.now() : prev.refreshedAt,
      version: (prev?.version || 0) + 1,
    }
    must(
      Array.isArray(v.rows) && v.rows.length > 0 && v.rows.length <= catalogLimit * 2,
      '模型列表为空或过大',
    )
    const originals = new Map(models.map((m) => [m.id, m]))
    const seen = new Set<string>(),
      replaced = new Set<string>(),
      adopted: string[] = []
    const rows = v.rows.map((row) => {
      const id = str(row.model, 180)
      must(validModelId(id) && !seen.has(id), '列表中含无效或重复的模型标识')
      seen.add(id)
      const old = row.id ? originals.get(row.id) : undefined
      if (row.id) {
        must(old && old.model === id && !replaced.has(old.id), '原模型已变更，请重新打开服务')
        if (!old.provider) {
          const credential = keep ? this.key(v) : key
          must(
            sameAddress(old, url, kind) && (old.id === v.from || this.sameKey(old, credential)),
            '原模型所属服务已变更',
          )
          adopted.push(old.id)
        } else must(old.provider === prev?.id, '不能修改其他上游的模型')
        replaced.add(old.id)
      }
      const config = this.validate({ ...row, kind, url, model: id, enabled: row.enabled === true }, old)
      return { ...config, provider: provider.id, hasKey: provider.hasKey, missing: !!row.missing }
    })
    must(
      models.every((m) => m.provider !== provider.id || replaced.has(m.id)),
      '列表不完整，请保留原有配置并重试',
    )
    let persisted = true
    const byId = new Map(rows.map((m) => [m.id, m]))
    this.s.prefs(
      {
        providers: prev ? providers.map((p) => (p.id === prev.id ? provider : p)) : [...providers, provider],
        models: [...models.map((m) => byId.get(m.id) || m), ...rows.filter((m) => !originals.has(m.id))],
      },
      () => {
        if (!keep) {
          if (key) persisted = this.vault.save(provider.id, key)
          else if (prev?.hasKey) this.vault.del(provider.id)
        }
        for (const id of adopted) this.vault.del(id)
      },
    )
    return { id: provider.id, enabled: rows.filter((m) => m.enabled).length, total: rows.length, persisted }
  }
  remove(id: string, version: number) {
    const { providers, models } = this.s.config
    const p = one(providers, id, '上游服务已移除')
    must(p.version === version, '上游配置已变化，请重新打开')
    this.s.prefs(
      {
        providers: providers.filter((p) => p.id !== id),
        models: models.filter((m) => m.provider !== id),
      },
      () => this.vault.del(id),
    )
  }
}
