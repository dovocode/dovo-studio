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
