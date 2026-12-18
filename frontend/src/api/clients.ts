import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, patch, post } from './client'

export type ProjectRole = 'admin' | 'editor' | 'viewer'

export type ClientT = {
  id: number
  name: string
  slug: string
  logo_url: string
  notes: string
  archived: boolean
  project_count: number
  can_manage_contacts: boolean
  created_at: string
}

export type Contact = { id: number; name: string; email: string; title: string; notes: string; created_at: string }

export type Project = {
  id: number
  name: string
  slug: string
  description: string
  status: 'active' | 'archived'
  client_slug: string
  client_name: string
  my_role: ProjectRole | null
  created_at: string
  updated_at: string
}

export type Section = { id: number; name: string; slug: string; order: number }

export type Member = {
  id: number
  user_id: number
  email: string
  name: string
  site_role: 'admin' | 'member' | 'viewer'
  role: 'editor' | 'viewer'
  created_at: string
}

const c = (slug: string) => `clients/${encodeURIComponent(slug)}`
const p = (client: string, project: string) => `${c(client)}/projects/${encodeURIComponent(project)}`

// ------------------------------------------------------------ queries

export const useClients = (archived = false) =>
  useQuery({ queryKey: ['clients', { archived }], queryFn: () => api<ClientT[]>(`clients${archived ? '?archived=1' : ''}`) })

export const useClient = (slug: string) =>
  useQuery({ queryKey: ['client', slug], queryFn: () => api<ClientT>(c(slug)), retry: false })

export const useContacts = (slug: string) =>
  useQuery({ queryKey: ['contacts', slug], queryFn: () => api<Contact[]>(`${c(slug)}/contacts`) })

export const useMyProjects = () => useQuery({ queryKey: ['projects', 'mine'], queryFn: () => api<Project[]>('projects') })

export const useClientProjects = (slug: string, archived = false) =>
  useQuery({
    queryKey: ['projects', slug, { archived }],
    queryFn: () => api<Project[]>(`${c(slug)}/projects${archived ? '?archived=1' : ''}`),
  })

export const useProject = (client: string, project: string) =>
  useQuery({ queryKey: ['project', client, project], queryFn: () => api<Project>(p(client, project)), retry: false })

export const useSections = (client: string, project: string) =>
  useQuery({ queryKey: ['sections', client, project], queryFn: () => api<Section[]>(`${p(client, project)}/sections`) })

export const useMembers = (client: string, project: string) =>
  useQuery({ queryKey: ['members', client, project], queryFn: () => api<Member[]>(`${p(client, project)}/members`) })

// ------------------------------------------------------------ mutations

function useInvalidate() {
  const qc = useQueryClient()
  return (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }))
}

export function useCreateClient() {
  const inv = useInvalidate()
  return useMutation({
    mutationFn: (body: { name: string; slug?: string; notes?: string }) => post<ClientT>('clients', body),
    onSuccess: () => inv('clients'),
  })
}

export function useUpdateClient(slug: string) {
  const inv = useInvalidate()
  return useMutation({
    mutationFn: (body: Partial<Pick<ClientT, 'name' | 'slug' | 'notes' | 'archived'>>) => patch<ClientT>(c(slug), body),
    onSuccess: () => inv('clients', 'client', 'projects', 'project'),
  })
}

export function useSaveContact(clientSlug: string) {
  const inv = useInvalidate()
  return useMutation({
    mutationFn: ({ id, ...body }: Partial<Contact> & { email: string }) =>
      id ? patch<Contact>(`${c(clientSlug)}/contacts/${id}`, body) : post<Contact>(`${c(clientSlug)}/contacts`, body),
    onSuccess: () => inv('contacts'),
  })
}

export function useDeleteContact(clientSlug: string) {
  const inv = useInvalidate()
  return useMutation({
    mutationFn: (id: number) => api(`${c(clientSlug)}/contacts/${id}`, { method: 'DELETE' }),
    onSuccess: () => inv('contacts'),
  })
}

export function useCreateProject(clientSlug: string) {
  const inv = useInvalidate()
  return useMutation({
    mutationFn: (body: { name: string; slug?: string; description?: string; default_sections?: boolean }) =>
      post<Project>(`${c(clientSlug)}/projects`, body),
    onSuccess: () => inv('projects', 'clients'),
  })
}

export function useUpdateProject(clientSlug: string, projectSlug: string) {
  const inv = useInvalidate()
  return useMutation({
    mutationFn: (body: Partial<Pick<Project, 'name' | 'slug' | 'description' | 'status'>>) =>
      patch<Project>(p(clientSlug, projectSlug), body),
    onSuccess: () => inv('projects', 'project', 'clients'),
  })
}

export function useSectionMutations(clientSlug: string, projectSlug: string) {
  const inv = useInvalidate()
  const base = `${p(clientSlug, projectSlug)}/sections`
  const done = { onSuccess: () => inv('sections') }
  return {
    create: useMutation({ mutationFn: (name: string) => post<Section>(base, { name }), ...done }),
    rename: useMutation({ mutationFn: ({ id, name }: { id: number; name: string }) => patch<Section>(`${base}/${id}`, { name }), ...done }),
    remove: useMutation({ mutationFn: (id: number) => api(`${base}/${id}`, { method: 'DELETE' }), ...done }),
    reorder: useMutation({ mutationFn: (ids: number[]) => post<Section[]>(`${base}/reorder`, { ids }), ...done }),
  }
}

export function useMemberMutations(clientSlug: string, projectSlug: string) {
  const inv = useInvalidate()
  const base = `${p(clientSlug, projectSlug)}/members`
  const done = { onSuccess: () => inv('members') }
  return {
    add: useMutation({ mutationFn: (body: { user_id: number; role: Member['role'] }) => post<Member>(base, body), ...done }),
    setRole: useMutation({ mutationFn: ({ id, role }: { id: number; role: Member['role'] }) => patch<Member>(`${base}/${id}`, { role }), ...done }),
    remove: useMutation({ mutationFn: (id: number) => api(`${base}/${id}`, { method: 'DELETE' }), ...done }),
  }
}
