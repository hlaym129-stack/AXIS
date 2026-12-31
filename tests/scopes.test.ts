import test from 'node:test'
import assert from 'node:assert/strict'
import { makeDraft } from '../src/core/flow'
import { refineScopes } from '../src/core/scopes'
import type { WorkUnit } from '../src/shared/types'

const service: WorkUnit = {
  title: '服务端交付与接口协调',
  scope: '只负责 shipping.mjs 的交付及跨团队字段协调窗口。',
  skill: 'coding',
  priority: 'A',
  criteria: ['交付命名导出 quote'],
}
const client: WorkUnit = {
  title: '消费端样例与协作响应',
  scope: '只负责 examples.json 的交付并响应字段协作。',
  skill: 'writing',
}
const audit: WorkUnit = {
  title: '独立验收与整体验收',
  scope:
    '只负责对两个交付文件做独立静态验收与整体验收，不修改交付物；依赖服务端与消费端的候选文件及返工依据，程序运行验证由测试方另行安排。',
  skill: 'logic',
  criteria: [
    '所有交付字段一致',
    '首版阈值差异被记录为返工依据，返工后复核 shipping.mjs 与正式业务要求一致。',
    '人工核对节点记录',
  ],
}
const draft = (
  units: WorkUnit[],
  goal = '服务端和消费端各交付一项。静态验收按实际文件核对，运行另行验证。',
) =>
  makeDraft({
    title: '运费接口迁移',
    goal,
    units,
    standards: ['所有交付字段一致', { text: '人工核对节点记录', manual: true }],
    constraints: ['首版保留该差异供独立验收检验，返工时修正，首版禁止发布。'],
  })

test('服务端与消费端仍独立分工，系统已有的验收改由任务标准承担', () => {
  const d = draft([service, client, audit])
  const original = structuredClone(d)
  const r = refineScopes(d)
  assert.deepEqual(r.units, d.units.slice(0, 2))
  assert.deepEqual(r.standards.slice(0, 2), d.standards)
  assert.equal(r.standards.length, 3)
  assert.equal(r.standards[2].text, audit.criteria![1])
  assert.equal(r.standards[1].manual, true)
  assert.deepEqual(d, original)
  assert.deepEqual(refineScopes(r), r)
})

test('仅合并同名同范围，保留较高优先级、独立文件和全部标准', () => {
  const d = draft([
    service,
    { ...service, priority: 'S', criteria: ['交付命名导出 quote', '兼容零金额'] },
    { ...service, scope: '独立实现 SHIPPING.mjs 的验收模式并处理缓存' },
    { ...service, title: '数据分组' },
  ])
  const r = refineScopes(d)
  assert.equal(r.units.length, 3)
  assert.deepEqual(r.units[0].criteria, ['交付命名导出 quote', '兼容零金额'])
  assert.equal(r.units[0].priority, 'S')
  assert.equal(d.units[0].priority, 'A')
  assert.deepEqual(r.units.slice(1), d.units.slice(2))
})

test('合并后仅一个执行者时，专属验收清单不漏标准，不代判人工条件', () => {
  const r = refineScopes(draft([service, audit]))
  assert.equal(r.units.length, 1)
  assert.deepEqual(r.units[0].criteria, ['交付命名导出 quote', '所有交付字段一致', audit.criteria![1]])
})

test('保留唯一任务、明确的独立委托和具体的交付职责', () => {
  const only = draft([audit])
  assert.deepEqual(refineScopes(only), only)
  for (const goal of [
    '实现运费接口并单独安排验收者',
    '请另派一人负责独立验收',
    '单列集成验收，由客户代表完成',
    '完成代码，独立验收',
    '让一个专门的验收人核对样例',
  ]) {
    const d = draft([service, audit], goal)
    assert.deepEqual(refineScopes(d), d)
  }
  for (const scope of [
    '交付验收报告',
    '执行业务审计和验收',
    '执行验收并交付一套测试套件',
    '验收部署环境',
    '独立验收并签字',
  ]) {
    const d = draft([service, { ...audit, scope }])
    assert.deepEqual(refineScopes(d), d)
  }
  const d = draft([
    service,
    { ...audit, title: '独立验收报告' },
    { ...audit, title: '集成验收', criteria: ['整理并输出独立验收报告'] },
  ])
  assert.deepEqual(refineScopes(d), d)
})

test('超过草稿可保存上限时保留分工，不因合并截断标准', () => {
  const criteria = Array.from({ length: 30 }, (_, i) => '标准 ' + i)
  const d = draft([service, { ...service, criteria }])
  assert.deepEqual(refineScopes(d), d)
  const full = makeDraft({
    ...draft([service, client, audit]),
    standards: Array.from({ length: 60 }, (_, i) => '标准 ' + i),
  })
  assert.deepEqual(refineScopes(full), full)
})

test('只核实未发布的内置验收并入清单，不折叠真正的发布任务或验收报告', () => {
  const check = '确认候选未发布首版，只在副本内检查。'
  const review = { ...audit, criteria: [check] }
  const result = refineScopes(draft([service, client, review]))
  assert.deepEqual(
    result.units.map((u) => u.title),
    [service.title, client.title],
  )
  assert.ok(result.standards.some((c) => c.text === check))
  for (const req of ['确认旧版未发布，验收后发布新版', '禁止发布，但要提交验收报告']) {
    assert.equal(refineScopes(draft([service, client, { ...audit, criteria: [req] }])).units.length, 3)
  }
})
