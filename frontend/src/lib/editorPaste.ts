import { EditorView } from '@codemirror/view'
import { htmlToMarkdown, shouldConvertHtml } from './pasteHtml'

export type Uploader = (file: Blob) => Promise<string>

const isImage = (f: File) => /^image\/(png|jpeg|gif|webp)$/.test(f.type)

function imageFiles(data: DataTransfer | null): File[] {
  if (!data) return []
  return Array.from(data.files).filter(isImage)
}

export function altFromName(name: string) {
  const stem = name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim()
  return !stem || /^image$/i.test(stem) ? 'screenshot' : stem
}

/** Replace a placeholder wherever it is now (the user may have typed around it). */
function replacePlaceholder(view: EditorView, placeholder: string, text: string) {
  if (!view.dom.isConnected) return // editor closed while uploading
  const at = view.state.doc.toString().indexOf(placeholder)
  if (at >= 0) view.dispatch({ changes: { from: at, to: at + placeholder.length, insert: text } })
}

function startUpload(view: EditorView, placeholder: string, blob: Blob, alt: string, upload: Uploader, onError: (msg: string) => void) {
  upload(blob).then(
    (url) => replacePlaceholder(view, placeholder, `![${alt}](${url})`),
    (err: unknown) => {
      replacePlaceholder(view, placeholder, '')
      onError(err instanceof Error && err.message ? `Image upload failed: ${err.message}` : 'Image upload failed.')
    },
  )
}

/** Insert a block (images, converted HTML) separated from surrounding text by blank lines. */
function insertBlock(view: EditorView, text: string, from: number, to = from) {
  const doc = view.state.doc
  const startLine = doc.lineAt(from)
  const endLine = doc.lineAt(to)
  const textBefore = doc.sliceString(startLine.from, from)
  const prevBlank = startLine.number === 1 || doc.line(startLine.number - 1).text.trim() === ''
  const before = textBefore.trim() ? '\n\n' : prevBlank || from === 0 ? '' : '\n'
  const textAfter = doc.sliceString(to, endLine.to)
  const after = textAfter.trim() ? '\n\n' : '\n'
  view.dispatch({
    changes: { from, to, insert: before + text + after },
    selection: { anchor: from + before.length + text.length + after.length },
    userEvent: 'input.paste',
  })
}

function insertImages(view: EditorView, files: File[], pos: number, upload: Uploader, onError: (msg: string) => void) {
  const items = files.map((f) => ({ f, placeholder: `![Uploading ${altFromName(f.name)} ${Math.random().toString(36).slice(2, 6)}…]()` }))
  insertBlock(view, items.map((i) => i.placeholder).join('\n\n'), pos)
  for (const i of items) startUpload(view, i.placeholder, i.f, altFromName(i.f.name), upload, onError)
}

/** Paste/drop screenshots → Cloudinary; paste formatted text → Markdown. Ctrl+Shift+V pastes plain text. */
export function pasteExtension(upload: Uploader, onError: (msg: string) => void) {
  return EditorView.domEventHandlers({
    paste(event, view) {
      const files = imageFiles(event.clipboardData)
      const html = event.clipboardData?.getData('text/html') ?? ''
      if (files.length && !html) {
        event.preventDefault()
        insertImages(view, files, view.state.selection.main.from, upload, onError)
        return true
      }
      if (!shouldConvertHtml(html)) {
        if (files.length) {
          // e.g. an image copied from a browser: HTML is just an <img>; upload the file.
          event.preventDefault()
          insertImages(view, files, view.state.selection.main.from, upload, onError)
          return true
        }
        return false
      }
      const { markdown, images } = htmlToMarkdown(html)
      if (!markdown) return false
      event.preventDefault()
      const { from, to } = view.state.selection.main
      const isBlock = /\n/.test(markdown) || /^(#|-|\d+\.|>|\||```)/.test(markdown)
      if (isBlock) insertBlock(view, markdown, from, to)
      else view.dispatch({ changes: { from, to, insert: markdown }, selection: { anchor: from + markdown.length }, userEvent: 'input.paste' })
      for (const img of images) {
        startUpload(view, `![${img.token}]()`, img.blob, 'image', upload, onError)
      }
      return true
    },
    drop(event, view) {
      const files = imageFiles(event.dataTransfer)
      if (!files.length) return false
      event.preventDefault()
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.from
      insertImages(view, files, pos, upload, onError)
      return true
    },
  })
}
