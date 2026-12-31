import { resolveBrowserAddressEdit } from '@dovo/protocol'

/**
 * Terminals and chats wrap long URLs, and a text field turns each line break into a space.
 * Returns the address on one line, or nothing when the browser's own paste is right:
 * the text has no line breaks, or it is prose whose words must stay apart.
 */
export function joinWrappedAddress(pasted: string): string | undefined {
  if (!/[\r\n]/.test(pasted)) return undefined
  const lines = pasted.trim().replace(/[ \t]*[\r\n]+[ \t]*/g, '\n')
  if (!lines || /[ \t]/.test(lines)) return undefined
  return resolveBrowserAddressEdit('', lines).value
}
