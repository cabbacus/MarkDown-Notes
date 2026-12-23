import type { Anchor, Thread } from '../api/notes'
import { rangeForAnchor } from './anchors'

/** Blocks of a rendered document that can carry a note: headings, paragraphs, list items,
 *  table rows, quotes, code blocks and images. Notes on them quote the start of the block's
 *  text (images: their URL), so they can be found again and followed to later versions. */

const MAX_QUOTE = 280
const LEAF = /^(H[1-6]|P|BLOCKQUOTE|PRE|HR)$/

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

function markdownRoot(root: HTMLElement): HTMLElement {
  return root.querySelector<HTMLElement>('.markdown') ?? root
}

/** Every noteable block under `root`, in document order. */
export function listBlocks(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  const visit = (el: HTMLElement) => {
    const tag = el.tagName
    if (tag === 'UL' || tag === 'OL') {
      for (const li of el.children) if (li.tagName === 'LI') {
        out.push(li as HTMLElement)
        li.querySelectorAll<HTMLElement>(':scope > ul, :scope > ol').forEach(visit)
      }
    } else if (tag === 'TABLE') {
      el.querySelectorAll<HTMLElement>('tr').forEach((tr) => out.push(tr))
    } else if (el.classList.contains('code-block') || LEAF.test(tag) || tag === 'DIV') {
      if (tag !== 'HR' && blockText(el)) out.push(el)
    }
    el.querySelectorAll<HTMLElement>('img').forEach((img) => {
      if (!out.includes(img) && img.getAttribute('src')) out.push(img)
    })
  }
  for (const child of markdownRoot(root).children) visit(child as HTMLElement)
  return out
}

/** The noteable block under the pointer, if any. */
export function blockAt(root: HTMLElement, target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const container = markdownRoot(root)
  if (!container.contains(target)) return null
  if (target.tagName === 'IMG' && target.getAttribute('src')) return target as HTMLElement
  const row = target.closest('tr, li')
  if (row && container.contains(row)) return row as HTMLElement
  let el: Element | null = target
  while (el && el.parentElement !== container) el = el.parentElement
  if (!el || !blockText(el as HTMLElement)) return null
  return /^(UL|OL|TABLE|HR)$/.test(el.tagName) ? null : (el as HTMLElement)
}

/** The block's own text: list items leave out nested lists, table cells are spaced, code blocks skip "Copy". */
export function blockText(el: HTMLElement): string {
  if (el.tagName === 'IMG') return el.getAttribute('alt') ?? ''
  const source = el.classList.contains('code-block') ? el.querySelector('pre') ?? el : el
  let text = ''
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) { text += (n as Text).data; return }
    if (!(n instanceof Element)) return
    if (n !== source && (n.tagName === 'UL' || n.tagName === 'OL') && source.tagName === 'LI') return
    if (n.tagName === 'BUTTON') return
    const spaced = /^(TD|TH|BR|P|LI|DIV)$/.test(n.tagName)
    if (spaced) text += ' '
    n.childNodes.forEach(walk)
    if (spaced) text += ' '
  }
  walk(source)
  return norm(text)
}

function shorten(text: string): string {
  if (text.length <= MAX_QUOTE) return text
  const cut = text.slice(0, MAX_QUOTE)
  const space = cut.lastIndexOf(' ')
  return space > MAX_QUOTE * 0.6 ? cut.slice(0, space) : cut
}

/** The heading a block sits under (its id), or ''. */
export function headingFor(root: HTMLElement, el: Element): string {
  const container = markdownRoot(root)
  let top: Element | null = el
  while (top && top.parentElement !== container) top = top.parentElement
  for (let n = top; n; n = n.previousElementSibling) {
    if (/^H[1-6]$/.test(n.tagName) && n.id) return n.id
  }
  return ''
}

export function anchorForBlock(root: HTMLElement, el: HTMLElement): Anchor | null {
  const block = headingFor(root, el)
  if (el.tagName === 'IMG') {
    const src = el.getAttribute('src') ?? ''
    return src ? { kind: 'image', src, quote: norm(el.getAttribute('alt') ?? ''), prefix: '', suffix: '', block } : null
  }
  const quote = shorten(blockText(el))
  return quote ? { kind: 'block', src: '', quote, prefix: '', suffix: '', block } : null
}

/** Find the block a block/image note points at, preferring the one under the same heading. */
export function findBlock(root: HTMLElement, a: Anchor, blocks = listBlocks(root)): HTMLElement | null {
  const matches = a.kind === 'image'
    ? blocks.filter((b) => b.tagName === 'IMG' && b.getAttribute('src') === a.src)
    : blocks.filter((b) => b.tagName !== 'IMG' && blockText(b).startsWith(a.quote))
  if (matches.length < 2) return matches[0] ?? null
  return matches.find((b) => headingFor(root, b) === a.block) ?? matches[0]
}

/** The noteable block holding a node (used to pin text notes in the margin). */
export function blockOf(root: HTMLElement, node: Node, blocks = listBlocks(root)): HTMLElement | null {
  let el: Node | null = node
  while (el && el !== root) {
    if (el instanceof HTMLElement && blocks.includes(el)) return el
    el = el.parentNode
  }
  return null
}

/** The element a thread points at in the rendered document, if it can be found. */
export function elementForThread(root: HTMLElement, t: Thread, blocks = listBlocks(root)): HTMLElement | null {
  const a = t.anchor
  if (!a) return null
  if (a.kind === 'image' || a.kind === 'block') return findBlock(root, a, blocks)
  const r = rangeForAnchor(root, a)
  return r ? blockOf(root, r.startContainer, blocks) : null
}
