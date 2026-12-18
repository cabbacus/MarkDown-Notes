import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ROLE_LABELS, useAcceptInvite, useInviteInfo, useMe } from '../../api/auth'
import { formErrors } from '../../api/client'
import { Alert, Field, PASSWORD_HINT } from '../../components/form'
import AuthCard from '../../layouts/AuthCard'

export default function AcceptInvite() {
  const { token = '' } = useParams()
  const navigate = useNavigate()
  const { data: me } = useMe()
  const info = useInviteInfo(token)
  const accept = useAcceptInvite(token)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const errors = accept.error ? formErrors(accept.error) : { fields: {} as Record<string, string> }

  if (info.isLoading) return <AuthCard title="Checking your invite…">{null}</AuthCard>

  if (info.isError || !info.data) {
    return (
      <AuthCard title="Invite not valid">
        <p>This invite link has expired, was already used, or was replaced by a newer one. Ask your admin to send it again.</p>
        <Link to="/login">Go to sign in</Link>
      </AuthCard>
    )
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    accept.mutate({ name, password }, { onSuccess: () => navigate('/app', { replace: true }) })
  }

  return (
    <AuthCard
      title="Join Inkwell"
      subtitle={
        <>
          {info.data.invited_by ?? 'Your admin'} invited you as <strong>{ROLE_LABELS[info.data.role]}</strong>.
        </>
      }
    >
      {me && <Alert kind="info">You're signed in as {me.email}. Accepting will switch to the new account.</Alert>}
      <form onSubmit={submit} className="stack" noValidate>
        <Alert>{errors.general}</Alert>
        <Field label="Email" name="email" type="email" value={info.data.email} readOnly disabled />
        <Field label="Your name" name="name" autoComplete="name" required autoFocus
          value={name} onChange={(e) => setName(e.target.value)} error={errors.fields.name} />
        <Field label="Choose a password" name="password" type="password" autoComplete="new-password" required
          value={password} onChange={(e) => setPassword(e.target.value)} error={errors.fields.password} hint={PASSWORD_HINT} />
        <button className="btn btn-primary" disabled={accept.isPending}>
          {accept.isPending ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthCard>
  )
}
