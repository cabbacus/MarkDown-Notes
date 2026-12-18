import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMe } from '../../api/auth'
import { formErrors } from '../../api/client'
import { useClients, useCreateClient } from '../../api/clients'
import { Alert, Field } from '../../components/form'
import PageHeader from '../../components/PageHeader'
import EmptyState from '../../components/EmptyState'
import Icon from '../../components/Icon'
import SlugField from '../../components/SlugField'
import { slugify } from '../../lib/slug'

function NewClientForm({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate()
  const create = useCreateClient()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [notes, setNotes] = useState('')
  const errors = create.error ? formErrors(create.error) : { fields: {} as Record<string, string> }

  function submit(e: FormEvent) {
    e.preventDefault()
    create.mutate({ name, slug, notes }, { onSuccess: (c) => navigate(`/app/clients/${c.slug}`) })
  }

  return (
    <form className="card stack" onSubmit={submit} noValidate>
      <h2>New client</h2>
      <Alert>{errors.general}</Alert>
      <Field label="Client name" name="name" required autoFocus value={name} error={errors.fields.name}
        onChange={(e) => {
          setName(e.target.value)
          if (!slugTouched) setSlug(slugify(e.target.value))
        }} />
      <SlugField value={slug} prefix="" error={errors.fields.slug}
        onChange={(v, touched) => { setSlug(v); setSlugTouched(touched) }} />
      <div className="field">
        <label htmlFor="notes">Notes (team only)</label>
        <textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <div className="row">
        <button className="btn btn-primary" disabled={create.isPending}>{create.isPending ? 'Creating…' : 'Create client'}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
    </form>
  )
}

export default function Clients() {
  const { data: me } = useMe()
  const [showArchived, setShowArchived] = useState(false)
  const [creating, setCreating] = useState(false)
  const { data: clients = [], isLoading } = useClients(showArchived)

  return (
    <section>
      <PageHeader
        title="Clients"
        subtitle={me?.is_admin ? 'Every client and their projects.' : 'Clients of the projects you work on.'}
        actions={me?.is_admin && !creating && <button className="btn btn-primary" onClick={() => setCreating(true)}>New client</button>}
      />
      {creating && <NewClientForm onDone={() => setCreating(false)} />}

      <div className="card">
        <div className="row spread">
          <h2>{showArchived ? 'All clients' : 'Active clients'}</h2>
          <label className="check">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
          </label>
        </div>
        {isLoading ? (
          <p className="muted">Loading…</p>
        ) : clients.length === 0 ? (
          <EmptyState icon="building" title="No clients yet"
            actions={me?.is_admin && !creating && (
              <>
                <button className="btn btn-primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} /> New client</button>
                <Link to="/app/new" className="btn"><Icon name="file" size={16} /> Start with a document</Link>
              </>
            )}>
            {me?.is_admin
              ? 'A client holds projects, and projects hold documents. Create one here, or start a document and create both in one go.'
              : 'Ask an admin to add you to a project.'}
          </EmptyState>
        ) : (
          <ul className="list">
            {clients.map((c) => (
              <li key={c.id}>
                <Link to={`/app/clients/${c.slug}`} className="list-main">
                  <strong>{c.name}</strong>
                  <span className="muted small">{c.slug}</span>
                </Link>
                <span className="muted small">
                  {c.project_count} project{c.project_count === 1 ? '' : 's'}
                  {c.archived && <> · <span className="badge badge-revoked">archived</span></>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
