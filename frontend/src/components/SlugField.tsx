import { SITE_HOST, SLUG_RE } from '../lib/slug'

/**
 * Web-address part of a client/project. Follows the name automatically until
 * the user types in it (`touched`). Empty = let the server generate it.
 */
export default function SlugField({
  value,
  onChange,
  prefix,
  error,
  id = 'slug',
  label = 'Web address',
}: {
  value: string
  onChange: (value: string, touched: boolean) => void
  prefix: string // e.g. "" for a client, "acme/" for a project
  error?: string
  id?: string
  label?: string
}) {
  const invalid = value !== '' && !SLUG_RE.test(value)
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="slug-input">
        <span className="slug-prefix">{SITE_HOST}/{prefix}</span>
        <input
          id={id}
          value={value}
          spellCheck={false}
          autoCapitalize="off"
          maxLength={80}
          aria-invalid={invalid || error ? true : undefined}
          onChange={(e) => onChange(e.target.value.toLowerCase(), true)}
        />
      </div>
      {error ? (
        <small className="field-error">{error}</small>
      ) : invalid ? (
        <small className="field-error">Lowercase letters, numbers and hyphens only; no hyphen at the start or end.</small>
      ) : (
        <small className="muted">Used in shared links. Changing it later keeps old links working.</small>
      )}
    </div>
  )
}
