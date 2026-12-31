import { validFile } from './files'
import { must } from './utils'

const pageSize = 12

// One instance per execution step or audit. A model call has no memory of
// previous pages, so retain requested files even when they are already visible.
export class SnapshotReads {
  feedback?: string
  private previous = new Map<string, string | undefined>()
  private warned = false

  constructor(private compact: boolean) {}

  next(raw: unknown, visible: Record<string, string>): string[] {
    must(Array.isArray(raw) && raw.length, 'read 必须是非空的项目文件路径数组')
    for (const file of raw)
      must(typeof file === 'string' && validFile(file), 'read 只接受项目可记录范围内的相对文件路径')
    if (!this.compact) return raw.slice(0, pageSize)

    const unique = [...new Set<string>(raw)]
    const page = unique.slice(0, pageSize)
    const previousPage = [...this.previous.keys()]
    const current = new Map<string, string | undefined>()
    let progress = false
    for (const file of page) {
      const text = Object.hasOwn(visible, file) ? visible[file] : undefined
      const before = this.previous.get(file)
      const index = previousPage.indexOf(file)
      // Moving missing or truncated text ahead of a delivered file can free
      // space in the context budget. Reordering complete files cannot.
      if (
        (text === undefined || text.endsWith('…')) &&
        index > current.size &&
        previousPage.slice(0, index).some((name) => !current.has(name) && Object.hasOwn(visible, name))
      )
        progress = true
      current.set(file, text)
      // First request for an absent file, a page change, or an updated snapshot.
      // A first delivery followed by another read of that same text needs a hint.
      if (text === undefined) {
        if (index < 0 || before !== undefined) progress = true
      } else if (index >= 0 && before !== text && (before !== undefined || this.warned)) {
        progress = true
      }
    }
    must(progress || !this.warned, '连续请求读取相同资料，没有新增内容。请核对可见文件、读取范围或拆分任务。')
    this.previous = current
    this.warned = !progress
    this.feedback = !progress
      ? '重复读取没有新增内容。请用“可见内容”中的证据作答，需要其他文件时再分批请求。缺失、截断或隐藏的内容不得推测或重写，证据不足请说明。'
      : unique.length > pageSize
        ? '每轮最多指定 12 个不同文件，本轮优先提供前 12 个。其余文件请分批请求。'
        : undefined
    return page
  }
}
