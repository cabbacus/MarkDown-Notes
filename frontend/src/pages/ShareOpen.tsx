import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { formErrors } from '../api/client'
import { openShare, resendShareCode, verifyShare, type OpenResult } from '../api/shares'
import { Alert, Field } from '../components/form'
import AuthCard from '../layouts/AuthCard'

/** /s/:token — check the link, ask for the email code if needed, then go to the reader. */
export default function ShareOpen() {
  const { token = '' } = useParams()
  const [params] = useSearchParams()
  const next = params.get('next') // e.g. from a 'new reply' email; the server keeps it inside the shared project
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [state, setState] = useState<'checking' | 'invalid' | 'verify'>('checking')
  const [info, setInfo] = useState<Extract<OpenResult, { verify: true }>>()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [busy, setBusy] = useState(false)
  const started = useRef(false)

  const go = (path: string) => {
    qc.invalidateQueries({ queryKey: ['reader'] })
    qc.invalidateQueries({ queryKey: ['shares', 'mine'] })
    navigate(path, { replace: true }) // also drops the token from the address bar and history
  }

  useEffect(() => {
    if (started.current) return // StrictMode runs effects twice in dev
    started.current = true
    openShare(token, next).then(
      (r) => {
        if ('redirect' in r) go(r.redirect)
        else {
          setInfo(r)
          setState('verify')
        }
      },
      () => setState('invalid'),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      go((await verifyShare(token, code, next)).redirect)
    } catch (err) {
      const f = formErrors(err)
      setError(f.fields.code ?? f.general)
    } finally {
      setBusy(false)
    }
  }

  if (state === 'checking') return <div className="center-page muted">Opening…</div>
  if (state === 'invalid') {
    return (
      <AuthCard title="Link not valid">
        <p className="muted">This link isn't valid. It may have expired or been turned off. Ask the person who sent it for a new one.</p>
      </AuthCard>
    )
  }
  return (
    <AuthCard title="Check your email">
      <form className="stack" onSubmit={submit} noValidate>
        <p className="muted">
          To open <strong>{info?.project}</strong> ({info?.client}), enter the 6-digit code we sent to <strong>{info?.email_hint}</strong>.
        </p>
        <Alert>{error}</Alert>
        {notice && <div className="alert alert-success">{notice}</div>}
        <Field label="Code" name="code" value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
          autoFocus onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        <button className="btn btn-primary" disabled={busy || code.length !== 6}>Open</button>
        <button type="button" className="btn-link small" onClick={() => resendShareCode(token).then(
          () => setNotice('If a minute has passed, a new code is on its way.'),
          () => setState('invalid'),
        )}>Send a new code</button>
      </form>
    </AuthCard>
  )
}
