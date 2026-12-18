import { useState, type FormEvent } from 'react'
import { ROLE_LABELS, useMe, type Role } from '../../api/auth'
import { formErrors } from '../../api/client'
import {
  useCreateInvite,
  useCreateUser,
  useInvites,
  useResendInvite,
  useRevokeInvite,
  useResetTwoFactor, useUpdateUser,
  useUsers,
  type TeamUser,
} from '../../api/team'
import ConfirmButton from '../../components/ConfirmButton'
import PageHeader from '../../components/PageHeader'
import { Alert, Field, PASSWORD_HINT } from '../../components/form'

const ROLES: Role[] = ['admin', 'member', 'viewer']
const ROLE_HELP: Record<Role, string> = {
  admin: 'Everything, including team and settings',
  member: 'Create, edit, publish and share documents',
  viewer: 'Read and comment only',
}

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never'

function RoleSelect({ value, onChange, id, disabled }: { value: Role; onChange: (r: Role) => void; id?: string; disabled?: boolean }) {
  return (
    <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Role)}>
      {ROLES.map((r) => (
        <option key={r} value={r}>
          {ROLE_LABELS[r]}
        </option>
      ))}
    </select>
  )
}

function AddPerson() {
  const [mode, setMode] = useState<'invite' | 'create'>('invite')
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState<Role>('member')
  const [message, setMessage] = useState('')
  const [tempPassword, setTempPassword] = useState('')
  const [done, setDone] = useState<string | null>(null)
  const invite = useCreateInvite()
  const create = useCreateUser()
  const active = mode === 'invite' ? invite : create
  const errors = active.error ? formErrors(active.error) : { fields: {} as Record<string, string> }

  function reset(msg: string) {
    setDone(msg)
    setEmail('')
    setName('')
    setMessage('')
    setTempPassword('')
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    setDone(null)
    if (mode === 'invite') {
      invite.mutate({ email, role, message }, { onSuccess: (i) => reset(`Invite sent to ${i.email}.`) })
    } else {
      create.mutate(
        { email, name, role, temporary_password: tempPassword },
        { onSuccess: (u) => reset(`Account created for ${u.email}. Share the temporary password with them; they'll choose their own at first sign-in.`) },
      )
    }
  }

  return (
    <div className="card">
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'invite'} className={mode === 'invite' ? 'active' : ''} onClick={() => setMode('invite')}>
          Invite by email
        </button>
        <button type="button" role="tab" aria-selected={mode === 'create'} className={mode === 'create' ? 'active' : ''} onClick={() => setMode('create')}>
          Create account directly
        </button>
      </div>
      <p className="muted small">
        {mode === 'invite'
          ? 'They get an email with a one-time link (valid 7 days) to set their name and password.'
          : 'You set a temporary password; they must change it at first sign-in.'}
      </p>
      <form onSubmit={submit} className="stack" noValidate>
        {done && <Alert kind="success">{done}</Alert>}
        <Alert>{errors.general}</Alert>
        <div className="grid-2">
          <Field label="Email" name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} error={errors.fields.email} />
          <div className="field">
            <label htmlFor="new-role">Role</label>
            <RoleSelect id="new-role" value={role} onChange={setRole} />
            <small className="muted">{ROLE_HELP[role]}</small>
          </div>
        </div>
        {mode === 'invite' ? (
          <div className="field">
            <label htmlFor="message">Message (optional)</label>
            <textarea id="message" rows={2} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
        ) : (
          <div className="grid-2">
            <Field label="Name" name="name" value={name} onChange={(e) => setName(e.target.value)} error={errors.fields.name} />
            <Field label="Temporary password" name="temporary_password" type="text" autoComplete="off" required
              value={tempPassword} onChange={(e) => setTempPassword(e.target.value)} error={errors.fields.temporary_password} hint={PASSWORD_HINT} />
          </div>
        )}
        <div>
          <button className="btn btn-primary" disabled={active.isPending}>
            {active.isPending ? 'Working…' : mode === 'invite' ? 'Send invite' : 'Create account'}
          </button>
        </div>
      </form>
    </div>
  )
}

function PendingInvites() {
  const { data: invites = [], isLoading } = useInvites()
  const resend = useResendInvite()
  const revoke = useRevokeInvite()
  const err = resend.error ?? revoke.error

  if (isLoading || invites.length === 0) return null
  return (
    <div className="card">
      <h2>Pending invites</h2>
      {err && <Alert>{formErrors(err).general}</Alert>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Email</th><th>Role</th><th>Status</th><th>Invited by</th><th>Expires</th><th /></tr>
          </thead>
          <tbody>
            {invites.map((i) => (
              <tr key={i.id}>
                <td>{i.email}</td>
                <td>{ROLE_LABELS[i.role]}</td>
                <td><span className={`badge badge-${i.status}`}>{i.status}</span></td>
                <td>{i.invited_by ?? 'Unknown'}</td>
                <td>{fmtDate(i.expires_at)}</td>
                <td className="actions">
                  <button className="btn btn-small" disabled={resend.isPending} onClick={() => resend.mutate(i.id)}>Resend</button>
                  <ConfirmButton onConfirm={() => revoke.mutate(i.id)} confirmLabel="Revoke?">Revoke</ConfirmButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function UserRow({ user, isSelf }: { user: TeamUser; isSelf: boolean }) {
  const update = useUpdateUser()
  const reset2fa = useResetTwoFactor()
  const error = update.error ? formErrors(update.error).general : reset2fa.error ? formErrors(reset2fa.error).general : undefined
  return (
    <tr className={user.is_active ? '' : 'inactive'}>
      <td>
        <div>{user.name || '-'} {isSelf && <span className="badge">you</span>}</div>
        <div className="muted small">{user.email}</div>
        {error && <div className="field-error small">{error}</div>}
      </td>
      <td>
        <RoleSelect value={user.role} disabled={isSelf || update.isPending} onChange={(role) => update.mutate({ id: user.id, role })} />
      </td>
      <td>
        {user.is_active ? <span className="badge badge-pending">active</span> : <span className="badge badge-revoked">disabled</span>}
        {user.must_change_password && <div className="muted small">temporary password</div>}
        {user.two_factor_enabled && <div className="muted small">two-step sign-in</div>}
      </td>
      <td>{fmtDate(user.last_login)}</td>
      <td className="actions">
        {!isSelf && user.two_factor_enabled && (
          <ConfirmButton onConfirm={() => reset2fa.mutate(user.id)} confirmLabel="Turn off their two-step sign-in?">
            Reset 2FA
          </ConfirmButton>
        )}{' '}
        {!isSelf &&
          (user.is_active ? (
            <ConfirmButton onConfirm={() => update.mutate({ id: user.id, is_active: false })} confirmLabel="Disable?">Disable</ConfirmButton>
          ) : (
            <button className="btn btn-small" onClick={() => update.mutate({ id: user.id, is_active: true })}>Enable</button>
          ))}
      </td>
    </tr>
  )
}

export default function Team() {
  const { data: me } = useMe()
  const { data: users = [], isLoading } = useUsers()

  return (
    <section>
      <PageHeader title="Team" subtitle="Invite colleagues, set their role, or disable access. There's no public sign-up." />
      <AddPerson />
      <PendingInvites />
      <div className="card">
        <h2>Members ({users.length})</h2>
        {isLoading ? (
          <p className="muted">Loading…</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Person</th><th>Role</th><th>Status</th><th>Last sign-in</th><th /></tr>
              </thead>
              <tbody>
                {users.map((u) => <UserRow key={u.id} user={u} isSelf={u.id === me?.id} />)}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
