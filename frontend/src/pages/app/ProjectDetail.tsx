import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { useMe } from '../../api/auth'
import { formErrors } from '../../api/client'
import {
  useMemberMutations,
  useMembers,
  useProject,
  useSectionMutations,
  useSections,
  useUpdateProject,
  type Member,
  type Project,
  type Section,
} from '../../api/clients'
import { useUsers } from '../../api/team'
import ConfirmButton from '../../components/ConfirmButton'
import { Alert, Field } from '../../components/form'
import PageHeader from '../../components/PageHeader'
import SlugField from '../../components/SlugField'
import NotFound from '../NotFound'

// ------------------------------------------------------------ settings (admin)

function ProjectSettings({ project, onClose }: { project: Project; onClose: () => void }) {
  const navigate = useNavigate()
  const update = useUpdateProject(project.client_slug, project.slug)
  const [name, setName] = useState(project.name)
  const [slug, setSlug] = useState(project.slug)
  const [description, setDescription] = useState(project.description)
  const errors = update.error ? formErrors(update.error) : { fields: {} as Record<string, string> }

  function submit(e: FormEvent) {
    e.preventDefault()
    update.mutate({ name, slug, description }, {
      onSuccess: (p) => {
        onClose()
        if (p.slug !== project.slug) navigate(`/app/${p.client_slug}/${p.slug}`, { replace: true })
      },
    })
  }

  const setStatus = (status: Project['status']) => update.mutate({ status }, { onSuccess: onClose })

  return (
    <form className="card stack" onSubmit={submit} noValidate>
      <h2>Project settings</h2>
      <Alert>{errors.general}</Alert>
      <Field label="Project name" name="name" value={name} onChange={(e) => setName(e.target.value)} error={errors.fields.name} />
      <SlugField value={slug} prefix={`${project.client_slug}/`} error={errors.fields.slug} onChange={(v) => setSlug(v)} />
      <div className="field">
        <label htmlFor="desc">Description</label>
        <textarea id="desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="row">
        <button className="btn btn-primary" disabled={update.isPending}>Save</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <span className="spacer" />
        {project.status === 'archived' ? (
          <button type="button" className="btn" onClick={() => setStatus('active')}>Restore project</button>
        ) : (
          <ConfirmButton className="btn" confirmLabel="Archive project?" onConfirm={() => setStatus('archived')}>Archive project</ConfirmButton>
        )}
      </div>
    </form>
  )
}

// ------------------------------------------------------------ sections

function SectionRow({ section, index, count, canEdit, onMove, m }: {
  section: Section
  index: number
  count: number
  canEdit: boolean
  onMove: (from: number, to: number) => void
  m: ReturnType<typeof useSectionMutations>
}) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(section.name)

  if (editing) {
    return (
      <li>
        <form className="row grow" onSubmit={(e) => {
          e.preventDefault()
          m.rename.mutate({ id: section.id, name }, { onSuccess: () => setEditing(false) })
        }}>
          <input aria-label="Section name" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-small btn-primary" disabled={!name.trim()}>Save</button>
          <button type="button" className="btn btn-small" onClick={() => { setName(section.name); setEditing(false) }}>Cancel</button>
        </form>
      </li>
    )
  }

  return (
    <li>
      <span className="list-main">
        <strong>{section.name}</strong>
        <span className="muted small">No documents yet</span>
      </span>
      {canEdit && (
        <span className="row">
          <button className="btn btn-small icon" aria-label={`Move ${section.name} up`} disabled={index === 0} onClick={() => onMove(index, index - 1)}>↑</button>
          <button className="btn btn-small icon" aria-label={`Move ${section.name} down`} disabled={index === count - 1} onClick={() => onMove(index, index + 1)}>↓</button>
          <button className="btn btn-small" onClick={() => setEditing(true)}>Rename</button>
          <ConfirmButton confirmLabel="Delete?" onConfirm={() => m.remove.mutate(section.id)}>Delete</ConfirmButton>
        </span>
      )}
    </li>
  )
}

function Sections({ project, canEdit }: { project: Project; canEdit: boolean }) {
  const { data: sections = [], isLoading } = useSections(project.client_slug, project.slug)
  const m = useSectionMutations(project.client_slug, project.slug)
  const [name, setName] = useState('')
  const error = m.create.error ?? m.rename.error ?? m.remove.error ?? m.reorder.error

  function move(from: number, to: number) {
    const ids = sections.map((s) => s.id)
    const [id] = ids.splice(from, 1)
    ids.splice(to, 0, id)
    m.reorder.mutate(ids)
  }

  return (
    <div className="card">
      <h2>Sections</h2>
      <p className="muted small">The top-level menu in the reader sidebar (for example Requirements, Design, Meeting notes).</p>
      {error && <Alert>{formErrors(error).general ?? Object.values(formErrors(error).fields)[0]}</Alert>}
      {isLoading ? (
        <p className="muted">Loading…</p>
      ) : sections.length === 0 ? (
        <p className="muted empty">No sections yet. Documents can also sit at the project's top level.</p>
      ) : (
        <ol className="list">
          {sections.map((s, i) => (
            <SectionRow key={s.id} section={s} index={i} count={sections.length} canEdit={canEdit} onMove={move} m={m} />
          ))}
        </ol>
      )}
      {canEdit && (
        <form className="row add-row" onSubmit={(e) => {
          e.preventDefault()
          m.create.mutate(name, { onSuccess: () => setName('') })
        }}>
          <input aria-label="New section name" placeholder="New section, e.g. Requirements" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn btn-small" disabled={!name.trim() || m.create.isPending}>Add section</button>
        </form>
      )}
    </div>
  )
}

