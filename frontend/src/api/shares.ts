import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, patch, post } from './client'
import { projectPath } from './documents'

export type Share = {
  id: number
  email: string
  name: string
  contact_id: number | null
  documents: { id: number; title: string; slug: string }[]
  message: string
  can_view_history: boolean
  can_see_others_notes: boolean
  require_email_verify: boolean
  expires_at: string
  revoked_at: string | null
  status: 'active' | 'expired' | 'revoked'
  sent_at: string | null
  first_opened_at: string | null
  last_opened_at: string | null
  last_seen_at: string | null
  open_count: number
  created_by: string | null
  created_at: string
  link?: string
}

export type ShareOptions = {
  document_ids?: number[]
  expires_in_days?: number
  can_view_history?: boolean
  can_see_others_notes?: boolean
  require_email_verify?: boolean
  message?: string
}

export type ShareCreate = ShareOptions & { contact_id?: number; email?: string; name?: string; send_email?: boolean }

const base = (client: string, project: string) => `${projectPath(client, project)}/shares`

export const useShares = (client: string, project: string, enabled = true) =>
  useQuery({ queryKey: ['shares', client, project], queryFn: () => api<Share[]>(base(client, project)), enabled })

export function useShareMutations(client: string, project: string) {
  const qc = useQueryClient()
  const done = { onSuccess: () => qc.invalidateQueries({ queryKey: ['shares'] }) }
  const b = base(client, project)
  return {
    create: useMutation({ mutationFn: (body: ShareCreate) => post<Share>(b, body), ...done }),
    update: useMutation({ mutationFn: ({ id, ...body }: ShareOptions & { id: number }) => patch<Share>(`${b}/${id}`, body), ...done }),
    resend: useMutation({
      mutationFn: ({ id, ...body }: { id: number; new_link?: boolean; send_email?: boolean }) => post<Share>(`${b}/${id}/resend`, body),
      ...done,
    }),
    revoke: useMutation({ mutationFn: (id: number) => post<Share>(`${b}/${id}/revoke`), ...done }),
  }
}

export const fetchShareLink = (client: string, project: string, id: number) =>
  api<{ link: string }>(`${base(client, project)}/${id}/link`)

// ------------------------------------------------------------ client side (no login)

export type OpenResult =
  | { redirect: string }
  | { verify: true; email_hint: string; project: string; client: string }

export const openShare = (token: string, next?: string | null) => post<OpenResult>('s/open', { token, next: next || undefined })
export const verifyShare = (token: string, code: string, next?: string | null) =>
  post<{ redirect: string }>('s/verify', { token, code, next: next || undefined })
export const resendShareCode = (token: string) => post<{ email_hint: string }>('s/resend-code', { token })
export const leaveShares = (share_id?: number) => post('s/leave', share_id ? { share_id } : {})

export type MyShare = {
  client: { name: string; slug: string }
  project: { name: string; slug: string }
  share_id: number
  email: string
  expires_at: string
  path: string
}

export const useMyShares = () => useQuery({ queryKey: ['shares', 'mine'], queryFn: () => api<MyShare[]>('s/mine') })
