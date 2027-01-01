export type Osc8LinkEntry = {
  label: string
  url: string
}

const MAX_OSC8_ENTRIES = 200
const MAX_OSC_BUFFER = 2048
const MAX_LABEL_LENGTH = 512

function safeOsc8Url(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  try {
    const parsed = new URL(trimmed)
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.href
    }
  } catch {
    return undefined
  }
  return undefined
}

/**
 * Incremental byte-stream tracker for OSC 8 terminal hyperlinks:
 *   ESC ] 8 ; params ; URI (BEL | ESC \) <label> ESC ] 8 ; ; (BEL | ESC \)
 */
export class Osc8LinkTracker {
  private state: 'normal' | 'esc' | 'osc' | 'osc-esc' | 'csi' = 'normal'
  private oscBuffer = ''
  private activeUrl: string | undefined
  private activeLabel = ''
  private entries: Osc8LinkEntry[] = []
  private decoder = new TextDecoder('utf-8', { fatal: false })
  private dirty = false

  reset() {
    this.state = 'normal'
    this.oscBuffer = ''
    this.activeUrl = undefined
    this.activeLabel = ''
    this.entries = []
    this.dirty = false
  }

  feed(bytes: Uint8Array): boolean {
    if (!bytes.length) return false
    const chunk = this.decoder.decode(bytes, { stream: true })
    for (let index = 0; index < chunk.length; index++) {
      const code = chunk.charCodeAt(index)
      const ch = chunk[index]!
      if (this.state === 'normal') {
        if (code === 0x1b) {
          this.state = 'esc'
        } else if (this.activeUrl) {
          if (code === 0x0a || code === 0x0d) {
            this.flushActive()
          } else if (code >= 0x20 && code !== 0x7f && this.activeLabel.length < MAX_LABEL_LENGTH) {
            this.activeLabel += ch
          }
        }
        continue
      }
      if (this.state === 'esc') {
        if (ch === ']') {
          this.state = 'osc'
          this.oscBuffer = ''
        } else if (ch === '[') {
          this.state = 'csi'
        } else {
          this.state = 'normal'
        }
        continue
      }
      if (this.state === 'csi') {
        if (code >= 0x40 && code <= 0x7e) this.state = 'normal'
        continue
      }
      if (this.state === 'osc') {
        if (code === 0x07) {
          this.handleOsc(this.oscBuffer)
          this.oscBuffer = ''
          this.state = 'normal'
        } else if (code === 0x1b) {
          this.state = 'osc-esc'
        } else if (this.oscBuffer.length < MAX_OSC_BUFFER) {
          this.oscBuffer += ch
        }
        continue
      }
      if (this.state === 'osc-esc') {
        if (ch === '\\') {
          this.handleOsc(this.oscBuffer)
          this.oscBuffer = ''
          this.state = 'normal'
        } else {
          this.oscBuffer = ''
          this.state = ch === ']' ? 'osc' : 'normal'
        }
      }
    }
    const changed = this.dirty
    this.dirty = false
    return changed
  }

  private handleOsc(payload: string) {
    if (!payload.startsWith('8;')) return
    const secondSep = payload.indexOf(';', 2)
    if (secondSep < 0) return
    const uri = payload.slice(secondSep + 1)
    this.flushActive()
    this.activeUrl = safeOsc8Url(uri)
    this.activeLabel = ''
  }

  private flushActive() {
    if (!this.activeUrl) return
    const label = this.activeLabel.trim()
    const url = this.activeUrl
    this.activeLabel = ''
    if (!label) return
    const existingIndex = this.entries.findIndex((entry) => entry.label === label)
    if (existingIndex >= 0) {
      if (this.entries[existingIndex]?.url === url) return
      this.entries.splice(existingIndex, 1)
    }
    this.entries.push({ label, url })
    if (this.entries.length > MAX_OSC8_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_OSC8_ENTRIES)
    }
    this.dirty = true
  }

  snapshot(): Osc8LinkEntry[] {
    return this.entries.slice()
  }
}

/** Find an OSC 8 hyperlink URL whose label spans the clicked character offset in a terminal line. */
export function findOsc8UrlAtColumn(
  entries: readonly Osc8LinkEntry[],
  lineText: string,
  offset: number,
): string | undefined {
  if (!entries.length || !lineText || offset < 0 || offset >= lineText.length) return undefined
  // Check most recent entries first so refreshed output wins.
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]!
    let searchFrom = 0
    while (searchFrom < lineText.length) {
      const found = lineText.indexOf(entry.label, searchFrom)
      if (found < 0) break
      if (offset >= found && offset < found + entry.label.length) {
        return entry.url
      }
      searchFrom = found + entry.label.length
    }
  }
  return undefined
}
