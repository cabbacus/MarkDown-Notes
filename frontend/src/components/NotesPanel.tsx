import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { formErrors } from '../api/client'
import { useNoteMutations, useNotes, type Anchor, type NoteMessage, type NoteStatus, type Thread, type Visibility } from '../api/notes'
import { allHeadings } from '../lib/headings'
import { ago } from '../lib/time'
import { noteLink } from '../lib/url'
import { projectPath } from '../api/documents'
import ConfirmButton from './ConfirmButton'
import Icon from './Icon'

const GENERAL = '__general' // section filter value for notes not tied to a spot in the document
const NO_SECTION = '__top'    // tied to a spot above the first heading

// One shared empty list: a fresh [] on each render while loading would re-fire onThreads forever.
const NO_THREADS: Thread[] = []

const STATUS: Record<NoteStatus, string> = { open: 'Open', resolved: 'Resolved', wont_fix: "Won't fix", outdated: 'Outdated' }

type Ctx = { client: string; project: string; doc: string }

/** What a note points at: an image thumbnail, a block's opening words, or the selected text. */
export function AnchorPreview({ a }: { a: Anchor }) {
  if (a.kind === 'image') return (
    <span className="anchor-preview anchor-image">
      {a.src && <img src={a.src} alt="" loading="lazy" />}
      <span>{a.quote || 'Image'}</span>
    </span>
  )
  const short = a.quote.length > 140 ? `${a.quote.slice(0, 140)}…` : a.quote
  return (
    <span className={`anchor-preview ${a.kind === 'block' ? 'anchor-block' : ''}`}>
      {a.kind === 'block' ? short : `“${short}”`}
    </span>
  )
}

const pendingLabel = (a: Anchor) => a.kind === 'image' ? 'Note on this image' : a.kind === 'block' ? 'Note on this section' : 'Note on the selected text'

function Composer({ onSubmit, placeholder, busy, team, defaultVisibility, lockVisibility, autoFocus, onCancel, submitLabel = 'Add note' }: {
  onSubmit: (body: string, visibility: Visibility) => Promise<unknown>
  placeholder: string
  busy: boolean
  team: boolean
  defaultVisibility: Visibility
  lockVisibility?: boolean
  autoFocus?: boolean
  onCancel?: () => void
  submitLabel?: string
}) {
  const [body, setBody] = useState('')
  const [visibility, setVisibility] = useState<Visibility>(defaultVisibility)
  const [error, setError] = useState<string>()

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(undefined)
    try {
      await onSubmit(body, visibility)
      setBody('')
    } catch (err) {
      const f = formErrors(err)
      setError(f.general ?? Object.values(f.fields)[0])
    }
  }

  return (
    <form className="composer" onSubmit={submit}>
      <textarea rows={3} maxLength={5000} value={body} placeholder={placeholder} autoFocus={autoFocus}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit(e) }} />
      {error && <small className="field-error">{error}</small>}
      <div className="row">
        {team && !lockVisibility && (
          <select aria-label="Who can see this" value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
            <option value="internal">Team only</option>
            <option value="client">Team and client</option>
          </select>
        )}
        {team && lockVisibility && <span className="muted small">Team only</span>}
        <span className="spacer" />
        {onCancel && <button type="button" className="btn btn-small" onClick={onCancel}>Cancel</button>}
        <button className="btn btn-small btn-primary" disabled={busy || !body.trim()}>{submitLabel}</button>
      </div>
    </form>
  )
}

