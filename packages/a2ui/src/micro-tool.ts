import type { SovereignApp } from '@dovo/protocol'

export type MicroToolSource = Pick<SovereignApp, 'name' | 'uiEntryKind' | 'uiSource'>

/** A pinned tool stores either the A2UI messages or an object that holds them. */
export function microToolMessages(source: string): unknown[] {
  const bundle: unknown = JSON.parse(source)
  const messages =
    bundle && typeof bundle === 'object' && 'messages' in bundle ? bundle.messages : bundle
  if (!Array.isArray(messages) || !messages.length)
    throw new Error('This tool has no A2UI messages.')
  return messages
}

export const microToolSource = (messages: readonly unknown[]) => JSON.stringify({ messages })

/** The sandbox has no origin, and the policy blocks every request that the page tries to send. */
export function sandboxedPage(source: string) {
  const policy = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">${source}`
}
