// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { findAll, searchWords } from './findText'

describe('searchWords', () => {
  it('keeps words of 2+ characters, at most 8', () => {
    expect(searchWords('  a checkout  of guests ')).toEqual(['checkout', 'of', 'guests'])
    expect(searchWords('one two three four five six seven eight nine')).toHaveLength(8)
  })
})

describe('findAll', () => {
  it('finds every word, any case, in document order, skipping buttons', () => {
    document.body.innerHTML = `<div id="r"><h2>Checkout<button>Copy checkout link</button></h2>
      <p>Guest <strong>checkout</strong> and CHECKOUT for guests.</p></div>`
    const hits = findAll(document.getElementById('r')!, ['checkout', 'guest'])
    expect(hits.map((r) => r.toString())).toEqual(['Checkout', 'Guest', 'checkout', 'CHECKOUT', 'guest'])
  })

  it('returns nothing for no words', () => {
    document.body.innerHTML = '<p id="r">text</p>'
    expect(findAll(document.getElementById('r')!, [])).toEqual([])
  })
})
