import { Schema } from 'effect'

const isAbsolute = (path: string) => /^(?:\/|[a-z]:\/)/i.test(path)
export const checkoutFilesSchema = Schema.Struct({
  files: Schema.mutable(Schema.Array(Schema.String)),
})

/** Agents often link absolute paths. The Files pane needs the path inside the checkout. */
export function matchCheckoutFile(path: string, files: readonly string[]) {
  const file = path.replace(/\\/g, '/')
  if (!isAbsolute(file)) return file
  return files
    .filter((entry) => file.endsWith(`/${entry}`))
    .reduce<string | undefined>(
      (best, entry) => (best === undefined || entry.length > best.length ? entry : best),
      undefined,
    )
}

export async function findCheckoutFile(
  path: string,
  search: (name: string) => Promise<readonly string[]>,
) {
  const file = path.replace(/\\/g, '/').replace(/^\.\//, '')
  if (file.startsWith('../')) return undefined
  return isAbsolute(file)
    ? matchCheckoutFile(file, await search(file.slice(file.lastIndexOf('/') + 1)))
    : file
}

export type RevealThreadFile = { taskId: string; path: string; line: number }
const revealEvent = 'dovo:reveal-thread-file'

/** Only the thread that is open can show a file in its side panel. */
export function revealThreadFile(detail: RevealThreadFile) {
  window.dispatchEvent(new CustomEvent(revealEvent, { detail }))
}

export function onRevealThreadFile(listener: (detail: RevealThreadFile) => void) {
  const handle = (event: Event) => {
    if (event instanceof CustomEvent) listener(event.detail as RevealThreadFile)
  }
  window.addEventListener(revealEvent, handle)
  return () => window.removeEventListener(revealEvent, handle)
}
