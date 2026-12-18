import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { useConfirmPasswordReset } from '../../api/auth'
import { formErrors } from '../../api/client'
import { Alert, Field, PASSWORD_HINT } from '../../components/form'
import AuthCard from '../../layouts/AuthCard'

export default function ResetPassword() {
  const { uid = '', token = '' } = useParams()
  const confirm = useConfirmPasswordReset()
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [mismatch, setMismatch] = useState(false)
  const errors = confirm.error ? formErrors(confirm.error) : { fields: {} as Record<string, string> }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (password !== repeat) return setMismatch(true)
    setMismatch(false)
    confirm.mutate({ uid, token, new_password: password })
  }

  if (confirm.isSuccess) {
    return (
      <AuthCard title="Password updated">
        <p>You can now sign in with your new password.</p>
        <Link to="/login" className="btn btn-primary">Sign in</Link>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Choose a new password">
      <form onSubmit={submit} className="stack" noValidate>
        <Alert>
          {errors.general}
          {errors.general && (
            <>
              {' '}
              <Link to="/forgot-password">Request a new link</Link>
            </>
          )}
        </Alert>
        <Field label="New password" name="new_password" type="password" autoComplete="new-password" required autoFocus
          value={password} onChange={(e) => setPassword(e.target.value)} error={errors.fields.new_password} hint={PASSWORD_HINT} />
        <Field label="Repeat new password" name="repeat" type="password" autoComplete="new-password" required
          value={repeat} onChange={(e) => setRepeat(e.target.value)} error={mismatch ? "Passwords don't match." : undefined} />
        <button className="btn btn-primary" disabled={confirm.isPending}>
          {confirm.isPending ? 'Saving…' : 'Save password'}
        </button>
      </form>
    </AuthCard>
  )
}
