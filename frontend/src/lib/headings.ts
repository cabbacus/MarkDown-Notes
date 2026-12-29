export type Heading = { depth: number; text: string; id: string }

/** Every heading (levels 1–6) with the id rehype-slug gives it in the rendered document. Repeats are
 *  numbered across all levels (intro, intro-1), the way the renderer counts them. */
export function allHeadings(md: string): Heading[] {
  const seen = new Map<string, number>()
  const out: Heading[] = []
  let fence = false
  for (const line of md.split('\n')) {
    if (/^\s{0,3}(```|~~~)/.test(line)) fence = !fence
    if (fence) continue
    const m = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    // Emphasis marks go; an underscore inside a word (API_keys) is text and stays.
    const text = m[2].replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`~]|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '').trim()
    let id = text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
    const n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    if (n) id = `${id}-${n}`
    out.push({ depth: m[1].length, text, id })
  }
  return out
}

/** Headings for a table of contents (levels 1–3), using the same ids rehype-slug gives them. */
export function headingsOf(md: string): Heading[] {
  return allHeadings(md).filter((h) => h.depth <= 3)
}

/** True when the Markdown opens with an H1 equal to the document title (shown separately above it). */
export function opensWithTitle(md: string, title: string): boolean {
  const m = /^\s*#\s+(.+?)\s*#*\s*$/m.exec(md)
  if (!m || md.slice(0, m.index).trim()) return false
  const norm = (s: string) => s.replace(/[*_`]/g, '').trim().toLowerCase()
  return norm(m[1]) === norm(title)
}
