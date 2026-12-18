import { diffLines } from 'diff'
import { useMemo } from 'react'

/** Line diff: old (removed, red) → new (added, green). */
export default function Diff({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => diffLines(before, after), [before, after])
  const changed = parts.some((p) => p.added || p.removed)
  if (!changed) return <p className="muted">No differences.</p>
  return (
    <pre className="diff">
      {parts.map((p, i) => {
        const cls = p.added ? 'diff-add' : p.removed ? 'diff-del' : 'diff-same'
        const sign = p.added ? '+ ' : p.removed ? '- ' : '  '
        const lines = p.value.replace(/\n$/, '').split('\n')
        // Collapse long unchanged stretches to their first and last 3 lines.
        const shown = !p.added && !p.removed && lines.length > 8
          ? [...lines.slice(0, 3), `… ${lines.length - 6} unchanged lines …`, ...lines.slice(-3)]
          : lines
        return shown.map((line, j) => (
          <div key={`${i}-${j}`} className={cls}>{sign}{line}</div>
        ))
      })}
    </pre>
  )
}
