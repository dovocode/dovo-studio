import { describe, expect, it, vi } from 'vite-plus/test'
import { formatExternalSecretUri, parseExternalSecretUri } from '@dovo/protocol'
import { ExternalSecretResolver } from './external-secret-resolver.js'

describe('ExternalSecretResolver (#81)', () => {
  it('coalesces concurrent resolves for the same reference into one CLI call', async () => {
    let release!: (value: string) => void
    const runner = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          release = resolve
        }),
    )
    const resolver = new ExternalSecretResolver(runner, 'linux')
    const ref = { provider: '1password' as const, reference: 'op://Dev/API/token' }

    const first = resolver.resolve(ref, 1_000)
    const second = resolver.resolve(ref, 1_000)
    const third = resolver.resolve(ref, 1_000)
    expect(runner).toHaveBeenCalledTimes(1)

    release('super-secret-value\n')
    expect(await Promise.all([first, second, third])).toEqual([
      'super-secret-value',
      'super-secret-value',
      'super-secret-value',
    ])
  })

  it('prunes expired entries from cache and re-fetches after TTL', async () => {
    let counter = 0
    const runner = vi.fn(async () => `secret-${++counter}`)
    const resolver = new ExternalSecretResolver(runner, 'linux')
    const ref = { provider: 'pass' as const, entry: 'work/api-key' }

    expect(await resolver.resolve(ref, 10_000)).toBe('secret-1')
    expect(await resolver.resolve(ref, 20_000)).toBe('secret-1')
    expect(runner).toHaveBeenCalledTimes(1)

    expect(resolver.pruneExpired(70_001)).toBe(1)
    expect(await resolver.resolve(ref, 70_001)).toBe('secret-2')
    expect(runner).toHaveBeenCalledTimes(2)
  })

  it('returns actionable missing-CLI guidance on ENOENT', async () => {
    const runner = vi.fn(async () => {
      const error = new Error('spawn op ENOENT') as NodeJS.ErrnoException
      error.code = 'ENOENT'
      throw error
    })
    const resolver = new ExternalSecretResolver(runner, 'linux')
    await expect(
      resolver.resolve({ provider: '1password', reference: 'op://Dev/API/token' }, 1_000),
    ).rejects.toThrow(/1Password CLI \(`op`\)/)
  })

  it('resolves pass and vault references and round-trips URIs cleanly', async () => {
    const runner = vi.fn(async (file: string, args: readonly string[]) => {
      if (file === 'pass') return 'line-one-secret\nmetadata: ignored\n'
      if (file === 'vault') return `vault-secret:${args.join(' ')}\n`
      return ''
    })
    const resolver = new ExternalSecretResolver(runner, 'linux')

    const passRef = parseExternalSecretUri('pass://team/github-token')
    expect(passRef).toEqual({ provider: 'pass', entry: 'team/github-token' })
    expect(formatExternalSecretUri(passRef!)).toBe('dovo-secret:pass:team/github-token')
    expect(await resolver.resolve(passRef!, 1_000)).toBe('line-one-secret')

    const vaultRef = parseExternalSecretUri('vault://secret/data/prod#api_key@engineering')
    expect(vaultRef).toEqual({
      provider: 'vault',
      path: 'secret/data/prod',
      field: 'api_key',
      namespace: 'engineering',
    })
    expect(formatExternalSecretUri(vaultRef!)).toBe(
      'dovo-secret:vault:secret/data/prod#api_key@engineering',
    )
    expect(await resolver.resolve(vaultRef!, 1_000)).toBe(
      'vault-secret:kv get -field=api_key -namespace=engineering -- secret/data/prod',
    )
  })
})
