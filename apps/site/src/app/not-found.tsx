import { Button } from '@dovo/web-ui'
import Link from 'next/link'

export default function NotFound() {
  return (
    <div className="wrap page-content">
      <p className="eyebrow">404</p>
      <h1>Page not found.</h1>
      <p className="page-intro">Head back to the workspace, or read the setup guide.</p>
      <div className="actions">
        <Button asChild size="touch">
          <Link href="/">Back to home</Link>
        </Button>
        <Link className="text-link" href="/docs/">
          Getting started
        </Link>
      </div>
    </div>
  )
}
