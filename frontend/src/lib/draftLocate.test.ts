import { describe, expect, it } from 'vitest'
import type { Anchor } from '../api/notes'
import { headingOffsets, locateInDraft } from './draftLocate'

const md = `# Login

## 1. Goals

1. Make checkout **faster**: *fewer* than 3 steps.
2. Users sign in with [email](https://x.test/e) and a
   one-time code.

| Name | Role |
| --- | --- |
| Ana | Admin |

![Login flow](https://res.cloudinary.com/demo/flow.png)

## Intro
`
const at = (a: Partial<Anchor>) => {
  const spot = locateInDraft(md, { block: '', quote: '', prefix: '', suffix: '', ...a })
  return spot && { text: md.slice(spot.from, spot.to), exact: spot.exact }
}

describe('locateInDraft', () => {
  it('finds rendered text through inline Markdown', () => {
    expect(at({ quote: 'Make checkout faster: fewer than 3 steps.' })?.text).toBe('Make checkout **faster**: *fewer* than 3 steps.')
    expect(at({ kind: 'block', quote: 'Users sign in with email and a one-time code.' })?.text)
      .toBe('Users sign in with [email](https://x.test/e) and a\n   one-time code.')
    expect(at({ kind: 'block', quote: 'Ana Admin' })?.text).toBe('Ana | Admin')
  })

  it('finds images by URL', () => {
    expect(at({ kind: 'image', src: 'https://res.cloudinary.com/demo/flow.png', quote: 'Changed alt' })?.text)
      .toBe('![Login flow](https://res.cloudinary.com/demo/flow.png)')
  })

  it('falls back to the section heading when the text changed', () => {
    expect(at({ quote: 'Totally rewritten sentence', block: '1-goals' })).toEqual({ text: '## 1. Goals', exact: false })
  })

  it('returns null when both the text and the section are gone', () => {
    expect(at({ quote: 'Nothing like this', block: 'removed' })).toBeNull()
  })
})

describe('headingOffsets', () => {
  it('maps ids to heading lines and numbers repeats', () => {
    const m = headingOffsets('## A\n\n## A\n')
    expect([...m.keys()]).toEqual(['a', 'a-1'])
    expect(m.get('a-1')).toEqual({ from: 6, to: 10, exact: false })
  })
})
