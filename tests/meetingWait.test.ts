import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Hub } from '../src/core/hub'
import type { Room } from '../src/shared/types'

const reply = (data: unknown) => ({
  text: JSON.stringify(data),
  usage: { tin: 0, tout: 0, estimated: false, cost: 0 },
})
const pass = () =>
  reply({
    outcome: 'pass',
    checks: [{ label: '字段一致', state: 'pass', detail: '已核对字段' }],
    evidence: '字段一致',
  })

async function setup(t: TestContext, titles = ['服务端', '消费端']) {
  const path = mkdtempSync(join(tmpdir(), 'axis-consensus-'))
  const h = new Hub(path)
  t.after(async () => {
    await h.close()
    rmSync(path, { recursive: true, force: true })
  })
  const pid = await h.create({ name: '接口协调', prefs: { watch: false } })
  const d = h.f.saveDraft(pid, {
    title: '协调字段',
    standards: ['字段一致'],
    units: titles.map((title) => ({ title })),
  })
  h.models.save({ model: 'fixture', grade: 'A', url: 'http://127.0.0.1:9000' })
  const state = () => h.s.head(pid)
  const settle = async () => {
    while (h.engine.jobs.size) await Promise.all(h.engine.jobs.values())
    assert.ok(!state().paused, state().chat.at(-1)?.text)
  }
  return { h, pid, d, state, settle }
}

type Discussion = { 轮次: '独立判断' | '拟定方案' | '审议方案'; 会议: Room }
const original = '服务端只返回整数分字段 freight，消费端按分读取并测试零运费与普通订单。'
const revision = '服务端同时返回 freight 和旧字段一周，消费端优先读取 freight 并断言两者金额一致。'
const apiQuote = '服务端以整数分返回运费'
const consumerQuote = '消费端需要兼容已有订单'
const peerQuote = '外接端按整数分读取'

function view(input: Discussion, api: boolean) {
  assert.deepEqual(input.会议.messages, [], '独立判断不能读取其他成员的意见')
  assert.deepEqual(input.会议.votes, {}, '独立判断不能读取已投的票')
  assert.equal(input.会议.proposal, '', '独立判断不能提前读取已提交的方案')
  return reply({
    position: api ? apiQuote + '，命名为 freight' : consumerQuote + '，建议保留旧字段过渡',
    basis: api ? '订单存储的金额单位为分，直接输出不需要换算' : '存量订单的接口响应仅包含旧运费字段',
    risk: api ? '客户端误用元会把运费放大一百倍' : '如果立即移除旧字段，旧版页面会误报免邮',
    check: api ? '构造运费为一分的订单并断言接口原样输出整数一' : '用旧版订单样例测试读取结果与历史账单一致',
  })
}

function consent(input: Discussion, quote: string) {
  const room = input.会议
  const proposing = input.轮次 === '拟定方案'
  assert.equal(proposing, !room.proposal)
  return reply({
    quote,
    response:
      room.v === 2
        ? quote === apiQuote
          ? '加一周兼容期可保障旧客户端读取，消费端需要多维护一套回退逻辑。'
          : '保留旧字段一周能避免旧版页面误报，接受短期内重复序列化的代价。'
        : quote === consumerQuote
          ? '已有订单可由查询接口转换为单一字段，减少重复数据，但要求客户端同步升级。'
          : '采纳整数分的约定以消除换算误差，初版只保留一个字段，代价是旧版需要同步升级。',
    check: '对零运费和一分运费分别发起请求，核对接口整数值与页面显示金额。',
    ...(proposing && { proposal: original }),
    vote: 'yes',
  })
}

