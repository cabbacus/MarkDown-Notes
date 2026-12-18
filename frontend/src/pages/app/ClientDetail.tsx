import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMe } from '../../api/auth'
import { formErrors } from '../../api/client'
import {
  useClient,
  useClientProjects,
  useContacts,
  useCreateProject,
  useDeleteContact,
  useSaveContact,
  useUpdateClient,
  type ClientT,
  type Contact,
} from '../../api/clients'
import ConfirmButton from '../../components/ConfirmButton'
import { Alert, Field } from '../../components/form'
import PageHeader from '../../components/PageHeader'
import SlugField from '../../components/SlugField'
import { slugify } from '../../lib/slug'
import NotFound from '../NotFound'

// ------------------------------------------------------------ client settings (admin)

function ClientSettings({ client, onClose }: { client: ClientT; onClose: () => void }) {
  const navigate = useNavigate()
  const update = useUpdateClient(client.slug)
  const [name, setName] = useState(client.name)
  const [slug, setSlug] = useState(client.slug)
  const [notes, setNotes] = useState(client.notes)
  const errors = update.error ? formErrors(update.error) : { fields: {} as Record<string, string> }

  function submit(e: FormEvent) {
    e.preventDefault()
    update.mutate({ name, slug, notes }, {
      onSuccess: (c) => {
        onClose()
        if (c.slug !== client.slug) navigate(`/app/clients/${c.slug}`, { replace: true })
      },
    })
  }

  return (
    <form className="card stack" onSubmit={submit} noValidate>
      <h2>Client settings</h2>
      <Alert>{errors.general}</Alert>
      <Field label="Client name" name="name" value={name} onChange={(e) => setName(e.target.value)} error={errors.fields.name} />
      <SlugField value={slug} prefix="" error={errors.fields.slug} onChange={(v) => setSlug(v)} />
      <div className="field">
        <label htmlFor="client-notes">Notes (team only)</label>
        <textarea id="client-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <div className="row">
        <button className="btn btn-primary" disabled={update.isPending}>Save</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <span className="spacer" />
        {client.archived ? (
          <button type="button" className="btn" onClick={() => update.mutate({ archived: false }, { onSuccess: onClose })}>Restore client</button>
        ) : (
          <ConfirmButton className="btn" confirmLabel="Archive client?" onConfirm={() => update.mutate({ archived: true }, { onSuccess: onClose })}>
            Archive client
          </ConfirmButton>
        )}
      </div>
    </form>
  )
}

// ------------------------------------------------------------ projects

function NewProjectForm({ client, onDone }: { client: ClientT; onDone: () => void }) {
  const navigate = useNavigate()
  const create = useCreateProject(client.slug)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [touched, setTouched] = useState(false)
  const [description, setDescription] = useState('')
  const [defaults, setDefaults] = useState(true)
  const errors = create.error ? formErrors(create.error) : { fields: {} as Record<string, string> }

  function submit(e: FormEvent) {
    e.preventDefault()
    create.mutate({ name, slug, description, default_sections: defaults }, {
      onSuccess: (p) => navigate(`/app/${client.slug}/${p.slug}`),
    })
  }

  return (
    <form className="stack sub-form" onSubmit={submit} noValidate>
      <Alert>{errors.general}</Alert>
      <Field label="Project name" name="project-name" autoFocus value={name} error={errors.fields.name}
        onChange={(e) => { setName(e.target.value); if (!touched) setSlug(slugify(e.target.value)) }} />
      <SlugField id="project-slug" value={slug} prefix={`${client.slug}/`} error={errors.fields.slug}
        onChange={(v, t) => { setSlug(v); setTouched(t) }} />
      <div className="field">
        <label htmlFor="project-desc">Description (optional)</label>
        <textarea id="project-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <label className="check">
        <input type="checkbox" checked={defaults} onChange={(e) => setDefaults(e.target.checked)} />
        Start from the template: sections Requirements, Design, Meeting notes and a draft Requirements document
      </label>
      <div className="row">
        <button className="btn btn-primary" disabled={create.isPending}>{create.isPending ? 'Creating…' : 'Create project'}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
    </form>
  )
}

