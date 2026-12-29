import { describe, expect, it } from 'vite-plus/test'
import {
  classifyImageReadError,
  imageReadRetryKey,
  planImageRead,
} from './server-image-recovery.js'

describe('Server image reconnect recovery', () => {
  it('retries a transient read at most once after reconnect, keyed to computer, thread, attachment, and revision', () => {
    const identity = JSON.stringify([
      'http://192.168.1.5:4242',
      'tok-1',
      { taskId: 't1', path: 'a.png' },
    ])
    const retryKey = imageReadRetryKey(identity, 0)
    const autoRetriedKeys = new Set<string>()

    // Initial request
    const first = planImageRead({
      connected: true,
      hasLoadedUri: false,
      lastAttempt: undefined,
      autoRetriedKeys,
      reconnected: false,
      identity,
      revision: 0,
    })
    expect(first).toEqual({ shouldFetch: true, isAutoReconnectRetry: false })

    // First read fails transiently (e.g. network drop)
    const transientError = classifyImageReadError('Network connection lost')
    expect(transientError).toBe('transient')
    const lastAttempt = { retryKey, errorKind: transientError }

    // While still connected without a reconnect edge, do not loop
    expect(
      planImageRead({
        connected: true,
        hasLoadedUri: false,
        lastAttempt,
        autoRetriedKeys,
        reconnected: false,
        identity,
        revision: 0,
      }).shouldFetch,
    ).toBe(false)

    // After connection drops and restores: retry ONCE (total = 2 requests)
    const second = planImageRead({
      connected: true,
      hasLoadedUri: false,
      lastAttempt,
      autoRetriedKeys,
      reconnected: true,
      identity,
      revision: 0,
    })
    expect(second).toEqual({ shouldFetch: true, isAutoReconnectRetry: true })
    autoRetriedKeys.add(retryKey)

    // A second reconnect must NOT trigger a 3rd automatic request
    const third = planImageRead({
      connected: true,
      hasLoadedUri: false,
      lastAttempt,
      autoRetriedKeys,
      reconnected: true,
      identity,
      revision: 0,
    })
    expect(third.shouldFetch).toBe(false)

    // Manual retry bumps revision -> fresh key allows fetching again
    const manual = planImageRead({
      connected: true,
      hasLoadedUri: false,
      lastAttempt,
      autoRetriedKeys,
      reconnected: false,
      identity,
      revision: 1,
    })
    expect(manual).toEqual({ shouldFetch: true, isAutoReconnectRetry: false })
  })

  it('never auto-retries permission or other permanent errors on phone or desktop', () => {
    for (const msg of [
      '403 Forbidden: permission denied',
      '401 Unauthorized: device token revoked',
      '404 Not found',
    ]) {
      expect(classifyImageReadError(msg)).toBe('permanent')
    }

    const identity = JSON.stringify([
      'http://192.168.1.5:4242',
      'tok-1',
      { taskId: 't1', path: 'secret.png' },
    ])
    const retryKey = imageReadRetryKey(identity, 0)
    expect(
      planImageRead({
        connected: true,
        hasLoadedUri: false,
        lastAttempt: { retryKey, errorKind: 'permanent' },
        autoRetriedKeys: new Set(),
        reconnected: true,
        identity,
        revision: 0,
      }).shouldFetch,
    ).toBe(false)
  })
})
