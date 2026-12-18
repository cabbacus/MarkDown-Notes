import { useParams } from 'react-router'

export default function ReaderPlaceholder() {
  const { clientSlug, projectSlug, docSlug, version } = useParams()
  return (
    <div className="center-page">
      <div className="card narrow">
        <h1>Reader</h1>
        <p className="muted">The sidebar reader is built in step 6. This route resolved to:</p>
        <ul className="status">
          <li>client: <code>{clientSlug}</code></li>
          <li>project: <code>{projectSlug ?? '-'}</code></li>
          <li>document: <code>{docSlug ?? '-'}</code></li>
          <li>version: <code>{version ?? 'latest'}</code></li>
        </ul>
      </div>
    </div>
  )
}
