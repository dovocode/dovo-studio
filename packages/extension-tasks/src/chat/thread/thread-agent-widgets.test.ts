import { describe, expect, it } from 'vite-plus/test'
import { decode } from '@dovo/protocol'
import { deleteWidgetResponseSchema } from './thread-agent-widgets'

describe('deleteWidgetResponseSchema (078-b1)', () => {
  it('decodes the runtime { removed: boolean } response without a missing-ok error', () => {
    expect(decode(deleteWidgetResponseSchema, { removed: true })).toEqual({ removed: true })
    expect(decode(deleteWidgetResponseSchema, { removed: false })).toEqual({ removed: false })
  })

  it('still accepts legacy { ok: true } responses', () => {
    expect(decode(deleteWidgetResponseSchema, { ok: true })).toEqual({ ok: true })
  })
})
