import { useState } from 'react'
import { FolderOpen, GitBranch, RefreshCw, Send, GitCommitHorizontal } from 'lucide-react'
import { type GitHead, type GitRecord } from '../shared/types'
import {
  Btn,
  Section,
  Panel,
  Clip,
  Row,
  call,
  act,
  popup,
  toast,
  Status,
  useP,
  useUI,
  useRequest,
  back,
  shortTime,
} from './ui'
import { useLive, localHost } from './common'

function Ref({ item: x, host }: { item: GitRecord; host?: GitRecord }) {
  const same = x.commit === host?.commit
  return (
    <Row
      icon={GitCommitHorizontal}
      title={x.name + ' · ' + (x.branch || '独立提交')}
      sub={(x.commit || '尚未提交') + ' · ' + shortTime(x.at)}
      onClick={() => popup('event', String(x.seq))}
    >
      {x.origin === 'host' ? (
        <Status color="sky">主设备</Status>
      ) : host?.commit && x.commit ? (
        <Status color={same ? 'teal' : 'gold'}>{same ? '同一提交' : '版本不同'}</Status>
      ) : (
        <Status>待比对</Status>
      )}
    </Row>
  )
}
export function GitPanel() {
  const p = useP(),
    u = useUI(),
    live = useLive(),
    here = localHost()
  const host = p.refs?.find((x) => x.origin === 'host')
  const [n, N] = useState(0),
    [error, E] = useState('')
  const { value: local, err } = useRequest<GitHead & { dir: string }>('git.local', {}, [n], !here && !u.seq)
  return (
    <Panel
      icon={GitBranch}
      title="Git 协作"
      sub="按提交编号核对各工作区的版本"
      footer={
        <>
          {here && live && (
            <Btn
              icon={RefreshCw}
              onClick={async () => {
                const x = await act('git.refresh')
                E(x.error || '')
                if (!x.error) toast('已核对当前分支')
              }}
            >
              核对当前版本
            </Btn>
          )}
          {!here && !u.seq && (
            <>
              <Btn
                icon={FolderOpen}
                onClick={async () => {
                  if (await call('git.choose')) N(n + 1)
                }}
              >
                选择本机仓库
              </Btn>
              {local && live && (
                <Btn
                  icon={Send}
                  tone="main"
                  onClick={async () => {
                    await act('git.post', {}, '已向项目报备当前提交')
                    N(n + 1)
                  }}
                >
                  报备版本
                </Btn>
              )}
            </>
          )}
          <span className="grow" />
          <Btn tone="flat" onClick={back}>
            返回
          </Btn>
        </>
      }
    >
      <div className="stack">
        <div className="hint">
          星枢只记录分支名和提交编号。未提交的本地修改不参与比对。拉取、合并和推送请继续使用自己的 Git 工具。
        </div>
        {(err || error) && <p className="readable">{err || error}</p>}
        {here && (
          <small>
            {p.prefs.watch
              ? '主设备每 12 秒在本地核对一次，提交变化时写入时间轴。'
              : '目录监测关闭，请手动核对。'}
            支持含 .git 目录的普通仓库。
          </small>
        )}
        {local && (
          <Section
            title="这台设备的仓库"
            action={
              <Btn small icon={RefreshCw} onClick={() => N(n + 1)}>
                刷新
              </Btn>
            }
          >
            <p className="readable">{local.dir}</p>
            <p className="readable">
              {local.branch || '独立提交'} · {local.commit || '未提交'}
            </p>
          </Section>
        )}
        <Section
          title="各方最近一次报备"
          action={host?.commit && <Clip text={host.commit} label="复制主设备提交编号" />}
        >
          {!host && <small>暂无主设备的版本，请确认项目位于 Git 仓库根目录。</small>}
          {host && <Ref item={host} host={host} />}
          {p.refs
            ?.filter((r) => r.origin !== 'host')
            .map((r) => (
              <Ref key={r.origin + r.id} item={r} host={host} />
            ))}
        </Section>
      </div>
    </Panel>
  )
}
