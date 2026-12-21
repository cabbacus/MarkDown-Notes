import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, patch, post } from './client'

export type DocStatus = 'draft' | 'published' | 'archived'

export type DocListItem = {
  id: number
  title: string
  slug: string
  section_id: number | null
  order: number
  status: DocStatus
  latest_version: string | null
  published_at: string | null
  has_unpublished_changes: boolean
  is_public: boolean
  owner: string | null
  draft_updated_at: string
  created_at: string
}

export type DocDetail = DocListItem & {
  draft_content: string
  draft_revision: number
  draft_updated_by: string | null
  restored_from: string | null
  path: string
  can_edit: boolean
}

export type Version = {
  id: number
  label: string
  seq: number
  major: number
  minor: number
  title: string
  change_note: string
  restored_from: string | null
  published_by: string | null
  created_at: string
}

export type VersionDetail = Version & { content: string }

export type PublishResult = Version & {
  notes: { moved: number; outdated: number; resolved: number }
  notified: string[]
}

export const usePublishInfo = (client: string, project: string, slug: string) =>
  useQuery({
    queryKey: ['publish-info', client, project, slug],
    queryFn: () => api<{ clients: { email: string; name: string }[] }>(`${doc(client, project, slug)}/publish-info`),
  })

export type DocWrite = {
  title?: string
  slug?: string
  section_id?: number | null
  draft_content?: string
  expected_revision?: number
  is_public?: boolean
}

const enc = encodeURIComponent
export const projectPath = (client: string, project: string) => `clients/${enc(client)}/projects/${enc(project)}`
const docs = (client: string, project: string) => `${projectPath(client, project)}/documents`
const doc = (client: string, project: string, slug: string) => `${docs(client, project)}/${enc(slug)}`

export const useDocuments = (client: string, project: string) =>
  useQuery({ queryKey: ['documents', client, project], queryFn: () => api<DocListItem[]>(docs(client, project)) })

export const useDocument = (client: string, project: string, slug: string) =>
  useQuery({
    queryKey: ['document', client, project, slug],
    queryFn: () => api<DocDetail>(doc(client, project, slug)),
    retry: false,
    refetchOnWindowFocus: false, // the editor owns the draft while open
  })

export const useVersions = (client: string, project: string, slug: string) =>
  useQuery({ queryKey: ['versions', client, project, slug], queryFn: () => api<Version[]>(`${doc(client, project, slug)}/versions`) })

export const fetchVersion = (client: string, project: string, slug: string, label: string) =>
  api<VersionDetail>(`${doc(client, project, slug)}/versions/${enc(label)}`)

export const saveDocument = (client: string, project: string, slug: string, body: DocWrite) =>
  patch<DocDetail>(doc(client, project, slug), body)

export function useCreateDocument(client: string, project: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: DocWrite) => post<DocDetail>(docs(client, project), body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  })
}

export function useUploadDocument(client: string, project: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ file, section_id }: { file: File; section_id: number | null }) => {
      const form = new FormData()
      form.append('file', file)
      if (section_id) form.append('section_id', String(section_id))
      return api<DocDetail>(`${docs(client, project)}/upload`, { method: 'POST', body: form })
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  })
}

export function useDocumentMutations(client: string, project: string, slug: string) {
  const qc = useQueryClient()
  const refresh = () => {
    for (const k of ['documents', 'document', 'versions', 'reader']) qc.invalidateQueries({ queryKey: [k] })
  }
  const base = doc(client, project, slug)
  return {
    publish: useMutation({
      mutationFn: (body: { bump: 'minor' | 'major'; change_note: string; resolve_note_ids?: number[]; notify_clients?: boolean }) =>
        post<PublishResult>(`${base}/publish`, body),
      onSuccess: () => {
        refresh()
        qc.invalidateQueries({ queryKey: ['notes'] })
        qc.invalidateQueries({ queryKey: ['inbox'] })
      },
    }),
    restore: useMutation({
      mutationFn: (label: string) => post<DocDetail>(`${base}/versions/${enc(label)}/restore`),
      onSuccess: refresh,
    }),
    remove: useMutation({ mutationFn: () => api(base, { method: 'DELETE' }), onSuccess: refresh }),
  }
}

