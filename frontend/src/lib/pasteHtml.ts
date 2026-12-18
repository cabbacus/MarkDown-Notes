import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

/** Formatted text worth converting (Google Docs, web pages, email). Code editors and plain text are left alone. */
export function shouldConvertHtml(html: string): boolean {
  if (!html) return false
  // VS Code, JetBrains, our own CodeMirror and most code viewers copy monospaced <pre>-like HTML.
  if (/vscode|white-space:\s*pre|class="cm-line|<pre[\s>]/i.test(html) && !/<(h[1-6]|table|ul|ol)[\s>]/i.test(html)) return false
  return /<(h[1-6]|ul|ol|li|table|strong|b|em|i|a|img|blockquote|pre|code)[\s>]/i.test(html)
}

let service: TurndownService | null = null
let collected: PastedImage[] = []

function getService() {
  if (service) return service
  service = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*' })
  service.use(gfm)
  service.remove(['script', 'style', 'meta', 'title', 'head', 'noscript'])
  // Google Docs wraps everything in <b style="font-weight:normal">: not real bold.
  service.addRule('gdocs-wrapper', {
    filter: (node) => node.nodeName === 'B' && /font-weight:\s*normal/.test(node.getAttribute('style') ?? ''),
    replacement: (content) => content,
  })
  // Inline (data:) images become upload placeholders.
  service.addRule('data-images', {
    filter: (node) => node.nodeName === 'IMG' && (node.getAttribute('src') ?? '').startsWith('data:image/'),
    replacement: (_content, node) => {
      const blob = dataUrlToBlob((node as HTMLElement).getAttribute('src')!)
      if (!blob) return ''
      const token = `Uploading image ${Math.random().toString(36).slice(2, 8)}…`
      collected.push({ token, blob })
      return `![${token}]()`
    },
  })
  return service
}

export type PastedImage = { token: string; blob: Blob }

/** HTML → Markdown. Inline (data:) images are returned in `images`, to upload. */
export function htmlToMarkdown(html: string): { markdown: string; images: PastedImage[] } {
  collected = []
  const markdown = getService()
    .turndown(html)
    .replace(/^(\s*)([-*+])\s{2,}/gm, '$1$2 ') // "-   item" → "- item"
    .replace(/^(\s*)(\d+\.)\s{2,}/gm, '$1$2 ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const images = collected
  collected = []
  return { markdown, images }
}

function dataUrlToBlob(url: string): Blob | null {
  const m = /^data:(image\/[\w.+-]+);base64,(.*)$/.exec(url)
  if (!m) return null
  const bin = atob(m[2])
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: m[1] })
}
