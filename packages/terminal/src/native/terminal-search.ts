const MAX_LINES = 2000
const MAX_MATCHES = 200

type Match = { lineNumber: number; text: string }
export type SearchResults = { matches: Match[]; truncated: boolean }

/** Recheck only the unfinished line and new lines as the stream advances. */
export function terminalSearch(publish: (results: SearchResults) => void) {
  let lines: string[] = []
  let firstLine = 1
  let query = ''
  let matches: Match[] = []
  const update = () => {
    publish({ matches: matches.slice(-MAX_MATCHES), truncated: matches.length > MAX_MATCHES })
  }
  const scan = (from: number) => {
    for (let i = from; i < lines.length; i++) {
      const line = lines[i]!
      if (line.toLowerCase().includes(query))
        matches.push({ lineNumber: firstLine + i, text: line.trim() })
    }
  }
  return {
    find(text: string) {
      query = text.trim().toLowerCase()
      matches = []
      if (query) scan(0)
      update()
    },
    append(text: string) {
      const incoming = text.split(/\r?\n/)
      const tail = firstLine + Math.max(0, lines.length - 1)
      if (lines.length) incoming[0] = lines.pop()! + incoming[0]
      lines = lines.concat(incoming)
      if (lines.length > MAX_LINES) {
        firstLine += lines.length - MAX_LINES
        lines = lines.slice(-MAX_LINES)
      }
      if (query) {
        const previous = matches.length
        matches = matches.filter(({ lineNumber }) => lineNumber >= firstLine && lineNumber < tail)
        const retained = matches.length
        scan(Math.max(0, tail - firstLine))
        if (retained !== previous || retained !== matches.length) update()
      }
      return lines.length
    },
    reset() {
      firstLine = 1
      lines = []
      matches = []
      if (query) update()
    },
  }
}
