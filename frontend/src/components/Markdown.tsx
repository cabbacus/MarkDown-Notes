import { memo, useContext, useRef, useState, type ComponentProps } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeSanitize from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import remarkGfm from 'remark-gfm'
import 'highlight.js/styles/github.css'
import { ImageSlotContext } from './imageSlots'

// Order matters: sanitize the user's HTML first, then add heading ids and code colours.
const rehypePlugins = [rehypeSanitize, rehypeSlug, rehypeHighlight] as ComponentProps<typeof ReactMarkdown>['rehypePlugins']
const remarkPlugins = [remarkGfm]

function Pre(props: ComponentProps<'pre'>) {
  const ref = useRef<HTMLPreElement>(null)
  return (
    <div className="code-block">
      <button
        type="button"
        className="copy-btn"
        onClick={(e) => {
          const btn = e.currentTarget
          navigator.clipboard.writeText(ref.current?.innerText ?? '').then(() => {
            btn.textContent = 'Copied'
            setTimeout(() => (btn.textContent = 'Copy'), 1500)
          })
        }}
      >
        Copy
      </button>
      <pre ref={ref} {...props} />
    </div>
  )
}

function ImageSlot({ src, alt }: { src: string; alt?: string }) {
  const fill = useContext(ImageSlotContext)
  const input = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<{ busy?: boolean; over?: boolean; error?: string }>({})
  const label = `Image missing: ${alt || src}`
  if (!fill) return <span className="image-slot" title={src}>{label}</span>

  const take = (files: FileList | null | undefined) => {
    const file = Array.from(files ?? []).find((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type))
    if (!file) return setState({ error: 'Use a PNG, JPEG, GIF or WebP image.' })
    setState({ busy: true })
    fill(src, file).catch((e: unknown) => setState({ error: e instanceof Error ? e.message : 'Upload failed.' }))
  }

  return (
    <span
      className={`image-slot fillable ${state.over ? 'over' : ''}`}
      title={src}
      tabIndex={0}
      role="button"
      aria-label={`${label}. Paste, drop or choose an image.`}
      onPaste={(e) => { e.preventDefault(); take(e.clipboardData.files) }}
      onDragOver={(e) => { e.preventDefault(); if (!state.over) setState({ over: true }) }}
      onDragLeave={() => setState({})}
      onDrop={(e) => { e.preventDefault(); take(e.dataTransfer.files) }}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click() } }}
    >
      <strong>{state.busy ? 'Uploading…' : alt || 'Image'}</strong>
      <code>{src}</code>
      {!state.busy && <span className="small">Click here and paste, drop an image, or click to choose a file</span>}
      {state.error && <span className="field-error small">{state.error}</span>}
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden
        onClick={(e) => e.stopPropagation()} onChange={(e) => take(e.target.files)} />
    </span>
  )
}

function Img({ src, alt, ...rest }: ComponentProps<'img'>) {
  if (alt?.startsWith('Uploading ') && !src) return <span className="image-slot uploading">{alt}</span>
  // Relative/local paths can't load on the web: show a slot to fill.
  if (typeof src === 'string' && src && !/^(https?:|data:image\/)/i.test(src)) return <ImageSlot src={src} alt={alt} />
  return <img src={src} alt={alt} loading="lazy" {...rest} />
}

function A({ href, ...rest }: ComponentProps<'a'>) {
  const external = href && /^https?:/i.test(href)
  return <a href={href} {...rest} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})} />
}

const components = { pre: Pre, img: Img, a: A }

function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  )
}

export default memo(Markdown)
