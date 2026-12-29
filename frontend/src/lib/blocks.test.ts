// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { anchorForBlock, blockAt, blockText, findBlock, headingFor, listBlocks } from './blocks'
import { rangeForAnchor } from './anchors'

// The shape react-markdown renders (with the reader's code-block wrapper and heading link buttons).
const HTML = `<div class="markdown">
  <h2 id="goals">Goals<button class="section-link" aria-label="Copy link"><svg></svg></button></h2>
  <ul><li>Fast checkout<ul><li>Under 3 steps</li></ul></li><li>Accessible</li></ul>
  <table><thead><tr><th>Page</th><th>Owner</th></tr></thead><tbody><tr><td>Home</td><td>Design</td></tr></tbody></table>
  <div class="code-block"><button class="copy-btn">Copy</button><pre><code>npm run build</code></pre></div>
  <p><img src="https://x.test/a.png" alt="Flow"></p>
  <h2 id="intro">Intro</h2>
  <p>Repeated line</p>
  <h2 id="intro-1">Intro</h2>
  <p>Repeated line</p>
</div>`

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = `<div id="root">${HTML}</div>`
  root = document.getElementById('root')!
})

describe('blocks', () => {
  it('lists noteable blocks in order', () => {
    expect(listBlocks(root).map((b) => b.tagName + ':' + blockText(b))).toEqual([
      'H2:Goals', 'LI:Fast checkout', 'LI:Under 3 steps', 'LI:Accessible', 'TR:Page Owner', 'TR:Home Design',
      'DIV:npm run build', 'IMG:Flow', 'H2:Intro', 'P:Repeated line', 'H2:Intro', 'P:Repeated line',
    ])
  })

  it('block text leaves out nested lists, buttons and code-copy labels', () => {
    const [h2, li] = listBlocks(root)
    expect(blockText(h2)).toBe('Goals')
    expect(blockText(li)).toBe('Fast checkout')
    expect(blockText(root.querySelector('.code-block') as HTMLElement)).toBe('npm run build')
  })

  it('finds the block under the pointer', () => {
    expect(blockAt(root, root.querySelector('td'))?.tagName).toBe('TR')
    expect(blockAt(root, root.querySelector('li li'))?.textContent).toBe('Under 3 steps')
    expect(blockAt(root, root.querySelector('img'))?.tagName).toBe('IMG')
    expect(blockAt(root, document.body)).toBeNull()
  })

  it('anchors and finds blocks again, preferring the same section', () => {
    const second = root.querySelectorAll('p')[2] as HTMLElement
    const a = anchorForBlock(root, second)!
    expect(a).toMatchObject({ kind: 'block', quote: 'Repeated line', block: 'intro-1' })
    expect(findBlock(root, a)).toBe(second)
    expect(headingFor(root, second)).toBe('intro-1')

    const img = anchorForBlock(root, root.querySelector('img') as HTMLElement)!
    expect(img).toMatchObject({ kind: 'image', src: 'https://x.test/a.png', quote: 'Flow', block: 'goals' })
  })
})

describe('rangeForAnchor', () => {
  it('prefers the match whose surrounding text matches', () => {
    // Real anchors keep the 32 characters before the selection, trailing space included.
    const r = rangeForAnchor(root, { block: '', quote: 'Repeated line', prefix: 'Repeated line Intro ', suffix: '' })
    expect(r?.toString()).toBe('Repeated line')
    expect(r && (r.startContainer.parentElement as HTMLElement).previousElementSibling?.id).toBe('intro-1')
  })
})
