import type { Draft, Step, Thread } from '../shared/types'
import { must, str } from './utils'

type Task = Pick<Draft, 'goal' | 'constraints'>
type Own = Pick<Thread, 'scope' | 'nodes' | 'reason'>
const digits = '零一二三四五六七八九'
function numberOf(s: string) {
  if (/^\d+$/.test(s)) return Number(s)
  if (s === '两') return 2
  if (!s.includes('十')) return digits.indexOf(s)
  const [hi, lo] = s.split('十')
  return (hi ? digits.indexOf(hi) : 1) * 10 + (lo ? digits.indexOf(lo) : 0)
}
// A count of files, tests, workers or graph nodes is not a plan length.
// Only enforce an unambiguous, explicit instruction about execution steps.
export function specifiedCount(task: Task, scope: string) {
  const limits = new Set<number>()
  for (const text of [task.goal, ...task.constraints, scope]) {
    for (const clause of text.normalize('NFKC').split(/[。；，,;\n!?！？]/)) {
      if (
        /(?:最多|最少|至多|至少|不超|大约|建议|例如|比如|以内|以上|上下|左右|不少于|不多于|不得|不要|不必|无需|避免|禁止|不需要|可以|可选|如果|若|原先|之前|已经|总共|合计|图中|树中|图的|树的|拓扑)/.test(
          clause,
        )
      )
        continue
      const match = clause.match(
        /(?:规划(?:为|成|出)?|拆分(?:为|成)?|分为|拆成|划分为|计划(?:为|含|包含)?|安排|报备|各自|各|每条线程|每人|限定|固定为|只含|仅含|^)(?:恰好|严格|仅|只|共|为|先|只规划|各自)?\s*([一二两三四五六七八九十零]{1,3}|\d{1,2})\s*个?\s*(?:执行|任务|计划|初始)?节点(?![图树])/,
      )
      if (match) limits.add(numberOf(match[1]))
      const en = clause.match(
        /(?:plan|split into|exactly|each agent gets)\s+(?:exactly )?(\d{1,2})\s+(?:plan |execution )?(?:steps|nodes)\b/i,
      )
      if (en && !/at (most|least)|up to|example|no more than/i.test(clause)) limits.add(Number(en[1]))
    }
  }
  if (limits.size !== 1) return
  const n = [...limits][0]
  if (n >= 1 && n <= 60) return n
}

export function planPolicy(task: Task, t: Own, adjust = false) {
  const done = t.nodes.filter((n) => n.state === 'done').length
  const total = t.reason ? undefined : specifiedCount(task, t.scope)
  // Once the original plan is complete, new work may still be required.
  const exact = total && total > done ? total - done : undefined
  const firstBrief =
    !t.reason &&
    !done &&
    [task.goal, ...task.constraints, t.scope].some((x) =>
      /(?:首(?:个)?节点|第[一1]个?节点)[^。；;\n]{0,12}?(?:仅|只)(?:需|用)?(?:梳理|分析|报备|总结|明确|整理|对齐|讨论|澄清|列出|确认)[^。；;\n]{0,64}?(?:不写|不改|禁止写|不修改|不生成|不创建|不落盘|不操作)/.test(
        x,
      ),
    )
  const quantity = exact
    ? '必须恰好返回 ' + exact + ' 个' + (adjust ? '剩余' : '') + '节点。'
    : '简单交付用 1 个节点，只有依赖或多项可验证成果才拆为 2 至 6 个节点。'
  const instruction =
    quantity +
    (firstBrief ? '首节点仅按给定资料梳理并报备，不写文件。需要协调者应在该节点报备时提出议题。' : '') +
    '每个节点写明一个可验证结果。把准备、实现与自检按交付边界合并，会议、投票、改计划和独立验收由系统在节点间处理。' +
    (t.reason ? '仅处理已有退回依据要求的修复。' : '当前只规划首交，禁止预排假设验收失败后的返工。') +
    '末节点必须实际完成本方交付，不能只写实施计划。独立于前序及会议的工作才可标 independent:true。标题简短，说明和完成标准各一句。'
  return { exact, firstBrief, instruction, rework: !!t.reason }
}

