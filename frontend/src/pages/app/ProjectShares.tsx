import { useState, type FormEvent } from 'react'
import { formErrors } from '../../api/client'
import { useContacts, type Project } from '../../api/clients'
import { useDocuments } from '../../api/documents'
import { fetchShareLink, useShareMutations, useShares, type Share } from '../../api/shares'
import ConfirmButton from '../../components/ConfirmButton'
import { Alert } from '../../components/form'

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const EXPIRY = [7, 14, 30, 60, 90, 180, 365]

function ShareForm({ project, onDone }: { project: Project; onDone: (s: Share) => void }) {
  const { data: contacts = [] } = useContacts(project.client_slug)
  const { data: docs = [] } = useDocuments(project.client_slug, project.slug)
  const published = docs.filter((d) => d.latest_version)
  const m = useShareMutations(project.client_slug, project.slug)
  const [who, setWho] = useState<string>('')  // contact id, or "new"
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'all' | 'chosen'>('all')
  const [chosen, setChosen] = useState<number[]>([])
  const [days, setDays] = useState(30)
  const [history, setHistory] = useState(false)
  const [verify, setVerify] = useState(false)
  const [message, setMessage] = useState('')
  const [sendEmail, setSendEmail] = useState(true)
  const errors = m.create.error ? formErrors(m.create.error) : { fields: {} as Record<string, string>, general: undefined }
  const isNew = who === 'new' || contacts.length === 0

  function submit(e: FormEvent) {
    e.preventDefault()
    m.create.mutate({
      ...(isNew ? { email, name } : { contact_id: Number(who) }),
      document_ids: scope === 'chosen' ? chosen : [],
      expires_in_days: days,
      can_view_history: history,
      require_email_verify: verify,
      message,
      send_email: sendEmail,
    }, { onSuccess: onDone })
  }

  return (
    <form className="sub-form stack" onSubmit={submit} noValidate>
      <Alert>{errors.general}</Alert>
      {contacts.length > 0 && (
        <div className="field">
          <label htmlFor="share-who">Share with</label>
          <select id="share-who" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose a contact…</option>
            {contacts.map((c) => <option key={c.id} value={c.id}>{c.name ? `${c.name} (${c.email})` : c.email}</option>)}
            <option value="new">Someone new…</option>
          </select>
          {errors.fields.contact_id && <small className="field-error">{errors.fields.contact_id}</small>}
        </div>
      )}
      {isNew && (
        <div className="grid-2">
          <div className="field">
            <label htmlFor="share-email">Email</label>
            <input id="share-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            {errors.fields.email && <small className="field-error">{errors.fields.email}</small>}
          </div>
          <div className="field">
            <label htmlFor="share-name">Name <span className="muted">(optional)</span></label>
            <input id="share-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        </div>
      )}
      <div className="field">
        <span className="label">Documents</span>
        <label className="check"><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} />
          All published documents in this project (including ones published later)</label>
        <label className="check"><input type="radio" checked={scope === 'chosen'} onChange={() => setScope('chosen')} />
          Only these:</label>
        {scope === 'chosen' && (
          <div className="check-list">
            {published.length === 0 && <span className="muted small">Nothing is published yet.</span>}
            {published.map((d) => (
              <label key={d.id} className="check">
                <input type="checkbox" checked={chosen.includes(d.id)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, d.id] : chosen.filter((x) => x !== d.id))} />
                {d.title} <span className="muted small">{d.latest_version}</span>
              </label>
            ))}
          </div>
        )}
        {errors.fields.document_ids && <small className="field-error">{errors.fields.document_ids}</small>}
      </div>
      <div className="row">
        <label htmlFor="share-days" className="label">Link works for</label>
        <select id="share-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {EXPIRY.map((d) => <option key={d} value={d}>{d} days</option>)}
        </select>
      </div>
      <label className="check"><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} />
        Can see older versions</label>
      <label className="check"><input type="checkbox" checked={verify} onChange={(e) => setVerify(e.target.checked)} />
        Ask for a code sent to their email before opening (safer if the link gets forwarded)</label>
      <div className="field">
        <label htmlFor="share-msg">Message <span className="muted">(optional, goes in the email)</span></label>
        <textarea id="share-msg" rows={2} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
      </div>
      <label className="check"><input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
        Email the link now</label>
      <div className="row">
        <button className="btn btn-primary" disabled={m.create.isPending || (scope === 'chosen' && chosen.length === 0) || (!isNew && !who)}>
          {sendEmail ? 'Share and send' : 'Create link'}
        </button>
      </div>
    </form>
  )
}

