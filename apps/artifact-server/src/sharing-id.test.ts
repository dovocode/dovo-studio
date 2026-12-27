import { describe, expect, it } from 'vite-plus/test'
import { decode, uuidSchema } from '@dovo/protocol'
import { createSubmissionUuid } from './sharing-id'

describe('createSubmissionUuid', () => {
  it('returns a valid RFC 4122 v4 UUID when crypto.randomUUID is unavailable (HTTP LAN/VPN)', () => {
    const id = createSubmissionUuid({
      getRandomValues<T extends ArrayBufferView>(array: T): T {
        const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
        for (let i = 0; i < bytes.length; i++) bytes[i] = i * 17
        return array
      },
    })
    expect(decode(uuidSchema, id)).toBe(id)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('returns a valid RFC 4122 v4 UUID even when crypto is undefined', () => {
    const id = createSubmissionUuid(undefined)
    expect(decode(uuidSchema, id)).toBe(id)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('uses crypto.randomUUID when available', () => {
    const expected = '12345678-1234-4123-8123-123456789abc'
    const id = createSubmissionUuid({
      randomUUID: () => expected,
    })
    expect(id).toBe(expected)
  })
})
