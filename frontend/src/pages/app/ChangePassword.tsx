import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useChangePassword, useMe } from '../../api/auth'
import { formErrors } from '../../api/client'
import { Alert, Field, PASSWORD_HINT } from '../../components/form'

export default function ChangePassword() {
  const { data: me } = useMe()
  const change = useChangePassword()
  const navigate = useNavigate()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [mismatch, setMismatch] = useState(false)
  const errors = change.error ? formErrors(change.error) : { fields: {} as Record<string, string> }
  const forced = me?.must_change_password

  function submit(e: FormEvent) {
    e.preventDefault()
    if (next !== repeat) return setMismatch(true)
    setMismatch(false)
    change.mutate(
      { current_password: current, new_password: next },
      {
        onSuccess: () => {
          setCurrent('')
          setNext('')
          setRepeat('')
          if (forced) navigate('/app', { replace: true })
        },
      },
    )
  }

  return (
    <section className="narrow-section">
      <h1>Change password</h1>
      {forced && <Alert kind="info">Your account was created with a temporary password. Choose your own to continue.</Alert>}
      {change.isSuccess && !forced && <Alert kind="success">Password changed. Other devices have been signed out.</Alert>}
      <form onSubmit={submit} className="card stack" noValidate>
        <Alert>{errors.general}</Alert>
        <Field label={forced ? 'Temporary password' : 'Current password'} name="current_password" type="password"
          autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)}
          error={errors.fields.current_password} />
        <Field label="New password" name="new_password" type="password" autoComplete="new-password" required
          value={next} onChange={(e) => setNext(e.target.value)} error={errors.fields.new_password} hint={PASSWORD_HINT} />
        <Field label="Repeat new password" name="repeat" type="password" autoComplete="new-password" required
          value={repeat} onChange={(e) => setRepeat(e.target.value)} error={mismatch ? "Passwords don't match." : undefined} />
        <button className="btn btn-primary" disabled={change.isPending}>
          {change.isPending ? 'Saving…' : 'Change password'}
        </button>
      </form>
    </section>
  )
}