function Projects({ client, isAdmin }: { client: ClientT; isAdmin: boolean }) {
  const [showArchived, setShowArchived] = useState(false)
  const [creating, setCreating] = useState(false)
  const { data: projects = [], isLoading } = useClientProjects(client.slug, showArchived)

  return (
    <div className="card">
      <div className="row spread">
        <h2>Projects</h2>
        <div className="row">
          <label className="check small">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Archived
          </label>
          {isAdmin && !creating && <button className="btn btn-small" onClick={() => setCreating(true)}>New project</button>}
        </div>
      </div>
      {creating && <NewProjectForm client={client} onDone={() => setCreating(false)} />}
      {isLoading ? (
        <p className="muted">Loading…</p>
      ) : projects.length === 0 ? (
        <p className="muted empty">No projects{showArchived ? '' : ' yet'}.</p>
      ) : (
        <ul className="list">
          {projects.map((p) => (
            <li key={p.id}>
              <Link to={`/app/${client.slug}/${p.slug}`} className="list-main">
                <strong>{p.name}</strong>
                <span className="muted small">{client.slug}/{p.slug}</span>
              </Link>
              <span className="row small">
                {p.status === 'archived' && <span className="badge badge-revoked">archived</span>}
                {p.my_role && <span className="badge">{p.my_role}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ------------------------------------------------------------ contacts

function ContactForm({ clientSlug, contact, onDone }: { clientSlug: string; contact?: Contact; onDone: () => void }) {
  const save = useSaveContact(clientSlug)
  const [name, setName] = useState(contact?.name ?? '')
  const [email, setEmail] = useState(contact?.email ?? '')
  const [title, setTitle] = useState(contact?.title ?? '')
  const errors = save.error ? formErrors(save.error) : { fields: {} as Record<string, string> }

  function submit(e: FormEvent) {
    e.preventDefault()
    save.mutate({ id: contact?.id, name, email, title }, { onSuccess: onDone })
  }

  return (
    <form className="stack sub-form" onSubmit={submit} noValidate>
      <Alert>{errors.general}</Alert>
      <div className="grid-3">
        <Field label="Name" name="contact-name" value={name} onChange={(e) => setName(e.target.value)} error={errors.fields.name} autoFocus />
        <Field label="Email" name="contact-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} error={errors.fields.email} />
        <Field label="Job title" name="contact-title" value={title} onChange={(e) => setTitle(e.target.value)} error={errors.fields.title} />
      </div>
      <div className="row">
        <button className="btn btn-primary btn-small" disabled={save.isPending}>{contact ? 'Save' : 'Add contact'}</button>
        <button type="button" className="btn btn-small" onClick={onDone}>Cancel</button>
      </div>
    </form>
  )
}

function Contacts({ client }: { client: ClientT }) {
  const { data: contacts = [], isLoading } = useContacts(client.slug)
  const remove = useDeleteContact(client.slug)
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const canEdit = client.can_manage_contacts

  return (
    <div className="card">
      <div className="row spread">
        <h2>Contacts</h2>
        {canEdit && editing === null && <button className="btn btn-small" onClick={() => setEditing('new')}>Add contact</button>}
      </div>
      <p className="muted small">People at {client.name}. You'll share documents with them by email (no login needed).</p>
      {editing === 'new' && <ContactForm clientSlug={client.slug} onDone={() => setEditing(null)} />}
      {isLoading ? (
        <p className="muted">Loading…</p>
      ) : contacts.length === 0 ? (
        <p className="muted empty">No contacts yet.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Title</th><th /></tr></thead>
            <tbody>
              {contacts.map((ct) =>
                editing === ct.id ? (
                  <tr key={ct.id}><td colSpan={4}><ContactForm clientSlug={client.slug} contact={ct} onDone={() => setEditing(null)} /></td></tr>
                ) : (
                  <tr key={ct.id}>
                    <td>{ct.name || '-'}</td>
                    <td><a href={`mailto:${ct.email}`}>{ct.email}</a></td>
                    <td>{ct.title || '-'}</td>
                    <td className="actions">
                      {canEdit && (
                        <>
                          <button className="btn btn-small" onClick={() => setEditing(ct.id)}>Edit</button>
                          <ConfirmButton confirmLabel="Remove?" onConfirm={() => remove.mutate(ct.id)}>Remove</ConfirmButton>
                        </>
                      )}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------ page

export default function ClientDetail() {
  const { clientSlug = '' } = useParams()
  const { data: me } = useMe()
  const { data: client, isLoading, isError } = useClient(clientSlug)
  const [editing, setEditing] = useState(false)

  if (isLoading) return <p className="muted">Loading…</p>
  if (isError || !client) return <NotFound />
  const isAdmin = !!me?.is_admin

  return (
    <section>
      <PageHeader
        crumbs={[{ label: 'Clients', to: '/app/clients' }, { label: client.name }]}
        title={<>{client.name} {client.archived && <span className="badge badge-revoked">archived</span>}</>}
        subtitle={client.notes || undefined}
        actions={isAdmin && !editing && <button className="btn" onClick={() => setEditing(true)}>Settings</button>}
      />
      {editing && <ClientSettings client={client} onClose={() => setEditing(false)} />}
      <Projects client={client} isAdmin={isAdmin} />
      <Contacts client={client} />
    </section>
  )
}
