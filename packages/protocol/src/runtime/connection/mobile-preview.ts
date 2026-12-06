/**
 * Build a LAN/Tailscale/NetBird-reachable preview proxy URL on the owning runtime.
 * Deliberately preserves HTTP addresses (never silently upgrades HTTP to HTTPS).
 */
export function buildMobilePreviewUrl(
  runtimeAddress: string,
  taskId: string,
  port: number,
  path = '/',
): string {
  const base = runtimeAddress.replace(/\/+$/, '')
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  return `${base}/api/previews/proxy/${encodeURIComponent(taskId)}/${Math.trunc(port)}${cleanPath}`
}
