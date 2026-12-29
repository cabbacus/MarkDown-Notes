/** Only allow same-site relative paths as ?next= targets (no open redirects). */
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/app'
}

/** The reader link that opens a document with one note thread in focus (same as the email links). */
export function noteLink(origin: string, ctx: { client: string; project: string; doc: string }, id: number): string {
  const seg = [ctx.client, ctx.project, ctx.doc].map(encodeURIComponent).join('/')
  return `${origin}/${seg}?note=${id}`
}
