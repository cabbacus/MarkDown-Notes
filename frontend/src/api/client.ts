// Small fetch wrapper for the Django API.
// Same origin (Vite proxy in dev, Django in prod) → session cookie is sent automatically.

export class ApiError extends Error {
  status: number
  data: unknown
  constructor(status: number, data: unknown) {
    super(`API error ${status}`)
    this.status = status
    this.data = data
  }
}

function getCookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.split('=')[1]
}

let csrfPromise: Promise<unknown> | null = null
async function ensureCsrf() {
  if (getCookie('csrftoken')) return
  csrfPromise ??= fetch('/api/auth/csrf', { credentials: 'same-origin' })
  await csrfPromise
  csrfPromise = null
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase()
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    await ensureCsrf()
    const csrf = getCookie('csrftoken')
    if (csrf) headers.set('X-CSRFToken', decodeURIComponent(csrf))
  }

  const res = await fetch(`/api/${path.replace(/^\//, '')}`, {
    ...init,
    method,
    headers,
    credentials: 'same-origin',
  })
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null
  if (!res.ok) throw new ApiError(res.status, data)
  return data as T
}

export const post = <T>(path: string, body?: unknown) =>
  api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })

export const patch = <T>(path: string, body: unknown) =>
  api<T>(path, { method: 'PATCH', body: JSON.stringify(body) })

/** DRF error → { general, fields } for forms. */
export function formErrors(err: unknown): { general?: string; fields: Record<string, string> } {
  if (!(err instanceof ApiError)) return { general: 'Network error. Check your connection.', fields: {} }
  if (err.status === 429) return { general: 'Too many attempts. Wait a minute and try again.', fields: {} }
  const data = (err.data ?? {}) as Record<string, unknown>
  const fields: Record<string, string> = {}
  let general: string | undefined
  for (const [key, value] of Object.entries(data)) {
    const msg = Array.isArray(value) ? value.join(' ') : String(value)
    if (key === 'detail' || key === 'non_field_errors') general = msg
    else fields[key] = msg
  }
  if (!general && Object.keys(fields).length === 0) general = `Something went wrong (${err.status}).`
  return { general, fields }
}
