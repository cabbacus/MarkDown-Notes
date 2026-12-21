import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { formErrors } from '../../api/client'
import { useSections, type Project } from '../../api/clients'
import {
  useCreateDocument,
  useDocuments,
  useReorderDocuments,
  useUploadDocument,
  type DocListItem,
} from '../../api/documents'
import { Alert } from '../../components/form'
import Icon from '../../components/Icon'

function DocRow({ doc, project, canEdit, index, count, onMove }: {
  doc: DocListItem
  project: Project
  canEdit: boolean
  index: number
  count: number
  onMove: (from: number, to: number) => void
}) {
  const edit = `/app/${project.client_slug}/${project.slug}/${doc.slug}/edit`
  return (
    <li>
      <span className="list-main">
        <Link className="plain" to={edit}><strong>{doc.title}</strong></Link>
        <span className="muted small">
          {doc.latest_version ? (
            <>
              <span className="badge badge-pending">{doc.latest_version}</span>
              {doc.is_public && <> <span className="badge badge-public" title="Anyone with the link can read it">public</span></>}
              {doc.has_unpublished_changes && <> · draft has unpublished changes</>}
            </>
          ) : (
            <span className="badge">draft</span>
          )}
          {' · edited '}{new Date(doc.draft_updated_at).toLocaleDateString()}
        </span>
      </span>
      <span className="row">
        {doc.latest_version && <Link className="btn btn-small" to={`/${project.client_slug}/${project.slug}/${doc.slug}`}>Read</Link>}
        {canEdit && (
          <>
            <button className="btn btn-small icon" aria-label={`Move ${doc.title} up`} disabled={index === 0} onClick={() => onMove(index, index - 1)}>↑</button>
            <button className="btn btn-small icon" aria-label={`Move ${doc.title} down`} disabled={index === count - 1} onClick={() => onMove(index, index + 1)}>↓</button>
          </>
        )}
        <Link className="btn btn-small" to={edit}>{canEdit ? 'Edit' : 'Open'}</Link>
      </span>
    </li>
  )
}

export default function ProjectDocuments({ project, canEdit }: { project: Project; canEdit: boolean }) {
  const navigate = useNavigate()
  const { data: docs = [], isLoading } = useDocuments(project.client_slug, project.slug)
  const { data: sections = [] } = useSections(project.client_slug, project.slug)
  const create = useCreateDocument(project.client_slug, project.slug)
  const upload = useUploadDocument(project.client_slug, project.slug)
  const reorder = useReorderDocuments(project.client_slug, project.slug)
  const [target, setTarget] = useState<string>()
  const fileRef = useRef<HTMLInputElement>(null)
  const error = create.error ?? upload.error ?? reorder.error
  const sectionId = target === undefined ? (sections[0]?.id ?? null) : target === 'none' ? null : Number(target)
  const open = (slug: string) => navigate(`/app/${project.client_slug}/${project.slug}/${slug}/edit`)

  const groups = [
    ...sections.map((s) => ({ id: s.id as number | null, name: s.name, docs: docs.filter((d) => d.section_id === s.id) })),
    { id: null, name: sections.length ? 'Not in a section' : 'Documents', docs: docs.filter((d) => d.section_id === null) },
  ].filter((g) => g.docs.length > 0 || (g.id !== null && canEdit))

  function move(group: { id: number | null; docs: DocListItem[] }, from: number, to: number) {
    const ids = group.docs.map((d) => d.id)
    const [id] = ids.splice(from, 1)
    ids.splice(to, 0, id)
    reorder.mutate({ section_id: group.id, ids })
  }

  return (
    <div className="card">
      <div className="row spread">
        <h2>Documents</h2>
        {canEdit && (
          <span className="row">
            {sections.length > 0 && (
              <select aria-label="Section for the new document" value={sectionId === null ? 'none' : String(sectionId)} onChange={(e) => setTarget(e.target.value)}>
                {sections.map((s) => <option key={s.id} value={s.id}>In {s.name}</option>)}
                <option value="none">No section</option>
              </select>
            )}
            <button className="btn btn-small btn-primary" disabled={create.isPending}
              onClick={() => create.mutate({ title: 'Untitled', section_id: sectionId }, { onSuccess: (d) => open(d.slug) })}>
              <Icon name="plus" size={15} /> New document
            </button>
            <Link className="btn btn-small" to={`/app/new?client=${project.client_slug}&project=${project.slug}`} title="Paste Markdown into a new document">
              <Icon name="write" size={15} /> Paste Markdown
            </Link>
            <button className="btn btn-small" disabled={upload.isPending} onClick={() => fileRef.current?.click()}>
              <Icon name="upload" size={15} /> Upload .md
            </button>
            <input ref={fileRef} type="file" accept=".md,.markdown,text/markdown" hidden onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) upload.mutate({ file, section_id: sectionId }, { onSuccess: (d) => open(d.slug) })
            }} />
          </span>
        )}
      </div>
      {error && <Alert>{formErrors(error).general ?? Object.values(formErrors(error).fields)[0]}</Alert>}
      {isLoading ? (
        <p className="muted">Loading…</p>
      ) : docs.length === 0 ? (
        <p className="muted empty">No documents yet.{canEdit && ' Start one, or upload a Markdown file.'}</p>
      ) : (
        groups.map((g) => (
          <div key={g.id ?? 'none'} className="doc-group">
            <h3>{g.name}</h3>
            {g.docs.length === 0 ? (
              <p className="muted small empty">Empty</p>
            ) : (
              <ol className="list">
                {g.docs.map((d, i) => (
                  <DocRow key={d.id} doc={d} project={project} canEdit={canEdit} index={i} count={g.docs.length} onMove={(a, b) => move(g, a, b)} />
                ))}
              </ol>
            )}
          </div>
        ))
      )}
    </div>
  )
}
