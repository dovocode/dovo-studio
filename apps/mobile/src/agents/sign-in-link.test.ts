import { describe, expect, it } from 'vite-plus/test'
import { classifySignInUrl, resolveActiveSignInLinks } from './sign-in-link'

describe('Let a phone open sign-in in another browser (#35)', () => {
  it('offers Copy sign-in link only for provider-approved public entry URLs and excludes codes, callbacks, and account data', () => {
    const publicEntry = classifySignInUrl('https://claude.ai/login')
    expect(publicEntry.canOpenInBrowser).toBe(true)
    expect(publicEntry.copyable).toBe(true)
    expect(publicEntry.reason).toBe('public-entry')

    const privateOAuth = classifySignInUrl(
      'https://auth.openai.com/oauth/authorize?code=abc123&state=xyz&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fcallback&login_hint=user%40example.com',
    )
    expect(privateOAuth.canOpenInBrowser).toBe(true)
    expect(privateOAuth.copyable).toBe(false)

    const tokenParam = classifySignInUrl('https://claude.ai/login?token=secret-one-time')
    expect(tokenParam.canOpenInBrowser).toBe(true)
    expect(tokenParam.copyable).toBe(false)
    expect(tokenParam.reason).toBe('contains-private-params')

    const unapprovedHost = classifySignInUrl('https://evil.example.com/login')
    expect(unapprovedHost.copyable).toBe(false)
    expect(unapprovedHost.reason).toBe('unapproved-host')
  })

  it('removes old sign-in actions immediately when cancelled or restarted', () => {
    const attempt1 = {
      attemptId: 1,
      status: 'waiting' as const,
      urls: [
        'https://claude.ai/login',
        'https://auth.openai.com/authorize?code=one-time&redirect_uri=http://localhost:8080/cb',
      ],
    }

    const active = resolveActiveSignInLinks(attempt1, 1)
    expect(active).toHaveLength(2)
    expect(active[0]?.copyable).toBe(true)
    expect(active[1]?.copyable).toBe(false)

    // Cancelling removes old action
    expect(resolveActiveSignInLinks({ ...attempt1, status: 'cancelled' }, 1)).toEqual([])

    // Restarting increments currentAttemptId, hiding stale attempt 1 URLs immediately
    expect(resolveActiveSignInLinks(attempt1, 2)).toEqual([])
  })
})
