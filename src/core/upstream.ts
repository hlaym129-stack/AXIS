import type { Model } from '../shared/types'
import { must, str } from './utils'

type Kind = Model['kind']
export const local = (url: string) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)
export const catalogLimit = 4096
export function checkedAddress(value: unknown) {
  let url: URL
  try {
    url = new URL(str(value, 1000))
  } catch {
    throw Error('请输入完整的服务地址')
  }
  must(
    !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !url.href.includes('?') &&
      !url.href.includes('#'),
    '服务地址不能包含凭证或查询参数',
  )
  must(url.protocol === 'https:' || (url.protocol === 'http:' && local(url.href)), '远程模型服务仅支持 HTTPS')
  return url.href.replace(/\/+$/, '')
}

// Accept either the documented base URL, a generation path, or the listing path.
// Never follow URLs embedded in the response. Only a pagination cursor can vary.
export function serviceBase(value: unknown, kind: Kind) {
  const url = checkedAddress(value)
  const { origin, pathname } = new URL(url)
  const path = pathname.replace(/\/+$/, '')
  if (kind === 'ollama') {
    const base = path.replace(/\/api\/(?:chat|tags)$/, '/api')
    return origin + (base.endsWith('/api') ? base : base + '/api')
  }
  if (kind === 'anthropic') {
    const base = path.replace(/\/v1\/(?:messages|models)$/, '/v1')
    return origin + (base.endsWith('/v1') ? base : base + '/v1')
  }
  must(kind === 'chat' || kind === 'responses', '请先选择接口类型')
  return origin + path.replace(/\/(?:chat\/completions|responses|models)$/, '')
}
export function serviceHeaders(kind: Kind, key: string): Record<string, string> {
  const headers: Record<string, string> = {}
  if (kind === 'anthropic') headers['anthropic-version'] = '2023-06-01'
  if (key) {
    must(/^[\u0020-\u007e]+$/.test(key), '访问密钥含无效字符，请重新输入')
    if (kind === 'anthropic') headers['x-api-key'] = key
    else headers.Authorization = 'Bearer ' + key
  }
  return headers
}

function badStatus(status: number) {
  let hint = '请检查地址、网络和服务状态'
  if (status === 401 || status === 403) hint = '请核对访问密钥和查看模型列表的权限'
  if (status === 404 || status === 405) hint = '请核对基础地址和接口类型。此服务可能只支持手动填写模型标识'
  if (status === 429) hint = '上游请求过多，请稍后重试'
  return Error('获取模型失败 · HTTP ' + status + '，' + hint)
}
async function decode(response: Response, budget: { left: number }) {
  const reader = response.body?.getReader()
  must(reader, '上游没有返回模型列表')
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      budget.left -= value.byteLength
      must(budget.left >= 0, '上游模型列表超过 12 MiB，请改用手动添加')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  try {
    return JSON.parse(
      Buffer.concat(chunks)
        .toString('utf8')
        .replace(/^\uFEFF/, ''),
    )
  } catch {
    throw Error('上游未返回 JSON 模型列表，请核对服务地址和接口类型')
  }
}
export function validModelId(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= 180 &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v)
  )
}
export async function discover(
  value: string,
  kind: Kind,
  key: string,
  signal: AbortSignal,
  explicitBase = false,
) {
  const requested = checkedAddress(value)
  let base = serviceBase(requested, kind)
  // An unversioned origin is common when a user pastes just the host.
  const bare =
    !explicitBase && (kind === 'chat' || kind === 'responses') && new URL(requested).pathname === '/'
  if (bare) base += '/v1'
  const headers = { Accept: 'application/json', ...serviceHeaders(kind, key) }
  const ids = new Set<string>(),
    seen = new Set<string>(),
    budget = { left: 12 * 1024 * 1024 }
  let skipped = 0,
    cursor = ''
  const request = async (path: string) => {
    const url = new URL(path + (kind === 'ollama' ? '/tags' : '/models'))
    if (cursor) url.searchParams.set(kind === 'anthropic' ? 'after_id' : 'after', cursor)
    try {
      return await fetch(url, { headers, method: 'GET', redirect: 'error', signal })
    } catch {
      if (signal.aborted) throw Error('已取消或获取模型超时，请稍后重试')
      throw Error('无法连接模型列表，请检查地址和网络。星枢不会跟随重定向。')
    }
  }
  do {
    must(seen.size < 80, '上游模型列表分页过多，未应用任何变更')
    let response = await request(base)
    if (bare && !cursor && (response.status === 404 || response.status === 405)) {
      await response.body?.cancel()
      base = serviceBase(requested, kind)
      response = await request(base)
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw badStatus(response.status)
    }
    const body = await decode(response, budget)
    const items = Array.isArray(body) ? body : (body?.data ?? body?.models)
    must(Array.isArray(items), '上游未提供可识别的模型列表，请检查接口类型或手动添加')
    for (const item of items) {
      const raw =
        typeof item === 'string'
          ? item
          : kind === 'ollama'
            ? (item?.name ?? item?.model ?? item?.id)
            : (item?.id ?? item?.model ?? item?.name)
      const id = typeof raw === 'string' ? raw.trim() : ''
      if (!validModelId(id) || (key.length > 5 && id.includes(key))) {
        skipped++
        continue
      }
      ids.add(id)
      must(ids.size <= catalogLimit, '模型数量超过 ' + catalogLimit + ' 个，请改用手动添加')
    }
    if (!body.has_more) break
    cursor = body.last_id
    must(validModelId(cursor) && !seen.has(cursor), '上游返回了无效的分页标识，未应用任何变更')
    seen.add(cursor)
  } while (cursor)
  must(ids.size, '没有获取到可用的模型标识，请核对服务地址和访问权限，或手动添加')
  return { url: base, ids: [...ids].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), skipped }
}
