import { useState, type ReactNode } from 'react'
import { BookOpenText, Search, ArrowLeft, ArrowRight, X } from 'lucide-react'
import { Panel, Clip, Btn, Empty } from './ui'
import guide from '../../docs/使用指南.md'
import connect from '../../docs/Agent接入.md'
import data from '../../docs/数据与连接.md'

// Only render the small Markdown subset used by the bundled handbook. Never inject HTML.
const chapters = [
  ['使用指南', guide],
  ['原生 Agent', connect],
  ['数据与连接', data],
]
const topics = chapters.flatMap(([name, raw], chapter) => {
  const [intro, ...sections] = raw.trim().split(/^## /m)
  return sections.map((part, index) => {
    const [title, ...lines] = part.split('\n')
    return {
      name,
      chapter,
      title,
      body: (index ? '' : intro.replace(/^# .+\n/, '').trim() + '\n\n') + lines.join('\n').trim(),
    }
  })
})
const inline = (text: string, jump: (n: number) => void): ReactNode =>
  text.split(/(\*\*.+?\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/).map((part, i) => {
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part)
    if (link)
      return (
        <button
          className="doc-link"
          key={i}
          onClick={() => jump(link[2].includes('数据') ? 2 : link[2].includes('Agent') ? 1 : 0)}
        >
          {link[1]}
        </button>
      )
    return part
  })
function Article({ body, jump }: { body: string; jump: (n: number) => void }) {
  return (
    <>
      {body
        .trim()
        .split(/\n{2,}/)
        .map((chunk, i) => {
          const rows = chunk.trim().split('\n')
          if (!rows[0] || rows[0].startsWith('![')) return null
          if (rows[0].startsWith('```')) {
            const code = rows.slice(1, -1).join('\n')
            return (
              <div key={i} className="manual-code">
                <div className="spread">
                  <small>{rows[0].slice(3)}</small>
                  <Clip text={code} />
                </div>
                <pre>{code}</pre>
              </div>
            )
          }
          if (rows[0].startsWith('|'))
            return (
              <table key={i}>
                <tbody>
                  {rows
                    .filter((_, j) => j !== 1)
                    .map((r, j) => (
                      <tr key={j}>
                        {r
                          .slice(1, -1)
                          .split('|')
                          .map((cell, k) =>
                            j === 0 ? (
                              <th key={k}>{cell.trim()}</th>
                            ) : (
                              <td key={k}>{inline(cell.trim(), jump)}</td>
                            ),
                          )}
                      </tr>
                    ))}
                </tbody>
              </table>
            )
          if (rows[0].startsWith('>'))
            return <blockquote key={i}>{inline(rows.join('').slice(1), jump)}</blockquote>
          if (/^(?:- |\d+\. )/.test(rows[0])) {
            const List = rows[0].startsWith('-') ? 'ul' : 'ol'
            return (
              <List key={i}>
                {rows.map((s, j) => (
                  <li key={j}>{inline(s.replace(/^(?:- |\d+\. )/, ''), jump)}</li>
                ))}
              </List>
            )
          }
          return <p key={i}>{inline(chunk, jump)}</p>
        })}
    </>
  )
}
export function Manual() {
  const [section, setSection] = useState(0),
    [q, setSearch] = useState('')
  const keyword = q.toLowerCase().trim()
  const results = topics.filter((t) =>
    (t.name + ' ' + t.title + ' ' + t.body).toLowerCase().includes(keyword),
  )
  const current = results.find((x) => x === topics[section]) || results[0]
  const choose = (t: typeof current) => setSection(topics.indexOf(t))
  const at = results.indexOf(current)
  return (
    <Panel title="星枢手册" sub="在这台设备上离线阅读" wide className="manual" icon={BookOpenText}>
      <div className="doc-layout">
        <nav>
          <label>
            <Search size={15} />
            <input
              value={q}
              aria-label="搜索手册"
              autoFocus
              placeholder="搜索手册"
              onChange={(e) => setSearch(e.target.value)}
            />
            {!!q && <Btn small tone="flat" title="清空搜索" icon={X} onClick={() => setSearch('')} />}
          </label>
          <div className="scroll">
            {results.map((item, i) => (
              <div key={item.title}>
                {item.chapter !== results[i - 1]?.chapter && <small>{item.name}</small>}
                <button aria-current={item === current ? 'page' : undefined} onClick={() => choose(item)}>
                  {item.title}
                </button>
              </div>
            ))}
          </div>
        </nav>
        {current ? (
          <div className="manual-section scroll" key={current.title}>
            <div className="spread">
              <small>
                {current.name}　·　{at + 1} / {results.length}
              </small>
              <div className="line">
                <Btn
                  tone="flat"
                  title="上一节"
                  icon={ArrowLeft}
                  disabled={at <= 0}
                  onClick={() => choose(results[at - 1])}
                />
                <Btn
                  tone="flat"
                  title="下一节"
                  icon={ArrowRight}
                  disabled={at >= results.length - 1}
                  onClick={() => choose(results[at + 1])}
                />
              </div>
            </div>
            <h2>{current.title}</h2>
            <Article
              body={current.body}
              jump={(chapter) => {
                setSearch('')
                choose(topics.find((x) => x.chapter === chapter)!)
              }}
            />
            {results[at + 1] && (
              <div className="manual-next">
                <Btn tone="flat" end={ArrowRight} onClick={() => choose(results[at + 1])}>
                  {results[at + 1].title}
                </Btn>
              </div>
            )}
          </div>
        ) : (
          <Empty title="没有匹配的章节" desc="试试「验收」「模型」或「文件」。" />
        )}
      </div>
    </Panel>
  )
}
