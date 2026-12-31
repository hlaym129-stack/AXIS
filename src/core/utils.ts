import { randomUUID, createHash, randomBytes } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import type { Group, Project, Thread, Participant, Room } from '../shared/types'
export const uid = (type = '') => type + randomUUID().slice(0, 13)
export const secret = (n = 32) => randomBytes(n).toString('base64url')
export const hash = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
export function must(condition: unknown, desc = '未找到该记录'): asserts condition {
  if (!condition) throw new Error(desc)
}
export function str(v: any, max = 4000, required = true) {
  const text = (typeof v === 'string' ? v : '').trim()
  if (!text && required) throw new Error('请输入内容')
  if (text.length > max) throw new Error('内容过长，限制为 ' + max + ' 字符')
  return text
}
export function one<T extends { id: string }>(list: T[], id: string, desc = '未找到该记录'): T {
  const item = list.find((x) => x.id === id)
  must(item, desc)
  return item
}
export const agent = (p: Project, id?: string) => one<Participant>(p.agents, id || '', '找不到这个成员')
export const thread = (p: Project, id?: string) => one<Thread>(p.threads, id || '', '任务线程不存在')
export const group = (p: Project, id: string) => one<Group>(p.groups, id, '任务不存在')
export const room = (p: Project, id: string) => one<Room>(p.rooms, id, '会议不存在')
export const compact = (v: string, max = 140) => (v.length > max ? v.slice(0, max - 1) + '…' : v)
export const pack = (data: any) => gzipSync(JSON.stringify(data ?? null), { level: 3 })
export const open = <T = any>(bytes: Uint8Array): T => JSON.parse(gunzipSync(bytes).toString('utf8'))
export function scrub(data: any): any {
  if (typeof data === 'string')
    return data
      .replace(/(Bearer\s+)[a-z0-9._\-~+/]{6,}={0,2}/gi, '$1[已隐藏]')
      .replace(/\b(sk-|ghp_|gho_|github_pat_|AKIA|xoxb-)[a-z0-9_.-]{12,}/gi, '[密钥已隐藏]')
      .replace(
        /((?:[a-z_]*api[_-]?key|authorization|access_token|password|private_key|secret|client_secret|axis_token|cookie)["']?\s*[:=]\s*["']?)([^\s"'&,;]{3,})/gi,
        '$1[已隐藏]',
      )
      .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[密钥已隐藏]')
  if (Array.isArray(data)) return data.map(scrub)
  if (data && typeof data === 'object')
    return Object.fromEntries(
      Object.entries(data).map(([k, v]) => [
        k,
        /^(authorization|cookie|pass(word|phrase)|api[_-]?key|access[_-]?token|client[_-]?secret|private[_-]?key)$/i.test(
          k,
        )
          ? '[已隐藏]'
          : scrub(v),
      ]),
    )
  return data
}
export function jsonResult(s: string): any {
  const raw = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try {
    return JSON.parse(raw)
  } catch {
    const a = raw.indexOf('{'),
      b = raw.lastIndexOf('}')
    if (a >= 0 && b > a)
      try {
        return JSON.parse(raw.slice(a, b + 1))
      } catch {}
    throw new Error('模型没有返回可读取的 JSON，请检查模型对结构化输出的支持后重试。')
  }
}
export function verifyProject(p: Project) {
  const active = new Set<string>()
  for (const t of p.threads) {
    if (t.nodes.filter((n) => ['active', 'discussion', 'check'].includes(n.state)).length > 1)
      throw new Error('每条线程只能有一个当前节点')
    if (t.actor && t.stage !== 'archived' && t.stage !== 'done') {
      must(!active.has(t.actor), '一个 Agent 只能承担一个任务')
      active.add(t.actor)
      const a = agent(p, t.actor)
      must(a.thread === t.id, '执行者身份与线程不匹配')
    }
  }
}
export function bounded(v: any, low: number, high: number, def = 0) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.max(low, Math.min(n, high)) : def
}
export function dayStart(time = Date.now()) {
  const d = new Date(time)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
