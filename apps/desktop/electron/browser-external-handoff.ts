import { dialog, shell, type BrowserWindow } from 'electron'
import { externalAppHandoffUrl } from '@dovo/protocol'

export type ExternalHandoffPrompt = (
  window: BrowserWindow,
  options: Electron.MessageBoxOptions,
) => Promise<Electron.MessageBoxReturnValue>

export interface ExternalHandoffDeps {
  openExternal?: (url: string) => Promise<void>
  showMessageBox?: ExternalHandoffPrompt
}

export interface ExternalHandoffRequest {
  window: BrowserWindow
  url: string
  sourceUrl?: string
  userInitiated?: boolean
}

function sourceOrigin(sourceUrl?: string): string | undefined {
  if (!sourceUrl) return undefined
  try {
    const parsed = new URL(sourceUrl)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin
  } catch {
    /* Non-HTTP(S) or invalid source URL has no site origin. */
  }
  return undefined
}

/**
 * Safely hands off non-HTTP(S) app URI schemes (mailto:, slack://, zoommtg://, vscode://, etc.)
 * to the host OS application handler with per-window prompt deduplication and optional per-site trust.
 */
export class ExternalAppHandoffController {
  private readonly openExternal: (url: string) => Promise<void>
  private readonly showMessageBox: ExternalHandoffPrompt
  private readonly pendingWindows = new WeakSet<BrowserWindow>()
  private readonly allowedOriginSchemes = new Set<string>()

  constructor(deps: ExternalHandoffDeps = {}) {
    this.openExternal = deps.openExternal ?? ((url) => shell.openExternal(url))
    this.showMessageBox =
      deps.showMessageBox ?? ((window, options) => dialog.showMessageBox(window, options))
  }

  clearPermissions(): void {
    this.allowedOriginSchemes.clear()
  }

  async handle(request: ExternalHandoffRequest): Promise<boolean> {
    const handoff = externalAppHandoffUrl(request.url)
    if (!handoff) return false

    const origin = sourceOrigin(request.sourceUrl)
    const permissionKey = origin ? `${origin}\0${handoff.scheme}` : undefined

    if (request.userInitiated || (permissionKey && this.allowedOriginSchemes.has(permissionKey))) {
      await this.openExternal(handoff.url)
      return true
    }

    if (request.window.isDestroyed() || this.pendingWindows.has(request.window)) return false
    this.pendingWindows.add(request.window)
    try {
      const preview = handoff.url.length > 220 ? `${handoff.url.slice(0, 217)}…` : handoff.url
      const buttons = permissionKey
        ? [`Open ${handoff.scheme} app`, `Always allow ${handoff.scheme} here`, 'Cancel']
        : [`Open ${handoff.scheme} app`, 'Cancel']
      const cancelId = buttons.length - 1
      const answer = await this.showMessageBox(request.window, {
        type: 'question',
        message: origin
          ? `Open ${handoff.scheme} app from ${origin}?`
          : `Open external ${handoff.scheme} app?`,
        detail: preview,
        buttons,
        defaultId: 0,
        cancelId,
      })
      if (answer.response === cancelId) return false
      if (permissionKey && answer.response === 1) {
        this.allowedOriginSchemes.add(permissionKey)
      }
      await this.openExternal(handoff.url)
      return true
    } finally {
      this.pendingWindows.delete(request.window)
    }
  }
}
