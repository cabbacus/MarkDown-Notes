import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import {
  useMe, useNewRecoveryCodes, useTwoFactorDisable, useTwoFactorEnable, useTwoFactorSetup, useUpdateMe,
  type Me, type NoteEmails, type TwoFactorSetup,
} from '../../api/auth'
import { formErrors } from '../../api/client'
import { Alert, Field } from '../../components/form'

const NOTE_EMAIL_OPTIONS: { value: NoteEmails; label: string; hint: string }[] = [
  { value: 'instant', label: 'Right away', hint: 'One email for each client note or reply.' },
  { value: 'daily', label: 'Daily summary', hint: 'One email each morning with the last day’s client notes.' },
  { value: 'off', label: 'Off', hint: 'Check the Inbox instead.' },
]

export default function Account() {
  const { data: me } = useMe()
  if (!me) return null
  return (
    <section className="narrow-section stack">
      <h1>Account</h1>
      <Profile me={me} />
      <NoteEmailSetting me={me} />
      <TwoStep me={me} />
      <div className="card">
        <h2>Password</h2>
        <p><Link to="/app/account/password">Change your password</Link></p>
      </div>
    </section>
  )
}

function Profile({ me }: { me: Me }) {
  const update = useUpdateMe()
  const [name, setName] = useState(me.name)
  const errors = update.error ? formErrors(update.error) : { fields: {} as Record<string, string> }
  return (
    <form className="card stack" noValidate onSubmit={(e) => { e.preventDefault(); update.mutate({ name }) }}>
      <h2>Profile</h2>
      <Alert>{errors.general}</Alert>
      {update.isSuccess && <Alert kind="success">Saved.</Alert>}
      <Field label="Email" name="email" value={me.email} disabled hint="Ask an admin to change it." />
      <Field label="Name" name="name" value={name} maxLength={150} onChange={(e) => setName(e.target.value)}
        error={errors.fields.name} hint="Shown on your notes and replies." />
      <div><button className="btn btn-primary" disabled={update.isPending || name === me.name}>Save</button></div>
    </form>
  )
}

function NoteEmailSetting({ me }: { me: Me }) {
  const update = useUpdateMe()
  return (
    <div className="card stack">
      <h2>Client note emails</h2>
      <p className="muted small">When a client writes a note or reply on a project you edit.</p>
      {NOTE_EMAIL_OPTIONS.map((o) => (
        <label key={o.value} className="check">
          <input type="radio" name="note_emails" checked={me.note_emails === o.value} disabled={update.isPending}
            onChange={() => update.mutate({ note_emails: o.value })} />
          <span><strong>{o.label}</strong> <span className="muted small">{o.hint}</span></span>
        </label>
      ))}
      {update.isError && <Alert>{formErrors(update.error).general ?? 'Could not save.'}</Alert>}
    </div>
  )
}

function TwoStep({ me }: { me: Me }) {
  const [codes, setCodes] = useState<string[] | null>(null)
  return (
    <div className="card stack">
      <h2>Two-step sign-in</h2>
      {codes ? (
        <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
      ) : me.two_factor_enabled ? (
        <TwoStepOn me={me} onCodes={setCodes} />
      ) : (
        <TwoStepSetup onCodes={setCodes} />
      )}
    </div>
  )
}

