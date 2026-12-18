import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useLogin, useLoginCode } from '../../api/auth'
import { ApiError, formErrors } from '../../api/client'
import { Alert, Field } from '../../components/form'
import { safeNext } from '../../lib/url'
import AuthCard from '../../layouts/AuthCard'

export default function Login() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const login = useLogin()
  const loginCode = useLoginCode()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'password' | 'code'>('password')
  const [timedOut, setTimedOut] = useState(false)
  const errors = login.error ? formErrors(login.error) : { fields: {} as Record<string, string> }
  const codeErrors = loginCode.error ? formErrors(loginCode.error) : { fields: {} as Record<string, string> }
  const done = () => navigate(safeNext(params.get('next')), { replace: true })

  function submit(e: FormEvent) {
    e.preventDefault()
    setTimedOut(false)
    login.mutate({ email, password }, {
      onSuccess: (r) => {
        if ('two_factor_required' in r) {
          setStep('code')
          setCode('')
          loginCode.reset()
        } else done()
      },
    })
  }

  function submitCode(e: FormEvent) {
    e.preventDefault()
    loginCode.mutate(code, {
      onSuccess: done,
      onError: (err) => {
        if (err instanceof ApiError && (err.data as { restart?: boolean } | null)?.restart) {
          setStep('password')
          setPassword('')
          setTimedOut(true)
        }
      },
    })
  }

  if (step === 'code') {
    return (
      <AuthCard title="Enter your code" subtitle="Open your authenticator app and enter the 6-digit code for Inkwell.">
        <form onSubmit={submitCode} className="stack" noValidate>
          <Alert>{codeErrors.general}</Alert>
          <Field label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus
            value={code} onChange={(e) => setCode(e.target.value)} error={codeErrors.fields.code}
            hint="Lost your phone? Enter one of your recovery codes instead." />
          <button className="btn btn-primary" disabled={loginCode.isPending || !code.trim()}>
            {loginCode.isPending ? 'Checking…' : 'Sign in'}
          </button>
          <button type="button" className="btn-link small" onClick={() => { setStep('password'); setPassword('') }}>
            Back
          </button>
        </form>
      </AuthCard>
    )
  }

  return (
    <AuthCard title="Sign in" subtitle="Team access only. Ask your admin for an invite.">
      <form onSubmit={submit} className="stack" noValidate>
        {timedOut && <Alert kind="info">Sign-in timed out. Enter your password again.</Alert>}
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
