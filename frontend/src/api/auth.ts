import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, post } from './client'

export type Role = 'admin' | 'member' | 'viewer'

export type Me = {
  id: number
  email: string
  name: string
  role: Role
  is_admin: boolean
  must_change_password: boolean
}

export type InviteInfo = { email: string; role: Role; invited_by: string | null; expires_at: string }

export const ROLE_LABELS: Record<Role, string> = { admin: 'Admin', member: 'Member', viewer: 'Viewer' }

const ME_KEY = ['me']

/** Signed-in user, or null when signed out. */
export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await api<Me>('auth/me')
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return null
        throw e
      }
    },
    staleTime: 60_000,
  })
}

function useSetMe() {
  const qc = useQueryClient()
  return (me: Me | null) => {
    if (me === null) qc.clear()
    qc.setQueryData(ME_KEY, me)
  }
}

export function useLogin() {
  const setMe = useSetMe()
  return useMutation({
    mutationFn: (body: { email: string; password: string }) => post<Me>('auth/login', body),
    onSuccess: setMe,
  })
}

export function useLogout() {
  const setMe = useSetMe()
  return useMutation({ mutationFn: () => post('auth/logout'), onSuccess: () => setMe(null) })
}

export function useChangePassword() {
  const setMe = useSetMe()
  return useMutation({
    mutationFn: (body: { current_password: string; new_password: string }) => post<Me>('auth/password/change', body),
    onSuccess: setMe,
  })
}

export function useRequestPasswordReset() {
  return useMutation({ mutationFn: (email: string) => post('auth/password/reset', { email }) })
}

export function useConfirmPasswordReset() {
  return useMutation({
    mutationFn: (body: { uid: string; token: string; new_password: string }) =>
      post('auth/password/reset/confirm', body),
  })
}

export function useInviteInfo(token: string) {
  return useQuery({
    queryKey: ['invite', token],
    queryFn: () => api<InviteInfo>(`auth/invites/${encodeURIComponent(token)}`),
    retry: false,
  })
}

export function useAcceptInvite(token: string) {
  const setMe = useSetMe()
  return useMutation({
    mutationFn: (body: { name: string; password: string }) =>
      post<Me>(`auth/invites/${encodeURIComponent(token)}`, body),
    onSuccess: setMe,
  })
}
