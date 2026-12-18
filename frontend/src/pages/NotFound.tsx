import { Link } from 'react-router'

export default function NotFound() {
  return (
    <div className="center-page">
      <div className="card narrow">
        <h1>Page not found</h1>
        <p className="muted">This link doesn't exist or is no longer available.</p>
        <Link to="/app">Go to dashboard</Link>
      </div>
    </div>
  )
}
