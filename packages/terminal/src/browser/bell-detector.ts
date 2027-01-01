/**
 * Stateful terminal BEL (0x07) detector that ignores BEL bytes used as OSC string terminators
 * (`ESC ] ... BEL`), so terminal titles, theme colors, and OSC 8/133 sequences never false-fire.
 */
export class TerminalBellDetector {
  private state: 'normal' | 'esc' | 'osc' | 'osc_esc' = 'normal'

  reset() {
    this.state = 'normal'
  }

  feed(data: Uint8Array): boolean {
    let rung = false
    for (let i = 0; i < data.length; i++) {
      const byte = data[i]!
      if (this.state === 'normal') {
        if (byte === 0x07) rung = true
        else if (byte === 0x1b) this.state = 'esc'
      } else if (this.state === 'esc') {
        if (byte === 0x5d) this.state = 'osc' // ']'
        else if (byte === 0x1b) this.state = 'esc'
        else {
          if (byte === 0x07) rung = true
          this.state = 'normal'
        }
      } else if (this.state === 'osc') {
        if (byte === 0x07) this.state = 'normal' // OSC terminator
        else if (byte === 0x1b) this.state = 'osc_esc'
      } else {
        // osc_esc: ST is ESC \ (0x5c)
        if (byte === 0x5c) this.state = 'normal'
        else if (byte === 0x1b) this.state = 'osc_esc'
        else if (byte === 0x07) this.state = 'normal'
        else this.state = 'osc'
      }
    }
    return rung
  }
}
