import type { Memory, Model, Step, Room, Audit } from '../shared/types'
import type { Dialogue, Reply } from './protocol'
import type { brief } from './bridge'
import { discussionBrief } from './discussion'

export type Phase = 'brief' | 'plan' | 'discuss' | 'adjust' | 'execute' | 'review' | 'read'

export function textOnlyPhase(phase?: string) {
  return ['plan', 'adjust', 'discuss', 'review', 'brief'].includes(phase ?? '')
}

function canCreateFirst(body: any) {
  const choice = body.tool_choice
  if (
    body.function_call != null ||
    body.functions != null ||
    body.allowed_tools != null ||
    (choice != null &&
      choice !== 'auto' &&
      !(choice.type === 'function' && choice.function?.name === 'write'))
  )
    return false
  // Even a fresh connection may carry a resumed tool conversation.
  return (
    Array.isArray(body.messages) &&
    body.messages.some((m: any) => m.role === 'user') &&
    !body.messages.some(
      (m: any) =>
        m.role === 'tool' ||
        m.role === 'function' ||
        m.tool_call_id != null ||
        m.function_call != null ||
        m.tool_calls?.length ||
        (Array.isArray(m.content) &&
          m.content.some((p: any) => p.type === 'tool_use' || p.type === 'tool_result')),
    ) &&
    body.tools.some((t: any) => t.type === 'function' && t.function?.name === 'write')
  )
}

// Applies only to delegated, ephemeral AXIS processes. Never replace user-supplied
// messages, history, result IDs or tool argument schemas at the wire boundary.
export function focusRequest(kind: Model['kind'], body: any, phase?: string, firstEmptyCopy = false): any {
  if (!phase || !Array.isArray(body.tools) || !body.tools.length) return body
  if (textOnlyPhase(phase)) {
    const out = { ...body }
    delete out.tools
    delete out.tool_choice
    delete out.parallel_tool_calls
    return out
  }
  const key = (tool: any) => String((tool.function || tool).name || '')
  const lookup = /^(read|glob|grep|list|read_file|list_dir|grep_files)$/i
  const command = /^(exec_command|write_stdin|shell|shell_command)$/i
  const write = /^(apply_patch|write|edit|multiedit|patch|write_file)$/i
  const create = firstEmptyCopy && kind === 'chat' && phase === 'execute' && canCreateFirst(body)
  const tools = body.tools.filter(
    (tool: any) =>
      (!create && lookup.test(key(tool))) ||
      command.test(key(tool)) ||
      (phase === 'execute' && write.test(key(tool))),
  )
  if (
    !tools.length ||
    (phase === 'execute' &&
      !tools.some(
        (tool: any) => write.test(key(tool)) || /^(shell|exec_command|shell_command)$/.test(key(tool)),
      ))
  )
    return body
  if (
    body.tool_choice &&
    typeof body.tool_choice === 'object' &&
    key(body.tool_choice) &&
    !tools.some((t: any) => key(t) === key(body.tool_choice))
  )
    return body
  // Keep custom patch syntax/grammar intact. Standard file tools already include
  // structured parameters, so avoid repeating long usage tutorials.
  const short: Record<string, string> = {
    read: 'Read a local file before editing it. Use an absolute path in the working directory.',
    write: create
      ? 'Create a new text file using an absolute path inside the empty working directory.'
      : 'Create a text file. Read existing contents before replacing. Use an absolute path in the working directory.',
    edit: 'Replace an exact unique string in a previously read local file.',
    glob: 'List matching files in the current directory using a glob.',
    grep: 'Search text in the current directory by pattern.',
  }
  return {
    ...body,
    tools: tools.map((tool: any) => {
      const f = tool.function || tool
      const description = short[key(tool).toLowerCase()]
      if (kind === 'responses' || !description || !(f.description?.length > 500)) return tool
      return tool.function ? { ...tool, function: { ...f, description } } : { ...tool, description }
    }),
  }
}

// An identical file read in the same tool-only reply has no intervening
// edit. Never cache across replies or merge mixed batches, shell commands,
// custom tools, operations with distinct ranges, or already issued calls.
export function mergeReadCalls(calls: Reply['calls'], tools: Dialogue['tools']) {
  if (calls.length < 2 || new Set(calls.map((c) => c.id)).size !== calls.length) return calls
  const reads = new Set(
    tools.filter((t) => !t.custom && ['Read', 'read', 'read_file'].includes(t.name)).map((t) => t.name),
  )
  if (calls.some((c) => !reads.has(c.name))) return calls
  const exact = new Set<string>()
  const result: Reply['calls'] = []
  for (const c of calls) {
    let args
    try {
      args = JSON.parse(c.args)
    } catch {
      return calls
    }
    const file = args?.file_path ?? args?.filePath ?? args?.path
    if (typeof file !== 'string' || !file.trim()) return calls
    const key = c.name + '\n' + c.args
    if (!exact.has(key)) result.push(c)
    exact.add(key)
  }
  return result
}

type Feed = ReturnType<typeof brief>
type Input = Record<string, any>
const optional = <T>(xs: T[] | undefined) => (xs?.length ? xs : undefined)

