// Use a short reference only within the current independent review. Resolve it
// against the exact list that went out, before Flow checks the output version.
export function reviewFormat(indexed: boolean) {
  return indexed
    ? '按“本次客观验收清单”的顺序逐条返回 checks。index 从 1 起，detail 只写该条具体证据，给出定位、关键值或缺口，勿照抄标准。无问题省略 findings；有缺陷须写明归属 thread 和复现依据。' +
        '{"outcome":"pass|fail|unknown","checks":[{"index":1,"state":"pass|fail|unknown","detail":"证据"}],"findings":[{"kind":"defect|missing|optimization|idea|unknown","thread":"id","text":"问题","evidence":"依据"}]}'
    : '逐项检查“本次客观验收清单”。每一条都要返回一条 checks，label 完整复用清单中的原文，detail 写具体核对证据。没有客观条目时仅确认交付内容是否齐备。' +
        '{"outcome":"pass|fail|unknown","evidence":"总体验证依据","findings":[{"kind":"defect|missing|optimization|idea|unknown","text":"说明","evidence":"可复现依据","thread":"id"}],"checks":[{"label":"标准","state":"pass|fail|unknown","detail":"说明"}]}'
}

export function resolveReview(raw: any, objectives: string[]) {
  if (!Array.isArray(raw?.checks) || !raw.checks.some((c: any) => c?.index !== undefined)) return raw
  const used = new Set<number>()
  let valid = raw.checks.length === objectives.length
  const checks = raw.checks.map((item: any) => {
    const i = item?.index
    const label = Number.isSafeInteger(i) && i >= 1 && i <= objectives.length ? objectives[i - 1] : undefined
    const detail = typeof item?.detail === 'string' ? item.detail.trim() : ''
    if (!label || used.has(i) || (item.label !== undefined && item.label !== label) || !detail) {
      valid = false
      return { label: label || '未匹配到验收标准', state: 'unknown', detail: detail || '缺少对应验证证据' }
    }
    used.add(i)
    return { label, state: item.state, detail }
  })
  const evidence =
    typeof raw.evidence === 'string' && raw.evidence.trim()
      ? raw.evidence
      : checks.map((c: { detail: string }) => c.detail).join('\n')
  // Full evidence stays on individual checks even for a large checklist.
  return {
    ...raw,
    checks,
    evidence: evidence.length <= 16000 ? evidence : '逐项依据见验收清单。',
    outcome: !valid && raw.outcome === 'pass' ? 'unknown' : raw.outcome,
  }
}

export const scopeOutput =
  'scope 一句写职责和依赖。criteria 聚焦本方交付物，通常一至三条短句，保留必要条件。全局流程、约束勿重复拆进各项。'
export const planOutput =
  '各节点只列新增动作和关键验收点，desc、criteria 各用一个短句，通常各不超过40字。保留关键标识和数值，勿重新展开全局规则。'
export const workOutput =
  'result 写本次成果和可复核证据，文件交付通常用两句。无需复述任务、已知约束或整份文件。正文类交付仍须完整。digest 只补充下一步所需的新事实或未决项，无补充可省略。'
export const briefOutput =
  '仅报备，不读写文件。result 用一两句写本方需求和待确认的依赖；有必要才用 digest 补充交接信息。meeting.text 只写待决问题和本方建议，勿复述报备。'

// The source standards, goal and constraints go to every assignee unchanged.
// A scoped unit still needs its own checks so reviews stay independent.
export const assignmentOutput =
  '只分配交付物，勿写执行计划或推演协商。' +
  scopeOutput +
  '目标、约束和已知标准会原样保留。仅需补充新标准时才附 standards，主观项标 manual。返回 ' +
  '{"units":[{"title":"职责","scope":"范围与依赖","skill":"logic|writing|coding|vision","priority":"S|A|B|C|D","criteria":["本项可验收结果"]}]}。'
