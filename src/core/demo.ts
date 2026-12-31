import { Store } from './store'
import { Flow, project, msg, makeDraft, objectiveStandards } from './flow'
import { Files } from './files'
import { thread, must } from './utils'

const tasks = [
  [
    '账单导出',
    '数据模块',
    'coding',
    '解析筛选条件',
    '查询完整账单',
    '生成 CSV 文件',
    '处理特殊符号',
    '核对源数据',
  ],
  [
    '界面交互',
    '前端开发',
    'coding',
    '查看设计约定',
    '设计导出入口',
    '实现按钮交互',
    '联调筛选参数',
    '检查界面细节',
  ],
  ['格式兼容', '兼容验证', 'logic', '验证测试环境', '准备中文样本', '测试编码规则', '核对单元格', '整理结果'],
  ['使用指南', '文档撰写', 'writing', '读取使用场景', '整理操作步骤', '记录常见问题', '完成使用指南'],
  ['数据核对', '数据验证', 'logic', '保存基准快照', '检查数据完整性', '比对导出结果', '整理核对清单'],
]
export function seed(s: Store, f: Flow, files: Files) {
  const old = [...s.heads.values()].find((x) => x.demo && !x.branch)
  if (old) return old.id
  const created = Date.now() - 59 * 60000
  const p = project('星图记账', '', {
    demo: true,
    created,
    desc: '本地记账工具 · CSV 导出与多端验证',
    color: '#65e2d1',
  })
  const pid = s.add(p, '进入演示空间')
  let i = 0
  const tick = () => created + ++i * 47000
  const aTime = () => ({ at: tick(), recorded: created + i * 47000 })
  const run = (id: string, cmd: string, v: any = {}) => f.command(pid, id, cmd, v, aTime())
  const goal =
    '给记账软件加入 CSV 导出功能。按筛选条件导出全部账单，在 Excel 中正确显示中文。按钮放在右上角，保留原始账单。'
  const d = makeDraft(
    {
      goal,
      title: '新增账单 CSV 导出',
      units: tasks.map((a) => ({ title: a[0], scope: a[1] + ' · ' + a.slice(3).join('，'), skill: a[2] })),
      important: true,
      constraints: ['仅导出，禁止修改原始账单数据。'],
      standards: [
        '导出全部符合条件的项目，不受分页限制',
        '中文和含换行的备注正确显示',
        '导出前后原始账单一致',
        { text: '右上角按钮风格符合原界面', manual: true },
      ],
    },
    undefined,
    tick(),
  )
  s.commit(pid, { type: 'plan', actor: 'assistant', title: '整理任务草稿 · 账单导出', ...aTime() }, (p) => {
    p.drafts.push(d)
    p.chat.push(msg('human', goal, d.at))
  })
  const task = f.launch(pid, d.id, 'demo', aTime())
  const agents = s.head(pid).agents.map((a) => a.id)
  const [a, b, c, x] = agents
  s.commit(
    pid,
    { type: 'agent', actor: 'assistant', group: task.group, title: '5 名成员就绪 · 2 台设备', ...aTime() },
    (p) => {
      p.agents.forEach((a, i) => {
        a.expertise = tasks[i][1]
        a.device = [2, 4].includes(i) ? 'Windows PC' : 'MacBook'
        a.source = '演示 · ' + ['A', 'B', 'A', 'C', 'B'][i] + ' 级模型'
        a.color = [0, 1, 2, 3, 4][i]
      })
      for (const t of p.threads) {
        t.nodes = []
        t.revision = 0
      }
      const team = makeDraft({
        title: '补充空账单的操作说明',
        goal: '讨论空数据场景的提示语，暂不执行。',
        units: [{ title: '空状态文案' }],
        standards: ['清楚说明当前筛选条件下没有可用记录'],
      })
      p.drafts.push(team)
    },
  )
  const call = (n: number, cmd: string, v: any = {}) => run(agents[n], cmd, v)
  for (let n = 0; n < 5; n++) {
    call(n, 'plan', { nodes: tasks[n].slice(3).map((k) => ({ name: k, desc: k + '，记录可验证结果。' })) })
    call(n, 'start')
  }
  const sample = 'date,amount,note\n2026-12-27,18,早餐\n2026-12-28,32,交通\n'
  files.record(
    pid,
    [
      { file: 'samples/bills.csv', data: Buffer.from(sample) },
      { file: 'src/export.ts', data: Buffer.from('export const pageSize = 20\n') },
    ],
    'system',
    '保存基准样本',
    { ...aTime(), type: 'snapshot' },
  )
  const done = (idx: number, result: string, again = true) => {
    call(idx, 'finish', { result, digest: result })
    if (again) call(idx, 'start')
  }
  done(0, '明确按整个筛选范围查询，不传递分页参数。')
  done(1, '按钮保持与筛选区一致的间距。')
  done(2, '样本在两台演示设备上准备好。')
  done(3, '确认主要使用场景。')
  done(4, '原始样本已保存，可在文件记录查看。')
  call(0, 'log', {
    title: '读取筛选条件 · 86 条账单',
    kind: 'query',
    detail: '时间范围 12 月 1 日至 28 日，不含分页。',
    result: '共 86 条',
  })
  const prev = s.version(pid, 'src/export.ts')?.hash
  files.record(
    pid,
    [
      {
        file: 'src/export.ts',
        data: Buffer.from('export function selectBills(rows, filter) {\n  return rows.filter(filter)\n}\n'),
        prev,
      },
    ],
    a,
    '修改 · src/export.ts',
    { ...aTime(), thread: task.threads[0], step: s.head(pid).threads[0].nodes[1].id },
  )
  done(0, '返回全部 86 条符合筛选条件的账单。')
  done(1, '已确定右上角图标入口。')
  const solved = call(1, 'room.create', {
    title: '导出入口位置',
    members: [x],
    threads: [task.threads[1], task.threads[3]],
    text: '工具栏右侧是否保留文字？',
  }).room
  done(3, '已记录导出的主要操作步骤。', false)
  call(3, 'room.join', { room: solved })
  call(3, 'room.propose', { room: solved, text: '使用单个图标，悬停显示「导出账单」。' })
  call(3, 'room.vote', { room: solved, vote: 'yes', version: 1 })
  call(1, 'room.vote', { room: solved, vote: 'yes', version: 1 })
  done(1, '准备与数据接口联调。', false)
  done(2, '准备了中文、逗号、引号、空值四组样本。', false)
  call(3, 'start')
  const meeting = call(1, 'room.create', {
    title: 'CSV 字段与编码规范',
    threads: [task.threads[1], task.threads[2]],
    members: [c],
    text: '我在联调导出入口。中文备注里的换行和逗号该怎样处理？',
  }).room
  s.commit(
    pid,
    { type: 'meeting', actor: b, title: '等待节点间讨论 · 格式兼容', room: meeting, ...aTime() },
    (p) => {
      p.agents[1].state = 'meeting'
    },
  )
  call(2, 'room.join', { room: meeting, hold: true })
  call(2, 'room.say', {
    room: meeting,
    text: 'Excel 打开中文样本时需要正确识别编码。包含逗号或换行的字段可以用双引号包围。',
  })
  call(2, 'room.propose', {
    room: meeting,
    text: '文件采用带 BOM 的 UTF-8 编码。按日期、金额、备注排列字段，内部双引号转义为两个双引号。',
  })
  call(2, 'room.vote', { room: meeting, vote: 'yes', version: 1 })
  call(4, 'note', {
    kind: 'request',
    body: '核对历史账单时需要一组带换行备注的导出样本。',
    scope: '数据核对',
  })
  call(0, 'note', { kind: 'news', body: '筛选查询已返回 86 条记录，已排除分页限制。', scope: '账单导出' })
  call(4, 'log', {
    title: '比对原始账单摘要',
    kind: 'check',
    detail: '演示数据 · 原始记录 86 条',
    result: '86 条记录未变更',
  })
  const when = aTime()
  s.commit(
    pid,
    { type: 'notice', actor: 'assistant', title: '小枢已整理 5 条线程的最新状态', ...when },
    (p) => {
      p.chat.push(
        msg(
          'assistant',
          '5 名成员已分工。界面交互和格式兼容正在确认 CSV 编码，另外 3 条线程仍在推进。\n\n你可以点选任一工作台，查看它的计划和最近一次报备。',
          when.at,
          { links: [meeting] },
        ),
      )
      p.threads[1].nodes[3].state = 'discussion'
      p.threads[2].nodes[2].state = 'discussion'
    },
  )
  return pid
}
// A deterministic, user-driven rehearsal. There is no model or disk write in the demo.
export function demoNext(s: Store, f: Flow, pid: string) {
  const p = s.head(pid)
  must(p.demo, '仅供演示')
  const g = p.groups.find((g) => g.stage !== 'done')
  if (!g) return '所有演示任务已交付，可在设置中重置'
  if (g.stage === 'human') return '请到交付中心查看最终效果并确认'
  const run = (a: string, c: string, v: any = {}) => f.command(pid, a, c, v)
  const waiting = p.rooms.find((r) => r.invitees.length && !r.private && r.state !== 'closed')
  if (waiting) {
    for (const id of waiting.invitees) {
      const t = p.threads.find((t) => t.actor === id),
        node = t?.nodes.find((n) => n.state === 'active')
      if (node) run(id, 'finish', { result: node.name + '已完成，回应会议邀请。' })
      run(id, 'room.join', { room: waiting.id })
    }
    return '受邀成员已在演示会议中回应'
  }
  const opened = p.rooms.find((r) => r.state === 'open' && r.members.length && !r.private)
  if (opened) {
    run(opened.members[0], 'room.propose', {
      room: opened.id,
      text: '演示方案 · ' + (opened.messages[0]?.text || opened.title),
    })
    return '演示会议已提交方案，等待表态'
  }
  const r = p.rooms.find((r) => r.state === 'voting' && !r.private)
  if (r) {
    for (const id of r.members)
      if (!r.votes[id]) run(id, 'room.vote', { room: r.id, version: r.v, vote: 'yes' })
    s.commit(
      pid,
      { type: 'meeting', actor: 'assistant', room: r.id, title: '讨论结束 · 返回原任务' },
      (p) => {
        for (const t of p.threads) for (const n of t.nodes) if (n.state === 'discussion') n.state = 'pending'
      },
    )
    return '参与者确认了方案，会议已写入公共记忆'
  }
  if (p.rooms.some((r) => r.state === 'dispute')) return '会议存在分歧，等待人类决策'
  const list = g.threads.map((id) => thread(p, id))
  const active = list.filter((t) => ['running', 'rework'].includes(t.stage) && t.actor)
  if (active.length) {
    for (const t of active) {
      const next = t.nodes.find((n) => n.state === 'active') || t.nodes.find((n) => n.state === 'pending')
      if (next) {
        if (next.state !== 'active') run(t.actor!, 'start', { step: next.id })
        run(t.actor!, 'finish', { result: next.name + '已完成，结果已记录。' })
      }
      if (!thread(s.head(pid), t.id).nodes.some((x) => x.state === 'pending'))
        run(t.actor!, 'submit', { result: t.title + '已完成 · 演示交付物' })
    }
    return active.length + ' 条任务完成了节点报备'
  }
  const check = list.filter((t) => t.stage === 'review')
  if (check.length) {
    for (const t of check) {
      const rv =
        t.reviewer ||
        f.register(pid, { role: 'review', internal: true, source: '演示', expertise: t.title + '验收' }).agent
      if (!t.reviewer) run(rv, 'reviewer', { thread: t.id })
      const fail = t.id === g.threads[0] && !p.audits.some((a) => a.thread === t.id)
      run(rv, 'audit', {
        version: t.output,
        outcome: fail ? 'fail' : 'pass',
        checks: objectiveStandards(g, t).map((label) => ({
          label,
          state: fail && label.includes('换行') ? 'fail' : 'pass',
          detail: '演示验证 · ' + t.title,
        })),
        evidence: fail ? '包含换行的备注被错误拆分为两行。' : '核对了样本与约束，各项一致。',
        findings: fail ? [{ kind: 'defect', text: '修复换行备注的转义规则。' }] : [],
      })
    }
    return '已出具独立验收报告，未通过的任务已交回原执行者'
  }
  if (list.every((t) => t.stage === 'sleeping') && list.length > 1) {
    const rv =
      g.reviewer ||
      f.register(pid, { role: 'review', internal: true, source: '演示', expertise: '集成验收' }).agent
    if (!g.reviewer) run(rv, 'reviewer', { group: g.id })
    run(rv, 'audit', {
      outcome: 'pass',
      version: Math.max(...list.map((t) => t.output || 0)),
      checks: objectiveStandards(g).map((label, i) => ({
        label,
        state: 'pass',
        detail:
          ['筛选后 86 条，导出 86 条。', '含换行的备注保留在单个单元格。', '对照基准，源文件无差异。'][i] ||
          '演示检查已完成。',
      })),
      evidence: '演示环境中 86 条记录一致，原始数据未变化。',
    })
    return '整体验收通过，请查看交付中心'
  }
  return '请先处理待确认事项'
}
