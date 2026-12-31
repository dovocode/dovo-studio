import { extractTerminalUrls, stripAnsiCodes } from '@dovo/protocol'
import { terminalResetSequence, terminalStatusQuery, type TerminalOutput } from './terminal-stream'

/** Scan only the trailing output. Keep an unfinished token across scan intervals. */
export function terminalUrlScanner(publish: (urls: string[]) => void) {
  const decoder = new TextDecoder('utf-8', { fatal: false })
  let timer: ReturnType<typeof setTimeout> | undefined
  let tail = ''
  let previous = ''
  const scan = () => {
    timer = undefined
    const text = stripAnsiCodes(tail)
    const hits = extractTerminalUrls(text).filter((hit) => hit.end > previous.length)
    if (hits.length)
      publish(
        hits
          .slice(-4)
          .reverse()
          .map((hit) => hit.url),
      )
    previous = text.slice(-2048).split(/\s/).at(-1) ?? ''
    tail = previous
  }
  return {
    append(output: TerminalOutput) {
      if (output === terminalResetSequence || output === terminalStatusQuery) return
      const text =
        typeof output === 'string'
          ? output
          : decoder.decode(output.subarray(-4096), { stream: true })
      if (tail.length + text.length > 4096) previous = ''
      tail = (tail + text).slice(-4096)
      timer ??= setTimeout(scan, 300)
    },
    reset() {
      clearTimeout(timer)
      timer = undefined
      tail = previous = ''
      decoder.decode()
    },
  }
}
