import { useQuery } from '@tanstack/react-query'
import { api } from './client'

export type Health = { status: 'ok' | 'degraded'; database: boolean; version: string }

export function useHealth() {
  return useQuery({ queryKey: ['health'], queryFn: () => api<Health>('health') })
}
