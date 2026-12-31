import { useLayoutEffect, useState, useMemo, useEffect } from 'react'
import { Check, ChevronDown, Monitor, Moon, Palette, RotateCcw, Search, Sun, Type, X } from 'lucide-react'
import { type Appearance, type Theme } from '../shared/types'
import { api, back, Btn, get, Panel, popup, put, rpc, run, useUI } from './ui'

const media = window.matchMedia('(prefers-color-scheme: dark)')
const themeOf = (theme: Theme) => (theme === 'system' ? (media.matches ? 'dark' : 'light') : theme)
const fontValue = (family: string) =>
  family ? JSON.stringify(family) + ', var(--system-font)' : 'var(--system-font)'
export function useAppearance() {
  const {
    snap: { config },
    screen,
  } = useUI()
  const theme = screen === 'loading' ? api.bootTheme : config.theme
  useLayoutEffect(() => {
    const paint = () => {
      document.documentElement.dataset.theme = themeOf(theme)
    }
    paint()
    if (theme !== 'system') return
    media.addEventListener('change', paint)
    return () => media.removeEventListener('change', paint)
  }, [theme])
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--ui-font', fontValue(config.fontFamily))
  }, [config.fontFamily])
}
async function save(change: Partial<Appearance>) {
  const prefs: Appearance = await rpc('appearance', change)
  const { snap } = get()
  put({ snap: { ...snap, config: { ...snap.config, ...prefs } } })
}
const fonts: Record<string, string> = {
  '': '系统默认',
  'PingFang SC': '苹方-简',
  'Songti SC': '宋体-简',
  'Kaiti SC': '楷体-简',
  'Yuanti SC': '圆体-简',
  'Heiti SC': '黑体-简',
  STFangsong: '华文仿宋',
  STKaiti: '华文楷体',
  'Hiragino Sans GB': '冬青黑体',
  'Microsoft YaHei': '微软雅黑',
  'Noto Sans CJK SC': '思源黑体',
  'Noto Serif CJK SC': '思源宋体',
}
function familyName(name: string) {
  return Object.hasOwn(fonts, name) ? fonts[name] + (name ? ' · ' + name : '') : name
}
function presets() {
  return api.os === 'darwin'
    ? ['PingFang SC', 'Songti SC', 'Kaiti SC', 'Yuanti SC', 'Heiti SC', 'STFangsong']
    : api.os === 'win32'
      ? ['Microsoft YaHei', 'SimSun', 'KaiTi', 'SimHei']
      : ['Noto Sans CJK SC', 'Noto Serif CJK SC']
}
type LocalFonts = () => Promise<{ family: string }[]>
function FontPicker() {
  const { fontFamily } = useUI().snap.config
  const [filter, F] = useState(''),
    [families, L] = useState<string[]>(presets),
    [open, O] = useState(false),
    [failed, E] = useState(false)
  const [typed, D] = useState('')
  const list = useMemo(() => {
    const match = filter.trim().toLocaleLowerCase()
    const sorted = Array.from(
      new Set(['', ...Object.keys(fonts).filter((n) => families.includes(n)), ...families]),
    )
    return sorted.filter((n) => familyName(n).toLocaleLowerCase().includes(match))
  }, [filter, families])
  const expand = async () => {
    if (open) {
      O(false)
      return
    }
    F('')
    D('')
    O(true)
    try {
      const queryLocalFonts = (window as Window & { queryLocalFonts?: LocalFonts }).queryLocalFonts
      if (!queryLocalFonts) throw Error()
      const found = await queryLocalFonts.call(window)
      const names = Array.from(
        new Set(found.map((f) => f.family).filter((f) => f && f.length <= 160 && !f.startsWith('.'))),
      ).sort((a, b) => a.localeCompare(b, 'zh-CN'))
      if (!names.length) throw Error()
      L(names)
      E(false)
    } catch {
      E(true)
    }
  }
  const choose = async (name: string) => {
    await save({ fontFamily: name })
    O(false)
  }
  return (
    <section className="type-choice">
      <div className="spread">
        <h3 className="line">
          <Type size={17} />
          界面字体
        </h3>
        <Btn small tone="flat" icon={RotateCcw} disabled={!fontFamily} onClick={() => choose('')}>
          恢复系统字体
        </Btn>
      </div>
      <Btn className="font-open" aria-expanded={open} aria-label="选择界面字体" onClick={expand}>
        <span className="grow cut" style={{ fontFamily: fontValue(fontFamily) }}>
          {familyName(fontFamily)}
        </span>
        <ChevronDown size={16} />
      </Btn>
      {open && (
        <div className="font-library">
          <div className="filter">
            <Search size={16} />
            <input
              autoFocus
              placeholder="搜索本机字体，例如宋体或 Songti"
              value={filter}
              onChange={(e) => F(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  O(false)
                }
              }}
            />
            <Btn tone="flat" small icon={X} title="收起字体列表" onClick={() => O(false)} />
          </div>
          <div className="font-results scroll" role="group" aria-label="本机字体">
            {list.map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={fontFamily === n}
                onClick={() => run(() => choose(n))}
              >
                <span className="grow cut">{familyName(n)}</span>
                <span className="type-sample" aria-hidden style={{ fontFamily: fontValue(n) }}>
                  星枢 Aa 09
                </span>
                <span>{fontFamily === n && <Check size={16} />}</span>
              </button>
            ))}
            {!list.length && <small>没有找到匹配的字体</small>}
          </div>
          {failed ? (
            <div className="stack">
              <small>
                系统未提供字体列表，可选常用字体或填写本机已安装的字体名称。找不到的字符会沿用系统字体。
              </small>
              <div className="line">
                <input
                  placeholder="本机字体名称"
                  maxLength={160}
                  value={typed}
                  onChange={(e) => D(e.target.value)}
                />
                <Btn disabled={!typed.trim()} onClick={() => choose(typed.trim())}>
                  应用字体
                </Btn>
              </div>
            </div>
          ) : (
            <small>仅在本机读取字体名称 · {families.length} 个字体家族</small>
          )}
        </div>
      )}
      {!open && (
        <div className="font-preview">
          <span>星枢 AXIS</span>
          <strong>各循其轨，于此交汇。</strong>
          <div>任务线程 · Agent 01 已完成第 3 个节点</div>
        </div>
      )}
      <small>应用到标题、正文与对话。代码和命令保留等宽排版。</small>
    </section>
  )
}
function Preview({ appearance }: { appearance: 'dark' | 'light' }) {
  return (
    <span className={'theme-mini ' + appearance}>
      <i />
      <span className="mini-nav" />
      <span className="mini-routes">
        {[0, 1, 2].map((i) => (
          <span key={i}>
            <b />
            <b />
            <b />
          </span>
        ))}
      </span>
    </span>
  )
}
export function AppearanceFields() {
  const { theme } = useUI().snap.config
  return (
    <div className="theme-prefs stack">
      <div className="spread">
        <h3 className="line">
          <Palette size={17} />
          外观模式
        </h3>
        <small>仅此设备 · 自动保存</small>
      </div>
      <div className="grid3" role="group" aria-label="外观模式">
        {(
          [
            ['light', '浅色', Sun],
            ['dark', '深色', Moon],
            ['system', '跟随系统', Monitor],
          ] as const
        ).map(([id, text, Icon]) => (
          <button
            type="button"
            className="theme-tile"
            key={id}
            aria-pressed={theme === id}
            onClick={() => run(() => save({ theme: id }))}
          >
            <span className="theme-previews" aria-hidden>
              {id !== 'dark' && <Preview appearance="light" />}
              {id !== 'light' && <Preview appearance="dark" />}
            </span>
            <span>
              <Icon size={15} />
              {text}
              <i />
              {theme === id && <Check size={16} />}
            </span>
          </button>
        ))}
      </div>
      <hr />
      <FontPicker />
    </div>
  )
}
export function AppearanceDialog() {
  return (
    <Panel
      title="外观与字体"
      icon={Palette}
      className="preferences"
      footer={
        <Btn tone="main" onClick={back}>
          完成
        </Btn>
      }
    >
      <AppearanceFields />
    </Panel>
  )
}
export function AppearanceButton() {
  const { theme } = useUI().snap.config
  const [dark, set] = useState(media.matches)
  useEffect(() => {
    const change = () => set(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  const light = theme === 'light' || (theme === 'system' && !dark)
  return (
    <Btn
      tone="flat"
      className="appearance-button"
      title="外观与字体"
      icon={light ? Sun : Moon}
      onClick={() => popup('appearance')}
    />
  )
}
