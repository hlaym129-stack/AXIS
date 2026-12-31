import type { Draft, Grade, WorkUnit } from '../shared/types'
import { uid } from './utils'

export const scopeGuide =
  '按交付边界分工，同一职责只列一次。星枢已负责独立验收、集成验收、会议和返工，不重复分派。保留明确委托的验收和必要的测试、报告、审计等交付。每项 criteria 直接写可核查的具体要求，不要只引用标准编号。'

const grades: Grade[] = ['S', 'A', 'B', 'C', 'D']

// Only merge equal boundaries. Symbols, casing and internal whitespace may all
// be significant in identifiers, paths, code or example output.
function merge(units: WorkUnit[]) {
  const unique: WorkUnit[] = []
  for (const u of units) {
    const prev = unique.find((x) => x.title === u.title && x.scope === u.scope)
    if (!prev) {
      unique.push({ ...u })
      continue
    }
    const criteria = [...new Set([...(prev.criteria || []), ...(u.criteria || [])])]
    // The editor and makeDraft accept at most 30 criteria per unit. Preserve
    // the original units on overflow rather than dropping a check on save.
    if (criteria.length > 30) {
      unique.push({ ...u })
      continue
    }
    if (criteria.length) prev.criteria = criteria
    if (u.priority && (!prev.priority || grades.indexOf(u.priority) < grades.indexOf(prev.priority)))
      prev.priority = u.priority
    if (prev.skill === 'logic') prev.skill = u.skill
  }
  return unique
}

// Match complete role labels, never split scopes on the first occurrence of
// "验收". Keep ambiguous and domain-specific ownership in the draft.
const reviewTitle =
  /^(?:独立|单元|分项|集成|整体|最终|两级|静态)+验收(?:[与和及、/](?:独立|单元|分项|集成|整体|最终|两级|静态)+验收)*$/u
const explicit =
  /(?:请|安排|指派|委托|分配|创建|另设|单列|另派|专设|负责|执行|进行|需要|单独|专人|专门|组织|并|要求|额外|专职|再派|追加|另行|增加|最后|交由)[^，。；、\n]{0,24}验收|验收(?:人|专员|团队|岗位|角色|任务|工作包|作为|单列|单独)|(?:独立|集成|整体)验收(?:者|员|岗|组)|(?:独立|集成|整体)验收(?:是|为|单独|作为|由)|(?:^|[，、；\n])(?:独立|集成|整体)验收[。；，\n]?(?:$|\n)/u
const deliverable =
  /报告|审计|脚本|测试集|套件|签署|清单文件|验收文档|业务验收|用户验收|客户验收|实机|签字|签收|测试(?:套件|用例|脚本|代码|集|计划|程序|工具|环境|数据)|(?:运行|执行|开展|编写|设计|自动化|回归|端到端|性能|压力|兼容性|集成)测试|编写|产出|生成|实现|出具|发布|部署|\.md\b|\.pdf\b/i

function builtIn(u: WorkUnit) {
  if (u.skill !== 'logic' || !reviewTitle.test(u.title.replace(/\s/g, ''))) return false
  const text = [u.scope, ...(u.criteria || [])].join('\n')
  // Verifying that a release did not happen is not a publishing assignment.
  // Keep affirmative actions, explicit reviews, and independent artifacts.
  const work = text.replace(/(?:未曾?|没有|禁止|不得|不允许|不可)(?:对外|正式|提前|擅自)?发布/g, '')
  return /验收|核对|检查|复核/.test(u.scope) && !deliverable.test(work)
}

/** Apply only after parsing a machine-proposed draft, never on user edits. */
export function refineScopes(d: Draft): Draft {
  const units = merge(d.units)
  const result = { ...d, units, standards: d.standards.slice() }
  if (units.length < 2) return result
  const request = [d.title, d.goal, ...d.constraints].join('\n')
  // Descriptions of what is submitted for review do not assign a new worker.
  if (explicit.test(request.replace(/供(?:独立|集成|整体)?验收/g, ''))) return result
  const redundant = units.filter(builtIn)
  if (!redundant.length || redundant.length === units.length) return result
  const kept = units.filter((u) => !redundant.includes(u))
  const known = new Set(d.standards.map((x) => x.text))
  const allChecks = [...new Set(redundant.flatMap((u) => u.criteria || []))]
  const checks = allChecks.filter((c) => !known.has(c))
  // A single thread with its own checklist does not run a separate integration
  // audit. Ensure the folded checks still reach that thread's reviewer.
  if (d.standards.length + checks.length > 60) return result
  if (kept.length === 1 && kept[0].criteria?.length) {
    const manual = new Set(d.standards.filter((x) => x.manual).map((x) => x.text))
    const items = [...new Set([...kept[0].criteria, ...allChecks.filter((c) => !manual.has(c))])]
    if (items.length > 30) return result
    kept[0].criteria = items
  }
  result.units = kept
  result.standards.push(...checks.map((text) => ({ id: uid('k'), text, manual: false })))
  return result
}