function Message({ m, ctx, team }: { m: NoteMessage; ctx: Ctx; team: boolean }) {
  const mut = useNoteMutations(ctx.client, ctx.project, ctx.doc)
  const [editing, setEditing] = useState(false)
  if (m.deleted) return <div className="note-msg deleted muted small">Note deleted</div>
  return (
    <div className="note-msg">
      <div className="note-meta">
        <strong>{m.author.is_me ? 'You' : m.author.name}</strong>
        {m.author.kind === 'client' && <span className="badge">client</span>}
        {team && m.visibility === 'internal' && <span className="badge badge-internal">team only</span>}
        <span className="muted small" title={new Date(m.created_at).toLocaleString()}>{ago(m.created_at)}{m.edited_at && ' · edited'}</span>
      </div>
      {editing ? (
        <EditBody m={m} ctx={ctx} onDone={() => setEditing(false)} />
      ) : (
        <p className="note-body">{m.body}</p>
      )}
      {!editing && (m.can_edit || m.can_delete) && (
        <div className="note-actions">
          {m.can_edit && <button className="btn-link small" onClick={() => setEditing(true)}>Edit</button>}
          {m.can_delete && <ConfirmButton className="btn-link small" confirmLabel="Delete?" onConfirm={() => mut.remove.mutate(m.id)}>Delete</ConfirmButton>}
        </div>
      )}
    </div>
  )
}

function EditBody({ m, ctx, onDone }: { m: NoteMessage; ctx: Ctx; onDone: () => void }) {
  const mut = useNoteMutations(ctx.client, ctx.project, ctx.doc)
  const [body, setBody] = useState(m.body)
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); mut.update.mutate({ id: m.id, body }, { onSuccess: onDone }) }}>
      <textarea rows={3} maxLength={5000} value={body} autoFocus onChange={(e) => setBody(e.target.value)} />
      <div className="row">
        <span className="spacer" />
        <button type="button" className="btn btn-small" onClick={onDone}>Cancel</button>
        <button className="btn btn-small btn-primary" disabled={!body.trim() || mut.update.isPending}>Save</button>
      </div>
    </form>
  )
}

/** Copies a link that opens this note in the reader; a plain link too (right-click, middle-click). */
function NoteLinkButton({ t, ctx }: { t: Thread; ctx: Ctx }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const url = noteLink(window.location.origin, ctx, t.id)
  const label = state === 'copied' ? 'Link copied' : state === 'failed' ? 'Could not copy: right-click to copy the link' : 'Copy link to this note'
  return (
    <a href={url} className={`icon-btn note-link ${state}`} aria-label={label} title={label}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return  // let the browser open it
        e.preventDefault()
        const done = (s: 'copied' | 'failed') => { setState(s); setTimeout(() => setState('idle'), 1600) }
        if (!navigator.clipboard) return done('failed')
        navigator.clipboard.writeText(url).then(() => done('copied'), () => done('failed'))
      }}>
      <Icon name={state === 'copied' ? 'check' : 'link'} size={15} />
      <span className="sr-only" aria-live="polite">{state === 'copied' ? 'Link copied' : ''}</span>
    </a>
  )
}