for (const [method, scenario, title] of [
  ['native', 'agree', '受邀者先交首节点，双方独立判断并确认和修订计划后再写入'],
  ['auto', 'agree', '受邀者先交首节点，双方独立判断并确认和修订计划后再写入'],
  ['auto', 'empty', '连续两次敷衍同意，不计票并转交人类，依赖节点保持等待'],
  ['auto', 'draft', '拟案者保留异议但提出草案，保留原话不算票，双方必须再独立表态'],
  ['auto', 'revise', '异议附修订案后，双方对新版本重新投票'],
] as const) {
  test(method + ' · ' + title, async (t) => {
    const { h, pid, d, state, settle } = await setup(t)
    const views: string[] = []
    const reviews: string[] = []
    let proposer = ''
    const writes: string[] = []
    const ask = async (
      _pid: string,
      _m: unknown,
      actor: string,
      role: string,
      purpose: string,
      _sys: string,
      input: Discussion,
    ) => {
      const p = state()
      const [api, consumer] = p.threads
      if (role === 'review') return pass()
      if (purpose === '制定节点计划') return reply({ nodes: ['梳理需求', '使用旧字段'] })
      if (purpose === '执行 · 梳理需求') {
        if (actor === consumer.actor) return reply({ result: '先完成' })
        // The older consumer thread is scheduled first, reproducing the voting race.
        await delay(10)
        return reply({
          result: '需要协调',
          meeting: {
            title: '运费接口',
            text: '选定统一字段',
            invite: [consumer.actor],
            hold: method === 'native' ? true : undefined,
          },
        })
      }
      if (purpose === '节点间隙讨论') {
        const room = input.会议
        if (input.轮次 === '独立判断') {
          views.push(actor)
          return view(input, actor === api.actor)
        }
        const quote = actor === api.actor ? consumerQuote : apiQuote
        const positions = room.messages.filter((m) => m.discussion === 'view')
        assert.deepEqual(positions.map((m) => m.from).sort(), [api.actor, consumer.actor].sort())
        assert.ok(positions.some((m) => m.from !== actor && m.text.includes(quote)))
        if (input.轮次 === '拟定方案') {
          assert.equal(proposer, '')
          proposer = actor
          if (scenario === 'draft')
            return reply({
              quote,
              response: '新老字段尚未确认，当前不能定稿，需双方审议。',
              check: '逐笔核对新旧订单的运费字段。',
              proposal: original,
              vote: 'no',
            })
          return consent(input, quote)
        }
        assert.equal(input.轮次, '审议方案')
        reviews.push(actor)
        if (room.v === 1 && scenario === 'draft') {
          assert.deepEqual(room.votes, {})
          assert.equal(room.proposal, original)
          assert.ok(
            room.messages.some((m) => m.important && m.from === proposer && m.text.includes('当前不能定稿')),
          )
        } else if (room.v === 1) {
          assert.notEqual(actor, proposer)
          assert.deepEqual(room.votes, { [proposer]: 'yes' })
          if (scenario === 'empty')
            return reply({ quote, response: '同意', check: '将新旧接口的运费金额逐一比较', vote: 'yes' })
          if (scenario === 'revise')
            return reply({
              quote,
              response: '赞成整数分，但反对立即删掉旧字段，旧版客户端会漏收运费，应承担一周双写成本。',
              check: '分别用新旧客户端读取同一笔订单，断言运费一致且都不为空。',
              vote: 'no',
              alternative: revision,
            })
        } else {
          assert.equal(room.v, 2)
          assert.equal(room.proposal, revision)
          assert.equal(room.votes[actor], undefined)
          if (reviews.length === 2) assert.deepEqual(room.votes, {}, '修订后必须清除旧票')
        }
        return consent(input, quote)
      }
      if (purpose === '核对会议影响') {
        assert.equal(p.rooms[0].state, 'closed')
        return reply({ reason: '统一字段', remaining: ['落实 freight'] })
      }
      assert.equal(purpose, '执行 · 落实 freight')
      assert.equal(p.rooms[0].state, 'closed')
      assert.ok(p.threads.find((x) => x.actor === actor)?.considered?.includes(p.rooms[0].id))
      writes.push(actor)
      return reply({ result: '已使用 freight' })
    }
    if (method === 'native') {
      const selected = h.s.config.models[0]
      const worker = { client: 'codex' as const, model: selected.id }
      const review = { client: 'claude' as const, model: selected.id }
      h.engine.native.profile = (_p, _g, role) => ({
        ...(role === 'worker' ? worker : review),
        selected,
        id: selected.id,
        name: 'fixture',
      })
      h.engine.native.ask = ask
      const job = h.f.launch(pid, d.id, method, {}, { worker, review, files: false })
      h.engine.schedule(pid, job.group)
    } else {
      h.models.ask = ask
      h.engine.start(pid, d.id, method)
    }
    await settle()
    const p = state()
    const [api, consumer] = p.threads.map((x) => x.actor!)
    assert.equal(p.rooms.length, 1)
    const room = p.rooms[0]
    assert.deepEqual(views.sort(), [api, consumer].sort())
    const reviewer = proposer === api ? consumer : api
    if (scenario === 'empty') {
      assert.deepEqual(reviews, [reviewer, reviewer])
      assert.equal(room.state, 'dispute')
      assert.equal(room.v, 1)
      assert.deepEqual(room.votes, { [proposer]: 'yes' })
      assert.ok(!room.conclusion)
      assert.deepEqual(writes, [])
      assert.equal(p.audits.length, 0)
      return
    }
    assert.equal(p.groups[0].stage, 'done')
    assert.deepEqual(room.votes, { [api]: 'yes', [consumer]: 'yes' })
    const responses = room.messages.filter((m) => m.discussion === 'reply')
    assert.equal(responses.length, scenario === 'revise' ? 4 : 2)
    for (const reply of responses)
      assert.ok(room.messages.some((m) => m.id === reply.source && m.from !== reply.from))
    assert.equal(room.conclusion, scenario === 'revise' ? revision : original)
    if (scenario === 'draft') assert.deepEqual(reviews.sort(), [api, consumer].sort())
    else {
      assert.equal(reviews[0], reviewer)
      assert.deepEqual(reviews.slice(1).sort(), scenario === 'revise' ? [api, consumer].sort() : [])
    }
    assert.deepEqual(writes.sort(), [api, consumer].sort())
    assert.ok(p.threads.every((x) => x.revision === 2 && x.nodes.length === 2))
  })
}

