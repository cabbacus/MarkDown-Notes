/** Find search words in the rendered document, as DOM ranges for the CSS Highlight API. */

const MAX_WORDS = 8
const MAX_HITS = 500

/** The words a search matches: same rule as the server (2+ characters, at most 8). */
export function searchWords(query: string): string[] {
  return query.trim().split(/\s+/).filter((w) => w.length >= 2).slice(0, MAX_WORDS)
}

/** Every case-insensitive occurrence of any word, in document order. Text inside buttons (copy, section
 *  link) and the notes overlay is skipped. Matches split across formatting ("fa**st**") aren't found. */
export function findAll(root: HTMLElement, words: string[]): Range[] {
  const needles = [...new Set(words.map((w) => w.toLowerCase()))].filter(Boolean)
  if (!needles.length) return []
  const out: { start: number; range: Range }[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('button, .block-notes') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  let base = 0
  for (let n = walker.nextNode(); n && out.length < MAX_HITS; n = walker.nextNode()) {
    const text = (n as Text).data
    const low = text.toLowerCase()
    // Only exact-length lowercasing keeps offsets right (true for almost every script).
    if (low.length === text.length) {
      const taken: [number, number][] = []
      for (const w of needles) {
        for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) {
          if (taken.some(([a, b]) => i < b && i + w.length > a)) continue // overlapping words: keep the first
          taken.push([i, i + w.length])
          const r = document.createRange()
          r.setStart(n, i)
          r.setEnd(n, i + w.length)
          out.push({ start: base + i, range: r })
        }
      }
    }
    base += text.length
  }
  return out.sort((a, b) => a.start - b.start).slice(0, MAX_HITS).map((x) => x.range)
}
