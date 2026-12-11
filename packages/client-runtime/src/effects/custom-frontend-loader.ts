export interface CustomFrontendTarget {
  kind: 'bundled' | 'http-dev-server' | 'local-folder'
  target: string
}

/** Validate a custom frontend override URL (local Vite dev server, LAN/VPN HTTP URL, or build folder)
 * so developers can preview UI changes inside desktop/web shells and revert cleanly to bundled UI. */
export function parseCustomFrontendTarget(raw: string): CustomFrontendTarget | { error: string } {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === 'bundled' || trimmed === 'default') {
    return { kind: 'bundled', target: '' }
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('file://') || /^[A-Za-z]:\\/.test(trimmed)) {
    return { kind: 'local-folder', target: trimmed }
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { error: 'Custom frontend URL must use http://, https://, or a local folder path.' }
    }
    return { kind: 'http-dev-server', target: parsed.toString() }
  } catch {
    return { error: 'Enter a valid http(s):// dev server URL or an absolute build folder path.' }
  }
}

export class CustomFrontendOverrideState {
  private current: CustomFrontendTarget = { kind: 'bundled', target: '' }

  get(): CustomFrontendTarget {
    return this.current
  }

  apply(raw: string): { ok: true; state: CustomFrontendTarget } | { ok: false; error: string } {
    const parsed = parseCustomFrontendTarget(raw)
    if ('error' in parsed) return { ok: false, error: parsed.error }
    this.current = parsed
    return { ok: true, state: this.current }
  }

  /** Always reversible: restores the built-in bundled frontend immediately. */
  restoreBundled(): CustomFrontendTarget {
    this.current = { kind: 'bundled', target: '' }
    return this.current
  }
}