for (const [scenario, title] of [
  ['revise', '三人并行独立判断，首版收齐异议和迟到的赞成票，修订后全员并行重审'],
  ['conflict', '三人同轮给出不同修订，保留双方原文交人类裁定'],
  ['human', '并行审议中人类作出裁决，整轮旧票作废，三人按人类决定调整并交付'],
  ['invalid', '并行审议中一人连续两次意见无效，另一人有效赞成票保留且仍需裁定'],
] as const) {
  test(title, async (t) => {
    const titles = ['服务端', '消费端', '对账端']
    const { h, pid, d, state, settle } = await setup(t, titles)
    const facts = ['本地精度记录', '存量订单记录', '历史账单记录']
    const positions = [apiQuote, consumerQuote, '对账端需要逐笔复核历史金额']
    const other = '只返回 freight，对账端先完成历史订单转换，之后各方切换。'
    const human = '人工决定保留旧版 postage，各方只核对这个字段。'
    const decision = scenario === 'human' ? human : revision
    const delivery = scenario === 'human' ? '保留 postage' : '双字段交付'
    const rounds: string[][] = [[], [], []]
    const retries: string[] = []
    const snapshots: Room[] = []
    const checked: string[] = []
    let proposer = ''
    h.models.ask = async (_, _m, actor, role, purpose, _sys, input) => {
      if (role === 'review') return pass()
      const actors = state().threads.map((x) => x.actor!)
      const index = actors.indexOf(actor)
      if (purpose === '制定节点计划') return reply({ nodes: ['准备', '原计划'] })
      if (purpose === '执行 · 准备')
        return reply({
          result: facts[index],
          meeting: index === 0 ? { title: '运费字段', text: '确认接口', invite: actors.slice(1) } : undefined,
        })
      if (purpose === '核对会议影响') {
        assert.equal(state().rooms[0].state, 'closed')
        assert.equal(input.决议, decision)
        checked.push(actor)
        return reply({ reason: '兼容旧字段', remaining: [delivery] })
      }
      if (purpose === '执行 · ' + delivery) {
        assert.ok(checked.includes(actor))
        return reply({ result: delivery })
      }
      assert.equal(purpose, '节点间隙讨论')
      const room: Room = input.会议
      const quote = positions[(index + 1) % actors.length]
      if (input.轮次 === '拟定方案') {
        assert.equal(proposer, '')
        proposer = actor
        assert.equal(room.messages.filter((m) => m.discussion === 'view').length, 3)
        return consent(input, quote)
      }
      const version = room.v
      const batch = rounds[version]
      if (input.补充要求) retries.push(actor)
      else batch.push(actor)
      // Yield once so a sequential scheduler fails without blocking the test on a barrier.
      await delay(0)
      assert.equal(batch.length, version === 1 ? 2 : 3, '同一轮的独立请求应同时在途')
      if (input.轮次 === '独立判断') {
        assert.equal(input.本人, actor)
        assert.equal(input.范围, titles[index])
        assert.equal(input.已确认事实, facts[index])
        for (const fact of facts.filter((_, i) => i !== index))
          assert.ok(!JSON.stringify(input).includes(fact))
        assert.deepEqual(room.messages, [])
        assert.deepEqual(room.votes, {})
        assert.equal(room.proposal, '')
        return reply({
          position: positions[index],
          basis: facts[index],
          risk: titles[index] + '迁移后可能漏算旧订单',
          check: titles[index] + '比对迁移前后金额',
        })
      }
      assert.equal(input.轮次, '审议方案')
      assert.ok(proposer && (version === 1 || version === 2))
      snapshots[version] ??= structuredClone(room)
      assert.deepEqual(room, snapshots[version])
      assert.equal(room.proposal, version === 1 ? original : revision)
      assert.deepEqual(room.votes, version === 1 ? { [proposer]: 'yes' } : {})
      const first = rounds[1][0]
      if (version === 1 && actor === first && scenario === 'invalid')
        return reply({ quote, response: '同意', check: '核对所有历史订单', vote: 'yes' })
      if (version === 1 && actor !== first) {
        await delay(5)
        if (scenario === 'human') {
          assert.deepEqual(state().rooms[0].votes, { [proposer]: 'yes' })
          h.f.command(pid, 'human', 'room.resolve', { room: room.id, version, text: human })
        }
      }
      if (version === 1 && (actor === first || scenario === 'conflict'))
        return reply({
          quote,
          response: actor === first ? '立即删除旧字段会漏收旧版运费' : '双写可能引起历史账单重复计费',
          check: '逐笔核对旧订单运费与历史账单',
          vote: 'no',
          alternative: actor === first ? revision : other,
        })
      return reply({
        quote,
        response: titles[index] + (version === 1 ? '同步升级可减少字段映射' : '短期双写能避免订单迁移遗漏'),
        check: titles[index] + '核对迁移前后运费相等',
        vote: 'yes',
      })
    }
    h.engine.start(pid, d.id, 'auto')
    await settle()
    const p = state()
    const room = p.rooms[0]
    const actors = p.threads.map((x) => x.actor!).sort()
    assert.deepEqual(rounds[0].sort(), actors)
    const views = room.messages.filter((m) => m.discussion === 'view')
    assert.deepEqual(views.map((m) => m.from).sort(), actors)
    assert.deepEqual(
      [...rounds[1]].sort(),
      actors.filter((id) => id !== proposer),
    )
    const ballots = (v: number) =>
      room.messages.filter((m) => m.discussion === 'reply' && m.text.includes(' V' + v + ' · '))
    for (const ballot of room.messages.filter((m) => m.discussion === 'reply')) {
      const index = p.threads.findIndex((x) => x.actor === ballot.from)
      const peer = p.threads[(index + 1) % actors.length].actor
      assert.ok(views.some((m) => m.from === peer && m.id === ballot.source))
    }
    const [first, second] = rounds[1]
    assert.deepEqual(retries, scenario === 'invalid' ? [first] : [])
    const votes = (v: number) =>
      ballots(v)
        .map((m) => m.from)
        .sort()
    if (scenario === 'human') {
      assert.deepEqual(votes(1), [proposer])
      assert.deepEqual(room.votes, { [proposer]: 'yes' })
      assert.equal(room.v, 1)
      assert.deepEqual(rounds[2], [])
      assert.equal(room.messages.at(-1)?.from, 'human')
    } else if (scenario === 'invalid') {
      assert.deepEqual(votes(1), [proposer, second].sort())
      assert.deepEqual(room.votes, { [proposer]: 'yes', [second]: 'yes' })
      assert.deepEqual(
        room.messages.filter((m) => m.discussion === 'unresolved').map((m) => m.from),
        [first],
      )
    } else {
      assert.deepEqual(votes(1), actors)
      assert.equal(
        ballots(1).filter((m) => m.text.startsWith('有异议')).length,
        scenario === 'conflict' ? 2 : 1,
      )
    }
    if (scenario === 'conflict' || scenario === 'invalid') {
      assert.equal(room.state, 'dispute')
      assert.equal(room.v, 1)
      assert.ok(!room.conclusion)
      if (scenario === 'conflict')
        for (const suggestion of [revision, other])
          assert.ok(room.messages.some((m) => m.text.includes(suggestion)))
      assert.deepEqual(rounds[2], [])
      assert.deepEqual(checked, [])
      assert.equal(p.audits.length, 0)
      return
    }
    if (scenario === 'revise') {
      assert.deepEqual(rounds[2].sort(), actors)
      assert.deepEqual(votes(2), actors)
    }
    assert.equal(room.conclusion, decision)
    assert.deepEqual(checked.sort(), actors)
    assert.ok(p.threads.every((x) => x.considered?.includes(room.id) && x.revision === 2))
    assert.equal(p.groups[0].stage, 'done')
  })
}

