import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, patch, post } from './client'
import { projectPath } from './documents'

export type NoteStatus = 'open' | 'resolved' | 'wont_fix' | 'outdated'
export type Visibility = 'client' | 'internal'
export type AnchorKind = 'text' | 'block' | 'image'
/** Where a note points: selected text, a whole block (quote = start of its text) or an image (src). */
export type Anchor = { block: string; quote: string; prefix: string; suffix: string; kind?: AnchorKind; src?: string }

export type NoteMessage = {
  id: number
  version: string
  author: { name: string; kind: 'team' | 'client'; is_me: boolean }
  body: string
  deleted: boolean
  visibility: Visibility
  created_at: string
  edited_at: string | null
  can_edit: boolean
  can_delete: boolean
}

export type Thread = NoteMessage & {
  document: string
  anchor: Anchor | null
  status: NoteStatus
  resolved_in: string | null
  outdated_in: string | null
  status_changed_at: string | null
  last_activity_at: string
  replies: NoteMessage[]
  can_change_status: boolean
  unread?: boolean
}

export type NoteCreate = {
  body: string
  version?: string
  visibility?: Visibility
  anchor_block?: string
  anchor_quote?: string
  anchor_prefix?: string
  anchor_suffix?: string
  anchor_kind?: AnchorKind
  anchor_src?: string
}

const base = (client: string, project: string, doc: string) =>
  `reader/${projectPath(client, project)}/documents/${encodeURIComponent(doc)}/notes`

export const useNotes = (client: string, project: string, doc: string) =>
  useQuery({ queryKey: ['notes', client, project, doc], queryFn: () => api<Thread[]>(base(client, project, doc)) })

export function useNoteMutations(client: string, project: string, doc: string) {
  const qc = useQueryClient()
  const b = base(client, project, doc)
  const done = {
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notes', client, project, doc] })
      qc.invalidateQueries({ queryKey: ['reader', 'tree'] })
      qc.invalidateQueries({ queryKey: ['inbox'] })
    },
  }
  return {
    create: useMutation({ mutationFn: (body: NoteCreate) => post<Thread>(b, body), ...done }),
    reply: useMutation({
      mutationFn: ({ id, ...body }: { id: number; body: string; visibility?: Visibility }) => post<Thread>(`${b}/${id}/replies`, body),
      ...done,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: { id: number; body?: string; status?: NoteStatus; resolved_in?: string; visibility?: Visibility }) =>
        patch<Thread>(`${b}/${id}`, body),
      ...done,
    }),
    remove: useMutation({ mutationFn: (id: number) => api(`${b}/${id}`, { method: 'DELETE' }), ...done }),
    markRead: useMutation({
      mutationFn: (ids: number[]) => post(`${b}/read`, { ids }),
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: ['inbox'] })
        qc.invalidateQueries({ queryKey: ['notes', client, project, doc] })
      },
    }),
  }
}

// ------------------------------------------------------------ team inbox

export type InboxItem = {
  id: number
  status: NoteStatus
  visibility: Visibility
  unread: boolean
  body: string
  quote: string
  anchor_kind: AnchorKind | null
  section: string // heading the note sits under, or ''
  image: string // image notes: the image URL (http/https only), or ''
  author: { name: string; kind: 'team' | 'client' }
  last: { name: string; kind: 'team' | 'client'; body: string; at: string }
  waiting_on_team: boolean
  reply_count: number
  version: string
  document: { title: string; slug: string; path: string }
  project: { name: string; slug: string }
  client: { name: string; slug: string }
  last_activity_at: string
}

export type InboxFilter = { status?: string; unread?: boolean; client?: string; from?: 'client' }

export const useInbox = (f: InboxFilter) => {
  const q = new URLSearchParams()
  if (f.status) q.set('status', f.status)
  if (f.unread) q.set('unread', '1')
  if (f.client) q.set('client', f.client)
  if (f.from) q.set('from', f.from)
  return useQuery({ queryKey: ['inbox', f], queryFn: () => api<InboxItem[]>(`notes/inbox?${q}`) })
}

export const useInboxCount = (enabled = true) =>
  useQuery({
    queryKey: ['inbox', 'count'],
    queryFn: () => api<{ unread: number }>('notes/inbox/count'),
    enabled,
    refetchInterval: 60_000,
  })
