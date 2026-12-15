import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { decodeResult, ValidationError } from '../../shared/schema.js'
import { baselineDecodeErrorMessage } from './live-sync.js'

type LeanCase = {
  input: {
    current: 'connecting' | 'live' | 'errored'
    online: boolean
    decode: 'ok' | 'schemaError' | 'filterThrow'
  }
  validationError: boolean
  surfacesBaselineError: boolean
  nextState: 'connecting' | 'live' | 'errored'
}

const okSchema = Schema.String
const throwingFilterSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(() => {
      throw new TypeError('Intl.Segmenter is not a constructor')
    }),
  ),
)

describe('LiveSyncDecode formal verification', () => {
  it('matches every Lean golden case in verification/live-sync-decode-cases.jsonl', () => {
    const file = resolve(
      import.meta.dirname,
      '../../../../../verification/live-sync-decode-cases.jsonl',
    )
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanCase)

    expect(cases.length).toBeGreaterThan(0)

    for (const c of cases) {
      const decoded =
        c.input.decode === 'ok'
          ? decodeResult(okSchema, 'valid')
          : c.input.decode === 'schemaError'
            ? decodeResult(okSchema, 123)
            : decodeResult(throwingFilterSchema, '💼')

      const isValidationError = !decoded.success && decoded.error instanceof ValidationError
      expect(isValidationError).toBe(c.validationError)

      const surfaced = decoded.success
        ? null
        : baselineDecodeErrorMessage(c.input.online, decoded.error)
      expect(Boolean(surfaced)).toBe(c.surfacesBaselineError)

      const nextState = decoded.success ? 'live' : surfaced ? 'errored' : c.input.current
      expect(nextState).toBe(c.nextState)
    }
  })

  it('converts unexpected schema filter throws into ValidationError instead of throwing defects', () => {
    const result = decodeResult(throwingFilterSchema, '💼')
    expect(result.success).toBe(false)
    const error = result.success ? null : result.error
    expect(error).toBeInstanceOf(ValidationError)
    const message = error instanceof ValidationError ? error.message : ''
    expect(message.length).toBeGreaterThan(0)
    expect(baselineDecodeErrorMessage(false, error)).toBe(message)
  })
})