// Preserve IDs, acknowledgement obligations, constraints and every pinned body.
// The inbox contains projections of project state, not extra copies of that state.
function feedSummary(feed: Feed, memo: Memory[]) {
  const seen = new Set(memo.map((n) => n.id))
  const note = (n: Memory) => ({
    id: n.id,
    kind: n.kind,
    scope: n.scope || undefined,
    status: n.status,
    body: n.body,
    receipt: n.receipt || undefined,
  })
  const pinned = feed.pinned.filter((n) => !seen.has(n.id))
  const references = new Set([...seen, ...pinned.map((n) => n.id)])
  // Link the room to a decision actually delivered in this request. Keep the
  // original feed for open rooms and when a decision was withdrawn or is absent.
  const decisions = new Map<string, string>()
  for (const n of [...memo, ...pinned]) {
    if (n.kind === 'decision' && n.status === 'valid' && n.source && !n.to && n.body)
      decisions.set(n.source, n.id)
  }
  const settled = new Map<string, { decision: string; events: number[] }>()
  for (const r of feed.rooms) {
    const decision = decisions.get(r.id)
    if (r.state === 'closed' && decision) settled.set(r.id, { decision, events: [] })
  }
  // Replace automated activity headlines with their event numbers. Preserve
  // human interventions and the actual marked messages independently.
  const covered = new Set<number>()
  for (const x of [...feed.important, ...feed.recent]) {
    if (x.type !== 'meeting' || x.actor === 'human' || x.actor === 'assistant' || !x.room) continue
    const ref = settled.get(x.room)
    if (ref) {
      ref.events.push(x.seq)
      covered.add(x.seq)
    }
  }
  const signal = (x: Feed['recent'][number]) => ({
    seq: x.seq,
    actor: x.actor,
    title: x.title,
    thread: x.thread,
    room: x.room,
  })
  return {
    yourId: feed.yourId,
    roster: feed.roster,
    threads: optional(
      feed.threads
        .filter((x) => x.agent !== feed.yourId)
        .map((t) => ({
          id: t.id,
          title: t.title,
          agent: t.agent,
          stage: t.stage,
          nodes: optional(
            t.nodes
              .filter((n) => n.state !== 'done')
              .map((n) => ({ name: n.name, state: n.state, desc: n.desc })),
          ),
        })),
    ),
    rooms: optional(
      feed.rooms
        .filter(
          (r) => r.state !== 'closed' || r.unread || r.participating || settled.get(r.id)?.events.length,
        )
        .map((r) => {
          const ref = settled.get(r.id)
          return ref ? { ...r, decision: ref.decision, events: optional(ref.events) } : r
        }),
    ),
    pinned: optional(pinned.map(note)),
    notes: optional(feed.notes.filter((n) => !references.has(n.id)).map(note)),
    marked: optional(
      feed.marked
        .filter((x) => !x.message.proposalVersion || !settled.has(x.room))
        .map((x) => ({ room: x.room, from: x.message.from, text: x.message.text })),
    ),
    requests: optional(feed.requests),
    important: optional(feed.important.filter((x) => !covered.has(x.seq)).map(signal)),
    recent: optional(
      feed.recent
        .filter(
          (x) =>
            !covered.has(x.seq) &&
            ['meeting', 'request', 'decision', 'notice', 'chat', 'memory', 'review', 'handoff'].includes(
              x.type,
            ),
        )
        .map(signal),
    ),
    refs: feed.refs,
    abridged: feed.abridged || undefined,
  }
}
function priorStep(n: Step) {
  return {
    name: n.name,
    state: n.state,
    desc: n.state === 'done' ? undefined : n.desc,
    criteria: n.state === 'done' ? undefined : n.criteria,
    result: n.result || undefined,
    independent: n.independent || undefined,
  }
}
function discussion(r: Room) {
  return {
    title: r.title,
    state: r.state,
    v: r.v,
    proposal: r.proposal || undefined,
    proposer: r.messages.find((m) => m.text === '方案 V' + r.v + ' · ' + r.proposal)?.from,
    votes: r.votes,
    members: r.members,
    messages: r.messages
      .filter((m) => m.text !== '方案 V' + r.v + ' · ' + r.proposal)
      .map((m) => ({ from: m.from, text: m.text })),
    notes: r.notes,
  }
}
export function focusContext(c: Input): Input {
  const memo: Memory[] = c.有效项目约束 || []
  const constraints = new Set<string>(c.约束 || [])
  const notes = memo.filter((n) => n.receipt || n.kind !== 'rule' || !constraints.has(n.body))
  const data: Input = {
    ...c,
    有效项目约束: optional(
      notes.map((n) => ({
        id: n.id,
        kind: n.kind,
        scope: n.scope || undefined,
        body: n.body,
        receipt: n.receipt || undefined,
      })),
    ),
    消息: c.消息 ? feedSummary(c.消息, memo) : undefined,
    任务节点: optional(c.任务节点?.filter((n: Step) => n.id !== c.本次节点?.id).map(priorStep)),
    本次节点: c.本次节点
      ? { id: c.本次节点.id, name: c.本次节点.name, desc: c.本次节点.desc, criteria: c.本次节点.criteria }
      : undefined,
    现有步骤: c.现有步骤?.map(priorStep),
    会议: c.会议 ? (c.轮次 ? discussionBrief(c.会议, c.轮次) : discussion(c.会议)) : undefined,
    专项协助: optional(c.专项协助),
    历史验收: optional(
      c.历史验收?.map((a: Audit) => ({
        round: a.round,
        outcome: a.outcome,
        findings: a.findings,
        evidence: a.evidence,
        checks: a.checks?.filter((x) => x.state !== 'pass'),
      })),
    ),
    人类补充证据: optional(c.人类补充证据),
    验收标准: c.验收标准?.map((r: any) => (r.manual ? { text: r.text, manual: true } : (r.text ?? r))),
    交接:
      c.交接 && !c.任务节点?.some((n: Step) => n.id !== c.本次节点?.id && n.result === c.交接)
        ? c.交接
        : undefined,
  }
  if (data.本次客观验收清单) {
    const scope = c.工作范围
    if (scope && !Array.isArray(scope))
      data.工作范围 = { id: scope.id, title: scope.title, scope: scope.scope }
    if (JSON.stringify(data.验收标准) === JSON.stringify(data.本次客观验收清单)) delete data.验收标准
  }
  return data
}
