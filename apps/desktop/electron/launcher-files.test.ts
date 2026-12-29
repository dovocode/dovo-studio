import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  clearFileRegistry,
  configureLauncherFilesPrivacy,
  copyLocalFile,
  fileAction,
  fileClipboardFormats,
  getLauncherFilesAvailability,
  getLauncherFilesPrivacy,
  LauncherFilesError,
  resetLauncherFilesPrivacy,
  searchFiles,
  systemAction,
  windowsFileDrop,
  type FileAction,
  type SystemAction,
} from './launcher-files.js'

type ExecMock = (
  file: string,
  args: string[],
  options: Record<string, unknown>,
  stdin?: string,
) => Promise<{ stdout: string; stderr: string }>

type SpawnMock = (
  file: string,
  args: string[],
  options: Record<string, unknown>,
) => { error?: NodeJS.ErrnoException } | void

const state = vi.hoisted(() => ({
  exec: vi.fn<ExecMock>(),
  spawn: vi.fn<SpawnMock>(),
  unref: vi.fn<() => void>(),
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()

  const mockedExecFile = vi.fn<(...callArgs: unknown[]) => ChildProcess>(
    (...callArgs: unknown[]) => {
      const file = callArgs[0] as string
      const args = callArgs[1] as string[]
      const options = (callArgs[2] ?? {}) as Record<string, unknown>
      const callback = callArgs[3] as
        | ((error: Error | null, stdout: string, stderr: string) => void)
        | undefined

      let stdinText: string | undefined
      let dispatched = false
      const dispatch = () => {
        void state.exec(file, args, options, stdinText).then(
          (res) => callback?.(null, res.stdout, res.stderr),
          (err: unknown) => callback?.(err as Error, '', ''),
        )
      }
      const schedule = () => {
        if (dispatched) return
        dispatched = true
        queueMicrotask(dispatch)
      }

      const stdin = new EventEmitter() as EventEmitter & {
        end: (chunk?: string) => void
      }
      stdin.end = (chunk?: string) => {
        if (chunk !== undefined) stdinText = chunk
        schedule()
      }

      queueMicrotask(schedule)
      return { stdin } as unknown as ChildProcess
    },
  )

  const mockedSpawn = vi.fn<(...callArgs: unknown[]) => ChildProcess>((...callArgs: unknown[]) => {
    const file = callArgs[0] as string
    const args = callArgs[1] as string[]
    const options = (callArgs[2] ?? {}) as Record<string, unknown>

    const child = new EventEmitter() as EventEmitter & { unref: () => void }
    child.unref = () => {
      state.unref()
    }

    queueMicrotask(() => {
      const outcome = state.spawn(file, args, options)
      if (outcome && outcome.error) {
        child.emit('error', outcome.error)
      } else {
        child.emit('spawn')
      }
    })

    return child as unknown as ChildProcess
  })

  return {
    ...actual,
    execFile: mockedExecFile,
    spawn: mockedSpawn,
  }
})

function enoent(command: string): NodeJS.ErrnoException {
  const err = new Error(`spawn ${command} ENOENT`) as NodeJS.ErrnoException
  err.code = 'ENOENT'
  return err
}

async function expectFilesError(
  promise: Promise<unknown>,
  code: LauncherFilesError['code'],
): Promise<LauncherFilesError> {
  const error = await promise.then(
    () => null,
    (err: unknown) => err,
  )
  expect(error).toBeInstanceOf(LauncherFilesError)
  expect((error as LauncherFilesError).code).toBe(code)
  return error as LauncherFilesError
}

const tempDirs: string[] = []

async function makeTempDir(prefix = 'dovo-launcher-files-'): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), prefix))
  const canonical = await realpath(created)
  tempDirs.push(canonical)
  return canonical
}

beforeEach(() => {
  resetLauncherFilesPrivacy()
  state.exec.mockReset()
  state.spawn.mockReset()
  state.unref.mockReset()
  state.exec.mockImplementation(async (cmd) => {
    throw enoent(cmd)
  })
  state.spawn.mockImplementation((cmd) => ({ error: enoent(cmd) }))
})

