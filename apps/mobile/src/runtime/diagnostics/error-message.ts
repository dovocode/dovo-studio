import { diagnosticMessage } from '@dovo/protocol'

const unreachable =
  /^(network request failed|failed to fetch|fetch failed|load failed|the internet connection appears to be offline\.?)$/i

/** The sentence a user reads for a failure: no class names, native call traces or credentials. */
export function userErrorMessage(error: unknown, uiText: (text: string) => string): string {
  const cause = diagnosticMessage(error)
    .split(/→?\s*Caused by:\s*/)
    .at(-1)!
    .replace(/^(?:[A-Za-z]*(?:Error|Exception):\s*)+/, '')
    .trim()
  if (unreachable.test(cause))
    return uiText('Could not reach the computer. Check the connection and try again.')
  if (!cause || cause === '[object Object]' || cause === 'undefined' || cause === 'null')
    return uiText('Something went wrong. Try again.')
  return cause
}
