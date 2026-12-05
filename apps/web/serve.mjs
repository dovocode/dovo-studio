import { fileURLToPath } from 'node:url'
import { staticMiddleware } from 'srvx/static'
import web from './dist/server/server.js'
import { withSecurityHeaders } from './security-headers.mjs'

const dir = fileURLToPath(new URL('./dist/client/', import.meta.url))
const regularAssets = staticMiddleware({ dir })
const fingerprintedAssets = staticMiddleware({ dir, maxAge: 365 * 24 * 60 * 60, immutable: true })
const buildAsset = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/i

export { withSecurityHeaders }

export default {
  ...web,
  middleware: [
    withSecurityHeaders,
    (request, next) =>
      (buildAsset.test(new URL(request.url).pathname) ? fingerprintedAssets : regularAssets)(
        request,
        next,
      ),
    ...(web.middleware ?? []),
  ],
}
