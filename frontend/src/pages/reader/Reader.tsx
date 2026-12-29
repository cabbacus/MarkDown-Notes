import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, NavLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useMe } from '../../api/auth'
import { ApiError } from '../../api/client'
import { leaveShares, useMyShares } from '../../api/shares'
import { useNotes, type Anchor, type Thread } from '../../api/notes'
import NotesPanel from '../../components/NotesPanel'
import BlockNotes from './BlockNotes'
import { PdfButton, PrintNotes } from './PrintNotes'
import { anchorFromSelection, paintHighlights, rangeForAnchor } from '../../lib/anchors'
import { elementForThread } from '../../lib/blocks'
import { findAll, searchWords } from '../../lib/findText'
import AuthCard from '../../layouts/AuthCard'
import { resolvePath, useReaderDoc, useReaderTree, useSearch, type ReaderTree, type TreeDoc } from '../../api/documents'
import Diff from '../../components/Diff'
import SearchResults from '../../components/SearchResults'
import { useDebounced } from '../../lib/search'
import Markdown from '../../components/Markdown'
import { headingsOf, opensWithTitle } from '../../lib/headings'
import NotFound from '../NotFound'
import Icon from '../../components/Icon'

const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })

/** On a 404, look up whether the address was renamed and follow it. */
function useRedirectOn404(failed: boolean) {
  const { pathname } = useLocation()
  const [result, setResult] = useState<{ from: string; to: string | null }>()
  useEffect(() => {
    if (!failed) return
    let alive = true
    resolvePath(pathname)
      .then((r) => alive && setResult({ from: pathname, to: `/${r.path}` }))
      .catch(() => alive && setResult({ from: pathname, to: null }))
    return () => {
      alive = false
    }
  }, [failed, pathname])
  if (!failed) return 'idle'
  if (result?.from !== pathname) return 'checking'
  return result.to ?? 'none'
}

