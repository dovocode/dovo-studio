import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  buildJsonPathFromPropertyIndex,
  collapseJsonAtDepth,
  formatJsonByteSize,
} from './browser-json-viewer.js'
import { estimateReadingTime, readArticleMarkdown } from './browser-reader.js'
import {
  applyTranslatedSegments,
  extractTranslatableSegments,
  isOriginExcludedFromTranslate,
  rememberTranslateLanguage,
  restoreTranslatedPage,
  toggleNeverTranslateOrigin,
} from './browser-translate.js'
import { formatSourceLensJumpTarget, isSourceLensAllowedOrigin } from './browser-source-lens.js'
import {
  createBrowserPasswordStore,
  generateStrongPassword,
  type SafeStorageLike,
} from './browser-passwords.js'
import { isAutoPipExcluded, toggleAutoPipExclusion } from './browser-video-pip.js'
import {
  createNotificationCoalescer,
  type CoalescedDesktopNotification,
} from './desktop-notifications.js'

const temps: string[] = []
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const mockSafeStorage = (): SafeStorageLike => ({
  isEncryptionAvailable: () => true,
  encryptString: (plain) =>
    Buffer.from(`enc:${Buffer.from(plain, 'utf8').toString('hex')}`, 'utf8'),
  decryptString: (buf) => {
    const raw = buf.toString('utf8')
    return Buffer.from(raw.slice(4), 'hex').toString('utf8')
  },
})

