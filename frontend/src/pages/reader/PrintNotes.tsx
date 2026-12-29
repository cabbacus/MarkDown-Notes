import { useEffect, useMemo, useRef, useState } from 'react'
import type { Thread } from '../../api/notes'
import { allHeadings } from '../../lib/headings'

const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })

/** Open notes as an appendix that only shows when printing "with notes": grouped by section, in
 *  document order, then notes before the first heading or on removed sections, then general notes. */
export function PrintNotes({ threads, content, label }: { threads: Thread[]; content: string; label: string }) {
  const groups = useMemo(() => {
    const headings = allHeadings(content)
    const order = new Map(headings.map((h, i) => [h.id, i]))
    const open = threads.filter((t) => t.status === 'open' && !t.deleted)
    const key = (t: Thread) => (!t.anchor ? '~general' : order.has(t.anchor.block) ? t.anchor.block : '~other')
    const byKey = new Map<string, Thread[]>()
    for (const t of [...open].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      byKey.set(key(t), [...(byKey.get(key(t)) ?? []), t])
    }
    const title = (k: string) => k === '~general' ? 'General notes' : k === '~other' ? 'Other passages'
      : headings.find((h) => h.id === k)?.text ?? k
    let n = 0 // notes are numbered through the whole appendix
    return [...byKey].sort(([a], [b]) => (order.get(a) ?? (a === '~other' ? 1e6 : 2e6)) - (order.get(b) ?? (b === '~other' ? 1e6 : 2e6)))
      .map(([k, ts]) => ({ key: k, title: title(k), threads: ts.map((t) => ({ t, n: ++n })) }))
  }, [threads, content])

  if (!groups.length) return null
  return (
    <section className="print-notes" aria-hidden="true">
      <h2>Open notes</h2>
      {groups.map((g) => (
        <div key={g.key} className="print-notes-group">
          <h3>{g.title}</h3>
          {g.threads.map(({ t, n }) => {
            const replies = t.replies.filter((r) => !r.deleted)
            return (
              <div key={t.id} className="print-note">
                <div className="print-note-head">
                  <strong>{n}.</strong> {t.author.name}{t.author.kind === 'client' && ' (client)'} · {when(t.created_at)}
                  {t.version !== label && ` · on ${t.version}`}
                  {t.visibility === 'internal' && ' · team only'}
                </div>
                {t.anchor?.kind === 'image' ? (
                  <div className="print-note-quote print-note-image">
                    {t.anchor.src && <img src={t.anchor.src} alt="" />}<span>{t.anchor.quote || 'Image'}</span>
                  </div>
                ) : t.anchor?.quote ? (
                  <div className="print-note-quote">{t.anchor.kind === 'block' ? t.anchor.quote : `“${t.anchor.quote}”`}</div>
                ) : null}
                <p>{t.body}</p>
                {replies.map((r) => (
                  <p key={r.id} className="print-note-reply"><strong>{r.author.name}</strong> · {when(r.created_at)}: {r.body}</p>
                ))}
              </div>
            )
          })}
        </div>
      ))}
    </section>
  )
}

/** "Save as PDF", with a choice to include the open notes when there are any. */
export function PdfButton({ notes, onPrint }: { notes: number; onPrint: (withNotes: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  if (!notes) return <button className="btn btn-small" onClick={() => onPrint(false)}>Save as PDF</button>
  const pick = (withNotes: boolean) => { setOpen(false); onPrint(withNotes) }
  return (
    <div className="pdf-menu" ref={ref} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}>
      <button className={`btn btn-small ${open ? 'active' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Save as PDF <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="pdf-menu-list" role="menu">
          <button role="menuitem" autoFocus onClick={() => pick(false)}>Document only</button>
          <button role="menuitem" onClick={() => pick(true)}>With open notes ({notes})</button>
        </div>
      )}
    </div>
  )
}
