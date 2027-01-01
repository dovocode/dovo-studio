export type WebViewRecoveryDecision =
  | { action: 'reload'; recoveredIdentity: string }
  | { action: 'fail'; recoveredIdentity: string | null }

/** Auto-reload a crashed WebView renderer once per resource while foregrounded; fall back on repeats
 * or background terminations so a persistent crash never loops. */
export function decideWebViewRecovery(
  identity: string,
  previousRecoveredIdentity: string | null,
  appState: string,
): WebViewRecoveryDecision {
  if (appState !== 'background' && previousRecoveredIdentity !== identity) {
    return { action: 'reload', recoveredIdentity: identity }
  }
  return { action: 'fail', recoveredIdentity: previousRecoveredIdentity }
}
