import { markdown } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { EditorView } from '@codemirror/view'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import CodeMirror, { type ReactCodeMirrorRef } from '@uiw/react-codemirror'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError, formErrors } from '../../api/client'
import { useProject, useSections } from '../../api/clients'
import {
  fetchVersion,
  projectPath,
  saveDocument,
  uploadImage,
  useDocument,
  useDocumentMutations,
  usePublishInfo,
  useVersions,
  type DocDetail,
  type PublishResult,
} from '../../api/documents'
import ConfirmButton from '../../components/ConfirmButton'
import Diff from '../../components/Diff'
import { locateInDraft } from '../../lib/draftLocate'
import { opensWithTitle } from '../../lib/headings'
import EditorToolbar from '../../components/EditorToolbar'
import Icon from '../../components/Icon'
import { ImageSlotContext } from '../../components/imageSlots'
import { Alert } from '../../components/form'
import Markdown from '../../components/Markdown'
import NotesPanel from '../../components/NotesPanel'
import { useNotes, type Thread } from '../../api/notes'
import SlugField from '../../components/SlugField'
import { pasteExtension } from '../../lib/editorPaste'
import { formatKeymap } from '../../lib/mdFormat'
import NotFound from '../NotFound'

type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'
type Pane = 'split' | 'write' | 'preview'
type Side = null | 'history' | 'settings' | 'publish' | 'notes'

const baseExtensions = [markdown({ codeLanguages: languages }), EditorView.lineWrapping, formatKeymap]
const AUTOSAVE_MS = 1200

