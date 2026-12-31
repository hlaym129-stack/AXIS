import { useState } from 'react'
import { ArrowUpRight, CheckCheck, ChevronRight, FileClock, Newspaper, Star } from 'lucide-react'
import type { Briefing, BriefItem } from '../shared/types'
import { useUI, useP, useRequest, Btn, Panel, Section, Logs, Clip, popup, act } from './ui'
function Items({ title, list, pinned = false }: { title: string; list: BriefItem[]; pinned?: boolean }) {
  if (!list.length) return null
  return (
    <Section title={title + ' · ' + list.length}>
      <div className="brief-items">
        {list.map((item, i) => (
          <button key={i} className="brief-item" onClick={() => popup(item.kind, item.id)}>
            <div className="grow">
              <b>
                {pinned && <Star size={13} />}
                {item.title}
              </b>
              <p className="readable">{item.text}</p>
            </div>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
    </Section>
  )
}
export function Digest() {
  const p = useP(),
    u = useUI(),
    [counter, C] = useState(0)
  const { value: d, err } = useRequest<Briefing>('digest', {}, [p.cursor, counter])
  const txt = d
    ? [
        d.headline,
        ...[...d.actions, ...d.risks, ...d.pins].map((r) => r.title + '\n' + r.text),
        ...d.recent.map((l) => '#' + l.seq + ' ' + l.title),
      ].join('\n\n')
    : ''
  return (
    <Panel
      title="项目简报"
      sub={
        u.snap.config.assistant +
        ' · ' +
        (u.seq ? '历史状态' : p.prefs.aiNotes ? '自动整理' : '本次按需整理') +
        (d ? ' · 截至 #' + d.cursor : '')
      }
      icon={Newspaper}
      footer={
        d && (
          <>
            <Clip text={txt} label="复制简报" />
            <span className="grow" />
            {!u.seq && (
              <Btn
                tone="main"
                icon={CheckCheck}
                disabled={!d.changes || u.snap.network?.offline}
                onClick={async () => {
                  await act(
                    'digest.seen',
                    { cursor: d.cursor },
                    '本设备已读至 #' + d.cursor + '，重要事项继续保留',
                  )
                  C((v) => v + 1)
                }}
              >
                {d.changes ? '标记已读' : '已读'}
              </Btn>
            )}
          </>
        )
      }
    >
      {!d ? (
        <p>{err || '整理中…'}</p>
      ) : (
        <div className="stack">
          <div className="brief-lead">
            <img src="assets/shu.png" />
            <div className="grow">
              <h3>{d.headline}</h3>
              <small>
                {u.seq ? '截至回放位置' : d.seen ? '自 #' + d.seen + ' 以来' : '从项目开始'} · {d.changes}{' '}
                条记录，含 {d.files} 次文件报备
              </small>
            </div>
          </div>
          <Items title="等你处理" list={d.actions} />
          <Items title="需要留意" list={d.risks} />
          <Items title="不可省略" list={d.pins} pinned />
          <Section
            title={d.seen ? '新增动态精选' : '近期动态精选'}
            action={
              <Btn small tone="flat" icon={FileClock} end={ArrowUpRight} onClick={() => popup('logs')}>
                完整记录
              </Btn>
            }
          >
            <Logs list={d.recent} />
          </Section>
          <small>简报在本机根据项目记录生成。标为已读只会更新阅读位置，不会代替回执、投票或验收。</small>
        </div>
      )}
    </Panel>
  )
}
