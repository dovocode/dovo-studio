import { describe, expect, it } from 'vite-plus/test'
import { buildMetaStudioBugCapsule, formatMetaStudioSelfFixPrompt } from './meta-studio-friction'

describe('meta-studio-friction', () => {
  it('redacts sensitive headers and inline tokens while preserving diagnostic context', () => {
    const capsule = buildMetaStudioBugCapsule({
      id: 'cap-1',
      createdAt: '2026-12-29T10:00:00.000Z',
      routeUrl: 'dovo://tasks/t1',
      viewport: { width: 393, height: 852 },
      description: 'Sheet flickers when Bearer secret-token-123 appears in log',
      expected: 'Sheet stays steady',
      recentErrors: [
        {
          at: '2026-12-29T09:59:50.000Z',
          message: 'Request failed with token=abc12345',
          source: 'error',
        },
      ],
      networkSamples: [
        {
          method: 'POST',
          url: 'http://192.168.1.5:3120/api/tasks/message',
          status: 500,
          durationMs: 120,
          headers: {
            Authorization: 'Bearer super-secret-jwt',
            'x-device-id': 'iphone-1',
          },
          failed: true,
          errorText: 'Internal Server Error',
        },
      ],
    })

    expect(capsule.networkEntries[0]?.headers.Authorization).toBe('[REDACTED]')
    expect(capsule.networkEntries[0]?.headers['x-device-id']).toBe('iphone-1')
    expect(capsule.consoleEntries[0]?.message).toContain('[REDACTED]')
    expect(capsule.domSnippet).not.toContain('secret-token-123')
    expect(capsule.redactedFieldCount).toBe(3)

    const prompt = formatMetaStudioSelfFixPrompt(capsule, 'Sheet flickers during rapid scroll')
    expect(prompt).toContain('Surface URL: dovo://tasks/t1')
    expect(prompt).toContain('redacted fields: 3')
  })
})
