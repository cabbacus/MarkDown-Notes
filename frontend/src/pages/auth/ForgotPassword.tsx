import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useRequestPasswordReset } from '../../api/auth'
import { formErrors } from '../../api/client'
import { Alert, Field } from '../../components/form'
import AuthCard from '../../layouts/AuthCard'

export default function ForgotPassword() {
  const reset = useRequestPasswordReset()
  const [email, setEmail] = useState('')
  const errors = reset.error ? formErrors(reset.error) : { fields: {} as Record<string, string> }

  function submit(e: FormEvent) {
    e.preventDefault()
    reset.mutate(email)
  }

  if (reset.isSuccess) {
    return (
      <AuthCard title="Check your email">
        <p>If <strong>{email}</strong> has an account, we've sent a link to reset the password. It's valid for 2 hours.</p>
        <Link to="/login">Back to sign in</Link>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Reset password" subtitle="We'll email you a link to choose a new password.">
      <form onSubmit={submit} className="stack" noValidate>
        <Alert>{errors.general}</Alert>
        <Field label="Email" name="email" type="email" autoComplete="email" required autoFocus
          value={email} onChange={(e) => setEmail(e.target.value)} error={errors.fields.email} />
        <button className="btn btn-primary" disabled={reset.isPending}>
          {reset.isPending ? 'Sending…' : 'Send reset link'}
        </button>
        <Link to="/login" className="small">Back to sign in</Link>
      </form>
    </AuthCard>
  )
}
