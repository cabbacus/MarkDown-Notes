import { useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useMe } from '../../api/auth'
import { formErrors } from '../../api/client'
import { useClients, useMyProjects } from '../../api/clients'
import { useQuickCreate } from '../../api/documents'
import { Alert } from '../../components/form'
import Icon from '../../components/Icon'
import Markdown from '../../components/Markdown'
import PageHeader from '../../components/PageHeader'

const LAST_KEY = 'inkwell.new.last'
const NEW = '__new__'

function readLast(): { client?: string; project?: string } {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) || '{}')
  } catch {
    return {}
  }
}

function h1Of(md: string) {
  return /^#\s+(.+?)\s*#*\s*$/m.exec(md)?.[1]?.trim() ?? ''
}

export default function NewDocument() {
  const { data: me } = useMe()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const isAdmin = !!me?.is_admin
  const { data: clients = [], isLoading: loadingClients } = useClients()
  const { data: projects = [], isLoading: loadingProjects } = useMyProjects()
  const create = useQuickCreate()

  // Projects this person can write in; admins can write everywhere.
  const writable = useMemo(
    () => projects.filter((p) => p.status === 'active' && (isAdmin || p.my_role === 'admin' || p.my_role === 'editor')),
    [projects, isAdmin],
  )
  const clientOptions = useMemo(() => {
    if (isAdmin) return clients.map((c) => ({ slug: c.slug, name: c.name }))
    const seen = new Map<string, string>()
    writable.forEach((p) => seen.set(p.client_slug, p.client_name))
    return [...seen].map(([slug, name]) => ({ slug, name }))
  }, [clients, writable, isAdmin])

  const last = readLast()
  const [clientChoice, setClientChoice] = useState<string | null>(params.get('client'))
  const [projectChoice, setProjectChoice] = useState<string | null>(params.get('project'))
  const [newClient, setNewClient] = useState('')
  const [newProject, setNewProject] = useState('')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [view, setView] = useState<'write' | 'preview'>('write')
  const [dragging, setDragging] = useState(false)
  const [fileNote, setFileNote] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  // Resolve defaults once data has loaded: URL params → last used → first option → "new".
  const loading = loadingClients || loadingProjects
  const client =
    clientChoice ??
    (loading ? '' : clientOptions.find((c) => c.slug === last.client)?.slug ?? clientOptions[0]?.slug ?? (isAdmin ? NEW : ''))
  const projectsOfClient = writable.filter((p) => p.client_slug === client)
  const project = loading
    ? ''
    : client === NEW
      ? NEW
      : (projectChoice && (projectChoice === NEW || projectsOfClient.some((p) => p.slug === projectChoice)) ? projectChoice : null) ??
        projectsOfClient.find((p) => p.slug === last.project)?.slug ??
        projectsOfClient[0]?.slug ??
        (isAdmin ? NEW : '')

  const errors = create.error ? formErrors(create.error) : { fields: {} as Record<string, string> }
  const derivedTitle = title.trim() || h1Of(content)
  const noTarget = !loading && !isAdmin && writable.length === 0

  async function loadFile(file: File) {
    if (!/\.(md|markdown|txt)$/i.test(file.name) && !file.type.startsWith('text/')) {
      setFileNote(`${file.name} is not a Markdown or text file.`)
      return
    }
    const text = await file.text()
    setContent(text)
    setFileNote(`Loaded ${file.name}`)
    if (!title.trim() && !h1Of(text)) setTitle(file.name.replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]+/g, ' '))
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) void loadFile(file)
  }

  function submit(publish: boolean) {
    create.mutate(
      {
        ...(client === NEW ? { new_client_name: newClient.trim() } : { client_slug: client }),
        ...(project === NEW ? { new_project_name: newProject.trim() } : { project_slug: project }),
        title: title.trim(),
        draft_content: content,
        publish,
      },
      {
        onSuccess: (r) => {
          try {
            localStorage.setItem(LAST_KEY, JSON.stringify({ client: r.client_slug, project: r.project_slug }))
          } catch {
            /* storage unavailable */
          }
          navigate(r.published ? `/${r.path}` : `/app/${r.path}/edit`)
        },
      },
    )
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    submit(false)
  }

  if (noTarget) {
    return (
      <section>
        <PageHeader title="New document" />
        <div className="empty-state card">
          <span className="empty-icon"><Icon name="folder" size={26} /></span>
          <h2>No project to write in yet</h2>
          <p className="muted">An admin needs to add you to a project as an editor first.</p>
        </div>
      </section>
    )
  }

  return (
    <section className="new-doc-page">
      <PageHeader
        crumbs={[{ label: 'Dashboard', to: '/app' }, { label: 'New document' }]}
        title="New document"
        subtitle="Pick where it lives, then paste or write Markdown. You can keep editing after it's created."
      />

      <form className="new-doc-form" onSubmit={onSubmit} noValidate>
        <Alert>{errors.general}</Alert>

        <div className="form-card">
          <div className="form-card-head">
            <span className="step">1</span>
            <div>
              <h2>Where does it go?</h2>
              <p className="muted small">Choose an existing client and project{isAdmin ? ', or create them right here' : ''}.</p>
            </div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="nd-client">Client</label>
              <select id="nd-client" className="select" value={client} disabled={loading}
                onChange={(e) => { setClientChoice(e.target.value); setProjectChoice(null) }}>
                {loading && <option value="">Loading…</option>}
                {clientOptions.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                {isAdmin && <option value={NEW}>+ New client…</option>}
              </select>
              {client === NEW && (
                <input aria-label="New client name" placeholder="Client name, e.g. Northwind" autoFocus={clientChoice === NEW}
                  value={newClient} onChange={(e) => setNewClient(e.target.value)} aria-invalid={errors.fields.client ? true : undefined} />
              )}
              {errors.fields.client && <small className="field-error">{errors.fields.client}</small>}
            </div>
            <div className="field">
              <label htmlFor="nd-project">Project</label>
              <select id="nd-project" className="select" value={project} disabled={loading || client === NEW}
                onChange={(e) => setProjectChoice(e.target.value)}>
                {client === NEW && <option value={NEW}>New project</option>}
                {client !== NEW && projectsOfClient.map((p) => <option key={p.id} value={p.slug}>{p.name}</option>)}
                {client !== NEW && isAdmin && <option value={NEW}>+ New project…</option>}
                {client !== NEW && !isAdmin && !projectsOfClient.length && <option value="">No projects you can edit</option>}
              </select>
              {project === NEW && (
                <input aria-label="New project name" placeholder="Project name, e.g. Website redesign" autoFocus={projectChoice === NEW}
                  value={newProject} onChange={(e) => setNewProject(e.target.value)} aria-invalid={errors.fields.project ? true : undefined} />
              )}
              {errors.fields.project && <small className="field-error">{errors.fields.project}</small>}
            </div>
          </div>
        </div>

        <div className="form-card">
          <div className="form-card-head">
            <span className="step">2</span>
            <div>
              <h2>Write or paste Markdown</h2>
              <p className="muted small">Paste from anywhere, drop a <code>.md</code> file, or start typing.</p>
            </div>
          </div>

          <div className="field">
            <label htmlFor="nd-title">Title <span className="muted optional">optional</span></label>
            <input id="nd-title" className="input-lg" placeholder={h1Of(content) || 'Taken from the first # heading'}
              value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>

          <div className={`md-box${dragging ? ' dragging' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}>
            <div className="md-box-bar">
              <div className="seg" role="tablist" aria-label="Editor view">
                <button type="button" role="tab" aria-selected={view === 'write'} className={view === 'write' ? 'active' : ''} onClick={() => setView('write')}>
                  <Icon name="write" size={15} /> Write
                </button>
                <button type="button" role="tab" aria-selected={view === 'preview'} className={view === 'preview' ? 'active' : ''} onClick={() => setView('preview')}>
                  <Icon name="eye" size={15} /> Preview
                </button>
              </div>
              <span className="muted small grow-text">{fileNote || `${content.length.toLocaleString()} characters`}</span>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => fileRef.current?.click()}>
                <Icon name="upload" size={16} /> Open .md file
              </button>
              <input ref={fileRef} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadFile(f); e.target.value = '' }} />
            </div>
            {view === 'write' ? (
              <textarea className="md-textarea" aria-label="Markdown content" spellCheck
                placeholder={'# Project requirements\n\nPaste or write Markdown here…'}
                value={content} onChange={(e) => setContent(e.target.value)} />
            ) : (
              <div className="md-preview">
                {content.trim() ? <Markdown>{content}</Markdown> : <p className="muted">Nothing to preview yet.</p>}
              </div>
            )}
            {dragging && <div className="drop-hint"><Icon name="upload" size={22} /> Drop the Markdown file</div>}
          </div>
          {errors.fields.draft_content && <small className="field-error">{errors.fields.draft_content}</small>}
        </div>

        <div className="form-footer">
          <span className="muted small">
            {derivedTitle ? <>Creates <strong className="ink">{derivedTitle}</strong></> : 'Untitled until you add a heading or title'}
          </span>
          <div className="row">
            <Link to="/app" className="btn btn-ghost">Cancel</Link>
            <button type="button" className="btn" disabled={create.isPending || !content.trim()} onClick={() => submit(true)}
              title="Create and publish v1.0 straight away">
              <Icon name="send" size={16} /> Create &amp; publish
            </button>
            <button type="submit" className="btn btn-primary" disabled={create.isPending}>
              <Icon name="write" size={16} /> {create.isPending ? 'Creating…' : 'Create & edit'}
            </button>
          </div>
        </div>
      </form>
    </section>
  )
}