function ThreadCard({ t, ctx, team, version, latest, focused, onQuoteClick }: {
  t: Thread
  ctx: Ctx
  team: boolean
  version?: string
  latest?: string | null
  focused: boolean
  onQuoteClick?: (t: Thread) => void
}) {
  const mut = useNoteMutations(ctx.client, ctx.project, ctx.doc)
  const [replying, setReplying] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [focused])

  const setStatus = (status: NoteStatus) => mut.update.mutate({ id: t.id, status })
  const otherVersion = version && t.version !== version

  return (
    <div ref={ref} className={`thread status-${t.status} ${focused ? 'focused' : ''} ${t.unread ? 'unread' : ''}`} data-thread={t.id}>
      <div className="thread-head">
        <span className={`badge status-badge ${t.status}`} title={t.status === 'outdated' ? 'The quoted text changed in this version' : undefined}>
          {STATUS[t.status]}{t.resolved_in && ` in ${t.resolved_in}`}{t.outdated_in && ` in ${t.outdated_in}`}
        </span>
        {otherVersion && <span className="muted small">on {t.version}</span>}
        {t.unread && <span className="unread-dot" title="New" />}
        <span className="spacer" />
        {!t.deleted && <NoteLinkButton t={t} ctx={ctx} />}
        {t.can_change_status && (
          t.status === 'open' ? (
            <span className="row">
              <button className="btn btn-small" onClick={() => setStatus('resolved')} title={latest ? `Resolved in ${latest}` : undefined}>Resolve</button>
              <button className="btn btn-small" onClick={() => setStatus('wont_fix')}>Won't fix</button>
            </span>
          ) : (
            <button className="btn btn-small" onClick={() => setStatus('open')}>Reopen</button>
          )
        )}
      </div>
      {t.anchor && (
        <button type="button" className="note-quote" onClick={() => onQuoteClick?.(t)} title="Show in the document">
          <AnchorPreview a={t.anchor} />
        </button>
      )}
      <Message m={t} ctx={ctx} team={team} />
      {t.replies.length > 0 && (
        <div className="replies">{t.replies.map((r) => <Message key={r.id} m={r} ctx={ctx} team={team} />)}</div>
      )}
      {!t.deleted && (replying ? (
        <Composer
          team={team}
          busy={mut.reply.isPending}
          placeholder={team && t.visibility === 'client' ? 'Reply (the client sees this unless you pick Team only)' : 'Reply'}
          defaultVisibility={t.visibility === 'internal' ? 'internal' : 'client'}
          lockVisibility={t.visibility === 'internal'}
          autoFocus
          submitLabel="Reply"
          onCancel={() => setReplying(false)}
          onSubmit={(body, visibility) => mut.reply.mutateAsync({ id: t.id, body, visibility }).then(() => setReplying(false))}
        />
      ) : (
        <button className="btn-link small" onClick={() => setReplying(true)}>Reply</button>
      ))}
    </div>
  )
}

