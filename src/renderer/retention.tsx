import { useState } from 'react'
import { Database, Trash } from 'lucide-react'
import { useP, useRequest, act, bytes, fmt, Btn, Panel, Input, Switch, back, toast } from './ui'
import { Wait, confirmStep, navigate } from './common'
export function Retention() {
  const p = useP()
  const [days, D] = useState(p.prefs.keepDays),
    [mb, M] = useState(p.prefs.storageMB),
    [protect, P] = useState(p.prefs.pinnedHistory)
  const { value: v, err } = useRequest('retention', { days, storageMB: mb, protect }, [p.cursor])
  const actOn = () =>
    confirmStep(
      '整理这部分历史？',
      '将永久移除 ' +
        fmt(v.count) +
        ' 条旧事件与 ' +
        fmt(v.affected) +
        ' 份旧文件版本。这不会改动磁盘上的项目文件。已整理的范围无法再完整回放。',
      '确认整理',
      async () => {
        const r = await act('retention.apply', v)
        navigate('retention')
        toast('已移除 ' + r.count + ' 条旧事件')
      },
      true,
    )
  return (
    <Panel
      title="历史空间与整理"
      sub={p.name}
      icon={Database}
      footer={
        <>
          <Btn tone="flat" onClick={back}>
            返回
          </Btn>
          <Btn icon={Trash} tone="danger" disabled={!v?.count} onClick={actOn}>
            整理历史
          </Btn>
        </>
      }
    >
      <div className="stack">
        {v && (
          <div className="grid2">
            <div className="card">
              <small>项目历史估算</small>
              <h2>{bytes(v.usage.bytes)}</h2>
              <small>{fmt(v.usage.count)} 条记录</small>
            </div>
            <div className="card">
              <small>去重后的文件版本</small>
              <h2>{bytes(v.usage.fileBytes)}</h2>
              <small>{fmt(v.usage.blobs)} 份内容</small>
            </div>
          </div>
        )}
        <h3>本次整理范围</h3>
        <div className="grid2">
          <Input title="保留天数">
            <input
              type="number"
              min="0"
              placeholder="不限时长"
              value={days || ''}
              onChange={(e) => D(Math.max(0, +e.target.value))}
            />
          </Input>
          <Input title="历史空间预算（MiB）">
            <input
              type="number"
              min="0"
              step="any"
              placeholder="不限空间"
              value={mb || ''}
              onChange={(e) => M(Math.max(0, +e.target.value))}
            />
          </Input>
        </div>
        <Switch title="保留重要事件" checked={protect} onChange={P} />
        {v ? (
          <div className="hint">
            <b>
              预计移除 {fmt(v.count)} 条事件，涉及 {fmt(v.affected)} 份旧文件版本。
            </b>
            <br />
            始终保护当前状态、命名快照、交接、恢复点、交付及这些记录所需的文件版本。
            {v.markedCount ? '有 ' + fmt(v.markedCount) + ' 条超出偏好的记录受到保护。' : ''}
          </div>
        ) : (
          <Wait err={err} />
        )}
        <small>
          只整理历史事件和过期版本。现有项目状态中的消息、记忆和验收证据仍会保留。共享文件和重新建立的回放基准也会占用空间，数据库释放的页将由后续记录复用。以上设置只用于本次预览。
        </small>
      </div>
    </Panel>
  )
}