afterEach(async () => {
  resetLauncherFilesPrivacy()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('Cross-platform validation, opaque IDs, and input guards', () => {
  it('rejects unsupported platforms without spawning subprocesses', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('freebsd')

    await expectFilesError(searchFiles('report'), 'unsupported')
    await expectFilesError(fileAction('dovo-file:aaaaaaaaaaaaaaaa', 'preview'), 'unsupported')
    await expectFilesError(systemAction('mute'), 'unsupported')

    const availability = await getLauncherFilesAvailability()
    expect(availability.supported).toBe(false)
    expect(availability.fileSearch.available).toBe(false)
    expect(availability.systemActions.mute.available).toBe(false)
    expect(state.exec).not.toHaveBeenCalled()
    expect(state.spawn).not.toHaveBeenCalled()
  })

  it('validates queries and returns empty for blank queries without spawning subprocesses', async () => {
    expect(await searchFiles('')).toEqual([])
    expect(await searchFiles('   \t  ')).toEqual([])
    await expectFilesError(searchFiles('bad\0query'), 'invalid-query')
    await expectFilesError(searchFiles('bad\nquery'), 'invalid-query')
    await expectFilesError(searchFiles('x'.repeat(201)), 'invalid-query')
    await expectFilesError(searchFiles(123 as unknown as string), 'invalid-query')
    expect(state.exec).not.toHaveBeenCalled()
  })

  it('rejects forged, malformed, shell-injection, and cross-platform opaque IDs', async () => {
    const root = await makeTempDir()
    await writeFile(join(root, 'notes.txt'), 'hello world\n')
    configureLauncherFilesPrivacy({ allowedRoots: [root] })

    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    const results = await searchFiles('notes')
    expect(results).toHaveLength(1)
    const validId = results[0]!.id
    expect(validId).toMatch(/^dovo-file:[A-Za-z0-9_-]{16,64}$/)
    expect(validId).not.toContain('notes')
    expect(validId).not.toContain(root)

    for (const badId of [
      '',
      '/etc/passwd',
      join(root, 'notes.txt'),
      'dovo-file:; rm -rf /',
      'dovo-file:short',
      'dovo-file:nonexistent000000000000',
    ]) {
      await expectFilesError(fileAction(badId, 'preview'), 'invalid-id')
    }

    await expectFilesError(fileAction(validId, 'delete' as unknown as FileAction), 'invalid-action')
    await expectFilesError(systemAction('shutdown' as unknown as SystemAction), 'invalid-action')
    await expectFilesError(
      systemAction('volume-up; rm -rf /' as unknown as SystemAction),
      'invalid-action',
    )

    // Cross-platform ID rejection: ID minted on linux cannot be used on darwin.
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    await expectFilesError(fileAction(validId, 'preview'), 'invalid-id')

    // Clearing registry invalidates previously issued IDs.
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    clearFileRegistry()
    await expectFilesError(fileAction(validId, 'preview'), 'invalid-id')
  })

  it('bounds the opaque ID map to 500 entries via LRU eviction', async () => {
    const root = await makeTempDir()
    configureLauncherFilesPrivacy({ allowedRoots: [root] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')

    // Create 21 batches of 25 files (525 total) so each batch search fills 25 unique IDs.
    const batchIds: string[][] = []
    for (let batch = 0; batch < 21; batch++) {
      const tag = `batch${String(batch).padStart(2, '0')}`
      const dir = join(root, tag)
      await mkdir(dir)
      await Promise.all(
        Array.from({ length: 25 }, (_, idx) =>
          writeFile(
            join(dir, `${tag}-item-${String(idx).padStart(2, '0')}.txt`),
            `body ${batch}-${idx}`,
          ),
        ),
      )
      const found = await searchFiles(tag)
      expect(found).toHaveLength(25)
      batchIds.push(found.map((item) => item.id))
    }

    // Oldest batch (first 25 of 525) must have been evicted beyond the 500-entry cap.
    for (const evictedId of batchIds[0]!) {
      await expectFilesError(fileAction(evictedId, 'preview'), 'invalid-id')
    }

    // Batch 1 (entries 26..50) and newest batch 20 must remain valid.
    expect(await fileAction(batchIds[1]![0]!, 'preview')).toContain('body 1-')
    expect(await fileAction(batchIds[20]![24]!, 'preview')).toContain('body 20-')
  })
})

describe('Filesystem search, privacy controls, and symlink defenses', () => {
  it('ranks matches, filters sensitive files/folders, and enforces reversible privacy controls', async () => {
    const root = await makeTempDir()
    await mkdir(join(root, 'docs'))
    await mkdir(join(root, 'private-folder'))
    await mkdir(join(root, '.ssh'))
    await mkdir(join(root, '.hidden-dir'))
    await mkdir(join(root, 'node_modules'))

    await writeFile(join(root, 'report.md'), '# Exact Report\nSummary text')
    await writeFile(join(root, 'report-q4.md'), '# Q4 Report')
    await writeFile(join(root, 'docs', 'quarterly-report.txt'), 'nested quarterly report')
    await writeFile(join(root, 'private-folder', 'report-secret.txt'), 'excluded by user')
    await writeFile(join(root, '.ssh', 'id_rsa'), 'report key')
    await writeFile(join(root, '.env'), 'REPORT_KEY=secret')
    await writeFile(join(root, '.env.local'), 'REPORT_TOKEN=secret')
    await writeFile(join(root, '.env.example'), 'REPORT_URL=https://example.com')
    await writeFile(join(root, 'report.pem'), 'cert material')
    await writeFile(join(root, 'report.kdbx'), 'keepass vault')
    await writeFile(join(root, '.hidden-dir', 'report-hidden.txt'), 'hidden note')
    await writeFile(join(root, 'node_modules', 'report-dep.txt'), 'dependency file')

    configureLauncherFilesPrivacy({ allowedRoots: [root] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')

    const initial = await searchFiles('report')
    expect(initial.map((item) => item.name)).toEqual([
      'report.md',
      'report-q4.md',
      'report-secret.txt',
      'quarterly-report.txt',
    ])

    // Multi-token search matches across filename and relative path.
    const multiToken = await searchFiles('docs quarterly')
    expect(multiToken.map((item) => item.name)).toEqual(['quarterly-report.txt'])

    // User exclusion immediately hides matching paths AND invalidates previously issued IDs.
    const privateItem = initial.find((item) => item.name === 'report-secret.txt')!
    configureLauncherFilesPrivacy({ excludedPaths: ['private-folder'] })
    await expectFilesError(fileAction(privateItem.id, 'preview'), 'invalid-id')
    const afterExclude = await searchFiles('report')
    expect(afterExclude.some((item) => item.name === 'report-secret.txt')).toBe(false)

    // Hidden files opt-in exposes benign hidden files and .env.example, NEVER .env or .ssh/id_rsa.
    configureLauncherFilesPrivacy({ includeHidden: true })
    const withHidden = await searchFiles('report')
    expect(withHidden.some((item) => item.name === 'report-hidden.txt')).toBe(true)
    const envResults = await searchFiles('.env')
    expect(envResults.map((item) => item.name)).toEqual(['.env.example'])
    const sshResults = await searchFiles('id_rsa')
    expect(sshResults).toEqual([])

    // Reversible master toggle disables search & actions, then restores cleanly.
    const reportId = afterExclude[0]!.id
    configureLauncherFilesPrivacy({ enabled: false })
    state.exec.mockClear()
    expect(await searchFiles('report')).toEqual([])
    expect(state.exec).not.toHaveBeenCalled()
    await expectFilesError(fileAction(reportId, 'preview'), 'private')

    configureLauncherFilesPrivacy({ enabled: true, excludedPaths: [], includeHidden: false })
    const restored = await searchFiles('report')
    expect(restored.some((item) => item.name === 'report-secret.txt')).toBe(true)
    expect(getLauncherFilesPrivacy().enabled).toBe(true)
  })

  it('blocks dangerous system roots and invalid root configurations', () => {
    expect(() => configureLauncherFilesPrivacy({ allowedRoots: ['/'] })).toThrow(LauncherFilesError)
    expect(() => configureLauncherFilesPrivacy({ allowedRoots: ['/etc'] })).toThrow(
      LauncherFilesError,
    )
    expect(() => configureLauncherFilesPrivacy({ allowedRoots: ['relative/path'] })).toThrow(
      LauncherFilesError,
    )
  })

  it('blocks escaping symlinks during search and detects TOCTOU symlink swaps before fileAction', async () => {
    const allowedRoot = await makeTempDir('dovo-allowed-')
    const outsideRoot = await makeTempDir('dovo-outside-')
    const outsideSecret = join(outsideRoot, 'outside-secret.txt')
    await writeFile(outsideSecret, 'top secret outside root')

    // Symlink inside allowed root pointing outside allowed root must never be returned.
    await symlink(outsideSecret, join(allowedRoot, 'escape-link.txt'))
    const normalFile = join(allowedRoot, 'target-doc.txt')
    await writeFile(normalFile, 'safe content')

    configureLauncherFilesPrivacy({ allowedRoots: [allowedRoot] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')

    // Even if a native indexer reports the escaping symlink, validation drops it.
    state.exec.mockResolvedValueOnce({
      stdout: `${join(allowedRoot, 'escape-link.txt')}\n${normalFile}\n`,
      stderr: '',
    })

    const results = await searchFiles('txt')
    expect(results.map((item) => item.name)).toEqual(['target-doc.txt'])

    // TOCTOU symlink swap after search must be blocked on fileAction.
    const targetId = results[0]!.id
    await unlink(normalFile)
    await symlink(outsideSecret, normalFile)
    await expectFilesError(fileAction(targetId, 'preview'), 'blocked')
  })

  it('enforces granular reversible privacy controls for preview, reveal, open, and system actions', async () => {
    const root = await makeTempDir()
    await writeFile(join(root, 'memo.txt'), 'hello memo')
    configureLauncherFilesPrivacy({ allowedRoots: [root] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('DISPLAY', ':0')

    const [memo] = await searchFiles('memo')
    expect(memo).toBeDefined()

    configureLauncherFilesPrivacy({ allowPreview: false })
    await expectFilesError(fileAction(memo!.id, 'preview'), 'private')
    configureLauncherFilesPrivacy({ allowPreview: true })
    expect(await fileAction(memo!.id, 'preview')).toBe('hello memo')

    configureLauncherFilesPrivacy({ allowReveal: false })
    await expectFilesError(fileAction(memo!.id, 'reveal'), 'private')

    configureLauncherFilesPrivacy({ allowOpen: false })
    await expectFilesError(fileAction(memo!.id, 'open'), 'private')

    configureLauncherFilesPrivacy({ allowSystemActions: false })
    await expectFilesError(systemAction('mute'), 'private')
  })
})

describe('Safe previews and non-executable open protections', () => {
  it('sanitizes text previews, redacts secrets, blocks private keys, summarizes binaries, and truncates large files', async () => {
    const root = await makeTempDir()
    configureLauncherFilesPrivacy({ allowedRoots: [root] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')

    await writeFile(
      join(root, 'sanitized.txt'),
      '\uFEFF\u001b[31mHello\u001b[0m \u202Eworld\nAPI_KEY=super-secret-value\nToken: ghp_1234567890abcdefghij\nAuthorization: Bearer abcdef1234567890\n',
    )
    await writeFile(
      join(root, 'disguised-key.txt'),
      '-----BEGIN OPENSSH PRIVATE KEY-----\nabcdef123456\n-----END OPENSSH PRIVATE KEY-----\n',
    )
    await writeFile(join(root, 'empty-note.txt'), '')
    await writeFile(join(root, 'diagram.pdf'), Buffer.from('%PDF-1.7\x00\x01\x02binary'))
    await writeFile(join(root, 'raw-data.txt'), Buffer.from([0x41, 0x42, 0x00, 0x01, 0x02]))
    await writeFile(
      join(root, 'long-log.txt'),
      Array.from({ length: 100 }, (_, i) => `line-${i + 1}: ${'a'.repeat(80)}`).join('\n'),
    )

    const [sanitized] = await searchFiles('sanitized')
    const preview = await fileAction(sanitized!.id, 'preview')
    expect(preview).toContain('Hello world')
    expect(preview).not.toContain('\u001b')
    expect(preview).not.toContain('\u202E')
    expect(preview).not.toContain('super-secret-value')
    expect(preview).not.toContain('ghp_1234567890abcdefghij')
    expect(preview).not.toContain('abcdef1234567890')
    expect(preview).toContain('API_KEY=[REDACTED]')
    expect(preview).toContain('Token: [REDACTED]')

    const [disguisedKey] = await searchFiles('disguised-key')
    await expectFilesError(fileAction(disguisedKey!.id, 'preview'), 'private')

    const [emptyNote] = await searchFiles('empty-note')
    expect(await fileAction(emptyNote!.id, 'preview')).toMatch(
      /^Empty file \(0 B, modified \d{4}-\d{2}-\d{2}\)$/,
    )

    const [pdf] = await searchFiles('diagram.pdf')
    expect(await fileAction(pdf!.id, 'preview')).toMatch(
      /^Binary file \(PDF, \d+ B, modified \d{4}-\d{2}-\d{2}\)$/,
    )

    const [rawBinary] = await searchFiles('raw-data.txt')
    expect(await fileAction(rawBinary!.id, 'preview')).toMatch(
      /^Binary file \(TXT, 5 B, modified \d{4}-\d{2}-\d{2}\)$/,
    )

    const [longLog] = await searchFiles('long-log.txt')
    const truncated = await fileAction(longLog!.id, 'preview')
    expect(truncated.endsWith('\n… (truncated)')).toBe(true)
    expect(truncated.length).toBeLessThanOrEqual(4030)

    // Deleted file after search yields not-found.
    await unlink(join(root, 'empty-note.txt'))
    await expectFilesError(fileAction(emptyNote!.id, 'preview'), 'not-found')
  })

  it('blocks opening executables, scripts, macro docs, and POSIX +x files while still allowing preview and reveal', async () => {
    const root = await makeTempDir()
    configureLauncherFilesPrivacy({ allowedRoots: [root] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('DISPLAY', ':0')

    const scriptPath = join(root, 'deploy.sh')
    const jsPath = join(root, 'runner.js')
    const desktopPath = join(root, 'evil.desktop')
    const macroDocPath = join(root, 'invoice.docm')
    const execTxtPath = join(root, 'sneaky.txt')
    const noExtPath = join(root, 'binarytool')

    await writeFile(scriptPath, '#!/bin/sh\necho hi\n')
    await writeFile(jsPath, 'console.log("hi")\n')
    await writeFile(desktopPath, '[Desktop Entry]\nExec=id\n')
    await writeFile(macroDocPath, 'macro doc')
    await writeFile(execTxtPath, 'looks like text but executable')
    await chmod(execTxtPath, 0o755)
    await writeFile(noExtPath, 'extensionless')

    for (const query of [
      'deploy.sh',
      'runner.js',
      'evil.desktop',
      'invoice.docm',
      'sneaky.txt',
      'binarytool',
    ]) {
      const [found] = await searchFiles(query)
      expect(found).toBeDefined()
      state.exec.mockClear()
      await expectFilesError(fileAction(found!.id, 'open'), 'blocked')
      expect(state.exec).not.toHaveBeenCalled()
    }

    // Scripts can still be safely previewed (read-only) and revealed (non-executing).
    const [script] = await searchFiles('deploy.sh')
    expect(await fileAction(script!.id, 'preview')).toBe('#!/bin/sh\necho hi\n')
    state.exec.mockResolvedValueOnce({ stdout: '', stderr: '' })
    expect(await fileAction(script!.id, 'reveal')).toBe('Revealed deploy.sh')
  })
})

describe('Platform-specific native search, reveal, and open', () => {
  it('finds Keynote archives but excludes private keys and checks again on open', async () => {
    const root = await makeTempDir()
    const deck = join(root, 'deck.key')
    const secret = join(root, 'deck-private.key')
    await writeFile(deck, 'PK\x03\x04Index/Document.iwa')
    await writeFile(secret, '-----BEGIN PRIVATE KEY-----')
    configureLauncherFilesPrivacy({ allowedRoots: [root] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    state.exec.mockResolvedValueOnce({ stdout: deck + '\0' + secret + '\0', stderr: '' })
    const results = await searchFiles('deck')
    expect(results.map((entry) => entry.path)).toEqual([deck])
    await writeFile(deck, '-----BEGIN PRIVATE KEY-----')
    await expect(fileAction(results[0]!.id, 'open')).rejects.toThrow(/privacy/)
  })

  it('macOS: uses mdfind with -0/-onlyin/-name and /usr/bin/open for reveal and safe open', async () => {
    const root = await makeTempDir()
    const docPath = join(root, 'design-spec.md')
    await writeFile(docPath, '# Design Spec')
    configureLauncherFilesPrivacy({ allowedRoots: [root] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')

    state.exec.mockResolvedValueOnce({
      stdout: `${docPath}\0/etc/passwd\0`,
      stderr: '',
    })

    const results = await searchFiles('design spec')
    expect(results).toHaveLength(1)
    expect(results[0]!.path).toBe(docPath)
    expect(state.exec).toHaveBeenCalledWith(
      '/usr/bin/mdfind',
      ['-0', '-onlyin', root, '-name', 'design'],
      expect.objectContaining({ timeout: expect.any(Number) }),
      undefined,
    )

    state.exec.mockResolvedValueOnce({ stdout: '', stderr: '' })
    expect(await fileAction(results[0]!.id, 'reveal')).toBe('Revealed design-spec.md')
    expect(state.exec).toHaveBeenLastCalledWith(
      '/usr/bin/open',
      ['-R', docPath],
      expect.any(Object),
      undefined,
    )

    state.exec.mockResolvedValueOnce({ stdout: '', stderr: '' })
    expect(await fileAction(results[0]!.id, 'open')).toBe('Opened design-spec.md')
    expect(state.exec).toHaveBeenLastCalledWith(
      '/usr/bin/open',
      [docPath],
      expect.any(Object),
      undefined,
    )
  })

  it('Linux: falls through native indexers with -- guard, encodes GVariant URIs safely, and falls back to xdg-open/gio', async () => {
    const root = await makeTempDir()
    const quotedFile = join(root, "O'Brien's -flag report.txt")
    await writeFile(quotedFile, 'report contents')
    configureLauncherFilesPrivacy({ allowedRoots: [root] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('DISPLAY', ':0')
    vi.stubEnv('WAYLAND_DISPLAY', '')

    // localsearch missing -> tracker3 returns file:// URI with ANSI formatting.
    state.exec.mockRejectedValueOnce(enoent('localsearch')).mockResolvedValueOnce({
      stdout: `Results:\n  \u001b[1m${pathToFileURL(quotedFile).href}\u001b[0m\n`,
      stderr: '',
    })

    const results = await searchFiles('-flag')
    expect(results).toHaveLength(1)
    expect(results[0]!.path).toBe(quotedFile)
    expect(state.exec).toHaveBeenNthCalledWith(
      2,
      'tracker3',
      ['search', '--files', '--limit', '120', '--', '-flag'],
      expect.any(Object),
      undefined,
    )

    // Reveal encodes single quotes in the GVariant file URI so GVariant syntax cannot be broken.
    state.exec.mockResolvedValueOnce({ stdout: '()', stderr: '' })
    expect(await fileAction(results[0]!.id, 'reveal')).toBe("Revealed O'Brien's -flag report.txt")
    const gdbusCall = state.exec.mock.calls.at(-1)!
    expect(gdbusCall[0]).toBe('gdbus')
    expect(gdbusCall[1]).toContain('org.freedesktop.FileManager1.ShowItems')
    const uriArg = gdbusCall[1][gdbusCall[1].length - 2]!
    expect(uriArg).toContain('%27')
    expect(uriArg.startsWith("['file://")).toBe(true)
    expect(uriArg.endsWith("']")).toBe(true)

    // When gdbus fails, reveal falls back to opening the containing directory via xdg-open.
    state.exec
      .mockRejectedValueOnce(enoent('gdbus'))
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
    expect(await fileAction(results[0]!.id, 'reveal')).toBe("Revealed O'Brien's -flag report.txt")
    expect(state.exec).toHaveBeenLastCalledWith(
      'xdg-open',
      [dirname(quotedFile)],
      expect.any(Object),
      undefined,
    )

    // Safe open tries xdg-open, then falls back to gio open on ENOENT.
    state.exec
      .mockRejectedValueOnce(enoent('xdg-open'))
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
    expect(await fileAction(results[0]!.id, 'open')).toBe("Opened O'Brien's -flag report.txt")
    expect(state.exec).toHaveBeenLastCalledWith(
      'gio',
      ['open', quotedFile],
      expect.any(Object),
      undefined,
    )

    // Headless Linux rejects reveal/open without spawning.
    vi.stubEnv('DISPLAY', '')
    vi.stubEnv('WAYLAND_DISPLAY', '')
    state.exec.mockClear()
    await expectFilesError(fileAction(results[0]!.id, 'reveal'), 'unsupported')
    await expectFilesError(fileAction(results[0]!.id, 'open'), 'unsupported')
    expect(state.exec).not.toHaveBeenCalled()
  })

  it('Windows: passes search query and file paths via stdin JSON without shell interpolation and blocks .ps1/.exe open', async () => {
    const root = await makeTempDir()
    const reportPath = join(root, '$(calc)-budget.csv')
    const psScriptPath = join(root, 'installer.ps1')
    await writeFile(reportPath, 'a,b\n1,2\n')
    await writeFile(psScriptPath, 'Write-Output "test"')
    configureLauncherFilesPrivacy({ allowedRoots: [root] })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.stubEnv('SystemRoot', 'C:\\Windows')

    state.exec.mockResolvedValueOnce({
      stdout: JSON.stringify([reportPath, psScriptPath]),
      stderr: '',
    })

    const results = await searchFiles('$(calc)')
    expect(results).toHaveLength(1)
    expect(results[0]!.path).toBe(reportPath)

    const searchCall = state.exec.mock.calls[0]!
    expect(searchCall[0]).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(searchCall[1].slice(0, 4)).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
    ])
    // Malicious query text must NEVER be interpolated into the PowerShell script argument.
    expect(searchCall[1][4]).not.toContain('$(calc)')
    expect(JSON.parse(searchCall[3]!)).toEqual({
      token: '$(calc)',
      roots: [root],
      limit: 120,
    })

    // Reveal passes path via stdin JSON with -STA.
    state.exec.mockResolvedValueOnce({ stdout: '', stderr: '' })
    expect(await fileAction(results[0]!.id, 'reveal')).toBe('Revealed $(calc)-budget.csv')
    const revealCall = state.exec.mock.calls.at(-1)!
    expect(revealCall[1]).toContain('-STA')
    expect(revealCall[1][revealCall[1].length - 1]).not.toContain(reportPath)
    expect(JSON.parse(revealCall[3]!)).toEqual({ path: reportPath })

    // Open passes safe CSV path via stdin JSON.
    state.exec.mockResolvedValueOnce({ stdout: '', stderr: '' })
    expect(await fileAction(results[0]!.id, 'open')).toBe('Opened $(calc)-budget.csv')
    const openCall = state.exec.mock.calls.at(-1)!
    expect(JSON.parse(openCall[3]!)).toEqual({ path: reportPath })

    // Opening .ps1 is blocked before PowerShell is ever invoked.
    state.exec.mockResolvedValueOnce({ stdout: JSON.stringify([psScriptPath]), stderr: '' })
    const [psFound] = await searchFiles('installer.ps1')
    state.exec.mockClear()
    await expectFilesError(fileAction(psFound!.id, 'open'), 'blocked')
    expect(state.exec).not.toHaveBeenCalled()
  })
})

describe('Reversible system utilities across Linux, macOS, and Windows', () => {
  it('macOS: runs osascript for volume/mute and /usr/bin/open with fallback for display-settings', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')

    state.exec.mockResolvedValue({ stdout: '', stderr: '' })
    await systemAction('volume-up')
    expect(state.exec).toHaveBeenLastCalledWith(
      '/usr/bin/osascript',
      ['-e', expect.stringContaining('currentVol + 5')],
      expect.any(Object),
      undefined,
    )

    await systemAction('volume-down')
    expect(state.exec).toHaveBeenLastCalledWith(
      '/usr/bin/osascript',
      ['-e', expect.stringContaining('currentVol - 5')],
      expect.any(Object),
      undefined,
    )

    await systemAction('mute')
    expect(state.exec).toHaveBeenLastCalledWith(
      '/usr/bin/osascript',
      ['-e', expect.stringContaining('not isMuted')],
      expect.any(Object),
      undefined,
    )

    // Fallback from Ventura+ extension URI to legacy Displays preference pane URI.
    state.exec
      .mockRejectedValueOnce(new Error('not found'))
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
    await systemAction('display-settings')
    expect(state.exec).toHaveBeenNthCalledWith(
      4,
      '/usr/bin/open',
      ['x-apple.systempreferences:com.apple.Displays-Settings.extension'],
      expect.any(Object),
      undefined,
    )
    expect(state.exec).toHaveBeenNthCalledWith(
      5,
      '/usr/bin/open',
      ['x-apple.systempreferences:com.apple.preference.displays'],
      expect.any(Object),
      undefined,
    )
  })

  it('Windows: invokes PowerShell with stdin JSON for volume/mute and ms-settings:display for display-settings', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.stubEnv('SystemRoot', 'C:\\Windows')

    state.exec.mockResolvedValue({ stdout: '', stderr: '' })
    await systemAction('volume-up')
    expect(JSON.parse(state.exec.mock.calls.at(-1)![3]!)).toEqual({ action: 'volume-up' })

    await systemAction('volume-down')
    expect(JSON.parse(state.exec.mock.calls.at(-1)![3]!)).toEqual({ action: 'volume-down' })

    await systemAction('mute')
    expect(JSON.parse(state.exec.mock.calls.at(-1)![3]!)).toEqual({ action: 'mute' })

    await systemAction('display-settings')
    const displayCall = state.exec.mock.calls.at(-1)!
    expect(displayCall[0]).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(displayCall[1][4]).toContain("Start-Process -FilePath 'ms-settings:display'")
  })

  it('Linux: falls back wpctl -> pactl -> amixer and launches desktop display settings detached', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('DISPLAY', ':0')
    vi.stubEnv('XDG_CURRENT_DESKTOP', 'KDE')

    // wpctl missing -> pactl succeeds with clamped/symmetric step.
    state.exec
      .mockRejectedValueOnce(enoent('wpctl'))
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
    await systemAction('volume-up')
    expect(state.exec).toHaveBeenNthCalledWith(
      1,
      'wpctl',
      ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', '5%+'],
      expect.any(Object),
      undefined,
    )
    expect(state.exec).toHaveBeenNthCalledWith(
      2,
      'pactl',
      ['set-sink-volume', '@DEFAULT_SINK@', '+5%'],
      expect.any(Object),
      undefined,
    )

    // wpctl and pactl missing -> amixer toggle succeeds.
    state.exec
      .mockRejectedValueOnce(enoent('wpctl'))
      .mockRejectedValueOnce(enoent('pactl'))
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
    await systemAction('mute')
    expect(state.exec).toHaveBeenLastCalledWith(
      'amixer',
      ['set', 'Master', 'toggle'],
      expect.any(Object),
      undefined,
    )

    // All three missing -> unsupported.
    state.exec.mockImplementation(async (cmd) => {
      throw enoent(cmd)
    })
    await expectFilesError(systemAction('volume-down'), 'unsupported')

    // Display settings on KDE tries systemsettings -> falls back to systemsettings5 detached.
    state.spawn
      .mockImplementationOnce((cmd) => ({ error: enoent(cmd) }))
      .mockImplementationOnce(() => undefined)
    await systemAction('display-settings')
    expect(state.spawn).toHaveBeenNthCalledWith(
      1,
      'systemsettings',
      ['kcm_kscreen'],
      expect.objectContaining({ detached: true, shell: false, stdio: 'ignore' }),
    )
    expect(state.spawn).toHaveBeenNthCalledWith(
      2,
      'systemsettings5',
      ['kcm_kscreen'],
      expect.objectContaining({ detached: true, shell: false, stdio: 'ignore' }),
    )
    expect(state.unref).toHaveBeenCalledTimes(1)

    // Headless Linux rejects display-settings without spawning.
    vi.stubEnv('DISPLAY', '')
    vi.stubEnv('WAYLAND_DISPLAY', '')
    state.spawn.mockClear()
    await expectFilesError(systemAction('display-settings'), 'unsupported')
    expect(state.spawn).not.toHaveBeenCalled()
  })
})

describe('Platform availability reporting', () => {
  it('reports Linux backends from PATH, session state, and privacy toggles accurately', async () => {
    const fakeBin = await makeTempDir('dovo-fake-bin-')
    for (const tool of ['tracker3', 'wpctl', 'xdg-open', 'gnome-control-center']) {
      const binPath = join(fakeBin, tool)
      await writeFile(binPath, '#!/bin/sh\n')
      await chmod(binPath, 0o755)
    }

    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    vi.stubEnv('PATH', fakeBin)
    vi.stubEnv('DISPLAY', ':1')
    vi.stubEnv('WAYLAND_DISPLAY', '')
    vi.stubEnv('XDG_CURRENT_DESKTOP', 'GNOME')

    const avail = await getLauncherFilesAvailability()
    expect(avail.supported).toBe(true)
    expect(avail.fileSearch).toEqual({ available: true, backend: 'tracker3' })
    expect(avail.filePreview).toEqual({ available: true, backend: 'builtin' })
    expect(avail.fileReveal).toEqual({ available: true, backend: 'xdg-open' })
    expect(avail.fileOpen).toEqual({ available: true, backend: 'xdg-open' })
    expect(avail.systemActions['volume-up']).toEqual({ available: true, backend: 'wpctl' })
    expect(avail.systemActions['display-settings']).toEqual({
      available: true,
      backend: 'gnome-control-center',
    })

    // Headless session disables GUI capabilities while keeping search, preview, and audio available.
    vi.stubEnv('DISPLAY', '')
    const headless = await getLauncherFilesAvailability()
    expect(headless.fileSearch.available).toBe(true)
    expect(headless.filePreview.available).toBe(true)
    expect(headless.fileReveal.available).toBe(false)
    expect(headless.fileOpen.available).toBe(false)
    expect(headless.systemActions['volume-up'].available).toBe(true)
    expect(headless.systemActions['display-settings'].available).toBe(false)

    // Privacy controls reflect immediately in availability output.
    configureLauncherFilesPrivacy({ enabled: false, allowSystemActions: false })
    const restricted = await getLauncherFilesAvailability()
    expect(restricted.fileSearch.available).toBe(false)
    expect(restricted.filePreview.available).toBe(false)
    expect(restricted.systemActions.mute.available).toBe(false)
  })
})

const write = vi.hoisted(() => vi.fn<(items: unknown[]) => Promise<void>>(async () => {}))
vi.mock('electron', () => ({
  clipboard: { write },
  ClipboardItem: class {
    constructor(readonly formats: Record<string, string>) {}
  },
}))

it('publishes the Finder plist and both Linux clipboard types atomically', async () => {
  const path = '/home/dovo/A & B #1.png'
  expect(Object.values(fileClipboardFormats(path, 'darwin'))[0]).toContain(
    '<string>/home/dovo/A &amp; B #1.png</string>',
  )
  const uri = pathToFileURL(path).href
  expect(Object.values(fileClipboardFormats(path, 'linux'))).toEqual([uri + '\r\n', 'copy\n' + uri])
  const dir = await makeTempDir()
  configureLauncherFilesPrivacy({ allowedRoots: [dir] })
  const report = join(dir, 'report.pdf')
  await writeFile(report, 'report')
  state.exec.mockResolvedValue({ stdout: '', stderr: '' })
  expect(await copyLocalFile(report)).toBe('Copied report.pdf')
  const actual =
    process.platform === 'win32' ? state.exec.mock.calls.at(-1)?.[3] : write.mock.calls.at(-1)?.[0]
  const expected =
    process.platform === 'win32'
      ? Buffer.from(report).toString('base64')
      : [
          {
            formats: fileClipboardFormats(
              report,
              process.platform === 'darwin' ? 'darwin' : 'linux',
            ),
          },
        ]
  expect(actual).toEqual(expected)
})

it('copies a Windows file as FileDrop and FileNameW without putting the path in the command', () => {
  const path = 'C:\\Reports\\$(test) Å.csv'
  const { script, stdin } = windowsFileDrop(path)
  expect(script).toContain('[Windows.Forms.DataFormats]::FileDrop')
  expect(script).toContain("'FileNameW'")
  expect(script).not.toContain(path)
  expect(Buffer.from(stdin, 'base64').toString('utf8')).toBe(path)
})

it('rejects remote, relative, private, missing, directory and symlink copies', async () => {
  write.mockClear()
  const dir = await makeTempDir()
  configureLauncherFilesPrivacy({ allowedRoots: [dir] })
  const report = join(dir, 'report.pdf')
  await writeFile(report, 'report')
  for (const path of [
    'report.pdf',
    'file:///tmp/report.pdf',
    '//remote/share/report.pdf',
    dir,
    dir + '/../report.pdf',
    report + '\0',
    join(dir, 'missing'),
  ])
    await expect(copyLocalFile(path)).rejects.toBeInstanceOf(LauncherFilesError)
  if (process.platform !== 'win32') {
    const link = join(dir, 'alias.pdf')
    await symlink(report, link)
    await expectFilesError(copyLocalFile(link), 'blocked')
  }
  configureLauncherFilesPrivacy({ allowReveal: false })
  await expectFilesError(copyLocalFile(report), 'private')
  expect(write).not.toHaveBeenCalled()
})

it('blocks Windows network shares, device paths and alternate data streams before a native call', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  for (const path of [
    '\\\\server\\file.pdf',
    '\\\\?\\C:\\file.pdf',
    'C:\\file.pdf:stream',
    'C:file.pdf',
  ])
    await expectFilesError(copyLocalFile(path), 'blocked')
  expect(state.exec).not.toHaveBeenCalled()
})
