import React, { useLayoutEffect, useRef } from 'react'
import { PanelLocation, type Popup } from './ui'
import { Prompt, Missing } from './common'
import { Create, ProjectList } from './intro'
import {
  Drafts,
  DraftEdit,
  Tasks,
  GroupView,
  ThreadView,
  NodeView,
  AuditView,
  Handoff,
  Inbox,
  HelpRequest,
} from './tasks'
import { Rooms, RoomDetail, NewRoom, Agents, Member, MemoryList, Note, EditNote } from './community'
import {
  FileList,
  FileView,
  ProposalView,
  Preview,
  RecordList,
  EventView,
  Branch,
  SnapshotDialog,
  SearchPanel,
} from './records'
import { Preferences, ProjectSettings, Usage, AgentAccess, Guide } from './settings'
import { ModelEdit, ModelDetail } from './modelEditor'
import { Devices, MirrorPanel, Transfers } from './devices'
import { Retention } from './retention'
import { Digest } from './digest'
import { GitPanel } from './git'

import { Manual } from './manual'
import { AppearanceDialog } from './appearance'
const catalog: Record<string, React.ComponentType<Popup>> = {
  home: ProjectList,
  new: Create,
  settings: Preferences,
  appearance: AppearanceDialog,
  project: ProjectSettings,
  devices: Devices,
  model: ModelEdit,
  provider: ModelEdit,
  modelDetail: ModelDetail,
  usage: Usage,
  bridge: AgentAccess,
  guide: Guide,
  manual: Manual,
  draft: DraftEdit,
  drafts: Drafts,
  tasks: () => <Tasks />,
  deliveries: () => <Tasks delivery />,
  group: GroupView,
  thread: ThreadView,
  node: NodeView,
  audit: AuditView,
  handoff: Handoff,
  inbox: Inbox,
  help: HelpRequest,
  rooms: Rooms,
  room: RoomDetail,
  newRoom: NewRoom,
  agents: Agents,
  member: Member,
  memory: MemoryList,
  note: Note,
  noteEdit: EditNote,
  files: FileList,
  file: FileView,
  proposal: ProposalView,
  preview: Preview,
  logs: RecordList,
  event: EventView,
  branch: Branch,
  snapshot: SnapshotDialog,
  search: SearchPanel,
  retention: Retention,
  mirror: MirrorPanel,
  transfers: Transfers,
  digest: Digest,
  git: GitPanel,
}
export function PanelStack({ pages, docked = false }: { pages: Popup[]; docked?: boolean }) {
  return pages.map((x, i) => {
    const Component = catalog[x.kind] || Missing
    return (
      <React.Activity
        key={i + ':' + x.kind + ':' + (x.id || '')}
        mode={i === pages.length - 1 ? 'visible' : 'hidden'}
      >
        <PanelLocation.Provider value={{ docked, nested: i > 0 }}>
          {docked ? (
            <DockPage kind={x.kind}>
              <Component {...x} />
            </DockPage>
          ) : (
            <Dialog>{x.kind === 'confirm' ? <Prompt data={x.data} /> : <Component {...x} />}</Dialog>
          )}
        </PanelLocation.Provider>
      </React.Activity>
    )
  })
}

function DockPage({ kind, children }: { kind: string; children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const last = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const node = root.current!
    const active = document.activeElement
    if (node.contains(active)) return
    if (last.current?.isConnected) last.current.focus({ preventScroll: true })
    else if (active?.matches('.sidebar button:focus-visible'))
      node.querySelector<HTMLElement>('[role="region"]')?.focus({ preventScroll: true })
  }, [])
  return (
    <div
      ref={root}
      className="dock-page"
      data-page={kind}
      onFocusCapture={(e) => {
        last.current = e.target
      }}
    >
      {children}
    </div>
  )
}

function Dialog({ children }: { children: React.ReactNode }) {
  const wrapper = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = wrapper.current!
    const old = document.activeElement as HTMLElement
    const root = document.querySelector<HTMLElement>('.axis-root>main,.axis-root>.workspace')
    if (root) root.inert = true
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const focusable = Array.from(
        node.querySelectorAll<HTMLElement>(
          'button:enabled,input:enabled,textarea:enabled,select:enabled,[tabindex="0"]',
        ),
      ).filter((x) => x.offsetParent)
      if (!focusable.length) return
      if (e.shiftKey && document.activeElement === focusable[0]) {
        e.preventDefault()
        focusable.at(-1)?.focus()
      } else if (
        !e.shiftKey &&
        (!node.contains(document.activeElement) || document.activeElement === focusable.at(-1))
      ) {
        e.preventDefault()
        focusable[0].focus()
      }
    }
    window.addEventListener('keydown', key)
    return () => {
      if (root) root.inert = false
      window.removeEventListener('keydown', key)
      if (old?.isConnected) old.focus({ preventScroll: true })
    }
  }, [])
  return (
    <div ref={wrapper} className="dialog-wrap">
      {children}
    </div>
  )
}
