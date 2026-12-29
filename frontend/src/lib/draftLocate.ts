import type { Anchor } from '../api/notes'

/** Where a note points in the Markdown being edited: a character range, and whether it is the exact
 *  passage or only the section heading it sat under (the text was changed since). */
export type DraftSpot = { from: number; to: number; exact: boolean }

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Between two rendered words the Markdown may hold spaces, line breaks, emphasis marks, list or quote
// markers, table pipes, or the "](url)" end of a link.
const GAP = String.raw`(?:[\s*_~\x60>#|\-]|\]\([^)]*\)|\[|!\[)+`
// Inside a rendered word ("faster:" from "**faster**:"), only inline marks can sit between its parts.
const MARKS = String.raw`(?:[*_~\x60]|\]\([^)]*\)|\[)*`

/** One rendered word as a pattern: letters/digits runs and punctuation, with optional inline marks between. */
function wordPattern(word: string): string {
  return (word.match(/[\p{L}\p{N}]+|[^\p{L}\p{N}]/gu) ?? []).map(escape).join(MARKS)
}

/** Heading line offsets by the id the reader gives them (same rule as the reader's heading ids). */
export function headingOffsets(md: string): Map<string, DraftSpot> {
  const out = new Map<string, DraftSpot>()
  const seen = new Map<string, number>()
  let fence = false
  let at = 0
  for (const line of md.split('\n')) {
    const start = at
    at += line.length + 1
    if (/^\s{0,3}(```|~~~)/.test(line)) { fence = !fence; continue }
    if (fence) continue
    const m = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const text = m[1].replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').trim()
    let id = text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
    const n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    if (n) id = `${id}-${n}`
    out.set(id, { from: start, to: start + line.length, exact: false })
  }
  return out
}

function findWords(md: string, quote: string): DraftSpot | null {
  const words = quote.split(/\s+/).filter(Boolean)
  if (!words.length) return null
  // Longest run of the quote's opening words that still appears; at least two words (or one long one).
  for (let n = Math.min(words.length, 12); n >= 1; n--) {
    if (n === 1 && words[0].length < 6 && words.length > 1) break
    const rx = new RegExp(words.slice(0, n).map(wordPattern).join(GAP), 'u')
    const m = rx.exec(md)
    if (m) return { from: m.index, to: m.index + m[0].length, exact: true }
  }
  return null
}

export function locateInDraft(md: string, a: Anchor): DraftSpot | null {
  if (a.kind === 'image' && a.src) {
    const i = md.indexOf(`](${a.src}`)
    if (i >= 0) {
      const start = md.lastIndexOf('![', i)
      const end = md.indexOf(')', i + 2)
      return { from: start >= 0 ? start : i, to: end >= 0 ? end + 1 : i + a.src.length + 2, exact: true }
    }
  } else if (a.quote) {
    const exact = md.indexOf(a.quote)
    if (exact >= 0) return { from: exact, to: exact + a.quote.length, exact: true }
    const found = findWords(md, a.quote)
    if (found) return found
  }
  return a.block ? headingOffsets(md).get(a.block) ?? null : null
}
