import { describe, expect, it } from 'vitest'
import { allHeadings, headingsOf, opensWithTitle } from './headings'

describe('allHeadings', () => {
  it('gives the ids the reader gives headings', () => {
    const md = [
      '# Login', '## 1. Goals', '## Intro', '#### Intro', '## API_keys / tokens', '## _Italic_ heading',
      '## **Bold** [link](https://x.test)', "## What's next? (v2)", '## Café & Crème',
    ].join('\n\n')
    expect(allHeadings(md).map((h) => h.id)).toEqual([
      'login', '1-goals', 'intro', 'intro-1', 'api_keys--tokens', 'italic-heading', 'bold-link', 'whats-next-v2', 'café--crème',
    ])
  })

  it('skips fenced code and keeps the heading text readable', () => {
    const hs = allHeadings('## Setup\n\n```sh\n# not a heading\n```\n\n### **Run** it')
    expect(hs).toEqual([{ depth: 2, text: 'Setup', id: 'setup' }, { depth: 3, text: 'Run it', id: 'run-it' }])
  })

  it('table of contents keeps levels 1–3 but numbers repeats across all levels', () => {
    const md = '## A\n\n#### Notes\n\n### Notes'
    expect(headingsOf(md).map((h) => h.id)).toEqual(['a', 'notes-1'])
  })
})

describe('opensWithTitle', () => {
  it('matches a leading H1 equal to the title, ignoring emphasis and case', () => {
    expect(opensWithTitle('# **Login** flow\n\nText', 'login flow')).toBe(true)
    expect(opensWithTitle('Intro\n\n# Login flow', 'Login flow')).toBe(false)
    expect(opensWithTitle('# Something else', 'Login flow')).toBe(false)
  })
})
