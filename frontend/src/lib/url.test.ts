import { describe, expect, it } from 'vitest'
import { noteLink, safeNext } from './url'

describe('noteLink', () => {
  it('points at the reader page with the thread id', () => {
    expect(noteLink('https://docs.example.test', { client: 'acme', project: 'portal', doc: 'login' }, 42))
      .toBe('https://docs.example.test/acme/portal/login?note=42')
  })
  it('escapes slugs it does not expect', () => {
    expect(noteLink('http://localhost:5173', { client: 'a b', project: 'p', doc: 'd?x' }, 1))
      .toBe('http://localhost:5173/a%20b/p/d%3Fx?note=1')
  })
})

describe('safeNext', () => {
  it('keeps same-site paths and drops the rest', () => {
    expect(safeNext('/acme/portal?note=3')).toBe('/acme/portal?note=3')
    expect(safeNext('//evil.test')).toBe('/app')
    expect(safeNext('https://evil.test')).toBe('/app')
    expect(safeNext(null)).toBe('/app')
  })
})
