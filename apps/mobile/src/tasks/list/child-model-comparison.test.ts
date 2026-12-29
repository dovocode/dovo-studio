import { describe, expect, it } from 'vite-plus/test'
import { compareChildModelMetadata } from './child-model-comparison'

describe('child thread requested vs reported model comparison (#10)', () => {
  it('distinguishes aliases from verified fallback, preserves requested values, and never infers reported effort', () => {
    // 1. Alias response for Opus at xhigh (no reported effort).
    const opusAlias = compareChildModelMetadata({
      requestedProvider: 'anthropic',
      requestedModel: 'opus',
      requestedEffort: 'xhigh',
      reportedModel: 'claude-opus-4-1-20250805',
      reportedEffort: undefined,
      computerName: 'Mac Studio',
    })
    expect(opusAlias.requestedRoute).toBe('anthropic/opus')
    expect(opusAlias.requestedEffort).toBe('xhigh')
    expect(opusAlias.reportedModel).toBe('claude-opus-4-1-20250805')
    expect(opusAlias.reportedEffort).toBe('Not reported')
    expect(opusAlias.computerName).toBe('Mac Studio')
    expect(opusAlias.relation).toBe('alias')

    // 2. Different reported model (verified fallback) for Gemini at xhigh.
    const geminiFallback = compareChildModelMetadata({
      requestedProvider: 'google',
      requestedModel: 'gemini-pro',
      requestedEffort: 'xhigh',
      reportedModel: 'gemini-2.5-flash',
      reportedEffort: 'medium',
      computerName: 'Linux Box',
    })
    expect(geminiFallback.requestedRoute).toBe('google/gemini-pro')
    expect(geminiFallback.requestedEffort).toBe('xhigh')
    expect(geminiFallback.reportedModel).toBe('gemini-2.5-flash')
    expect(geminiFallback.reportedEffort).toBe('medium')
    expect(geminiFallback.relation).toBe('verified-fallback')

    // 3. No reported metadata at all: keeps requested values and reports "Not reported" without inferring effort.
    const missingMeta = compareChildModelMetadata({
      requestedProvider: 'anthropic',
      requestedModel: 'opus',
      requestedEffort: 'xhigh',
      computerName: 'Mac Studio',
    })
    expect(missingMeta.requestedRoute).toBe('anthropic/opus')
    expect(missingMeta.requestedEffort).toBe('xhigh')
    expect(missingMeta.reportedModel).toBe('Not reported')
    expect(missingMeta.reportedEffort).toBe('Not reported')
    expect(missingMeta.relation).toBe('not-reported')
  })
})
