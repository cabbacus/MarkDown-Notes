import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError, patch, post } from './client'

export type Role = 'admin' | 'member' | 'viewer'

export type Me = {
  id: number
  email: string
  name: string
  role: Role
  is_admin: boolean
  must_change_password: boolean
  note_emails: NoteEmails
  two_factor_enabled: boolean
  recovery_codes_left: number
}

export type NoteEmails = 'instant' | 'daily' | 'off'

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

/** Sign-in step 1. With two-step sign-in on, the answer asks for a code instead of signing in. */
export function useLogin() {
  const setMe = useSetMe()
  return useMutation({
    mutationFn: (body: { email: string; password: string }) =>
      post<Me | { two_factor_required: true }>('auth/login', body),
    onSuccess: (r) => {
      if (!('two_factor_required' in r)) setMe(r)
    },
  })
}

/** Sign-in step 2: authenticator code or recovery code. */
export function useLoginCode() {
  const setMe = useSetMe()
  return useMutation({ mutationFn: (code: string) => post<Me>('auth/login/2fa', { code }), onSuccess: setMe })
}

export function useUpdateMe() {
  const setMe = useSetMe()
  return useMutation({
    mutationFn: (body: { name?: string; note_emails?: NoteEmails }) => patch<Me>('auth/me', body),
    onSuccess: setMe,
  })
}

export type TwoFactorSetup = { secret: string; otpauth_uri: string; qr_image: string }

export function useTwoFactorSetup() {
  return useMutation({ mutationFn: () => post<TwoFactorSetup>('auth/2fa/setup') })
}

export function useTwoFactorEnable() {
  const setMe = useSetMe()
  return useMutation({
    mutationFn: (code: string) => post<{ recovery_codes: string[]; me: Me }>('auth/2fa/enable', { code }),
    onSuccess: (r) => setMe(r.me),
  })
}

export function useTwoFactorDisable() {
  const setMe = useSetMe()
  return useMutation({ mutationFn: (password: string) => post<Me>('auth/2fa/disable', { password }), onSuccess: setMe })
}

export function useNewRecoveryCodes() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (password: string) => post<{ recovery_codes: string[] }>('auth/2fa/recovery-codes', { password }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ME_KEY }),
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
