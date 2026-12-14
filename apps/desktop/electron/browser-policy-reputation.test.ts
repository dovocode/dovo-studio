import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { compileUrlPattern, normalizeUrlForPolicy } from './browser-policy-patterns'
import {
  loadOfflineReputationIndex,
  MAX_REPUTATION_FILE_BYTES,
  sha256Hex,
  type PolicyFileStat,
  type PolicyFsAdapter,
} from './browser-policy-reputation'

let tempRoot = ''

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'dovo-browser-reputation-'))
})

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true })
})

function mustNormalize(url: string) {
  const parsed = normalizeUrlForPolicy(url)
  if (!parsed) throw new Error(`Expected valid URL: ${url}`)
  return parsed
}

describe('offline reputation blocklist', () => {
  it('matches JSON feed hosts, subdomains, exact URLs, URL prefixes, and local SHA-256 hashes without network access', async () => {
    const hashedUrl = 'https://hashed.example/dropper.bin'
    const hashedHost = 'secret-c2.example'
    const feedPath = join(tempRoot, 'reputation.json')
    await writeFile(
      feedPath,
      JSON.stringify({
        version: 1,
        name: 'local-corp-feed',
        updatedAt: '2026-12-14T00:00:00Z',
        entries: [
          { host: 'malware.example', category: 'malware', reason: 'Known malware host' },
          { host: '*.phish-sub.example', category: 'phishing' },
          { url: 'https://shared-host.example/bad/login.php', category: 'phishing' },
          { pattern: 'https://cdn.example/evil/*', category: 'unwanted' },
          { sha256: sha256Hex(hashedUrl), category: 'malware', reason: 'Hashed dropper URL' },
          { sha256: sha256Hex(hashedHost), category: 'malware' },
        ],
      }),
    )

    const originalFetch = globalThis.fetch
    globalThis.fetch = (() => {
      throw new Error('Offline reputation check must never call fetch')
    }) as typeof fetch
    try {
      const index = loadOfflineReputationIndex([{ id: 'corp', path: './reputation.json' }], {
        baseDir: tempRoot,
      })
      expect(index.errors).toEqual([])
      expect(index.feeds).toEqual([
        {
          id: 'corp',
          path: feedPath,
          format: 'json',
          entryCount: 6,
          updatedAt: '2026-12-14T00:00:00Z',
        },
      ])

      // Exact host, subdomain, and trailing dot canonicalization
      expect(index.match(mustNormalize('https://malware.example/page'))).toMatchObject({
        feedId: 'corp',
        category: 'malware',
        reason: 'Known malware host',
        matchType: 'host',
      })
      expect(index.match(mustNormalize('http://a.b.malware.example./download'))).toMatchObject({
        feedId: 'corp',
        category: 'malware',
        matchType: 'subdomain',
      })

      // Subdomain-only wildcard does not match apex
      expect(index.match(mustNormalize('https://phish-sub.example/'))).toBeUndefined()
      expect(index.match(mustNormalize('https://login.phish-sub.example/'))).toMatchObject({
        category: 'phishing',
        matchType: 'subdomain',
      })

      // Exact URL matches with or without query string evasion, while sibling path stays clean
      expect(
        index.match(mustNormalize('https://shared-host.example/bad/login.php?victim=1')),
      ).toMatchObject({
        category: 'phishing',
        matchType: 'url',
      })
      expect(
        index.match(mustNormalize('https://shared-host.example/good/login.php')),
      ).toBeUndefined()

      // URL prefix
      expect(index.match(mustNormalize('https://cdn.example/evil/payload.zip'))).toMatchObject({
        category: 'unwanted',
        matchType: 'url_prefix',
      })
      expect(index.match(mustNormalize('https://cdn.example/good/app.js'))).toBeUndefined()

      // Local SHA-256 lookup for both URL (with query) and parent hostname
      expect(index.match(mustNormalize(`${hashedUrl}?utm=1`))).toMatchObject({
        category: 'malware',
        reason: 'Hashed dropper URL',
        matchType: 'sha256',
      })
      expect(index.match(mustNormalize(`https://node1.${hashedHost}/ping`))).toMatchObject({
        category: 'malware',
        matchType: 'sha256',
      })

      // Blob inner-origin bypass protection
      expect(
        index.match(mustNormalize('blob:https://malware.example/550e8400-e29b')),
      ).toMatchObject({
        category: 'malware',
        matchType: 'host',
      })

      // Clean LAN/VPN HTTP URL stays unaffected
      expect(index.match(mustNormalize('http://100.64.0.10:8080/dashboard'))).toBeUndefined()
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('parses hosts-style and plaintext line feeds while ignoring comments and localhost boilerplate', async () => {
    const hostsPath = join(tempRoot, 'hosts.txt')
    await writeFile(
      hostsPath,
      [
        '# Standard hosts-format offline blocklist',
        '127.0.0.1 localhost',
        '0.0.0.0 localhost.localdomain',
        '0.0.0.0 tracker.example ad-dropper.example # inline comment',
        '127.0.0.1 phish.example',
        '',
        'https://exact-bad.example/file.exe',
        `sha256:${sha256Hex('hashed-line.example')}`,
      ].join('\n'),
    )

    const index = loadOfflineReputationIndex(
      [{ id: 'hosts-feed', path: hostsPath, category: 'unwanted' }],
      { baseDir: tempRoot },
    )
    expect(index.errors).toEqual([])
    expect(index.entryCount).toBe(5)

    // Localhost boilerplate must not be blocked
    expect(index.match(mustNormalize('http://localhost:3000/'))).toBeUndefined()
    expect(index.match(mustNormalize('http://127.0.0.1:8080/'))).toBeUndefined()

    expect(index.match(mustNormalize('https://sub.tracker.example/x'))).toMatchObject({
      feedId: 'hosts-feed',
      category: 'unwanted',
      matchType: 'subdomain',
    })
    expect(index.match(mustNormalize('https://ad-dropper.example/'))).toMatchObject({
      category: 'unwanted',
      matchType: 'host',
    })
    expect(index.match(mustNormalize('https://exact-bad.example/file.exe'))).toMatchObject({
      matchType: 'url',
    })
    expect(index.match(mustNormalize('https://hashed-line.example/'))).toMatchObject({
      matchType: 'sha256',
    })
  })

  it('honors reputation allowlist exemptions and handles IDN/punycode hosts', async () => {
    const feedPath = join(tempRoot, 'idn.txt')
    await writeFile(feedPath, 'münchen-bad.example\npartner.example\n')
    const allow = compileUrlPattern('safe.partner.example')!

    const index = loadOfflineReputationIndex([{ id: 'idn', path: feedPath }], {
      baseDir: tempRoot,
      allowlist: [allow],
    })
    expect(index.errors).toEqual([])
    expect(index.match(mustNormalize('https://xn--mnchen-bad-9db.example/'))).toBeDefined()
    expect(index.match(mustNormalize('https://partner.example/'))).toBeDefined()
    expect(index.match(mustNormalize('https://safe.partner.example/docs'))).toBeUndefined()
  })

  it('rejects symlinked, world-writable, escaping, oversized, and schema-invalid feed files', async () => {
    const realFeed = join(tempRoot, 'real.txt')
    await writeFile(realFeed, 'bad.example\n')
    const linkFeed = join(tempRoot, 'link.txt')
    await symlink(realFeed, linkFeed)

    const symlinkIndex = loadOfflineReputationIndex([{ id: 'sym', path: linkFeed }], {
      baseDir: tempRoot,
    })
    expect(symlinkIndex.errors[0]).toContain('symbolic link')

    const worldWritableFs: PolicyFsAdapter = {
      lstatSync: (): PolicyFileStat => ({
        isFile: () => true,
        isSymbolicLink: () => false,
        mode: 0o666,
        size: 12,
        mtimeMs: 1,
      }),
      readFileSync: () => 'bad.example\n',
    }
    const writableIndex = loadOfflineReputationIndex([{ id: 'ww', path: '/etc/writable.txt' }], {
      platform: 'linux',
      fs: worldWritableFs,
    })
    expect(writableIndex.errors[0]).toContain('world-writable')

    const escapeIndex = loadOfflineReputationIndex([{ id: 'esc', path: '../outside.txt' }], {
      baseDir: tempRoot,
    })
    expect(escapeIndex.errors[0]).toContain('escapes the policy directory')

    const badJsonPath = join(tempRoot, 'bad.json')
    await writeFile(
      badJsonPath,
      JSON.stringify({ version: 1, entries: [{ host: 'a.example', unknownKey: true }] }),
    )
    const badJsonIndex = loadOfflineReputationIndex([{ id: 'badjson', path: badJsonPath }], {
      baseDir: tempRoot,
    })
    expect(badJsonIndex.errors[0]).toContain('schema validation')

    const mockFs: PolicyFsAdapter = {
      lstatSync: (): PolicyFileStat => ({
        isFile: () => true,
        isSymbolicLink: () => false,
        mode: 0o644,
        size: MAX_REPUTATION_FILE_BYTES + 1,
        mtimeMs: 1,
      }),
      readFileSync: () => '',
    }
    const oversizedIndex = loadOfflineReputationIndex([{ id: 'big', path: '/etc/big.txt' }], {
      platform: 'linux',
      fs: mockFs,
    })
    expect(oversizedIndex.errors[0]).toContain('size limit')
  })
})