for (const hold of [true, false]) {
  test(
    hold ? '等待外部表决时可调序先做独立节点，保持单线程' : '异步讨论不阻塞后续节点，提交前仍核对结论',
    async (t) => {
      const { h, pid, d, state, settle } = await setup(t)
      const { threads } = h.f.launch(pid, d.id, 'external')
      const peer = h.f.register(pid, { claim: threads[1] }).agent
      const work: string[] = []
      const rounds: string[] = []
      h.models.ask = async (_, _m, _actor, role, purpose, _sys, input: Discussion) => {
        if (role === 'review') return pass()
        if (purpose === '制定节点计划')
          return reply({ nodes: ['准备', '接口', { name: '校对标题', independent: true }] })
        if (purpose === '执行 · 准备')
          return reply({
            result: '准备完毕',
            meeting: { title: '外部确认', text: '字段', invite: [peer], hold },
          })
        if (purpose === '节点间隙讨论') {
          rounds.push(input.轮次)
          if (input.轮次 === '独立判断') return view(input, true)
          assert.equal(input.轮次, '审议方案')
          assert.ok(input.会议.messages.some((m) => m.from === peer && m.text.includes(peerQuote)))
          return consent(input, peerQuote)
        }
        if (purpose === '核对会议影响') return reply({ reason: '确认完毕' })
        const active = state().threads[0].nodes.filter((n) => n.state === 'active')
        assert.equal(active.length, 1)
        work.push(active[0].name)
        return reply({ result: '完成' })
      }
      h.engine.adopt(pid, threads[0])
      await settle()
      assert.deepEqual(work, hold ? ['校对标题'] : ['接口', '校对标题'])
      assert.equal(state().threads[0].stage, 'running')
      const room = state().rooms[0].id
      h.f.command(pid, peer, 'room.join', { room })
      const { version } = h.f.command(pid, peer, 'room.propose', {
        room,
        text: peerQuote + ' freight，双方核对一分运费订单。',
      })
      h.f.command(pid, peer, 'room.vote', { room, version, vote: 'yes' })
      await settle()
      assert.equal(state().rooms[0].state, 'closed')
      assert.deepEqual(rounds, ['独立判断', '审议方案'])
      assert.deepEqual(work, hold ? ['校对标题', '接口'] : ['接口', '校对标题'])
      assert.deepEqual(state().threads[0].considered, [room])
    },
  )
}