function TwoStepSetup({ onCodes }: { onCodes: (c: string[]) => void }) {
  const setup = useTwoFactorSetup()
  const enable = useTwoFactorEnable()
  const [data, setData] = useState<TwoFactorSetup | null>(null)
  const [code, setCode] = useState('')
  const errors = enable.error ? formErrors(enable.error) : { fields: {} as Record<string, string> }

  if (!data) {
    return (
      <>
        <p>After your password, also enter a code from an authenticator app on your phone
          (Google Authenticator, Microsoft Authenticator, 1Password, Authy…).</p>
        {setup.isError && <Alert>{formErrors(setup.error).general ?? 'Could not start.'}</Alert>}
        <div>
          <button className="btn btn-primary" disabled={setup.isPending}
            onClick={() => setup.mutate(undefined, { onSuccess: setData })}>Turn on</button>
        </div>
      </>
    )
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    enable.mutate(code, { onSuccess: (r) => onCodes(r.recovery_codes) })
  }

  return (
    <form onSubmit={submit} className="stack" noValidate>
      <p>1. Scan this with your authenticator app.</p>
      <img className="qr" alt="QR code for your authenticator app" width={180} height={180}
        src={data.qr_image} />
      <details>
        <summary className="small">Can't scan it?</summary>
        <p className="small">Enter this key in the app: <code className="secret">{data.secret.match(/.{1,4}/g)?.join(' ')}</code></p>
      </details>
      <Alert>{errors.general}</Alert>
      <Field label="2. Enter the 6-digit code it shows" name="code" inputMode="numeric" autoComplete="one-time-code"
        value={code} onChange={(e) => setCode(e.target.value)} error={errors.fields.code} />
      <div className="row">
        <button className="btn btn-primary" disabled={enable.isPending || !code.trim()}>Turn on</button>
        <button type="button" className="btn" onClick={() => { setData(null); setCode('') }}>Cancel</button>
      </div>
    </form>
  )
}

function TwoStepOn({ me, onCodes }: { me: Me; onCodes: (c: string[]) => void }) {
  const disable = useTwoFactorDisable()
  const newCodes = useNewRecoveryCodes()
  const [action, setAction] = useState<'off' | 'codes' | null>(null)
  const [password, setPassword] = useState('')
  const busy = disable.isPending || newCodes.isPending
  const error = action === 'off' ? disable.error : newCodes.error
  const errors = error ? formErrors(error) : { fields: {} as Record<string, string> }

  function submit(e: FormEvent) {
    e.preventDefault()
    const reset = () => { setAction(null); setPassword('') }
    if (action === 'off') disable.mutate(password, { onSuccess: reset })
    else newCodes.mutate(password, { onSuccess: (r) => { reset(); onCodes(r.recovery_codes) } })
  }

  return (
    <>
      <p><span className="badge badge-ok">On</span> You enter a code from your authenticator app when you sign in.</p>
      <p className={`small ${me.recovery_codes_left <= 2 ? 'field-error' : 'muted'}`}>
        {me.recovery_codes_left} recovery code{me.recovery_codes_left === 1 ? '' : 's'} left.
      </p>
      {action ? (
        <form onSubmit={submit} className="stack" noValidate>
          <Alert>{errors.general}</Alert>
          <Field label="Your password" name="password" type="password" autoComplete="current-password" autoFocus
            value={password} onChange={(e) => setPassword(e.target.value)} error={errors.fields.password} />
          <div className="row">
            <button className={`btn ${action === 'off' ? 'btn-danger' : 'btn-primary'}`} disabled={busy || !password}>
              {action === 'off' ? 'Turn off two-step sign-in' : 'Make new recovery codes'}
            </button>
            <button type="button" className="btn" onClick={() => { setAction(null); setPassword('') }}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="row">
          <button className="btn" onClick={() => setAction('codes')}>New recovery codes</button>
          <button className="btn" onClick={() => setAction('off')}>Turn off</button>
        </div>
      )}
    </>
  )
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false)
  const text = codes.join('\n')
  return (
    <>
      <Alert kind="success">Two-step sign-in is on.</Alert>
      <p><strong>Save these recovery codes</strong> somewhere safe, like a password manager. Each one signs you in
        once if you lose your phone. They won't be shown again.</p>
      <pre className="recovery-codes">{text}</pre>
      <div className="row">
        <button className="btn" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <a className="btn" download="inkwell-recovery-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(text + '\n')}`}>Download</a>
        <button className="btn btn-primary" onClick={onDone}>I've saved them</button>
      </div>
    </>
  )
}
