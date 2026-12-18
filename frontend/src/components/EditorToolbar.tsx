import type { EditorView } from '@codemirror/view'
import { useRef } from 'react'
import { insertBlock, insertLink, prefixLines, TABLE, wrap } from '../lib/mdFormat'
import Icon, { type IconName } from './Icon'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl+'

type Tool = { icon: IconName; label: string; keys?: string; run: (v: EditorView) => unknown } | 'sep'

const TOOLS: Tool[] = [
  { icon: 'heading', label: 'Heading', run: (v) => prefixLines(v, '## ') },
  { icon: 'bold', label: 'Bold', keys: `${mod}B`, run: (v) => wrap(v, '**') },
  { icon: 'italic', label: 'Italic', keys: `${mod}I`, run: (v) => wrap(v, '_') },
  { icon: 'strike', label: 'Strikethrough', run: (v) => wrap(v, '~~') },
  'sep',
  { icon: 'list', label: 'Bulleted list', run: (v) => prefixLines(v, '- ') },
  { icon: 'listOrdered', label: 'Numbered list', run: (v) => prefixLines(v, (i) => `${i + 1}. `) },
  { icon: 'check', label: 'Checklist', run: (v) => prefixLines(v, '- [ ] ') },
  { icon: 'quote', label: 'Quote', run: (v) => prefixLines(v, '> ') },
  'sep',
  { icon: 'link', label: 'Link', keys: `${mod}K`, run: insertLink },
  { icon: 'code', label: 'Code', keys: `${mod}E`, run: (v) => wrap(v, '`', '`', 'code') },
  { icon: 'table', label: 'Table', run: (v) => insertBlock(v, TABLE, 2, 6) },
  { icon: 'minus', label: 'Divider', run: (v) => insertBlock(v, '---') },
]

/** Formatting buttons above the Markdown editor. Everything also works by typing Markdown directly. */
export default function EditorToolbar({ getView, onImage, disabled }: {
  getView: () => EditorView | undefined
  onImage?: (file: File) => void
  disabled?: boolean
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  return (
    <div className="md-toolbar" role="toolbar" aria-label="Formatting">
      {TOOLS.map((t, i) =>
        t === 'sep' ? <span key={i} className="md-sep" aria-hidden="true" /> : (
          <button key={t.label} type="button" className="md-tool" disabled={disabled}
            title={t.keys ? `${t.label} (${t.keys})` : t.label} aria-label={t.label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { const v = getView(); if (v) t.run(v) }}>
            <Icon name={t.icon} size={17} />
          </button>
        ),
      )}
      {onImage && (
        <>
          <button type="button" className="md-tool" disabled={disabled} title="Image (or paste / drop one)" aria-label="Insert image"
            onMouseDown={(e) => e.preventDefault()} onClick={() => fileRef.current?.click()}>
            <Icon name="image" size={17} />
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) onImage(f); e.target.value = '' }} />
        </>
      )}
      <span className="md-hint">Markdown · paste from anywhere</span>
    </div>
  )
}