export function useReorderDocuments(client: string, project: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { section_id: number | null; ids: number[] }) => post<DocListItem[]>(`${docs(client, project)}/reorder`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  })
}

// ------------------------------------------------------------ reader

export type TreeDoc = {
  title: string
  slug: string
  status: DocStatus
  latest_version: string | null
  has_unpublished_changes: boolean
  open_notes: number
  versions: { label: string; created_at: string }[]
}

export type Viewer =
  | { kind: 'team' }
  | { kind: 'public' }
  | { kind: 'client'; email: string; share_id: number; expires_at: string; can_view_history: boolean }

export type ReaderTree = {
  client: { name: string; slug: string }
  project: { name: string; slug: string; description: string }
  can_edit: boolean
  viewer: Viewer
  sections: { id: number; name: string; slug: string; documents: TreeDoc[] }[]
  documents: TreeDoc[]
}

export type ReaderDoc = VersionDetail & {
  document: { title: string; slug: string; path: string; latest_version: string | null; section: string | null }
  is_latest: boolean
  can_edit: boolean
  viewer: Viewer
}

export const useReaderTree = (client: string, project: string) =>
  useQuery({ queryKey: ['reader', 'tree', client, project], queryFn: () => api<ReaderTree>(`reader/${projectPath(client, project)}`), retry: false })

export const useReaderDoc = (client: string, project: string, slug: string | undefined, version: string | undefined) =>
  useQuery({
    queryKey: ['reader', 'doc', client, project, slug, version ?? 'latest'],
    queryFn: () => api<ReaderDoc>(`reader/${projectPath(client, project)}/documents/${enc(slug!)}${version ? `?v=${enc(version)}` : ''}`),
    enabled: !!slug,
    retry: false,
  })

export const resolvePath = (path: string) => api<{ path: string }>(`reader/resolve?path=${enc(path)}`)

// ------------------------------------------------------------ images

export type UploadedImage = { url: string; width: number | null; height: number | null }

export function uploadImage(client: string, project: string, file: File | Blob, document?: string) {
  const form = new FormData()
  form.append('file', file, file instanceof File ? file.name : 'pasted.png')
  if (document) form.append('document', document)
  return api<UploadedImage>(`${projectPath(client, project)}/images`, { method: 'POST', body: form })
}

// ---------------------------------------------------------------- search

export type SearchResult = {
  title: string
  slug: string
  path: string
  client: { name: string; slug: string }
  project: { name: string; slug: string }
  section: string | null
  latest_version: string | null
  in_draft: boolean // the words only appear in unpublished text
  snippet: { before: string; match: string; after: string } | null
}

/** Search one project as the current reader (team or client), or every project (team) when client is empty. */
export const useSearch = (query: string, client?: string, project?: string) =>
  useQuery({
    queryKey: ['search', client ?? '', project ?? '', query],
    queryFn: () => {
      const q = encodeURIComponent(query)
      return api<{ results: SearchResult[] }>(
        client && project ? `reader/${projectPath(client, project)}/search?q=${q}` : `search?q=${q}`,
      )
    },
    enabled: query.trim().length >= 2,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })

export type QuickCreate = {
  client_slug?: string
  new_client_name?: string
  project_slug?: string
  new_project_name?: string
  title?: string
  draft_content: string
  publish?: boolean
}
export type QuickCreated = { client_slug: string; project_slug: string; slug: string; path: string; published: string | null }

/** One step: (optionally) new client + new project + document, optionally published. */
export function useQuickCreate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: QuickCreate) => post<QuickCreated>('documents/quick', body),
    onSuccess: () => ['clients', 'projects', 'documents', 'client'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })),
  })
}