// ------------------------------------------------------------ members

function AddMember({ project, members }: { project: Project; members: Member[] }) {
  const { data: users = [] } = useUsers()
  const m = useMemberMutations(project.client_slug, project.slug)
  const [userId, setUserId] = useState('')
  const [role, setRole] = useState<Member['role']>('editor')
  const taken = new Set(members.map((mm) => mm.user_id))
  const candidates = users.filter((u) => u.is_active && u.role !== 'admin' && !taken.has(u.id))
  const selected = users.find((u) => String(u.id) === userId)
  const errors = m.add.error ? formErrors(m.add.error) : null

  if (candidates.length === 0) return <p className="muted small">Everyone on the team is already here (admins see all projects).</p>

  return (
    <form className="row add-row" onSubmit={(e) => {
      e.preventDefault()
      m.add.mutate({ user_id: Number(userId), role }, { onSuccess: () => setUserId('') })
    }}>
      <select aria-label="Person" value={userId} onChange={(e) => {
        setUserId(e.target.value)
        const u = users.find((x) => String(x.id) === e.target.value)
        if (u?.role === 'viewer') setRole('viewer')
      }}>
        <option value="">Add a person…</option>
        {candidates.map((u) => <option key={u.id} value={u.id}>{u.name ? `${u.name} (${u.email})` : u.email}</option>)}
      </select>
      <select aria-label="Project role" value={role} onChange={(e) => setRole(e.target.value as Member['role'])}>
        <option value="editor" disabled={selected?.role === 'viewer'}>Editor</option>
        <option value="viewer">Viewer</option>
      </select>
      <button className="btn btn-small" disabled={!userId || m.add.isPending}>Add</button>
      {errors && <span className="field-error small">{errors.general ?? Object.values(errors.fields)[0]}</span>}
    </form>
  )
}

function Members({ project, isAdmin }: { project: Project; isAdmin: boolean }) {
  const { data: members = [], isLoading } = useMembers(project.client_slug, project.slug)
  const m = useMemberMutations(project.client_slug, project.slug)
  const error = m.setRole.error ?? m.remove.error

  return (
    <div className="card">
      <h2>People</h2>
      <p className="muted small">
        Editors write, publish and share documents; viewers read and comment. Admins can open every project.
      </p>
      {error && <Alert>{formErrors(error).general ?? Object.values(formErrors(error).fields)[0]}</Alert>}
      {isLoading ? (
        <p className="muted">Loading…</p>
      ) : members.length === 0 ? (
        <p className="muted empty">Nobody added yet{isAdmin ? '' : ' besides admins'}.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Person</th><th>Project role</th><th /></tr></thead>
            <tbody>
              {members.map((mm) => (
                <tr key={mm.id}>
                  <td>
                    <div>{mm.name || mm.email}</div>
                    {mm.name && <div className="muted small">{mm.email}</div>}
                  </td>
                  <td>
                    {isAdmin ? (
                      <select aria-label={`Role of ${mm.email}`} value={mm.role}
                        onChange={(e) => m.setRole.mutate({ id: mm.id, role: e.target.value as Member['role'] })}>
                        <option value="editor" disabled={mm.site_role === 'viewer'}>Editor</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    ) : (
                      <span className="badge">{mm.role}</span>
                    )}
                  </td>
                  <td className="actions">
                    {isAdmin && <ConfirmButton confirmLabel="Remove?" onConfirm={() => m.remove.mutate(mm.id)}>Remove</ConfirmButton>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isAdmin && <AddMember project={project} members={members} />}
    </div>
  )
}

// ------------------------------------------------------------ page

export default function ProjectDetail() {
  const { clientSlug = '', projectSlug = '' } = useParams()
  const { data: me } = useMe()
  const { data: project, isLoading, isError } = useProject(clientSlug, projectSlug)
  const [editing, setEditing] = useState(false)

  if (isLoading) return <p className="muted">Loading…</p>
  if (isError || !project) return <NotFound />
  const isAdmin = !!me?.is_admin
  const canEdit = project.my_role === 'admin' || project.my_role === 'editor'

  return (
    <section>
      <PageHeader
        crumbs={[
          { label: 'Clients', to: '/app/clients' },
          { label: project.client_name, to: `/app/clients/${project.client_slug}` },
          { label: project.name },
        ]}
        title={<>{project.name} {project.status === 'archived' && <span className="badge badge-revoked">archived</span>}</>}
        subtitle={project.description || undefined}
        actions={
          <>
            {project.my_role && <span className="badge">{project.my_role}</span>}
            {isAdmin && !editing && <button className="btn" onClick={() => setEditing(true)}>Settings</button>}
          </>
        }
      />
      {editing && <ProjectSettings project={project} onClose={() => setEditing(false)} />}

      <div className="card muted-card">
        <h2>Documents</h2>
        <p className="muted">Writing, publishing and versions arrive in the next step. Documents will appear under the sections below.</p>
      </div>

      <div className="grid-2 top">
        <Sections project={project} canEdit={canEdit} />
        <Members project={project} isAdmin={isAdmin} />
      </div>
    </section>
  )
}
