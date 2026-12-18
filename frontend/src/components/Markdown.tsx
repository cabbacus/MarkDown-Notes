import { memo, useRef, type ComponentProps } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeSanitize from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import remarkGfm from 'remark-gfm'
import 'highlight.js/styles/github.css'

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

function Img({ src, alt, ...rest }: ComponentProps<'img'>) {
  // Relative/local paths can't load: show a slot (filled by paste/drop in step 5).
  if (typeof src === 'string' && src && !/^(https?:|data:image\/)/i.test(src)) {
    return <span className="image-slot" title={src}>Image missing: {alt || src}</span>
  }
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
