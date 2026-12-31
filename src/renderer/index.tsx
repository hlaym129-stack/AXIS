import React, { useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { LoaderCircle } from 'lucide-react'
import {
  get,
  put,
  run,
  rpc,
  api,
  refresh,
  useUI,
  Toast,
  home,
  popup,
  back,
  dockDepth,
  error,
  ask,
  Logo,
  Btn,
} from './ui'
import { Home, Welcome } from './intro'
import { Workspace } from './workspace'
import { PanelStack } from './panels'
import { useAppearance } from './appearance'
import './base.css'
import './intro.css'
import './space.css'
import './workspace.css'
import './panels.css'
import './appearance.css'
import './models.css'
import './dock.css'

function Mini() {
  const track = useRef({ x: 0, y: 0, drag: false })
  return (
    <div
      className="floating"
      onPointerDown={(e) => {
        if (e.button === 0) {
          e.currentTarget.setPointerCapture(e.pointerId)
          track.current = { x: e.screenX, y: e.screenY, drag: false }
        }
      }}
      onPointerMove={(e) => {
        if (e.buttons === 1 && e.currentTarget.hasPointerCapture(e.pointerId)) {
          const o = track.current,
            dx = e.screenX - o.x,
            dy = e.screenY - o.y
          if (o.drag || Math.abs(dx) + Math.abs(dy) > 4) {
            track.current = { x: e.screenX, y: e.screenY, drag: true }
            void rpc('mini.drag', { dx, dy })
          }
        }
      }}
      onPointerUp={(e) => {
        if (e.button === 0 && !track.current.drag) void rpc('mini.open')
      }}
    >
      <img src="assets/shu.png" alt="打开小枢" title="点击唤起小枢 · 拖动调整位置" draggable={false} />
    </div>
  )
}
function App() {
  const u = useUI()
  const dialogs = u.stack.slice(dockDepth(u))
  useAppearance()
  useEffect(() => {
    run(() => refresh(true))
    const clean = api.on((k, data) => {
      if (k === 'change') {
        if (!get().seq || get().snap.network?.remote) run(() => refresh())
        return
      }
      if (k === 'go') {
        if (data === 'home') run(home)
        else if (data === 'assistant') {
          if (get().pid) ask()
          else document.querySelector<HTMLInputElement>('.home-input input')?.focus()
        } else if (data !== 'manual' || get().stack.at(-1)?.kind !== 'manual') popup(data)
      }
    })
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) {
        const c = get()
        if (c.projectMenu) put({ projectMenu: false })
        else if (c.stack.length) back()
        else if (c.focus) put({ focus: undefined })
        else if (c.seq) run(() => refresh(false, { seq: undefined, playing: false }))
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'j') {
        e.preventDefault()
        if (get().pid) ask()
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault()
        if (get().stack.at(-1)?.kind !== 'manual') popup('manual')
      }
    }
    const handler = (e: PromiseRejectionEvent) => {
      e.preventDefault()
      error(e.reason)
    }
    window.addEventListener('keydown', keys)
    window.addEventListener('unhandledrejection', handler)
    return () => {
      clean()
      window.removeEventListener('keydown', keys)
      window.removeEventListener('unhandledrejection', handler)
    }
  }, [])
  return (
    <div className="axis-root">
      {u.screen === 'loading' ? (
        <div className="splash">
          <Logo />
          <LoaderCircle className="spin" />
          <small>正在打开本地工作空间</small>
        </div>
      ) : u.screen === 'welcome' ? (
        <Welcome />
      ) : u.screen === 'project' && u.snap.project ? (
        <Workspace />
      ) : (
        <Home />
      )}
      {dialogs.length > 0 && (
        <div
          className="shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) back()
          }}
        >
          <PanelStack pages={dialogs} />
        </div>
      )}
      <Toast />
    </div>
  )
}
class Catch extends React.Component<{ children: React.ReactNode }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(e: Error) {
    console.error(e)
  }
  render() {
    return this.state.error ? (
      <div className="splash">
        <Logo />
        <h2>当前视图未能载入</h2>
        <small>{this.state.error.message}</small>
        <Btn onClick={() => location.reload()}>重新载入</Btn>
      </div>
    ) : (
      this.props.children
    )
  }
}
createRoot(document.getElementById('root')!).render(<Catch>{api.mini ? <Mini /> : <App />}</Catch>)
