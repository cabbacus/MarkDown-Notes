// Markdown formatting commands for the CodeMirror editor (toolbar buttons + keyboard shortcuts).
import { EditorSelection, type ChangeSpec } from '@codemirror/state'
import { keymap, type EditorView } from '@codemirror/view'

/** Wrap each selection in `before`/`after`; with nothing selected, insert a placeholder and select it.
 *  Running it again on already wrapped text unwraps it. */
export function wrap(view: EditorView, before: string, after = before, placeholder = 'text') {
  const { state } = view
  const tr = state.changeByRange((range) => {
    const text = state.sliceDoc(range.from, range.to)
    const outerFrom = range.from - before.length
    const outerTo = range.to + after.length
    if (outerFrom >= 0 && state.sliceDoc(outerFrom, range.from) === before && state.sliceDoc(range.to, outerTo) === after) {
      return {
        changes: [{ from: outerFrom, to: range.from }, { from: range.to, to: outerTo }],
        range: EditorSelection.range(outerFrom, range.to - before.length),
      }
    }
    const body = text || placeholder
    return {
      changes: { from: range.from, to: range.to, insert: before + body + after },
      range: EditorSelection.range(range.from + before.length, range.from + before.length + body.length),
    }
  })
  view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'input.format' }))
  view.focus()
  return true
}

/** Toggle a line prefix ("# ", "- ", "> ", "1. ", "- [ ] ") on every line the selection touches. */
export function prefixLines(view: EditorView, prefix: string | ((i: number) => string)) {
  const { state } = view
  const lines = new Set<number>()
  for (const r of state.selection.ranges) {
    for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) lines.add(n)
  }
  const nums = [...lines].sort((a, b) => a - b)
  const pre = (i: number) => (typeof prefix === 'function' ? prefix(i) : prefix)
  const all = nums.every((n, i) => state.doc.line(n).text.startsWith(pre(i)))
  const changes: ChangeSpec[] = nums.map((n, i) => {
    const line = state.doc.line(n)
    if (all) return { from: line.from, to: line.from + pre(i).length }
    const existing = /^(#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+\. |> )/.exec(line.text)?.[0] ?? ''
    return { from: line.from, to: line.from + existing.length, insert: pre(i) }
  })
  view.dispatch({ changes, scrollIntoView: true, userEvent: 'input.format' })
  view.focus()
  return true
}

/** Insert a block (table, rule, code fence) on its own lines at the cursor. */
export function insertBlock(view: EditorView, block: string, selectFrom = 0, selectLen = 0) {
  const { state } = view
  const pos = state.selection.main.head
  const line = state.doc.lineAt(pos)
  const lead = line.text.trim() ? '\n\n' : line.from > 0 && state.doc.lineAt(line.from - 1).text.trim() ? '\n' : ''
  const at = line.text.trim() ? line.to : line.from
  const insert = lead + block + '\n'
  const start = at + lead.length + selectFrom
  view.dispatch({
    changes: { from: at, insert },
    selection: EditorSelection.range(start, start + selectLen),
    scrollIntoView: true, userEvent: 'input.format',
  })
  view.focus()
  return true
}

export function insertLink(view: EditorView) {
  const { state } = view
  const r = state.selection.main
  const text = state.sliceDoc(r.from, r.to) || 'link text'
  const insert = `[${text}](https://)`
  const urlAt = r.from + text.length + 3
  view.dispatch({
    changes: { from: r.from, to: r.to, insert },
    selection: EditorSelection.range(urlAt, urlAt + 8),
    scrollIntoView: true, userEvent: 'input.format',
  })
  view.focus()
  return true
}

export const TABLE = '| Column | Column |\n|---|---|\n| | |'

export const formatKeymap = keymap.of([
  { key: 'Mod-b', run: (v) => wrap(v, '**') },
  { key: 'Mod-i', run: (v) => wrap(v, '_') },
  { key: 'Mod-k', run: insertLink },
  { key: 'Mod-Shift-x', run: (v) => wrap(v, '~~') },
  { key: 'Mod-e', run: (v) => wrap(v, '`', '`', 'code') },
  { key: 'Mod-Shift-8', run: (v) => prefixLines(v, '- ') },
  { key: 'Mod-Shift-7', run: (v) => prefixLines(v, (i) => `${i + 1}. `) },
])
