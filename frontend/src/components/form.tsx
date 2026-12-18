import type { InputHTMLAttributes, ReactNode } from 'react'

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string
  error?: string
  hint?: ReactNode
}

export function Field({ label, error, hint, id, ...input }: FieldProps) {
  const fieldId = id ?? input.name
  return (
    <div className="field">
      <label htmlFor={fieldId}>{label}</label>
      <input id={fieldId} aria-invalid={error ? true : undefined} aria-describedby={error ? `${fieldId}-error` : undefined} {...input} />
      {hint && !error && <small className="muted">{hint}</small>}
      {error && (
        <small id={`${fieldId}-error`} className="field-error">
          {error}
        </small>
      )}
    </div>
  )
}

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'success' | 'info'; children: ReactNode }) {
  if (!children) return null
  return (
    <div className={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}

export const PASSWORD_HINT = 'At least 10 characters; not too common or similar to your email.'