export default function NotesPanel({ client, project, doc, version, latest, team, pendingAnchor, onClearAnchor, focusId, onQuoteClick, onClose, onThreads, content }: {
  client: string
  project: string
  doc: string
  version?: string // version being read; new notes attach to it
  latest?: string | null
  team: boolean
  pendingAnchor?: Anchor | null
  onClearAnchor?: () => void
  focusId?: number | null
  onQuoteClick?: (t: Thread) => void
  onClose?: () => void
  onThreads?: (threads: Thread[]) => void
  content?: string // the Markdown shown next to the panel: names the sections in the section filter
}) {
  const ctx = { client, project, doc }
  const { data: threads = NO_THREADS, isLoading } = useNotes(client, project, doc)
  const mut = useNoteMutations(client, project, doc)
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const [section, setSection] = useState('') // '' = every section
  const touch = useMemo(() => window.matchMedia('(hover: none)').matches, [])
  const marked = useRef(new Set<number>())

  useEffect(() => { onThreads?.(threads) }, [threads, onThreads])

  // Team: opening the panel marks its threads as read.
  useEffect(() => {
    if (!team) return
    const ids = threads.filter((t) => t.unread && !marked.current.has(t.id)).map((t) => t.id)
    if (!ids.length) return
    ids.forEach((id) => marked.current.add(id))
    const timer = setTimeout(() => mut.markRead.mutate(ids), 1500)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads, team])

  const byStatus = useMemo(
    () => (filter === 'open' ? threads.filter((t) => t.status === 'open' || t.id === focusId) : threads),
    [threads, filter, focusId],
  )
  const sectionOf = (t: Thread) => (!t.anchor ? GENERAL : t.anchor.block || NO_SECTION)

  // Sections that have notes (under the status filter), in document order, then removed ones.
  const sections = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of byStatus) counts.set(sectionOf(t), (counts.get(sectionOf(t)) ?? 0) + 1)
    const headings = content ? allHeadings(content) : []
    const named = headings.filter((h) => counts.has(h.id)).map((h) => ({ id: h.id, label: h.text, count: counts.get(h.id)! }))
    const known = new Set(headings.map((h) => h.id))
    const rest = [...counts].filter(([id]) => !known.has(id) && id !== GENERAL && id !== NO_SECTION)
      .map(([id, count]) => ({ id, label: `${id.replace(/-/g, ' ')} (removed)`, count }))
    const top = counts.get(NO_SECTION) ? [{ id: NO_SECTION, label: 'Before the first heading', count: counts.get(NO_SECTION)! }] : []
    const general = counts.get(GENERAL) ? [{ id: GENERAL, label: 'General notes', count: counts.get(GENERAL)! }] : []
    return [...top, ...named, ...rest, ...general]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byStatus, content])
  // A focused note (from a pin or a link) always shows, so drop a section filter that would hide it.
  const focused = focusId ? threads.find((t) => t.id === focusId) : undefined
  const activeSection = section && sections.some((x) => x.id === section) && !(focused && sectionOf(focused) !== section) ? section : ''

  const shown = useMemo(() => {
    const list = activeSection ? byStatus.filter((t) => sectionOf(t) === activeSection) : byStatus
    return [...list].sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byStatus, activeSection])
  const openCount = threads.filter((t) => t.status === 'open').length

  return (
    <aside className="notes-panel" aria-label="Notes">
      <div className="notes-head">
        <h2>Notes</h2>
        <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value as 'open' | 'all')}>
          <option value="open">Open ({openCount})</option>
          <option value="all">All ({threads.length})</option>
        </select>
        <span className="spacer" />
        {team && threads.length > 0 && (
          <a className="btn btn-small btn-ghost" download title="Download every note on this document as a spreadsheet (CSV)"
            href={`/api/reader/${projectPath(client, project)}/documents/${encodeURIComponent(doc)}/notes/export`}>
            <Icon name="download" size={14} /><span className="hide-sm">CSV</span>
          </a>
        )}
        {onClose && <button className="btn btn-small" onClick={onClose} aria-label="Close notes">✕</button>}
      </div>
      {sections.length > 1 && (
        <div className="notes-section-filter">
          <select aria-label="Show notes on" value={activeSection} onChange={(e) => setSection(e.target.value)}>
            <option value="">All sections ({byStatus.length})</option>
            {sections.map((x) => <option key={x.id} value={x.id}>{x.label} ({x.count})</option>)}
          </select>
          {activeSection && <button className="btn-link small" onClick={() => setSection('')}>Show all</button>}
        </div>
      )}

      {pendingAnchor && (
        <div className="pending-quote">
          <span><small className="muted">{pendingLabel(pendingAnchor)}</small><AnchorPreview a={pendingAnchor} /></span>
          <button className="btn-link small" onClick={onClearAnchor}>Remove</button>
        </div>
      )}
      <Composer
        key={pendingAnchor ? `${pendingAnchor.kind}:${pendingAnchor.src}:${pendingAnchor.quote}` : 'general'}
        team={team}
        busy={mut.create.isPending}
        autoFocus={!!pendingAnchor}
        defaultVisibility={team ? 'internal' : 'client'}
        placeholder={pendingAnchor ? pendingLabel(pendingAnchor) : version ? `Note on ${version} (${touch ? 'tap a section or image, then its note button' : 'hover a section or image and click the note button, or select text'})` : 'Add a note'}
        onSubmit={(body, visibility) => mut.create.mutateAsync({
          body, visibility, version,
          ...(pendingAnchor ? { anchor_quote: pendingAnchor.quote, anchor_prefix: pendingAnchor.prefix,
            anchor_suffix: pendingAnchor.suffix, anchor_block: pendingAnchor.block,
            anchor_kind: pendingAnchor.kind ?? 'text', anchor_src: pendingAnchor.src ?? '' } : {}),
        }).then(() => onClearAnchor?.())}
      />

      {isLoading ? <p className="muted">Loading…</p> : shown.length === 0 ? (
        <p className="muted small">{threads.length ? (activeSection ? 'No notes on this section.' : 'No open notes.') : 'No notes yet.'}</p>
      ) : (
        <div className="threads">
          {shown.map((t) => (
            <ThreadCard key={t.id} t={t} ctx={ctx} team={team} version={version} latest={latest}
              focused={t.id === focusId} onQuoteClick={onQuoteClick} />
          ))}
        </div>
      )}
    </aside>
  )
}
