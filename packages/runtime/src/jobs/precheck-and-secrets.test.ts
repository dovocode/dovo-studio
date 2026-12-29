import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../storage/database.js'
import {
  loadDovoRepoConfig,
  RepoConfigAndWorkspaceStore,
} from '../scm/repositories/repo-config-store.js'
import { runAutomationPrecheck } from '../jobs/precheck-runner.js'
import { ExternalSecretResolver } from '../storage/external-secret-resolver.js'

describe('dovo.yaml trust, shell precheck, and external secret resolver', () => {
  it('parses dovo.yaml, rejects traversal shared dirs, and invalidates trust on 1-char edit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-yaml-'))
    const db = openDatabase(':memory:')
    try {
      const store = new RepoConfigAndWorkspaceStore(db)
      writeFileSync(
        join(dir, 'dovo.yaml'),
        [
          'version: 1',
          'setupAgentStartupPolicy: wait-for-setup',
          'scripts:',
          '  setup: pnpm install --frozen-lockfile',
          'worktree:',
          '  sharedDirectories:',
          '    - .cache',
          '    - ../evil',
          '    - .git',
        ].join('\n'),
      )
      const loaded = loadDovoRepoConfig(dir)
      expect(loaded.config?.worktree?.sharedDirectories).toEqual(['.cache'])
      expect(loaded.invalidSharedDirs).toHaveLength(2)
      expect(store.checkRepoTrust('repo:demo', loaded.config!, loaded.scriptHash)).toBe(
        'needs-review',
      )

      store.trustRepoScripts('repo:demo', loaded.scriptHash, 'dev-1')
      expect(store.checkRepoTrust('repo:demo', loaded.config!, loaded.scriptHash)).toBe('trusted')

      // Editing setup script invalidates trust immediately
      writeFileSync(
        join(dir, 'dovo.yaml'),
        'version: 1\nscripts:\n  setup: pnpm install --frozen-lockfile && echo pwn\n',
      )
      const edited = loadDovoRepoConfig(dir)
      expect(store.checkRepoTrust('repo:demo', edited.config!, edited.scriptHash)).toBe(
        'needs-review',
      )
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('runs shell prechecks (exit 0 runs model, non-zero skips with 0 tokens) and resolves external secrets without leaks', async () => {
    const pass = await runAutomationPrecheck({ command: 'echo "delta found"', cwd: tmpdir() })
    expect(pass.shouldRunModel).toBe(true)
    expect(pass.stdout).toContain('delta found')

    const skip = await runAutomationPrecheck({ command: 'exit 1', cwd: tmpdir() })
    expect(skip.shouldRunModel).toBe(false)
    expect(skip.exitCode).toBe(1)

    const calls: string[] = []
    const resolver = new ExternalSecretResolver(async (file, args) => {
      calls.push(`${file} ${args.join(' ')}`)
      if (file === 'op') return 'super-secret-token-9876'
      if (file === 'aws') return JSON.stringify({ apiKey: 'aws-secret-5544' })
      return 'keychain-secret-1122'
    })

    const opTest = await resolver.testReference({
      provider: '1password',
      reference: 'op://Dev/GitHub/token',
    })
    expect(opTest.ok).toBe(true)
    expect(opTest.hint).toBe('••••9876')
    expect(JSON.stringify(opTest)).not.toContain('super-secret')

    // Second resolve hits 60s in-memory cache
    const cached = await resolver.resolve({
      provider: '1password',
      reference: 'op://Dev/GitHub/token',
    })
    expect(cached).toBe('super-secret-token-9876')
    expect(calls).toHaveLength(1)

    const awsTest = await resolver.testReference({
      provider: 'aws-sm',
      region: 'eu-central-1',
      secretId: 'prod/dovo',
      jsonKey: 'apiKey',
    })
    expect(awsTest.ok).toBe(true)
    expect(awsTest.hint).toBe('••••5544')
  })

  it('executes real OS subprocesses via defaultRunner (execFile) for keychain, 1Password, and AWS SM with zero shell interpolation', async () => {
    const binDir = mkdtempSync(join(tmpdir(), 'dovo-secret-cli-'))
    const pwnMarker = join(binDir, 'shell-executed')
    const writeShim = (name: string, script: string) => {
      const fullPath = join(binDir, name)
      writeFileSync(fullPath, `#!/bin/sh\n${script}\n`, 'utf8')
      chmodSync(fullPath, 0o755)
    }

    // Real executable shims on PATH matching exact CLI argv conventions for secret-tool, security, op, and aws.
    writeShim(
      'secret-tool',
      'if [ "$1" = "lookup" ] && [ "$2" = "--" ] && [ "$3" = "service" ] && [ "$5" = "account" ]; then printf "linux-keychain-val-3344\\n"; else exit 2; fi',
    )
    writeShim(
      'security',
      'if [ "$1" = "find-generic-password" ] && [ "$2" = "-s" ] && [ "$4" = "-a" ] && [ "$6" = "-w" ]; then printf "mac-keychain-val-3344\\n"; else exit 2; fi',
    )
    writeShim(
      'op',
      'if [ "$1" = "read" ] && [ "$2" = "--no-newline" ] && [ "$3" = "--" ]; then printf "op-live-secret-7788"; else exit 2; fi',
    )
    writeShim(
      'aws',
      'if [ "$1" = "secretsmanager" ] && [ "$2" = "get-secret-value" ]; then printf \'{"token":"aws-live-secret-9900"}\\n\'; else exit 2; fi',
    )

    const prevPath = process.env.PATH ?? ''
    process.env.PATH = `${binDir}${delimiter}${prevPath}`
    try {
      const resolver = new ExternalSecretResolver()

      // 1. OS Keychain (`secret-tool` on Linux, `security` on macOS) with shell metacharacters in account.
      const kc = await resolver.testReference({
        provider: 'keychain',
        service: 'dovo-studio',
        account: `$(touch ${pwnMarker})`,
      })
      expect(kc.ok).toBe(true)
      expect(kc.hint).toBe('••••3344')
      expect(existsSync(pwnMarker)).toBe(false)

      // 2. 1Password CLI (`op read ... --no-newline`)
      const opRes = await resolver.resolve({
        provider: '1password',
        reference: 'op://Engineering/Dovo/token',
      })
      expect(opRes).toBe('op-live-secret-7788')

      // 3. AWS Secrets Manager CLI (`aws secretsmanager get-secret-value ...`) with profile + jsonKey
      const awsRes = await resolver.resolve({
        provider: 'aws-sm',
        region: 'eu-west-1',
        secretId: 'prod/dovo/connectors',
        profile: 'ops',
        jsonKey: 'token',
      })
      expect(awsRes).toBe('aws-live-secret-9900')

      // 4. Missing JSON key fails cleanly without leaking secret payload
      const missingKey = await resolver.testReference({
        provider: 'aws-sm',
        region: 'eu-west-1',
        secretId: 'prod/dovo/connectors',
        jsonKey: 'nonexistent',
      })
      expect(missingKey.ok).toBe(false)
      expect(missingKey.error).toContain('nonexistent')
      expect(missingKey.error).not.toContain('aws-live-secret')
    } finally {
      process.env.PATH = prevPath
      rmSync(binDir, { recursive: true, force: true })
    }
  })
})

it('uses Windows Credential Manager without putting user text in the PowerShell program', async () => {
  const calls: string[][] = []
  const resolver = new ExternalSecretResolver(async (file, args) => {
    calls.push([file, ...args])
    return 'fixture-value'
  }, 'win32')
  const ref = {
    provider: 'keychain' as const,
    service: 'test-service',
    account: "account-with-'quote",
  }
  expect(await resolver.resolve(ref)).toBe('fixture-value')
  expect(calls[0][0]).toBe('powershell.exe')
  const script = Buffer.from(calls[0].at(-1)!, 'base64').toString('utf16le')
  expect(script).toContain('CredRead')
  expect(script).not.toContain(ref.account)
  expect(script).not.toContain('fixture-value')
  await expect(
    new ExternalSecretResolver(async () => {
      throw new Error('redacted')
    }, 'win32').resolve(ref),
  ).rejects.toThrow('Windows Credential Manager')
})