test('外接线程受邀继承等待，明确的节点依赖优先于独立标记', async (t) => {
  const { h, pid, d } = await setup(t)
  const { threads } = h.f.launch(pid, d.id, 'external')
  const [owner, peer] = threads.map((claim) => h.f.register(pid, { claim }).agent)
  const { nodes } = h.f.command(pid, peer, 'plan', {
    nodes: ['写入样例', { name: '整理标题', independent: true }],
  })
  const { room } = h.f.command(pid, owner, 'room.create', { title: '确认字段', hold: true, members: [peer] })
  h.f.command(pid, peer, 'room.join', { room })
  assert.throws(() => h.f.command(pid, peer, 'start'), /等待会议/)
  assert.throws(() => h.f.command(pid, peer, 'start', { step: nodes[1].id, requires: room }), /等待会议/)
  h.f.command(pid, peer, 'start', { step: nodes[1].id })
  assert.throws(() => h.f.command(pid, peer, 'start'), /同一时间/)
  h.f.command(pid, peer, 'finish', { result: '标题已整理' })
  assert.throws(() => h.f.command(pid, peer, 'start'), /等待会议/)
  h.f.command(pid, 'human', 'room.resolve', { room, text: '按决议执行' })
  assert.equal(h.f.command(pid, peer, 'start').step, nodes[0].id)
})
