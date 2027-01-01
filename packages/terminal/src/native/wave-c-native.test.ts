import { describe, expect, it } from 'vite-plus/test'
import { terminalKeys } from './terminal-keys.js'

describe('native mobile terminal keys Wave C', () => {
  it('includes Home, End, PgUp, PgDn, ^R, ^Z, and ^L sequences', () => {
    const map = new Map<string, string | null>(terminalKeys)
    expect(map.get('Home')).toBe('\x1b[H')
    expect(map.get('End')).toBe('\x1b[F')
    expect(map.get('PgUp')).toBe('\x1b[5~')
    expect(map.get('PgDn')).toBe('\x1b[6~')
    expect(map.get('^R')).toBe('\x12')
    expect(map.get('^Z')).toBe('\x1a')
    expect(map.get('^L')).toBe('\x0c')
  })
})