type Planned = Pick<Step, 'name' | 'desc' | 'criteria' | 'independent' | 'briefOnly'>
export function checkedNodes(raw: unknown, policy: ReturnType<typeof planPolicy>) {
  must(Array.isArray(raw) && raw.length > 0 && raw.length <= 60, '请提供完整的节点数组')
  const unique = new Map<string, Planned>()
  for (const item of raw) {
    const x = typeof item === 'string' ? { name: item } : item
    const node: Planned = {
      name: str(x?.name || x?.title, 130),
      desc: str(x?.desc || x?.description, 1500, false),
      criteria: str(x?.criteria, 1200, false),
      independent: x?.independent === true || undefined,
    }
    const signature = JSON.stringify([node.name, node.desc, node.criteria])
    if (unique.has(signature)) {
      if (!node.independent) unique.get(signature)!.independent = undefined
      continue
    }
    unique.set(signature, node)
  }
  const nodes = [...unique.values()]
  const { exact, firstBrief, rework } = policy
  if (!rework) {
    // Conditional future repairs are only authorized by an actual review event.
    for (const node of nodes) {
      must(
        !/^(?:若|如|待|当|收到|根据|按|依据|在收到|仅在|被)?(?:正式|独立|单项|集成|整体验收|首轮)?(?:验收(?:未通过|失败|不通过|退回)|返工依据|退回意见|返工(?:节点|[ ·]|$))/.test(
          node.name,
        ) &&
          !/^(?:仅在|若|如果|如|待|收到|在收到|只有)[^，。\n]{0,40}(?:验收(?:失败|退回|未通过|不通过)|返工依据|退回意见)(?:后|时|再|才|[，,])/.test(
            node.desc,
          ),
        '不可提前安排依赖验收退回的修复',
      )
    }
  }
  must(
    exact ? nodes.length === exact : nodes.length <= 6,
    exact ? '须恰好给出 ' + exact + ' 个不同的节点' : '请合并为 1 到 6 个实际交付节点',
  )
  if (firstBrief && nodes.length > 1) nodes[0].briefOnly = true
  const last = nodes.at(-1)!
  must(
    !/^(?:发起会议|等待(?:协商|会议|表决|决议|验收)|更新(?:剩余)?计划|提交验收|投票确认|制定实施计划)$/.test(
      last.name,
    ) || /交付|完成|写入|实现|生成/.test(last.desc),
    '末节点应完成实际交付',
  )
  return nodes
}

// Reuse the same planning call shape for one bounded correction. The public
// thread is unchanged until the complete plan passes validation.
export async function requestPlan(
  policy: ReturnType<typeof planPolicy>,
  ask: (feedback?: string) => Promise<any>,
  adjust = false,
) {
  let feedback: string | undefined
  for (let i = 0; i < 2; i++) {
    const raw = await ask(feedback)
    try {
      const reason = adjust ? str(raw?.reason || '已核实会议决定', 1800) : '根据工作范围自主拆分'
      const list = adjust ? raw?.remaining : raw?.nodes
      if (adjust && (list === undefined || (Array.isArray(list) && !list.length))) return { reason }
      const nodes = checkedNodes(list, policy)
      const note = [feedback ? '纠正后报备' : '', list.length !== nodes.length ? '重复节点已合并' : '']
        .filter(Boolean)
        .join('，')
      return { reason: note ? note + ' · ' + reason : reason, nodes }
    } catch (e: any) {
      if (i) throw Error('计划未生效，原线程保留。' + e.message)
      feedback = e.message + '。按相同目标和约束重新提交完整计划，保留必要交付。'
    }
  }
  throw Error('没有可用的计划')
}