function CopyLink({ project, share }: { project: Project; share: Share }) {
  const [done, setDone] = useState(false)
  return (
    <button className="btn btn-small" onClick={async () => {
      const { link } = await fetchShareLink(project.client_slug, project.slug, share.id)
      await navigator.clipboard.writeText(link)
      setDone(true)
      setTimeout(() => setDone(false), 1500)
    }}>{done ? 'Copied' : 'Copy link'}</button>
  )
}

/** When the client first opened the link, how often, and when they last read anything. */
function Opened({ share }: { share: Share }) {
  if (!share.open_count) return <span className="share-opened not-yet small">Not opened yet</span>
  const first = share.first_opened_at ?? share.last_opened_at
  const seen = share.last_seen_at ?? share.last_opened_at
  return (
    <span className="share-opened small">
      {first && <>Opened <time dateTime={first} title={when(first)}>{day(first)}</time></>}
      {share.open_count > 1 && <> · link used {share.open_count}×</>}
      {seen && seen !== first && <> · last read <time dateTime={seen} title={when(seen)}>{when(seen)}</time></>}
    </span>
  )
}

function ShareRow({ project, share }: { project: Project; share: Share }) {
  const m = useShareMutations(project.client_slug, project.slug)
  const active = share.status === 'active'
  return (
    <li className={active ? '' : 'inactive'}>
      <span className="list-main">
        <strong>{share.name || share.email} {!active && <span className="badge badge-revoked">{share.status}</span>}</strong>
        <span className="muted small">
          {share.name && <>{share.email} · </>}
          {share.documents.length ? share.documents.map((d) => d.title).join(', ') : 'All published documents'}
          {share.can_view_history && ' · older versions'}
          {share.require_email_verify && ' · email code'}
        </span>
        <span className="muted small">
          {active ? `Until ${day(share.expires_at)}` : share.revoked_at ? `Turned off ${day(share.revoked_at)}` : `Expired ${day(share.expires_at)}`}
          {share.sent_at && ` · emailed ${day(share.sent_at)}`}
        </span>
        <Opened share={share} />
      </span>
      <span className="row">
        {active && <CopyLink project={project} share={share} />}
        {!share.revoked_at && (
          <button className="btn btn-small" disabled={m.resend.isPending} onClick={() => m.resend.mutate({ id: share.id })}>
            {active ? 'Email again' : 'Renew and send'}
          </button>
        )}
        {active && (
          <ConfirmButton confirmLabel="Old link stops working. OK?" onConfirm={() => m.resend.mutate({ id: share.id, new_link: true })}>
            New link
          </ConfirmButton>
        )}
        {!share.revoked_at && <ConfirmButton confirmLabel="Turn off?" onConfirm={() => m.revoke.mutate(share.id)}>Turn off</ConfirmButton>}
      </span>
    </li>
  )
}

export default function ProjectShares({ project }: { project: Project }) {
  const { data: shares = [], isLoading } = useShares(project.client_slug, project.slug)
  const [adding, setAdding] = useState(false)
  const [created, setCreated] = useState<Share>()
  const active = shares.filter((s) => s.status === 'active')
  const old = shares.filter((s) => s.status !== 'active')
  const opened = active.filter((s) => s.open_count > 0).length

  return (
    <div className="card">
      <div className="row spread">
        <h2>Client access</h2>
        {!adding && <button className="btn btn-small btn-primary" onClick={() => { setAdding(true); setCreated(undefined) }}>Share with client</button>}
      </div>
      <p className="muted small">
        Clients open a private link: no account needed. They can read published documents and add notes, never edit.
      </p>
      {adding && <ShareForm project={project} onDone={(s) => { setAdding(false); setCreated(s) }} />}
      {adding && <button className="btn btn-small" onClick={() => setAdding(false)}>Cancel</button>}
      {created?.link && (
        <div className="alert alert-success">
          Shared with {created.email}.{' '}
          Link: <code className="break">{created.link}</code>{' '}
          <button className="btn-link" onClick={() => navigator.clipboard.writeText(created.link!)}>Copy</button>
        </div>
      )}
      {isLoading ? <p className="muted">Loading…</p> : shares.length === 0 ? (
        <p className="muted empty">Not shared with anyone yet.</p>
      ) : (
        <>
          {active.length > 0 && (
            <p className="share-summary small" aria-live="polite">
              <strong>{opened} of {active.length}</strong> active {active.length === 1 ? 'link' : 'links'} opened
            </p>
          )}
          <ol className="list">{active.map((s) => <ShareRow key={s.id} project={project} share={s} />)}</ol>
          {old.length > 0 && (
            <details className="small">
              <summary className="muted">{old.length} expired or turned off</summary>
              <ol className="list">{old.map((s) => <ShareRow key={s.id} project={project} share={s} />)}</ol>
            </details>
          )}
        </>
      )}
    </div>
  )
}
