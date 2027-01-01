import { expect, it } from 'vite-plus/test'
import { detectPastedSecrets, duplicateSecretNames, maskSecretValue } from './pasted-secrets'

it('extracts standalone API keys and .env secret lines while preserving ordinary text and public vars', () => {
  const pasted = [
    'Use these for local staging:',
    'OPENAI_API_KEY="sk-proj-1234567890abcdefghijklmnop"',
    'NEXT_PUBLIC_API_URL=https://api.example.com',
    'ghp_1234567890abcdefghijklmnop',
    'CUSTOM_WEBHOOK_SECRET=whsec_9876543210fedcba',
    'OPENAI_PLACEHOLDER_KEY=your-api-key-here',
    'https://github.com/dovocode/dovo-studio/pull/42',
  ].join('\n')

  const result = detectPastedSecrets(pasted)
  expect(
    result.secrets.map((s) => ({ name: s.name, provider: s.provider, value: s.value })),
  ).toEqual([
    { name: 'OPENAI_API_KEY', provider: 'OpenAI', value: 'sk-proj-1234567890abcdefghijklmnop' },
    { name: 'GITHUB_TOKEN', provider: 'GitHub', value: 'ghp_1234567890abcdefghijklmnop' },
    { name: 'CUSTOM_WEBHOOK_SECRET', provider: 'Environment', value: 'whsec_9876543210fedcba' },
  ])
  expect(result.remainingText).toContain('Use these for local staging:')
  expect(result.remainingText).toContain('NEXT_PUBLIC_API_URL=https://api.example.com')
  expect(result.remainingText).toContain('OPENAI_PLACEHOLDER_KEY=your-api-key-here')
  expect(result.remainingText).toContain('https://github.com/dovocode/dovo-studio/pull/42')
  expect(result.remainingText).not.toContain('sk-proj-')
})

it('ignores keys embedded in multi-word prose and flags duplicate secret names case-insensitively', () => {
  const prose = 'Do not leak sk-ant-1234567890abcdefghijklmnop inside documentation sentences.'
  expect(detectPastedSecrets(prose).secrets).toEqual([])

  const first = detectPastedSecrets('sk-ant-1234567890abcdefghijklmnop').secrets[0]!
  const second = detectPastedSecrets('sk-ant-zyxwvutsrqponmlkjihgfedcba').secrets[0]!
  expect(duplicateSecretNames([first, second])).toEqual(new Set(['anthropic_api_key']))
  expect(maskSecretValue('sk-ant-1234567890abcd')).toBe('sk-a••••abcd')
})

it('detects DB URIs, multi-line PEM private keys, Bearer JWTs, and DATABASE_URL/DSN env assignments', () => {
  const jwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEyMyIsImV4cCI6OTk5OTk5OX0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
  const pem = [
    '-----BEGIN PRIVATE KEY-----',
    'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC',
    '-----END PRIVATE KEY-----',
  ].join('\n')
  const pasted = [
    'Run migrations against:',
    'postgresql://admin:s3cr3tpass@db.internal:5432/app',
    `Bearer ${jwt}`,
    'REDIS_URL=redis://:redispass123@cache.internal:6379/0',
    'SENTRY_DSN=https://publickey@o123.ingest.sentry.io/456',
    'NEXT_PUBLIC_SENTRY_DSN=https://publickey@o123.ingest.sentry.io/456',
    pem,
  ].join('\n')

  const result = detectPastedSecrets(pasted)
  expect(result.secrets.map((s) => ({ name: s.name, provider: s.provider }))).toEqual([
    { name: 'PRIVATE_KEY', provider: 'Private Key (PEM)' },
    { name: 'DATABASE_URL', provider: 'Database URI' },
    { name: 'AUTH_TOKEN', provider: 'Bearer JWT' },
    { name: 'REDIS_URL', provider: 'Database URI' },
    { name: 'SENTRY_DSN', provider: 'Environment' },
  ])
  expect(result.remainingText).toContain('Run migrations against:')
  expect(result.remainingText).toContain('NEXT_PUBLIC_SENTRY_DSN=')
  expect(result.remainingText).not.toContain('BEGIN PRIVATE KEY')
  expect(result.remainingText).not.toContain('s3cr3tpass')
  expect(result.remainingText).not.toContain(jwt)
})
