import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Role } from './auth'
import { api, patch, post } from './client'

export type TeamUser = {
  id: number
  email: string
  name: string
  role: Role
  is_active: boolean
  must_change_password: boolean
  two_factor_enabled: boolean
  last_login: string | null
  date_joined: string
}

export type Invite = {
  id: number
  email: string
  role: Role
  message: string
  status: 'pending' | 'expired' | 'accepted' | 'revoked'
  invited_by: string | null
  expires_at: string
  sent_at: string | null
  created_at: string
}

export function useUsers() {
  return useQuery({ queryKey: ['users'], queryFn: () => api<TeamUser[]>('users') })
}

export function useInvites() {
  return useQuery({ queryKey: ['invites'], queryFn: () => api<Invite[]>('invites') })
}

function useInvalidate(...keys: string[]) {
  const qc = useQueryClient()
  return () => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }))
}

export function useUpdateUser() {
  const invalidate = useInvalidate('users')
  return useMutation({
    mutationFn: ({ id, ...body }: { id: number } & Partial<Pick<TeamUser, 'name' | 'role' | 'is_active'>>) =>
      patch<TeamUser>(`users/${id}`, body),
    onSuccess: invalidate,
  })
}

/** Admin: turn off someone's two-step sign-in (lost phone and recovery codes). */
export function useResetTwoFactor() {
  const invalidate = useInvalidate('users')
  return useMutation({ mutationFn: (id: number) => post<TeamUser>(`users/${id}/reset-2fa`), onSuccess: invalidate })
}

export function useCreateUser() {
  const invalidate = useInvalidate('users', 'invites')
  return useMutation({
    mutationFn: (body: { email: string; name: string; role: Role; temporary_password: string }) =>
      post<TeamUser>('users', body),
    onSuccess: invalidate,
  })
}

export function useCreateInvite() {
  const invalidate = useInvalidate('invites')
  return useMutation({
    mutationFn: (body: { email: string; role: Role; message: string }) => post<Invite>('invites', body),
    onSuccess: invalidate,
  })
}

export function useResendInvite() {
  const invalidate = useInvalidate('invites')
  return useMutation({ mutationFn: (id: number) => post<Invite>(`invites/${id}/resend`), onSuccess: invalidate })
}

export function useRevokeInvite() {
  const invalidate = useInvalidate('invites')
  return useMutation({ mutationFn: (id: number) => post(`invites/${id}/revoke`), onSuccess: invalidate })
}
