import { memo, useContext, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeSanitize from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import remarkGfm from 'remark-gfm'
import 'highlight.js/styles/github.css'
import Icon from './Icon'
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

/** The page's own link to a heading: same page, no query string (e.g. ?note=), with #id. */
function sectionUrl(id: string) {
  return `${window.location.origin}${window.location.pathname}#${encodeURIComponent(id)}`
}

function SectionLink({ id, label }: { id: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const text = copied ? 'Link copied' : `Copy link to “${label}”`
  return (
    <button type="button" className={`section-link ${copied ? 'copied' : ''}`} aria-label={text} title={text}
      onClick={() => {
        const url = sectionUrl(id)
        window.history.replaceState(window.history.state, '', `${window.location.pathname}#${encodeURIComponent(id)}`)
        navigator.clipboard?.writeText(url).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1600)
        }, () => undefined)
      }}>
      <Icon name={copied ? 'check' : 'link'} size={15} />
      {copied && <span className="section-link-tip" aria-hidden="true">Copied</span>}
    </button>
  )
}

const textOf = (node: ReactNode): string =>
  typeof node === 'string' || typeof node === 'number' ? String(node)
    : Array.isArray(node) ? node.map(textOf).join('')
      : node && typeof node === 'object' && 'props' in node ? textOf((node.props as { children?: ReactNode }).children) : ''

type HeadingProps = ComponentProps<'h2'> & { node?: unknown }
const heading = (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') =>
  function LinkedHeading({ node: _node, id, children, ...rest }: HeadingProps) {
    return (
      <Tag id={id} {...rest}>
        {children}
        {id && <SectionLink id={id} label={textOf(children).trim()} />}
      </Tag>
    )
  }

const components = { pre: Pre, img: Img, a: A }
const withSectionLinks = {
  ...components, h1: heading('h1'), h2: heading('h2'), h3: heading('h3'), h4: heading('h4'), h5: heading('h5'), h6: heading('h6'),
}

/** `sectionLinks`: headings get a "copy link to this section" button (the reader). */
function Markdown({ children, sectionLinks }: { children: string; sectionLinks?: boolean }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={sectionLinks ? withSectionLinks : components}>
        {children}
      </ReactMarkdown>
    </div>
  )
}

export default memo(Markdown)
