/** Only the extension's own manifest can select its settings page. */
export function extensionOptionsPage(
  id: string,
  manifest: Record<string, unknown>,
): string | undefined {
  const ui = manifest.options_ui
  const path = ui && typeof ui === 'object' && 'page' in ui ? ui.page : manifest.options_page
  if (typeof path !== 'string' || !path.trim() || path.length > 4096 || /[\\\p{Cc}]/u.test(path))
    return
  const root = 'chrome-extension://' + id + '/'
  const url = URL.parse(path, root)
  if (url?.href.startsWith(root) && url.pathname !== '/') return url.href
}