describe('desktop browser power tools (#81 to #90)', () => {
  it('formats payload size, collapses deep JSON, and builds exact JSONPath for clicked keys (#81, #82)', () => {
    const formatted = JSON.stringify(
      {
        data: {
          items: [{ name: 'alpha', meta: { nested: { deep: true } } }, { 'dotted.key': 42 }],
        },
      },
      null,
      2,
    )
    expect(formatJsonByteSize('{"ok":true}')).toBe('11 B')
    expect(formatJsonByteSize('x'.repeat(2048))).toBe('2.0 KB')

    const collapsed = collapseJsonAtDepth(formatted, 2)
    expect(collapsed).toContain('/* 2 items */')

    // Property indices: 0="data", 1="items", 2="name", 3="meta", 4="nested", 5="deep", 6="dotted.key"
    expect(buildJsonPathFromPropertyIndex(formatted, 0)).toBe('$.data')
    expect(buildJsonPathFromPropertyIndex(formatted, 2)).toBe('$.data.items[0].name')
    expect(buildJsonPathFromPropertyIndex(formatted, 5)).toBe('$.data.items[0].meta.nested.deep')
    expect(buildJsonPathFromPropertyIndex(formatted, 6)).toBe("$.data.items[1]['dotted.key']")
  })

  it('extracts structured markdown and estimates reading time (#83)', () => {
    const fakeBlocks = [
      { tagName: 'H1', innerText: 'Release Guide', textContent: 'Release Guide' },
      { tagName: 'H2', innerText: 'Steps', textContent: 'Steps' },
      { tagName: 'LI', innerText: 'Run checks', textContent: 'Run checks' },
      { tagName: 'BLOCKQUOTE', innerText: 'Always verify', textContent: 'Always verify' },
      { tagName: 'PRE', innerText: 'pnpm check', textContent: 'pnpm check' },
    ].map((block) => ({
      ...block,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      checkVisibility: () => true,
    }))
    vi.stubGlobal('document', {
      querySelector: () => ({ querySelectorAll: () => fakeBlocks }),
      body: { querySelectorAll: () => fakeBlocks },
    })

    const md = readArticleMarkdown()
    expect(md).toBe(
      '# Release Guide\n\n## Steps\n\n- Run checks\n\n> Always verify\n\n```\npnpm check\n```',
    )

    expect(estimateReadingTime('')).toEqual({ words: 0, minutes: 0, label: '0 words' })
    expect(estimateReadingTime('word '.repeat(440))).toEqual({
      words: 440,
      minutes: 2,
      label: '440 words · 2 min read',
    })
  })

  it('adds and cleanly restores hover original attributes and site exclusion preferences (#85)', () => {
    const attrs = new Map<string, string>()
    const parentElement = {
      tagName: 'P',
      closest: () => null,
      hasAttribute: (k: string) => attrs.has(k),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      removeAttribute: (k: string) => attrs.delete(k),
    }
    const textNode = { nodeValue: 'Hallo wereld', isConnected: true, parentElement }
    vi.stubGlobal('NodeFilter', { SHOW_TEXT: 4 })
    vi.stubGlobal('document', {
      body: {},
      createTreeWalker: () => ({ nextNode: vi.fn().mockReturnValueOnce(textNode) }),
    })
    vi.stubGlobal('__dovoTranslate', undefined)

    const segments = extractTranslatableSegments()
    expect(segments).toEqual([{ id: 0, text: 'Hallo wereld' }])
    expect(applyTranslatedSegments([{ id: 0, text: 'Hello world' }])).toBe(1)
    expect(attrs.get('data-dovo-original')).toBe('Hallo wereld')
    expect(attrs.get('title')).toBe('Original: Hallo wereld')

    restoreTranslatedPage()
    expect(textNode.nodeValue).toBe('Hallo wereld')
    expect(attrs.has('data-dovo-original')).toBe(false)
    expect(attrs.has('title')).toBe(false)

    // Per-profile site preferences preserve HTTP LAN/VPN origins and are reversible.
    let prefs = { targetLanguage: 'en', neverTranslateOrigins: [] as readonly string[] }
    prefs = rememberTranslateLanguage(prefs, 'nl')
    expect(prefs.targetLanguage).toBe('nl')
    prefs = toggleNeverTranslateOrigin(prefs, 'http://100.64.0.12:3000/docs')
    expect(isOriginExcludedFromTranslate(prefs, 'http://100.64.0.12:3000/page')).toBe(true)
    prefs = toggleNeverTranslateOrigin(prefs, 'http://100.64.0.12:3000/other')
    expect(isOriginExcludedFromTranslate(prefs, 'http://100.64.0.12:3000/page')).toBe(false)
  })

  it('supports opt-in HTTP LAN/VPN dev origins for Source Lens while keeping loopback default (#86)', () => {
    const lanUrl = 'http://100.64.0.12:5173/app.tsx'
    expect(isSourceLensAllowedOrigin('http://localhost:5173/app.tsx')).toBe(true)
    expect(isSourceLensAllowedOrigin(lanUrl)).toBe(false)
    expect(isSourceLensAllowedOrigin(lanUrl, new Set(['http://100.64.0.12:5173']))).toBe(true)
    expect(
      isSourceLensAllowedOrigin(
        'http://user:pass@100.64.0.12:5173',
        new Set(['http://100.64.0.12:5173']),
      ),
    ).toBe(false)
    expect(formatSourceLensJumpTarget({ file: '/src/app.tsx', line: 42, column: 7 })).toBe(
      '/src/app.tsx:42:7',
    )
  })

  it('generates strong passwords, searches credentials, and audits reused passwords without exposing plaintext (#87)', () => {
    const randomPw = generateStrongPassword({ length: 24, includeSymbols: true })
    expect(randomPw).toHaveLength(24)
    const passphrase = generateStrongPassword({ mode: 'passphrase', words: 5 })
    expect(passphrase.split('-')).toHaveLength(6)

    const dir = mkdtempSync(join(tmpdir(), 'dovo-pass-audit-'))
    temps.push(dir)
    const store = createBrowserPasswordStore(dir, mockSafeStorage())
    store.saveCredential('work', 'https://a.example.com', 'alice@example.com', 'shared-secret-123!')
    store.saveCredential('work', 'https://b.example.com', 'alice@example.com', 'shared-secret-123!')
    store.saveCredential('work', 'https://c.example.com', 'bob@example.com', 'unique-password-999!')

    expect(store.searchSummaries('work', 'b.example')).toHaveLength(1)
    expect(store.searchSummaries('work', 'alice')).toHaveLength(2)

    const audit = store.auditReusedPasswords('work')
    expect(audit).toHaveLength(1)
    expect(audit[0]?.count).toBe(2)
    expect(JSON.stringify(audit)).not.toContain('shared-secret-123!')
  })

  it('manages reversible per-origin automatic PiP exclusions (#89)', () => {
    let excluded: string[] = []
    excluded = toggleAutoPipExclusion('https://meet.example.com/room-1', excluded)
    expect(isAutoPipExcluded('https://meet.example.com/room-2', excluded)).toBe(true)
    expect(isAutoPipExcluded('https://video.example.com/watch', excluded)).toBe(false)
    excluded = toggleAutoPipExclusion('https://meet.example.com/room-2', excluded)
    expect(isAutoPipExcluded('https://meet.example.com/room-1', excluded)).toBe(false)
  })

  it('coalesces rapid done notifications per project while delivering urgent alerts immediately (#90)', () => {
    vi.useFakeTimers()
    const delivered: CoalescedDesktopNotification[] = []
    const coalescer = createNotificationCoalescer({
      windowMs: 3000,
      onDeliver: (item) => delivered.push(item),
    })

    coalescer.enqueue({ kind: 'done', projectKey: 'p1', projectName: 'Dovo', title: 'Task A' })
    coalescer.enqueue({ kind: 'done', projectKey: 'p1', projectName: 'Dovo', title: 'Task B' })
    coalescer.enqueue({ kind: 'done', projectKey: 'p1', projectName: 'Dovo', title: 'Task C' })
    coalescer.enqueue({
      kind: 'approval',
      projectKey: 'p1',
      projectName: 'Dovo',
      title: 'Approve deploy',
    })

    // Approval delivered right away; done batch still coalescing.
    expect(delivered).toHaveLength(1)
    expect(delivered[0]?.kind).toBe('approval')

    vi.advanceTimersByTime(3000)
    expect(delivered).toHaveLength(2)
    expect(delivered[1]).toMatchObject({
      kind: 'done',
      projectKey: 'p1',
      count: 3,
      title: '3 tasks finished in Dovo',
      titles: ['Task A', 'Task B', 'Task C'],
    })
    coalescer.dispose()
  })
})
