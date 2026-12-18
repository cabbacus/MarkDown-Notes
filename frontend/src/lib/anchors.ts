import type { Anchor } from '../api/notes'

const CONTEXT = 32

function textNodes(root: Node): Text[] {
  const out: Text[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text)
  return out
}

/** The selection inside `root` as a note anchor, or null. */
export function anchorFromSelection(root: HTMLElement): (Anchor & { rect: DOMRect }) | null {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return null
  const quote = range.toString().replace(/\s+/g, ' ').trim()
  if (quote.length < 2 || quote.length > 500) return null

  const before = document.createRange()
  before.setStart(root, 0)
  before.setEnd(range.startContainer, range.startOffset)
  const after = document.createRange()
  after.setStart(range.endContainer, range.endOffset)
  after.setEnd(root, root.childNodes.length)

  return {
    quote,
    prefix: before.toString().replace(/\s+/g, ' ').slice(-CONTEXT),
    suffix: after.toString().replace(/\s+/g, ' ').slice(0, CONTEXT),
    block: nearestHeading(root, range.startContainer),
    rect: range.getBoundingClientRect(),
  }
}

function nearestHeading(root: HTMLElement, node: Node): string {
  // Climb to the top-level Markdown block (a direct child of .markdown, or of root).
  const container = root.querySelector('.markdown') ?? root
  let el: Node | null = node
  while (el && el.parentNode !== container && el !== root) el = el.parentNode
  if (!el || el === root) return ''
  for (let n = el as Element | null; n; n = n.previousElementSibling) {
    if (/^H[1-6]$/.test(n.tagName) && n.id) return n.id
  }
  return ''
}

/** Find the anchor's text in `root` (whitespace-insensitive), preferring the match with the same context. */
export function rangeForAnchor(root: HTMLElement, a: Anchor): Range | null {
  const nodes = textNodes(root)
  // Build normalized text with a map back to (node, offset).
  let text = ''
  const map: { node: Text; offset: number }[] = []
  let lastSpace = true
  for (const node of nodes) {
    const v = node.data
    for (let i = 0; i < v.length; i++) {
      const ch = /\s/.test(v[i]) ? ' ' : v[i]
      if (ch === ' ' && lastSpace) continue
      lastSpace = ch === ' '
      text += ch
      map.push({ node, offset: i })
    }
  }
  const candidates: number[] = []
  for (let i = text.indexOf(a.quote); i >= 0; i = text.indexOf(a.quote, i + 1)) candidates.push(i)
  if (!candidates.length) return null
  const score = (i: number) =>
    (text.slice(Math.max(0, i - a.prefix.length), i).endsWith(a.prefix.trimStart()) ? 2 : 0) +
    (text.slice(i + a.quote.length).startsWith(a.suffix.trimEnd()) ? 1 : 0)
  const start = candidates.reduce((best, i) => (score(i) > score(best) ? i : best), candidates[0])
  const end = start + a.quote.length - 1
  const r = document.createRange()
  r.setStart(map[start].node, map[start].offset)
  r.setEnd(map[end].node, map[end].offset + 1)
  return r
}

type HighlightRegistry = { set: (k: string, v: unknown) => void; delete: (k: string) => void }
type HighlightCtor = new (...ranges: Range[]) => unknown

/** Paint ranges with the CSS Custom Highlight API (no DOM changes, so React's tree stays intact). */
export function paintHighlights(name: string, ranges: Range[]) {
  const reg = (CSS as unknown as { highlights?: HighlightRegistry }).highlights
  const Ctor = (window as unknown as { Highlight?: HighlightCtor }).Highlight
  if (!reg || !Ctor) return
  if (ranges.length) reg.set(name, new Ctor(...ranges))
  else reg.delete(name)
}
