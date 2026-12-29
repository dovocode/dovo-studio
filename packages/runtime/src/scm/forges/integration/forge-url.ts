import { forgePullIdentity, gitRemoteIdentity, type ForgeConnection } from '@dovo/protocol'
export function runtimePullIdentity(
  connection: Pick<ForgeConnection, 'provider' | 'deployment' | 'baseUrl'>,
  repository: string,
) {
  if (connection.provider === 'bitbucket' && connection.deployment === 'datacenter') {
    const [key, slug] = repository.split('/')
    return gitRemoteIdentity(connection.baseUrl + '/projects/' + key + '/repos/' + slug)
  }
  return forgePullIdentity(connection, repository)
}
// Reverse proxies may decode escaped slashes before routing; validate that interpretation too.
export function withinForgeServer(url: URL, base: URL) {
  try {
    const decoded = new URL(decodeURIComponent(url.pathname), url.origin)
    return (
      url.origin === base.origin &&
      decoded.origin === base.origin &&
      url.pathname.startsWith(base.pathname) &&
      decoded.pathname.startsWith(base.pathname) &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}
export function canonicalAzureUrl(url: URL) {
  const match = /^([a-z0-9-]+)\.visualstudio\.com$/i.exec(url.hostname)
  if (!match || url.port) return url
  const result = new URL(url)
  result.hostname = 'dev.azure.com'
  result.pathname = '/' + match[1] + url.pathname.replace(/^\/DefaultCollection(?=\/|$)/i, '')
  return result
}
export function forgeWebBase(connection: ForgeConnection) {
  return connection.provider === 'bitbucket' && connection.deployment !== 'datacenter'
    ? 'https://bitbucket.org'
    : connection.baseUrl
}
export function forgeRepositoryName(connection: ForgeConnection, value: string) {
  if (connection.provider === 'azure-devops') return value.replace(/\/_git\//i, '/')
  if (connection.provider === 'bitbucket' && connection.deployment === 'datacenter')
    return value
      .replace(/^projects\/([^/]+)\/repos\//i, '$1/')
      .replace(/^scm\//i, '')
      .replace(/\.git$/i, '')
  if (connection.provider === 'forgejo' || connection.provider === 'gitea') {
    const base = connection.baseUrl.replace(/\/$/, '') + '/'
    return (value.startsWith(base) ? value.slice(base.length) : value)
      .replace(/\/(?:settings|packages)\/?$/i, '')
      .replace(/\.git$/i, '')
  }
  return value
}
