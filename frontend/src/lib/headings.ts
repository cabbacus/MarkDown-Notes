/** Headings for a table of contents, using the same ids rehype-slug gives them. */
export function headingsOf(md: string): { depth: number; text: string; id: string }[] {
  const seen = new Map<string, number>()
  const out: { depth: number; text: string; id: string }[] = []
  let fence = false
  for (const line of md.split('\n')) {
    if (/^\s{0,3}(```|~~~)/.test(line)) fence = !fence
    if (fence) continue
    const m = /^\s{0,3}(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const text = m[2].replace(/[*_`~]|\[([^\]]*)\]\([^)]*\)/g, '$1').trim()
    let id = text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-')
    const n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    if (n) id = `${id}-${n}`
    out.push({ depth: m[1].length, text, id })
  }
  return out
}
