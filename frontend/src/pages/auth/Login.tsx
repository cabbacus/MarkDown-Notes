import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useLogin } from '../../api/auth'
import { formErrors } from '../../api/client'
import { Alert, Field } from '../../components/form'
import { safeNext } from '../../lib/url'
import AuthCard from '../../layouts/AuthCard'

export default function Login() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const login = useLogin()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const errors = login.error ? formErrors(login.error) : { fields: {} as Record<string, string> }

  function submit(e: FormEvent) {
    e.preventDefault()
    login.mutate({ email, password }, { onSuccess: () => navigate(safeNext(params.get('next')), { replace: true }) })
  }

  return (
    <AuthCard title="Sign in" subtitle="Team access only. Ask your admin for an invite.">
      <form onSubmit={submit} className="stack" noValidate>
        <Alert>{errors.general}</Alert>
        <Field label="Email" name="email" type="email" autoComplete="email" required autoFocus
          value={email} onChange={(e) => setEmail(e.target.value)} error={errors.fields.email} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required
          value={password} onChange={(e) => setPassword(e.target.value)} error={errors.fields.password} />
        <button className="btn btn-primary" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </button>
        <Link to="/forgot-password" className="small">Forgot your password?</Link>
      </form>
    </AuthCard>
  )
}
