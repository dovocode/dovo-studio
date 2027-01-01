import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'esbuild'
import { describe, expect, it } from 'vite-plus/test'
import { containerSandboxLabel, decode, containerSandboxSchema } from '@dovo/protocol'
import { Sandboxes } from './sandbox/sandboxes.js'
import { TerminalOutputRingBuffer, EphemeralFrameChannel } from './terminal/ring-buffer.js'
import { compileMdxArtifact } from './artifacts/artifact-mdx.js'

function fakeSandboxRunner() {
  const calls: Array<{ command: string; args: string[] }> = []
  const runner = async (command: string, args: readonly string[]) => {
    calls.push({ command, args: [...args] })
    if (args[0] === 'info') return { code: 0, stdout: 'ok\n', stderr: '' }
    if (args[0] === 'image' && args[1] === 'inspect') return { code: 0, stdout: 'ok\n', stderr: '' }
    if (args[0] === 'container' && args[1] === 'inspect') return { code: 1, stdout: '', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  return { calls, runner }
}

describe('Infrastructure Tracks: Enforced Sandbox Envelope, Subscriber-Isolated Streams, and Extracted Artifact UI', () => {
  it('fails closed on filtered sandbox without an egress forwarder, enforces socket-based filtered mode, and isolates /mise per project/vault', async () => {
    const parsed = decode(containerSandboxSchema, { mode: 'mise', network: 'filtered' })
    expect(parsed.network).toBe('filtered')
    expect(containerSandboxLabel(parsed)).toBe('Mise sandbox, filtered network')

    const root = mkdtempSync(join(tmpdir(), 'dovo-track1-'))
    const repoA = mkdtempSync(join(tmpdir(), 'dovo-proj-a-'))
    const repoB = mkdtempSync(join(tmpdir(), 'dovo-proj-b-'))
    let sandboxes: Sandboxes | undefined
    try {
      const { calls, runner } = fakeSandboxRunner()
      sandboxes = new Sandboxes({
        runtimeId: 'rt-1',
        root,
        home: root,
        platform: 'linux',
        ids: { uid: 1000, gid: 1000 },
        runner,
        detect: async () => ({ cli: { kind: 'docker', command: 'docker', rootless: false } }),
        resolveGitLayout: async () => undefined,
        taskTools: () => undefined,
        keepThread: () => true,
        loadImage: async () => ({ hash: 'h1', directory: root }) as never,
        agentToolsBundle: async () => Buffer.from('// tools'),
      })

      // 1. Filtered network WITHOUT an egress forwarder MUST fail closed (never downgrade to full!).
      await expect(
        sandboxes.ensure({
          taskId: 'task-fail-closed',
          sandbox: { mode: 'mise', network: 'filtered' },
          cwd: repoA,
        }),
      ).rejects.toThrow(/refusing to downgrade to full network/i)

      // 2. Filtered network WITH a Unix egress socket uses `--network none`, mounts the socket,
      // mounts global `dovo-sandbox-mise:/mise:ro` READ-ONLY, and isolates per-project `/mise-local`!
      await sandboxes.ensure({
        taskId: 'task-proj-a',
        sandbox: { mode: 'mise', network: 'filtered' },
        cwd: repoA,
        repositoryId: 'repo-a',
        egressProxy: { socketPath: '/tmp/dovo-egress-a.sock' },
      })
      await sandboxes.ensure({
        taskId: 'task-proj-b',
        sandbox: { mode: 'mise', network: 'filtered' },
        cwd: repoB,
        repositoryId: 'repo-b',
        egressProxy: { socketPath: '/tmp/dovo-egress-b.sock' },
      })

      const creates = calls.filter((c) => c.args[0] === 'create').map((c) => c.args)
      expect(creates).toHaveLength(2)

      const createA = creates[0]!
      const createB = creates[1]!
      expect(createA).toEqual(expect.arrayContaining(['--network', 'none']))
      expect(createA).toContain('/tmp/dovo-egress-a.sock:/run/dovo-egress.sock')
      expect(createA).toContain('DOVO_EGRESS_SOCKET=/run/dovo-egress.sock')
      expect(createA).toContain('dovo-sandbox-mise:/mise:ro')
      expect(createA).not.toContain('dovo-sandbox-mise:/mise')

      const localVolA = createA.find((arg) => arg.endsWith(':/mise-local'))
      const localVolB = createB.find((arg) => arg.endsWith(':/mise-local'))
      expect(localVolA).toBeDefined()
      expect(localVolB).toBeDefined()
      expect(localVolA).not.toBe(localVolB)
    } finally {
      await sandboxes?.dispose()
      rmSync(root, { recursive: true, force: true })
      rmSync(repoA, { recursive: true, force: true })
      rmSync(repoB, { recursive: true, force: true })
    }
  })

  it('isolates fast and slow terminal subscribers with monotonic byte cursors and ephemeral frame channels', () => {
    const ring = new TerminalOutputRingBuffer(1024)
    const fast = { cursor: 0, received: '' }
    const slow = { cursor: 0 }

    // Write 600 bytes: both fast and slow are inside the retained window.
    ring.append('A'.repeat(600))
    const fastSlice1 = ring.readFrom(fast.cursor)
    expect(fastSlice1.mode).toBe('delta')
    expect(fastSlice1.data).toHaveLength(600)
    fast.cursor = fastSlice1.nextCursor
    fast.received += fastSlice1.data

    // Write another 800 bytes (total 1400 > 1024): baseOffset advances to 376.
    ring.append('B'.repeat(800))

    // Fast subscriber STILL gets exact incremental delta with zero data loss!
    const fastSlice2 = ring.readFrom(fast.cursor)
    expect(fastSlice2.mode).toBe('delta')
    expect(fastSlice2.data).toBe('B'.repeat(800))
    expect(fastSlice2.droppedBytes).toBe(0)
    fast.cursor = fastSlice2.nextCursor

    // Slow subscriber (still at cursor 0 < baseOffset 376) rebases cleanly instead of stalling the PTY!
    const slowSlice = ring.readFrom(slow.cursor)
    expect(slowSlice.mode).toBe('rebase')
    expect(slowSlice.droppedBytes).toBe(376)
    expect(slowSlice.data.length).toBe(1024)
    expect(slowSlice.data.endsWith('B'.repeat(800))).toBe(true)
    expect(slowSlice.nextCursor).toBe(1400)

    // Ephemeral frame channel drops oldest frames rather than stalling producers.
    const frames = new EphemeralFrameChannel<number>(2)
    frames.push(1)
    frames.push(2)
    frames.push(3)
    frames.push(4)
    expect(frames.dropped).toBe(2)
    expect(frames.drainLatest()).toBe(4)
    expect(frames.dropped).toBe(3)
  })

  it('loads extracted standalone dovo-ui-module.js as valid JS and builds MDX artifacts cleanly', async () => {
    const modulePath = fileURLToPath(
      new URL('./artifacts/dovo-ui/dovo-ui-module.js', import.meta.url),
    )
    expect(existsSync(modulePath)).toBe(true)
    const source = readFileSync(modulePath, 'utf8')
    // Verify extracted module parses as valid standalone JS via esbuild!
    const parsed = await transform(source, { loader: 'js', format: 'esm' })
    expect(parsed.code.length).toBeGreaterThan(10_000)

    // Verify full MDX artifact build succeeds with the extracted module!
    const mdx = `import { Callout, Metric, Grid } from 'dovo/ui'\n\n# Verification\n\n<Callout title="Extracted">Loaded from standalone module.</Callout>\n\n<Grid cols={2}><Metric label="Status" value="OK" /></Grid>\n`
    const html = await compileMdxArtifact({
      files: [{ path: 'report.mdx', content: mdx, encoding: 'utf8' }],
      entrypoint: 'report.mdx',
    })
    expect(html).toContain('<div id="root"></div>')
    expect(html).toContain('Loaded from standalone module.')
  })
})