function nextLabel(latest: string | null, bump: 'minor' | 'major') {
  if (!latest) return 'v1.0'
  const [maj, min] = latest.slice(1).split('.').map(Number)
  return bump === 'major' ? `v${maj + 1}.0` : `v${maj}.${min + 1}`
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

// ------------------------------------------------------------ side panels

function PublishPanel({ client, project, meta, beforePublish, onDone, onClose, onJump }: {
  client: string
  project: string
  meta: DocDetail
  onJump: (t: Thread) => void
  beforePublish: () => Promise<boolean>
  onDone: (v: PublishResult) => void
  onClose: () => void
}) {
  const m = useDocumentMutations(client, project, meta.slug)
  const { data: info } = usePublishInfo(client, project, meta.slug)
  const { data: threads = [] } = useNotes(client, project, meta.slug)
  const open = threads.filter((t) => t.status === 'open' && !t.deleted)
  const [bump, setBump] = useState<'minor' | 'major'>('minor')
  const [note, setNote] = useState('')
  const [resolve, setResolve] = useState<number[]>([])
  const [notify, setNotify] = useState(false)
  const [error, setError] = useState<string>()
  const next = nextLabel(meta.latest_version, bump)
  const clients = info?.clients ?? []

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(undefined)
    if (!(await beforePublish())) return setError('Save failed. Fix that first, then publish.')
    m.publish.mutate({ bump, change_note: note, resolve_note_ids: resolve, notify_clients: notify && clients.length > 0 }, {
      onSuccess: onDone,
      onError: (err) => setError(formErrors(err).general ?? 'Publishing failed.'),
    })
  }

  return (
    <form className="stack" onSubmit={submit}>
      <h2>Publish</h2>
      <p className="muted small">
        Publishing saves a fixed copy that readers see. Your draft stays editable.
      </p>
      {meta.latest_version ? (
        <div className="field">
          <span className="label">Version</span>
          <label className="check"><input type="radio" checked={bump === 'minor'} onChange={() => setBump('minor')} />
            Small update → <strong>{nextLabel(meta.latest_version, 'minor')}</strong></label>
          <label className="check"><input type="radio" checked={bump === 'major'} onChange={() => setBump('major')} />
            Big change → <strong>{nextLabel(meta.latest_version, 'major')}</strong></label>
        </div>
      ) : (
        <p>This will be <strong>v1.0</strong>, the first published version.</p>
      )}
      <div className="field">
        <label htmlFor="note">What changed? <span className="muted">(optional, shown to readers{notify ? ' and in the email' : ''})</span></label>
        <textarea id="note" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Added OTP login after client feedback" />
      </div>

      {open.length > 0 && (
        <div className="field">
          <span className="label">Open notes ({open.length})</span>
          <span className="muted small">Tick the ones this version deals with: they become "Resolved in {next}".
            Inline notes whose text is gone become "Outdated"; the rest move to {next}.</span>
          <div className="check-list publish-notes">
            {open.map((t) => (
              <label key={t.id} className="check">
                <input type="checkbox" checked={resolve.includes(t.id)}
                  onChange={(e) => setResolve(e.target.checked ? [...resolve, t.id] : resolve.filter((x) => x !== t.id))} />
                <span>
                  <strong>{t.author.name}</strong>{t.author.kind === 'client' && <span className="badge">client</span>}{' '}
                  {t.anchor && <em className="muted">{t.anchor.kind === 'image' ? `Image${t.anchor.quote ? `: ${t.anchor.quote.slice(0, 50)}` : ''}` : `“${t.anchor.quote.slice(0, 60)}${t.anchor.quote.length > 60 ? '…' : ''}”`} </em>}
                  {t.body.slice(0, 120)}{t.body.length > 120 ? '…' : ''}
                  {t.anchor && (
                    <>{' '}<button type="button" className="btn-link small" onClick={(e) => { e.preventDefault(); onJump(t) }}>
                      Show in draft
                    </button></>
                  )}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {clients.length > 0 ? (
        <label className="check">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          <span>Email the {clients.length === 1 ? 'client' : `${clients.length} clients`} who can read this
            <span className="muted small"> ({clients.map((c) => c.name || c.email).join(', ')})</span></span>
        </label>
      ) : meta.latest_version ? (
        <p className="muted small">No client has access to this document yet.</p>
      ) : null}

      <Alert>{error}</Alert>
      <div className="row">
        <button className="btn btn-primary" disabled={m.publish.isPending}>
          {m.publish.isPending ? 'Publishing…' : `Publish ${next}`}
        </button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    </form>
  )
}

function publishSummary(v: PublishResult) {
  const parts = [`Published ${v.label}.`]
  const n = v.notes
  if (n.resolved) parts.push(`${n.resolved} note${n.resolved === 1 ? '' : 's'} resolved.`)
  if (n.moved) parts.push(`${n.moved} note${n.moved === 1 ? '' : 's'} moved to ${v.label}.`)
  if (n.outdated) parts.push(`${n.outdated} note${n.outdated === 1 ? ' is' : 's are'} outdated (quoted text changed).`)
  if (v.notified.length) parts.push(`Emailed ${v.notified.join(', ')}.`)
  return parts.join(' ')
}

function HistoryPanel({ client, project, meta, draft, onRestore }: {
  client: string
  project: string
  meta: DocDetail
  draft: string
  onRestore: (label: string) => void
}) {
  const { data: versions = [], isLoading } = useVersions(client, project, meta.slug)
  const [open, setOpen] = useState<{ label: string; mode: 'view' | 'diff' } | null>(null)
  const { data: version } = useQuery({
    queryKey: ['version', client, project, meta.slug, open?.label],
    queryFn: () => fetchVersion(client, project, meta.slug, open!.label),
    enabled: !!open,
  })

  if (isLoading) return <p className="muted">Loading…</p>
  if (versions.length === 0) return (
    <>
      <h2>History</h2>
      <p className="muted">Nothing published yet. Each publish adds a version here.</p>
    </>
  )

  return (
    <div className="stack">
      <h2>History</h2>
      <ol className="list versions">
        {versions.map((v) => (
          <li key={v.id} className={open?.label === v.label ? 'current' : ''}>
            <span className="list-main">
              <strong>{v.label} {v.label === meta.latest_version && <span className="badge badge-pending">latest</span>}</strong>
              <span className="muted small">{when(v.created_at)}{v.published_by && ` · ${v.published_by}`}</span>
              {v.restored_from && <span className="muted small">Restored from {v.restored_from}</span>}
              {v.change_note && <span className="small">{v.change_note}</span>}
            </span>
            <span className="row">
              <button className="btn btn-small" onClick={() => setOpen({ label: v.label, mode: 'view' })}>View</button>
              <button className="btn btn-small" onClick={() => setOpen({ label: v.label, mode: 'diff' })}>Compare</button>
              {meta.can_edit && (
                <ConfirmButton confirmLabel="Replace draft?" onConfirm={() => onRestore(v.label)}>Restore</ConfirmButton>
              )}
            </span>
          </li>
        ))}
      </ol>
      {open && version && version.label === open.label && (
        <div className="version-view">
          <div className="row spread">
            <strong>{open.mode === 'view' ? version.label : `${version.label} → your draft`}</strong>
            <button className="btn btn-small" onClick={() => setOpen(null)}>Close</button>
          </div>
          {open.mode === 'view' ? <Markdown>{version.content}</Markdown> : <Diff before={version.content} after={draft} />}
        </div>
      )}
    </div>
  )
}

function SettingsPanel({ client, project, meta, onSaved, onDeleted }: {
  client: string
  project: string
  meta: DocDetail
  onSaved: (d: DocDetail) => void
  onDeleted: () => void
}) {
  const { data: sections = [] } = useSections(client, project)
  const m = useDocumentMutations(client, project, meta.slug)
  const [slug, setSlug] = useState(meta.slug)
  const [sectionId, setSectionId] = useState<string>(meta.section_id ? String(meta.section_id) : '')
  const [isPublic, setIsPublic] = useState(meta.is_public)
  const [copied, setCopied] = useState(false)
  const publicUrl = `${window.location.origin}/${meta.path}`
  const [err, setErr] = useState<ReturnType<typeof formErrors>>()
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr(undefined)
    try {
      onSaved(await saveDocument(client, project, meta.slug, { slug, section_id: sectionId ? Number(sectionId) : null, is_public: isPublic }))
    } catch (error) {
      setErr(formErrors(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <h2>Document settings</h2>
      <Alert>{err?.general}</Alert>
      <SlugField value={slug} prefix={`${client}/${project}/`} error={err?.fields.slug} onChange={(v) => setSlug(v)} />
      {meta.latest_version && slug !== meta.slug && (
        <p className="muted small">Old links keep working: they redirect to the new address.</p>
      )}
      <div className="field">
        <label htmlFor="section">Section</label>
        <select id="section" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
          <option value="">No section (project top level)</option>
          {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
          <span><strong>Public</strong>: anyone with the link can read it, no sign-in</span>
        </label>
        <small className="muted">
          Only the latest published version is shown. Drafts, older versions and notes stay private.
          {isPublic && !meta.latest_version && ' Publish it once to make it visible.'}
        </small>
        {meta.is_public && meta.latest_version && (
          <div className="public-link">
            <code className="break">{publicUrl}</code>
            <button type="button" className="btn btn-small" onClick={() => {
              void navigator.clipboard.writeText(publicUrl).then(() => setCopied(true))
            }}>{copied ? 'Copied' : 'Copy link'}</button>
          </div>
        )}
      </div>
      <div className="row">
        <button className="btn btn-primary" disabled={busy}>Save settings</button>
        <span className="spacer" />
        <ConfirmButton className="btn" confirmLabel="Delete document?" onConfirm={() => m.remove.mutate(undefined, { onSuccess: onDeleted })}>
          Delete
        </ConfirmButton>
      </div>
    </form>
  )
}

// ------------------------------------------------------------ editor

function Editor({ client, project, initial }: { client: string; project: string; initial: DocDetail }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: proj } = useProject(client, project)
  const [meta, setMeta] = useState(initial)
  const [title, setTitle] = useState(initial.title)
  const [content, setContent] = useState(initial.draft_content)
  const [state, setState] = useState<SaveState>('saved')
  const [pane, setPane] = useState<Pane>(() => (window.innerWidth < 900 ? 'write' : 'split'))
  const [side, setSide] = useState<Side>(null)
  const [notice, setNotice] = useState<string>()
  const restore = useDocumentMutations(client, project, meta.slug).restore

  const rev = useRef(initial.draft_revision)
  const slugRef = useRef(initial.slug)
  const stateRef = useRef<SaveState>('saved')
  const latest = useRef({ title, content })
  const saved = useRef({ title: initial.title, content: initial.draft_content })
  const inflight = useRef<Promise<boolean> | null>(null)
  useLayoutEffect(() => {
    latest.current = { title, content }
    stateRef.current = state
  })

  const isDirty = () => latest.current.title !== saved.current.title || latest.current.content !== saved.current.content

  /** Save now (waits for any save in progress). Resolves true when the server has the latest text. */
  const save = useCallback(async (): Promise<boolean> => {
    while (inflight.current) await inflight.current
    if (stateRef.current === 'conflict') return false
    if (!isDirty()) return true
    const snapshot = { ...latest.current }
    if (!snapshot.title.trim()) return false
    setState('saving')
    const run = (async () => {
      try {
        const d = await saveDocument(client, project, slugRef.current, {
          title: snapshot.title.trim(),
          draft_content: snapshot.content,
          expected_revision: rev.current,
        })
        rev.current = d.draft_revision
        saved.current = snapshot
        setMeta(d)
        if (d.slug !== slugRef.current) {
          // A new document's address follows its title until first publish.
          slugRef.current = d.slug
          qc.setQueryData(['document', client, project, d.slug], d)
          navigate(`/app/${client}/${project}/${d.slug}/edit`, { replace: true })
        }
        setState(isDirty() ? 'dirty' : 'saved')
        return true
      } catch (e) {
        setState(e instanceof ApiError && e.status === 409 ? 'conflict' : 'error')
        return false
      }
    })()
    inflight.current = run
    try {
      return await run
    } finally {
      inflight.current = null
    }
  }, [client, project, qc, navigate])

  // Autosave shortly after typing stops.
  useEffect(() => {
    if (!isDirty()) return
    if (stateRef.current === 'saved' || stateRef.current === 'error') setState('dirty')
    const t = setTimeout(save, AUTOSAVE_MS)
    return () => clearTimeout(t)
  }, [title, content, save])

  // Ctrl/Cmd+S saves immediately; warn before leaving with unsaved text.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        save()
      }
    }
    const onLeave = (e: BeforeUnloadEvent) => {
      if (isDirty()) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('beforeunload', onLeave)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('beforeunload', onLeave)
    }
  }, [save])

  // ---- images: paste/drop into the editor, or fill a missing-image slot in the preview
  const upload = useCallback(async (file: Blob) => {
    try {
      return (await uploadImage(client, project, file, slugRef.current)).url
    } catch (e) {
      throw new Error(formErrors(e).general ?? Object.values(formErrors(e).fields)[0] ?? 'Upload failed.')
    }
  }, [client, project])

  // `upload` reads refs only when called, not during render.
  const extensions = useMemo(
    // oxlint-disable-next-line react/refs
    () => [...baseExtensions, pasteExtension(upload, (msg) => setNotice(msg))],
    [upload],
  )

  const cmRef = useRef<ReactCodeMirrorRef>(null)
  const insertImage = useCallback(async (file: File) => {
    try {
      const url = await upload(file)
      const view = cmRef.current?.view
      if (!view) return
      const alt = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[[\]]/g, '')
      const at = view.state.selection.main.head
      view.dispatch({ changes: { from: at, insert: `![${alt}](${url})` }, userEvent: 'input.image' })
      view.focus()
    } catch {
      setNotice("That image couldn't be uploaded. Try again, or paste it into the text.")
    }
  }, [upload])

  const previewRef = useRef<HTMLDivElement>(null)
  /** Notes list → the passage (or image, or section) in the Markdown, selected and scrolled to the middle. */
  const jumpToNote = useCallback((t: Thread) => {
    if (!t.anchor) return
    const spot = locateInDraft(latest.current.content, t.anchor)
    if (!spot) {
      setNotice("That note's text isn't in your draft anymore, and its section heading was renamed or removed.")
      return
    }
    if (!spot.exact) setNotice("That note's text was changed in your draft, so this shows its section instead.")
    if (pane === 'preview') setPane(window.innerWidth < 900 ? 'write' : 'split')
    // Wait a frame so a newly shown editor pane exists.
    requestAnimationFrame(() => {
      const view = cmRef.current?.view
      if (view) {
        view.dispatch({ selection: { anchor: spot.from, head: spot.to }, effects: EditorView.scrollIntoView(spot.from, { y: 'center' }) })
        view.focus()
      }
      const heading = t.anchor?.block && previewRef.current?.querySelector(`[id="${CSS.escape(t.anchor.block)}"]`)
      if (heading) heading.scrollIntoView({ block: 'start', behavior: 'smooth' })
    })
  }, [pane])

  const fillSlot = useCallback(async (src: string, file: File) => {
    const url = await upload(file)
    const forms = Array.from(new Set([src, decodeURI(src), encodeURI(src)]))
    let out = latest.current.content
    let found = false
    for (const f of forms) {
      for (const [a, b] of [[`](${f})`, `](${url})`], [`](<${f}>)`, `](${url})`], [`](${f} "`, `](${url} "`]]) {
        if (out.includes(a)) {
          out = out.split(a).join(b)
          found = true
        }
      }
    }
    if (found) setContent(out)
    if (!found) setNotice(`Uploaded, but couldn't find "${src}" in the text. Link: ${url}`)
  }, [upload])

  function adopt(d: DocDetail) {
    rev.current = d.draft_revision
    saved.current = { title: d.title, content: d.draft_content }
    setTitle(d.title)
    setContent(d.draft_content)
    setMeta(d)
    setState('saved')
  }

  async function reloadAfterConflict() {
    const fresh = await api<DocDetail>(`${projectPath(client, project)}/documents/${encodeURIComponent(slugRef.current)}`)
    qc.setQueryData(['document', client, project, fresh.slug], fresh)
    adopt(fresh)
  }

  async function doRestore(label: string) {
    if (!(await save()) && isDirty()) return setNotice('Save your draft first.')
    restore.mutate(label, {
      onSuccess: (d) => {
        adopt(d)
        setNotice(`Draft replaced with ${label}. Publish to make it the latest version.`)
      },
    })
  }

  const readerUrl = `/${meta.path}`
  const statusText: Record<SaveState, string> = {
    saved: 'Saved', dirty: 'Unsaved changes', saving: 'Saving…', error: 'Save failed. Retrying when you type; Ctrl+S to retry now.',
    conflict: 'Changed elsewhere',
  }

  return (
    <div className="editor-page">
      <header className="editor-bar">
        <Link className="icon-btn" to={`/app/${client}/${project}`} aria-label={`Back to ${proj?.name ?? project}`} title="Back to project">
          <Icon name="back" size={20} />
        </Link>
        <div className="editor-head">
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link to={`/app/clients/${client}`}>{proj?.client_name ?? client}</Link><span className="sep">/</span>
            <Link to={`/app/${client}/${project}`}>{proj?.name ?? project}</Link>
          </nav>
          <input className="title-input" aria-label="Title" value={title} placeholder="Untitled document" maxLength={200}
            readOnly={!meta.can_edit} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="editor-status">
          {meta.latest_version
            ? <span className="chip chip-good">{meta.latest_version}{meta.has_unpublished_changes ? ' · edited' : ''}</span>
            : <span className="chip">Draft</span>}
          <span className={`save-state ${state}`} role="status">
            <span className="dot" aria-hidden="true" />{meta.can_edit ? statusText[state] : 'Read only'}
          </span>
        </div>
        <div className="editor-actions">
          <div className="seg" role="group" aria-label="View">
            {([['write', 'write', 'Write'], ['split', 'columns', 'Split'], ['preview', 'eye', 'Preview']] as const).map(([p, icon, label]) => (
              <button key={p} className={pane === p ? 'active' : ''} aria-pressed={pane === p} onClick={() => setPane(p as Pane)} title={label}>
                <Icon name={icon} size={15} /><span className="seg-label">{label}</span>
              </button>
            ))}
          </div>
          {meta.latest_version && (
            <a className="btn btn-ghost btn-small" href={readerUrl} target="_blank" rel="noreferrer" title={`Open ${meta.latest_version} as readers see it`}>
              <Icon name="external" size={15} /><span className="hide-sm">View</span>
            </a>
          )}
          {meta.latest_version && (
            <button className={`btn btn-ghost btn-small ${side === 'notes' ? 'active' : ''}`} aria-pressed={side === 'notes'}
              onClick={() => setSide(side === 'notes' ? null : 'notes')} title="Notes">
              <Icon name="message" size={15} /><span className="hide-sm">Notes</span>
            </button>
          )}
          <button className={`btn btn-ghost btn-small ${side === 'history' ? 'active' : ''}`} aria-pressed={side === 'history'}
            onClick={() => setSide(side === 'history' ? null : 'history')} title="Version history">
            <Icon name="history" size={15} /><span className="hide-sm">History</span>
          </button>
          {meta.can_edit && (
            <>
              <button className={`btn btn-ghost btn-small ${side === 'settings' ? 'active' : ''}`} aria-pressed={side === 'settings'}
                onClick={() => setSide(side === 'settings' ? null : 'settings')} title="Document settings">
                <Icon name="settings" size={15} /><span className="hide-sm">Settings</span>
              </button>
              <button className="btn btn-primary btn-small" disabled={!meta.has_unpublished_changes && state === 'saved'}
                onClick={() => setSide('publish')}>
                <Icon name="send" size={15} />Publish
              </button>
            </>
          )}
        </div>
      </header>

      {state === 'conflict' && (
        <div className="alert alert-error banner">
          This document was changed in another tab or by someone else. Your latest typing is not saved.{' '}
          <button className="btn-link" onClick={() => navigator.clipboard.writeText(content)}>Copy my text</button>{' · '}
          <button className="btn-link" onClick={reloadAfterConflict}>Load their version</button>
        </div>
      )}
      {notice && (
        <div className="alert alert-info banner">
          {notice} <button className="btn-link" onClick={() => setNotice(undefined)}>Dismiss</button>
        </div>
      )}
      {meta.restored_from && state !== 'conflict' && !notice && (
        <div className="alert alert-info banner">This draft started from {meta.restored_from}.</div>
      )}

      <div className={`editor-main pane-${pane} ${side ? 'with-side' : ''}`}>
        {pane !== 'preview' && (
          <div className="editor-write">
            {meta.can_edit && (
              <EditorToolbar getView={() => cmRef.current?.view} onImage={(f) => void insertImage(f)} />
            )}
            <CodeMirror
              ref={cmRef}
              value={content}
              onChange={setContent}
              extensions={extensions}
              editable={meta.can_edit}
              basicSetup={{ foldGutter: false, highlightActiveLine: false }}
              height="100%"
              placeholder="Write in Markdown…"
            />
          </div>
        )}
        {pane !== 'write' && (
          <div className="editor-preview" ref={previewRef}>
            <h1 className="preview-title">{title}</h1>
            <div className={opensWithTitle(content, title) ? 'skip-title' : undefined}>
            <ImageSlotContext.Provider value={meta.can_edit ? fillSlot : null}>
              <Markdown>{content}</Markdown>
            </ImageSlotContext.Provider>
            </div>
          </div>
        )}
        {side && (
          <aside className="editor-side">
            {side === 'publish' && (
              <PublishPanel client={client} project={project} meta={meta} beforePublish={save} onClose={() => setSide(null)} onJump={jumpToNote} onDone={(v) => {
                setMeta((m) => ({ ...m, latest_version: v.label, status: 'published', has_unpublished_changes: false }))
                setSide(null)
                setNotice(publishSummary(v))
              }} />
            )}
            {side === 'notes' && (
              <NotesPanel client={client} project={project} doc={meta.slug} latest={meta.latest_version} team
                onQuoteClick={jumpToNote} onClose={() => setSide(null)} content={content} />
            )}
            {side === 'history' && (
              <HistoryPanel client={client} project={project} meta={meta} draft={content} onRestore={doRestore} />
            )}
            {side === 'settings' && (
              <SettingsPanel client={client} project={project} meta={meta}
                onDeleted={() => navigate(`/app/${client}/${project}`, { replace: true })}
                onSaved={(d) => {
                  setMeta(d)
                  setSide(null)
                  if (d.slug !== slugRef.current) {
                    slugRef.current = d.slug
                    qc.setQueryData(['document', client, project, d.slug], d)
                    navigate(`/app/${client}/${project}/${d.slug}/edit`, { replace: true })
                  }
                }} />
            )}
          </aside>
        )}
      </div>
    </div>
  )
}

export default function DocumentEditor() {
  const { clientSlug = '', projectSlug = '', docSlug = '' } = useParams()
  const { data, isLoading, isError } = useDocument(clientSlug, projectSlug, docSlug)
  if (isLoading) return <div className="center-page muted">Loading…</div>
  if (isError || !data) return <NotFound />
  // Keyed by id: the editor owns the draft after the first load; a slug change keeps it mounted.
  return <Editor key={data.id} client={clientSlug} project={projectSlug} initial={data} />
}