function DocLink({ doc, base, active, activeVersion, canEdit, onNavigate }: {
  doc: TreeDoc
  base: string
  active: boolean
  activeVersion?: string
  canEdit: boolean
  onNavigate: () => void
}) {
  const [showVersions, setShowVersions] = useState(active && !!activeVersion)
  if (!doc.latest_version) {
    if (!canEdit) return null
    return (
      <li className="tree-doc draft">
        <Link to={`/app${base}/${doc.slug}/edit`} onClick={onNavigate}>
          <Icon name="write" size={15} /><span className="tree-title">{doc.title}</span><span className="badge">draft</span>
        </Link>
      </li>
    )
  }
  const hasHistory = doc.versions.length > 1
  const expanded = hasHistory && (showVersions || (active && !!activeVersion))
  return (
    <li className={`tree-doc ${active ? 'open' : ''}`}>
      <div className="tree-row">
        <NavLink end to={`${base}/${doc.slug}`} className={active && !activeVersion ? 'active' : active ? 'active-doc' : ''}
          onClick={onNavigate} title={doc.title}>
          <Icon name="file" size={15} />
          <span className="tree-title">{doc.title}</span>
          {doc.open_notes > 0 && <span className="count" title={`${doc.open_notes} open notes`}>{doc.open_notes}</span>}
        </NavLink>
        {hasHistory && (
          <button type="button" className={`tree-expand ${expanded ? 'expanded' : ''}`} aria-expanded={expanded}
            aria-label={`${expanded ? 'Hide' : 'Show'} versions of ${doc.title}`} title={`${doc.versions.length} versions`}
            onClick={() => setShowVersions(!expanded)}>
            <span className="tree-ver">{doc.latest_version}</span>
            <Icon name="chevron" size={14} />
          </button>
        )}
      </div>
      {expanded && (
        <ul className="tree-versions">
          {doc.versions.map((v, i) => (
            <li key={v.label}>
              <Link to={i === 0 ? `${base}/${doc.slug}` : `${base}/${doc.slug}/${v.label}`} onClick={onNavigate}
                className={active && (activeVersion ?? doc.latest_version) === v.label ? 'active' : ''}>
                <span>{v.label}{i === 0 && <span className="muted"> · latest</span>}</span>
                <span className="muted">{date(v.created_at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

const SECTIONS_KEY = 'inkwell.reader.closedSections'
function readClosed(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SECTIONS_KEY) || '[]')
  } catch {
    return []
  }
}

function Sidebar({ tree, docSlug, version, open, onNavigate, onCollapse }: {
  tree: ReaderTree
  docSlug?: string
  version?: string
  open: boolean
  onNavigate: () => void
  onCollapse: () => void
}) {
  const base = `/${tree.client.slug}/${tree.project.slug}`
  const list = (docs: TreeDoc[]) => docs.map((d) => (
    <DocLink key={d.slug} doc={d} base={base} active={d.slug === docSlug} activeVersion={d.slug === docSlug ? version : undefined}
      canEdit={tree.can_edit} onNavigate={onNavigate} />
  ))
  const shown = (docs: TreeDoc[]) => docs.filter((d) => d.latest_version || tree.can_edit)
  const [q, setQ] = useState('')
  const query = useDebounced(q)
  const searching = q.trim().length >= 2
  const results = useSearch(searching ? query : '', tree.client.slug, tree.project.slug)
  const [closed, setClosed] = useState<string[]>(readClosed)
  const searchRef = useRef<HTMLInputElement>(null)
  const total = shown([...tree.sections.flatMap((x) => x.documents), ...tree.documents]).length

  // "/" focuses the project search, like most docs sites.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement
      if (e.key !== '/' || e.metaKey || e.ctrlKey || t.closest('input, textarea, [contenteditable="true"]')) return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function toggle(key: string) {
    const next = closed.includes(key) ? closed.filter((k) => k !== key) : [...closed, key]
    setClosed(next)
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify(next))
    } catch {
      /* storage unavailable */
    }
  }

  function section(key: string, name: string | null, docs: TreeDoc[]) {
    const visible = shown(docs)
    if (!visible.length) return null
    const holdsCurrent = docs.some((d) => d.slug === docSlug)
    const isOpen = !name || holdsCurrent || !closed.includes(key)
    return (
      <div key={key} className="tree-section">
        {name && (
          <button type="button" className={`tree-section-name ${isOpen ? 'open' : ''}`} aria-expanded={isOpen}
            onClick={() => toggle(key)}>
            <Icon name="chevron" size={13} />
            <span>{name}</span>
            <span className="tree-count">{visible.length}</span>
          </button>
        )}
        {isOpen && <ul>{list(docs)}</ul>}
      </div>
    )
  }

  return (
    <nav className={`reader-side ${open ? 'open' : ''}`} aria-label="Documents">
      <div className="side-project">
        <span className="client-mark" aria-hidden="true">{tree.client.name.slice(0, 1).toUpperCase()}</span>
        <span className="side-project-text">
          <span className="muted small">{tree.client.name}</span>
          <Link className="plain" to={base} onClick={onNavigate}><strong>{tree.project.name}</strong></Link>
          <span className="muted side-meta">{total} document{total === 1 ? '' : 's'}</span>
        </span>
        <button type="button" className="icon-btn side-collapse" onClick={onCollapse} aria-label="Hide sidebar" title="Hide sidebar">
          <Icon name="panel" size={17} />
        </button>
      </div>
      <div className="side-search-wrap">
        <Icon name="search" size={15} />
        <input ref={searchRef} type="search" className="side-search" placeholder="Search this project" value={q}
          aria-label="Search this project" onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { setQ(''); e.currentTarget.blur() } }} />
        {!q && <kbd title="Press / to search">/</kbd>}
      </div>
      {searching ? (
        <SearchResults results={results.data?.results} loading={results.isFetching} canEdit={tree.can_edit}
          query={q} onNavigate={() => { setQ(''); onNavigate() }} />
      ) : (
        <div className="tree">
          {tree.sections.map((x) => section(`${base}#${x.id}`, x.name, x.documents))}
          {section(`${base}#other`, tree.sections.some((x) => shown(x.documents).length) ? 'Other' : null, tree.documents)}
        </div>
      )}
    </nav>
  )
}

function Toc({ content }: { content: string }) {
  const items = useMemo(() => headingsOf(content).filter((h) => h.depth > 1), [content])
  const [current, setCurrent] = useState<string>()

  // Highlight the section being read: the last heading above the top fifth of the screen.
  useEffect(() => {
    if (items.length < 2) return
    let frame = 0
    function update() {
      frame = 0
      const line = window.innerHeight * 0.2
      let id = items[0].id
      for (const h of items) {
        const el = document.getElementById(h.id)
        if (el && el.getBoundingClientRect().top <= line) id = h.id
      }
      setCurrent(id)
    }
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [items])

  if (items.length < 2) return null
  return (
    <aside className="reader-toc" aria-label="On this page">
      <div className="toc-title">On this page</div>
      <ul>
        {items.map((h, i) => (
          <li key={i} className={`depth-${h.depth}`}>
            <a href={`#${h.id}`} className={current === h.id ? 'current' : ''} aria-current={current === h.id ? 'location' : undefined}>
              {h.text}
            </a>
          </li>
        ))}
      </ul>
    </aside>
  )
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button className="btn btn-small" onClick={() => navigator.clipboard.writeText(text).then(() => {
      setDone(true)
      setTimeout(() => setDone(false), 1500)
    })}>
      {done ? 'Copied' : label}
    </button>
  )
}

function DocumentView({ client, project, docSlug, version, versions }: {
  client: string
  project: string
  docSlug: string
  version?: string
  versions: string[] // newest first, only those this reader may see
}) {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { data, isLoading, error } = useReaderDoc(client, project, docSlug, version)
  const is404 = error instanceof ApiError && error.status === 404
  const redirect = useRedirectOn404(is404)
  const noteParam = Number(params.get('note')) || null
  const [notesOpen, setNotesOpen] = useState(!!noteParam)
  const [focusId, setFocusId] = useState<number | null>(noteParam)
  const [pending, setPending] = useState<Anchor | null>(null)
  const [selection, setSelection] = useState<(Anchor & { pos: { top?: number; left?: number } }) | null>(null)
  const [threads, setThreads] = useState<Thread[]>([])
  const bodyRef = useRef<HTMLDivElement>(null)
  const ranges = useRef(new Map<number, Range>())

  useEffect(() => {
    if (data) document.title = `${data.title} ${data.label} · Inkwell`
  }, [data])

  // Highlight noted passages of this version (CSS Highlight API: React's DOM is untouched).
  useEffect(() => {
    const root = bodyRef.current
    ranges.current.clear()
    if (root && data) {
      for (const t of threads) {
        if (!t.anchor || (t.anchor.kind ?? 'text') !== 'text' || t.version !== data.label || t.status !== 'open' || t.deleted) continue
        const r = rangeForAnchor(root, t.anchor)
        if (r) ranges.current.set(t.id, r)
      }
    }
    paintHighlights('inkwell-note', [...ranges.current].filter(([id]) => id !== focusId).map(([, r]) => r))
    const f = focusId ? ranges.current.get(focusId) : undefined
    paintHighlights('inkwell-note-focus', f ? [f] : [])
  }, [threads, data, focusId])

  // Opened from search (?q=…): highlight the words, start at the first match.
  const query = params.get('q') ?? ''
  const [hits, setHits] = useState<Range[]>([])
  const [hit, setHit] = useState(0)
  const stepped = useRef(false) // scroll on next/previous, not when the matches are first found
  useEffect(() => {
    const root = bodyRef.current
    const found = root && data && query ? findAll(root, searchWords(query)) : []
    setHits(found)
    setHit(0)
    stepped.current = false
    if (found[0] && !window.location.hash) {
      const r = found[0].getBoundingClientRect()
      window.scrollBy({ top: r.top - window.innerHeight / 3 })
    }
  }, [data, query])
  useEffect(() => {
    paintHighlights('inkwell-search', hits.filter((_, i) => i !== hit))
    paintHighlights('inkwell-search-current', hits[hit] ? [hits[hit]] : [])
  }, [hits, hit])
  useEffect(() => () => {
    paintHighlights('inkwell-search', [])
    paintHighlights('inkwell-search-current', [])
  }, [])
  useEffect(() => {
    if (!stepped.current || !hits[hit]) return
    const r = hits[hit].getBoundingClientRect()
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollBy({ top: r.top - window.innerHeight / 3, behavior: smooth ? 'smooth' : 'auto' })
  }, [hits, hit])
  function stepHit(by: number) {
    if (!hits.length) return
    stepped.current = true
    setHit((h) => (h + by + hits.length) % hits.length)
  }
  function clearSearch() {
    params.delete('q')
    setParams(params, { replace: true })
  }

  // A link to a section (…/doc#heading-id): scroll to it once the document has rendered.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (!data || !id) return
    const el = bodyRef.current?.querySelector(`[id="${CSS.escape(id)}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'start' })
    el.classList.add('section-target')
    const t = setTimeout(() => el.classList.remove('section-target'), 2400)
    return () => clearTimeout(t)
  }, [data])

  useEffect(() => () => {
    paintHighlights('inkwell-note', [])
    paintHighlights('inkwell-note-focus', [])
  }, [])

  const onThreads = useCallback((t: Thread[]) => setThreads(t), [])

  if (isLoading || redirect === 'checking') return <p className="muted">Loading…</p>
  if (redirect.startsWith('/')) return <Navigate to={redirect} replace />
  if (!data) return (
    <div className="reader-empty">
      <h1>Not available</h1>
      <p className="muted">This document or version doesn't exist, or hasn't been published yet.</p>
    </div>
  )

  const base = `/${client}/${project}/${docSlug}`
  const team = data.viewer.kind === 'team'
  const canNote = data.viewer.kind !== 'public' // public visitors read only
  const openHere = threads.filter((t) => t.status === 'open' && !t.deleted).length

  function onMouseUp() {
    if (!canNote) return
    setTimeout(() => {
      const found = bodyRef.current ? anchorFromSelection(bodyRef.current) : null
      if (!found) return setSelection(null)
      const { rect, ...anchor } = found
      setSelection({ ...anchor, pos: floatPosition(rect, bodyRef.current) })
    }, 0)
  }

  function onBodyClick(e: React.MouseEvent) {
    if (window.getSelection()?.isCollapsed === false) return
    for (const [id, r] of ranges.current) {
      for (const rect of r.getClientRects()) {
        if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
          setFocusId(id)
          setNotesOpen(true)
          return
        }
      }
    }
  }

  function showInDocument(t: Thread) {
    setFocusId(t.id)
    const target = ranges.current.get(t.id) ?? (bodyRef.current && elementForThread(bodyRef.current, t))
    if (target) {
      const rect = target.getBoundingClientRect()
      window.scrollBy({ top: rect.top - window.innerHeight / 3, behavior: 'smooth' })
    }
  }

  function noteOnBlock(a: Anchor) {
    setSelection(null)
    setFocusId(null)
    setPending(a)
    setNotesOpen(true)
  }

  function openThread(id: number) {
    setFocusId(id)
    setNotesOpen(true)
  }

  function closeNotes() {
    setNotesOpen(false)
    setFocusId(null)
    setPending(null)
    if (params.has('note')) {
      params.delete('note')
      setParams(params, { replace: true })
    }
  }

  return (
    <div className={`reader-doc ${notesOpen ? 'with-notes' : ''}`}>
      <article>
        {!data.is_latest && (
          <div className="alert alert-info">
            You're reading an older version ({data.label}).{' '}
            <Link to={base}>Read the latest, {data.document.latest_version}</Link>
            {' · '}<Link to={`${base}/diff/${data.label}...${data.document.latest_version}`}>Compare with it</Link>
          </div>
        )}
        <div className="doc-meta">
          {data.document.section && <span className="muted small">{data.document.section}</span>}
          <h1>{data.title}</h1>
          <div className="row small muted">
            <span className="badge badge-pending">{data.label}</span>
            <span>Published {date(data.created_at)}{data.published_by && ` by ${data.published_by}`}</span>
            {data.restored_from && <span>· restored from {data.restored_from}</span>}
          </div>
          {data.change_note && <p className="change-note">{data.change_note}</p>}
          <div className="row doc-actions">
            {canNote && (
              <button className={`btn btn-small ${notesOpen ? 'active' : ''}`} onClick={() => (notesOpen ? closeNotes() : setNotesOpen(true))}
                title="Notes. Press N to add a note on a section with the keyboard.">
                Notes{openHere > 0 && <span className="count">{openHere}</span>}
              </button>
            )}
            {versions.length > 1 && (
              <Link className="btn btn-small" to={`${base}/diff/${versions[Math.min(versions.indexOf(data.label) + 1, versions.length - 1)]}...${data.label}`}>
                Compare
              </Link>
            )}
            <CopyButton text={window.location.origin + window.location.pathname} label="Copy link" />
            <CopyButton text={data.content} label="Copy Markdown" />
            <PdfButton notes={canNote ? openHere : 0} onPrint={(withNotes) => printAsPdf(`${data.title} ${data.label}`, withNotes)} />
            {data.can_edit && <button className="btn btn-small" onClick={() => navigate(`/app${base}/edit`)}>Edit</button>}
          </div>
        </div>
        <div ref={bodyRef} onMouseUp={onMouseUp} onClick={onBodyClick}>
          <div className={opensWithTitle(data.content, data.title) ? 'skip-title' : undefined}><Markdown sectionLinks>{data.content}</Markdown></div>
        </div>
        {canNote && <PrintNotes threads={threads} content={data.content} label={data.label} />}
        {canNote && (
          <BlockNotes bodyRef={bodyRef} threads={threads} label={data.label} content={data.content}
            focusId={focusId} onAdd={noteOnBlock} onOpen={openThread} />
        )}
        {query && (
          <div className="search-hits" role="search" aria-label="Matches in this document"
            onKeyDown={(e) => { if (e.key === 'Escape') clearSearch() }}>
            <span aria-live="polite">
              {hits.length ? <>{hit + 1} of {hits.length} for <strong>“{query}”</strong></> : <>No matches for <strong>“{query}”</strong> in this version</>}
            </span>
            {hits.length > 1 && (
              <>
                <button type="button" className="icon-btn" onClick={() => stepHit(-1)} aria-label="Previous match"><Icon name="back" size={15} /></button>
                <button type="button" className="icon-btn" onClick={() => stepHit(1)} aria-label="Next match"><Icon name="chevron" size={15} /></button>
              </>
            )}
            <button type="button" className="icon-btn" onClick={clearSearch} aria-label="Clear search highlights"><Icon name="x" size={15} /></button>
          </div>
        )}
        {selection && (
          <button
            className="btn btn-small btn-primary add-note-float"
            style={selection.pos}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const { pos: _pos, ...anchor } = selection
              setPending(anchor)
              setNotesOpen(true)
              setSelection(null)
              window.getSelection()?.removeAllRanges()
            }}
          >
            + Add note
          </button>
        )}
      </article>
      {!canNote ? (
        <Toc content={data.content} />
      ) : notesOpen ? (
        <NotesPanel client={client} project={project} doc={docSlug} version={data.label} latest={data.document.latest_version}
          team={team} pendingAnchor={pending} onClearAnchor={() => setPending(null)} focusId={focusId} content={data.content}
          onQuoteClick={showInDocument} onClose={closeNotes} onThreads={onThreads} />
      ) : (
        <>
          <Toc content={data.content} />
          <NotesLoader client={client} project={project} doc={docSlug} onThreads={onThreads} />
        </>
      )}
    </div>
  )
}

function docVersions(tree: ReaderTree, slug: string): string[] {
  const d = [...tree.sections.flatMap((s) => s.documents), ...tree.documents].find((x) => x.slug === slug)
  return d?.versions.map((v) => v.label) ?? []
}

/** /:client/:project/:doc/diff/v1.0...v1.2 — line diff between two versions. */
function CompareView({ tree, docSlug, range }: { tree: ReaderTree; docSlug: string; range: string }) {
  const navigate = useNavigate()
  const versions = docVersions(tree, docSlug)
  const [from = '', to = ''] = range.split('...')
  const client = tree.client.slug
  const project = tree.project.slug
  const a = useReaderDoc(client, project, docSlug, from)
  const b = useReaderDoc(client, project, docSlug, to)
  const base = `/${client}/${project}/${docSlug}`
  const go = (f: string, t: string) => navigate(`${base}/diff/${f}...${t}`, { replace: true })

  if (versions.length < 2) return (
    <div className="reader-empty"><h1>Nothing to compare</h1><p className="muted">Only one version is available.</p></div>
  )
  return (
    <div className="compare">
      <div className="doc-meta">
        <span className="muted small"><Link to={base}>← Back to the document</Link></span>
        <h1>{a.data?.title ?? b.data?.title ?? 'Compare versions'}</h1>
        <div className="row">
          <select aria-label="Older version" value={from} onChange={(e) => go(e.target.value, to)}>
            {versions.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          <span className="muted">→</span>
          <select aria-label="Newer version" value={to} onChange={(e) => go(from, e.target.value)}>
            {versions.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          <button className="btn btn-small" onClick={() => go(to, from)}>Swap</button>
        </div>
        {b.data?.change_note && <p className="change-note">{to}: {b.data.change_note}</p>}
      </div>
      {a.isLoading || b.isLoading ? <p className="muted">Loading…</p> : a.data && b.data ? (
        <Diff before={a.data.content} after={b.data.content} />
      ) : (
        <p className="muted">One of these versions isn't available.</p>
      )}
    </div>
  )
}

/** The browser's print dialog ("Save as PDF"); the print stylesheet hides everything but the document.
 *  The tab title becomes the suggested file name while the dialog is open. */
function printAsPdf(name: string, withNotes = false) {
  const before = document.title
  document.title = withNotes ? `${name} with notes` : name
  document.body.classList.toggle('print-with-notes', withNotes)
  window.addEventListener('afterprint', () => {
    document.title = before
    document.body.classList.remove('print-with-notes')
  }, { once: true })
  window.print()
}

/** Place the "Add note" button just above the selection, relative to the article. */
function floatPosition(rect: DOMRect, body: HTMLElement | null) {
  const article = body?.closest('article')?.getBoundingClientRect()
  if (!article) return {}
  return {
    top: rect.top - article.top - 40,
    left: Math.max(0, Math.min(article.width - 100, rect.left - article.left + rect.width / 2 - 50)),
  }
}

/** Keeps highlights and the Notes count up to date while the panel is closed. */
function NotesLoader({ client, project, doc, onThreads }: { client: string; project: string; doc: string; onThreads: (t: Thread[]) => void }) {
  const { data } = useNotes(client, project, doc)
  useEffect(() => { if (data) onThreads(data) }, [data, onThreads])
  return null
}

function ProjectHome({ tree }: { tree: ReaderTree }) {
  const all = [...tree.sections.flatMap((s) => s.documents), ...tree.documents]
  const first = all.find((d) => d.latest_version)
  if (first) return <Navigate to={`/${tree.client.slug}/${tree.project.slug}/${first.slug}`} replace />
  return (
    <div className="reader-empty">
      <h1>{tree.project.name}</h1>
      <p className="muted">Nothing has been published here yet.</p>
      {tree.can_edit && <Link to={`/app/${tree.client.slug}/${tree.project.slug}`}>Open the project</Link>}
    </div>
  )
}

function ClientHome({ clientSlug }: { clientSlug: string }) {
  const { data: me, isLoading: meLoading } = useMe()
  const { data: shares, isLoading } = useMyShares()
  if (meLoading || isLoading) return <div className="center-page muted">Loading…</div>
  if (me) return <Navigate to={`/app/clients/${clientSlug}`} replace />
  const mine = (shares ?? []).filter((s) => s.client.slug === clientSlug)
  if (mine.length === 1) return <Navigate to={mine[0].path} replace />
  if (mine.length === 0) return <NeedAccess />
  return (
    <AuthCard title={mine[0].client.name} subtitle="Projects shared with you">
      <ul className="list">
        {mine.map((s) => <li key={s.share_id}><Link to={s.path}><strong>{s.project.name}</strong></Link></li>)}
      </ul>
    </AuthCard>
  )
}

/** No team login and no share for this project. */
function NeedAccess() {
  const location = useLocation()
  const { data: me } = useMe()
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />
  return <NotFound />
}

function NoLongerShared() {
  return (
    <AuthCard title="Not available">
      <p className="muted">This page isn't shared with you, or the link has expired or been turned off. Ask the person who sent it for a new link.</p>
    </AuthCard>
  )
}

function LeftPage() {
  return (
    <AuthCard title="Closed in this browser">
      <p className="muted">You can open the documents again with the link in your email.</p>
    </AuthCard>
  )
}

/** 0..1: how far the page has been scrolled. */
function useReadingProgress() {
  const [p, setP] = useState(0)
  useEffect(() => {
    let frame = 0
    function update() {
      frame = 0
      const max = document.documentElement.scrollHeight - window.innerHeight
      setP(max > 0 ? Math.min(1, window.scrollY / max) : 0)
    }
    function onScroll() {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [])
  return p
}

export default function Reader() {
  const { clientSlug = '', projectSlug, docSlug, version, range } = useParams()
  const qc = useQueryClient()
  const { data: me } = useMe()
  const [sideOpen, setSideOpen] = useState(false)
  const [sideHidden, setSideHidden] = useState(() => {
    try {
      return localStorage.getItem('inkwell.reader.sideHidden') === '1'
    } catch {
      return false
    }
  })
  const [left, setLeft] = useState(false)
  const progress = useReadingProgress()

  function setHidden(v: boolean) {
    setSideHidden(v)
    try {
      localStorage.setItem('inkwell.reader.sideHidden', v ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }
  const { data: tree, error, isLoading } = useReaderTree(clientSlug, projectSlug ?? '')
  const status = error instanceof ApiError ? error.status : 0
  const redirect = useRedirectOn404(status === 404 && !!projectSlug)

  if (left) return <LeftPage />
  if (!projectSlug) return <ClientHome clientSlug={clientSlug} />
  if (isLoading || redirect === 'checking') return <div className="center-page muted">Loading…</div>
  if (redirect.startsWith('/')) return <Navigate to={redirect} replace />
  if (status === 401 || status === 403) return <NeedAccess />
  if (!tree) return me ? <NotFound /> : <NoLongerShared />
  const client = tree.viewer.kind === 'client' ? tree.viewer : null
  const isPublic = tree.viewer.kind === 'public'

  return (
    <div className={`reader${sideHidden ? ' side-hidden' : ''}`}>
      <header className="reader-bar">
        <div className="read-progress" style={{ transform: `scaleX(${docSlug ? progress : 0})` }} aria-hidden="true" />
        <button type="button" className="icon-btn side-toggle" aria-expanded={sideOpen} aria-label="Documents menu"
          onClick={() => setSideOpen(!sideOpen)}>
          <Icon name={sideOpen ? 'x' : 'menu'} size={20} />
        </button>
        {sideHidden && (
          <button type="button" className="icon-btn side-show" onClick={() => setHidden(false)} aria-label="Show sidebar" title="Show sidebar">
            <Icon name="panel" size={18} />
          </button>
        )}
        <Link to={client || isPublic ? `/${tree.client.slug}/${tree.project.slug}` : '/app'} className="brand">Inkwell</Link>
        <span className="crumbs">
          <span>{tree.client.name}</span><span className="sep">/</span><span>{tree.project.name}</span>
        </span>
        <span className="spacer" />
        {client && (
          <>
            <span className="viewer-note" title={`Shared with ${client.email}`}>Shared with {client.email}</span>
            <button className="btn btn-small" onClick={() => leaveShares(client.share_id).then(() => {
              qc.removeQueries({ queryKey: ['reader'] })
              setLeft(true)
            })}>Leave</button>
          </>
        )}
        {isPublic && <Link className="btn btn-small" to="/login">Team sign in</Link>}
        {tree.can_edit && <Link className="btn btn-small" to={`/app/${tree.client.slug}/${tree.project.slug}`}>Project</Link>}
      </header>
      <div className="reader-body">
        <Sidebar tree={tree} docSlug={docSlug} version={version} open={sideOpen} onNavigate={() => setSideOpen(false)}
          onCollapse={() => setHidden(true)} />
        <main className="reader-main">
          {docSlug
            ? range
              ? <CompareView key={range} tree={tree} docSlug={docSlug} range={range} />
              : <DocumentView key={`${docSlug}/${version}`} client={tree.client.slug} project={tree.project.slug} docSlug={docSlug}
                  version={version} versions={docVersions(tree, docSlug)} />
            : <ProjectHome tree={tree} />}
        </main>
      </div>
    </div>
  )
}
