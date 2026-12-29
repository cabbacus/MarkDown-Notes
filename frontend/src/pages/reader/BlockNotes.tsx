import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Anchor, Thread } from '../../api/notes'
import Icon from '../../components/Icon'
import { ago } from '../../lib/time'
import { anchorForBlock, blockAt, elementForThread, listBlocks } from '../../lib/blocks'

type Box = { top: number; left: number; width: number; height: number }
type Pin = Box & { ids: number[]; threads: Thread[]; unread: boolean; image: boolean }

const PREVIEW_MAX = 3
const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s)

function boxOf(el: Element, article: DOMRect): Box {
  const r = el.getBoundingClientRect()
  return { top: r.top - article.top, left: r.left - article.left, width: r.width, height: r.height }
}

/** Figma-style notes in the margin: hover a block or image to add a note to it; blocks with open
 *  notes get a pin with the count on the right. Positions follow the layout (images loading, resizes). */
export default function BlockNotes({ bodyRef, threads, label, content, focusId, onAdd, onOpen }: {
  bodyRef: RefObject<HTMLDivElement | null>
  threads: Thread[]
  label: string
  content: string
  focusId: number | null
  onAdd: (a: Anchor) => void
  onOpen: (id: number) => void
}) {
  const [hover, setHover] = useState<{ el: HTMLElement; box: Box } | null>(null)
  const [pins, setPins] = useState<Pin[]>([])
  const [focusBox, setFocusBox] = useState<Box | null>(null)
  const [tick, setTick] = useState(0)
  const [peek, setPeek] = useState<number | null>(null) // index of the pin whose preview is shown
  const peekTimer = useRef<number | undefined>(undefined)

  // A short delay on hide lets the pointer travel from the pin into the preview card.
  const openPeek = (i: number) => { window.clearTimeout(peekTimer.current); setPeek(i) }
  const closePeek = () => { window.clearTimeout(peekTimer.current); peekTimer.current = window.setTimeout(() => setPeek(null), 150) }
  useEffect(() => () => window.clearTimeout(peekTimer.current), [])

  const article = () => bodyRef.current?.closest('article') ?? null

  // Re-measure when the document's size changes (images load, window resizes, panels open).
  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const ro = new ResizeObserver(() => setTick((n) => n + 1))
    ro.observe(body)
    return () => ro.disconnect()
  }, [bodyRef])

  useLayoutEffect(() => {
    const body = bodyRef.current
    const art = article()
    if (!body || !art) return
    const a = art.getBoundingClientRect()
    const blocks = listBlocks(body)
    const byEl = new Map<HTMLElement, Thread[]>()
    let focused: HTMLElement | null = null
    for (const t of threads) {
      if (!t.anchor || t.version !== label || t.deleted) continue
      const el = elementForThread(body, t, blocks)
      if (!el) continue
      if (t.id === focusId) focused = el
      if (t.status !== 'open') continue
      byEl.set(el, [...(byEl.get(el) ?? []), t])
    }
    setPins([...byEl].map(([el, ts]) => ({
      ...boxOf(el, a), ids: ts.map((t) => t.id), threads: ts, unread: ts.some((t) => t.unread), image: el.tagName === 'IMG',
    })))
    setFocusBox(focused ? boxOf(focused, a) : null)
    setHover((h) => (h && body.contains(h.el) ? { el: h.el, box: boxOf(h.el, a) } : null))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads, label, content, focusId, tick, bodyRef])

  const show = useCallback((target: EventTarget | null, y?: number) => {
    const body = bodyRef.current
    const art = body?.closest('article')
    if (!body || !art) return
    if (target instanceof Element && target.closest('.gutter-add, .note-pin, .add-note-float')) return // on our own buttons
    // In the margin strip: the block level with the pointer (the innermost one, for nested lists).
    const el = target instanceof Element && target.classList.contains('gutter-strip') && y !== undefined
      ? listBlocks(body).filter((b) => { const r = b.getBoundingClientRect(); return y >= r.top - 4 && y <= r.bottom + 4 })
        .sort((a, b) => a.getBoundingClientRect().height - b.getBoundingClientRect().height)[0] ?? null
      : blockAt(body, target)
    setHover((h) => (h?.el === el ? h : el ? { el, box: boxOf(el, art.getBoundingClientRect()) } : null))
  }, [bodyRef])

  useEffect(() => {
    const art = article()
    if (!art) return
    const move = (e: MouseEvent) => show(e.target, e.clientY)
    const leave = () => setHover(null)
    // Touch has no hover: a tap on a block shows its note button.
    const tap = (e: PointerEvent) => { if (e.pointerType !== 'mouse') show(e.target) }
    art.addEventListener('mousemove', move)
    art.addEventListener('mouseleave', leave)
    art.addEventListener('pointerup', tap)
    return () => {
      art.removeEventListener('mousemove', move)
      art.removeEventListener('mouseleave', leave)
      art.removeEventListener('pointerup', tap)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, label])

  const add = () => {
    const body = bodyRef.current
    const a = hover && body && anchorForBlock(body, hover.el)
    if (a) onAdd(a)
    setHover(null)
  }

  const peeked = peek !== null ? pins[peek] : undefined

  const hoverHasPin = hover && pins.some((p) => p.top === hover.box.top && p.left === hover.box.left)
  const isImage = hover?.el.tagName === 'IMG'

  return (
    <div className="block-notes">
      {hover && (
        <div className={`block-hover ${isImage ? 'is-image' : ''}`}
          style={{ top: hover.box.top - 4, left: hover.box.left - 8, width: hover.box.width + 16, height: hover.box.height + 8 }} />
      )}
      {peeked && (
        <div className="block-hover"
          style={{ top: peeked.top - 4, left: peeked.left - 8, width: peeked.width + 16, height: peeked.height + 8 }} />
      )}
      {focusBox && (
        <div className="block-focus"
          style={{ top: focusBox.top - 4, left: focusBox.left - 8, width: focusBox.width + 16, height: focusBox.height + 8 }} />
      )}
      {pins.map((p) => (
        <div key={`bar-${p.top}-${p.left}`} className="block-bar" style={{ top: p.top, height: p.height }} />
      ))}
      <div className="block-gutter">
        <div className="gutter-strip" />
        {hover && (
          <button type="button" className={`gutter-add ${hoverHasPin ? 'with-pin' : ''}`} style={{ top: hover.box.top }}
            title={isImage ? 'Add a note on this image' : 'Add a note on this section'}
            aria-label={isImage ? 'Add a note on this image' : 'Add a note on this section'} onClick={add}>
            <Icon name="messagePlus" size={16} />
          </button>
        )}
        {hover && isImage && (
          <button type="button" className="image-add" onClick={add}
            style={{ top: hover.box.top + 10, left: hover.box.left + hover.box.width - 10 }}>
            <Icon name="messagePlus" size={15} /> Note
          </button>
        )}
        {pins.map((p, i) => (
          <button key={`pin-${p.top}-${p.left}`} type="button" className={`note-pin ${p.unread ? 'unread' : ''} ${p.ids.includes(focusId ?? -1) ? 'active' : ''}`}
            style={{ top: p.top }}
            aria-label={`Show ${p.ids.length} note${p.ids.length === 1 ? '' : 's'} on this ${p.image ? 'image' : 'section'}`}
            aria-describedby={peek === i ? 'pin-peek' : undefined}
            onMouseEnter={() => openPeek(i)} onMouseLeave={closePeek}
            onFocus={() => openPeek(i)} onBlur={closePeek}
            onKeyDown={(e) => { if (e.key === 'Escape') setPeek(null) }}
            onClick={() => {
              setPeek(null)
              const at = p.ids.indexOf(focusId ?? -1)
              onOpen(p.ids[(at + 1) % p.ids.length]) // clicking again steps through the notes on this block
            }}>
            <Icon name="message" size={13} />
            <span>{p.ids.length}</span>
          </button>
        ))}
        {peeked && (
          <div id="pin-peek" role="tooltip" className="pin-peek" style={{ top: peeked.top + 30 }}
            onMouseEnter={() => openPeek(peek!)} onMouseLeave={closePeek}>
            {peeked.threads.slice(0, PREVIEW_MAX).map((t) => {
              const replies = t.replies.filter((r) => !r.deleted).length
              return (
                <button key={t.id} type="button" className="pin-peek-item" tabIndex={-1}
                  onClick={() => { setPeek(null); onOpen(t.id) }}>
                  <span className="pin-peek-meta">
                    {t.unread && <span className="unread-dot" aria-label="New" />}
                    <strong>{t.author.is_me ? 'You' : t.author.name}</strong>
                    {t.author.kind === 'client' && <span className="badge">client</span>}
                    {t.visibility === 'internal' && <span className="badge badge-internal">team only</span>}
                    <span className="muted">{ago(t.created_at)}</span>
                  </span>
                  <span className="pin-peek-body">{t.deleted ? <em className="muted">Note deleted</em> : clip(t.body)}</span>
                  {replies > 0 && <span className="pin-peek-replies muted">{replies} repl{replies === 1 ? 'y' : 'ies'}</span>}
                </button>
              )
            })}
            <span className="pin-peek-foot muted">
              {peeked.threads.length > PREVIEW_MAX ? `+${peeked.threads.length - PREVIEW_MAX} more · ` : ''}Click to open
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
