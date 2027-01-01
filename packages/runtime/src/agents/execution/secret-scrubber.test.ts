import { describe, expect, it } from 'vite-plus/test'
import { OutputSecretScrubber } from './secret-scrubber.js'

describe('OutputSecretScrubber env detection', () => {
  it('scrubs DATABASE_URL, *_PAT, *_PASSWD, and URI credentials while preserving PUBLIC_ keys', () => {
    const scrubber = new OutputSecretScrubber()
    const env = {
      DATABASE_URL: 'postgres://dovo:DbSecretPassword123@db.local:5432/prod',
      GITHUB_PAT: 'ghp_1234567890abcdef123456',
      SERVICE_PASSWD: 'very-secret-passwd-value',
      NEXT_PUBLIC_API_KEY: 'public-publishable-key-value',
      CUSTOM_CONN: 'redis://default:RedisClusterPass987@cache.internal:6379/0',
    }
    const sample =
      'Failed: DbSecretPassword123 ghp_1234567890abcdef123456 very-secret-passwd-value RedisClusterPass987 public-publishable-key-value'
    const out = scrubber.scrub(sample, true, env)
    expect(out).not.toContain('DbSecretPassword123')
    expect(out).not.toContain('ghp_1234567890abcdef123456')
    expect(out).not.toContain('very-secret-passwd-value')
    expect(out).not.toContain('RedisClusterPass987')
    expect(out).toContain('public-publishable-key-value')
  })
})
