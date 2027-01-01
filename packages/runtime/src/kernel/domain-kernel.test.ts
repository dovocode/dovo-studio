import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../storage/database.js'
import { RuntimeCommit } from '../storage/runtime-commit.js'
import { CheckoutCoordinator } from './checkout-coordinator.js'
import { SourceInbox } from './source-inbox.js'
import { SurfaceControl } from './surface-control.js'
import { PeerDirectory } from './peer-directory.js'
import { ObservationGuard } from '../previews/observation-guard.js'

describe('Domain Kernel: CheckoutCoordinator, SourceInbox, SurfaceControl, and PeerDirectory', () => {
  it('enforces CheckoutCoordinator resource queues, verified checkpoint manifests, background writer locks, and post-turn change separation', async () => {
    const db = openDatabase(':memory:')
    const commit = new RuntimeCommit(db)
    const coord = new CheckoutCoordinator(db, commit)

    // 1. Canonical resource lock serializes overlapping index mutations in strict FIFO order.
    const order: string[] = []
    let releaseA!: () => void
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve
    })
    const lockA = coord.withResourceLock('index', '/repo/.git', async () => {
      order.push('a-start')
      await gateA
      order.push('a-end')
    })
    const lockB = coord.withResourceLock('index', '/repo/.git', async () => {
      order.push('b-start')
      order.push('b-end')
    })
    await Promise.resolve()
    expect(order).toEqual(['a-start'])
    releaseA()
    await Promise.all([lockA, lockB])
    expect(order).toEqual(['a-start', 'a-end', 'b-start', 'b-end'])

    // 2. Background native writer blocks conflicting branch_switch, project_transfer, and worktree_recycle.
    const writer = coord.registerWriter({
      checkoutDir: '/repo/wt-1',
      taskId: 'task-1',
      kind: 'background_native',
      label: 'Claude background fixer',
    })
    expect(() => coord.assertCheckoutIdleForMutation('/repo/wt-1', 'branch_switch')).toThrow(
      /\[RESOURCE_BUSY\]/,
    )
    expect(() => coord.assertCheckoutIdleForMutation('/repo/wt-1', 'project_transfer')).toThrow(
      /\[RESOURCE_BUSY\]/,
    )
    expect(() => coord.assertCheckoutIdleForMutation('/repo/wt-1', 'worktree_recycle')).toThrow(
      /\[RESOURCE_BUSY\]/,
    )

    // 3. Background edits after foreground turn end are recorded separately ("Changed after this turn").
    const recorded = coord.recordPostTurnChanges({
      taskId: 'task-1',
      checkoutDir: '/repo/wt-1',
      writerId: writer.writerId,
      writerLabel: 'Claude background fixer',
      afterTurnId: 'turn-7',
      files: ['src/app.ts', 'src/utils.ts'],
    })
    expect(recorded).toHaveLength(2)
    expect(coord.listPostTurnChanges('task-1').map((f) => f.path)).toEqual([
      'src/app.ts',
      'src/utils.ts',
    ])

    // Releasing writer unlocks destructive operations.
    expect(coord.releaseWriter(writer.writerId)).toBe(true)
    expect(() => coord.assertCheckoutIdleForMutation('/repo/wt-1', 'branch_switch')).not.toThrow()

    // 4. Pre+post-verified multi-repo checkpoint manifests reject drifted captures.
    expect(() =>
      coord.captureCheckpointManifest({
        taskId: 'task-1',
        turnId: 'turn-7',
        repos: [
          {
            repoId: 'r1',
            root: '/repo/wt-1',
            preSignature: 'sig-before',
            postSignature: 'sig-drifted',
            treeSha: 'tree1',
            headSha: 'head1',
            changedPaths: ['src/app.ts'],
          },
        ],
      }),
    ).toThrow(/\[STALE_REVISION\]/)

    const verified = coord.captureCheckpointManifest({
      taskId: 'task-1',
      turnId: 'turn-7',
      label: 'post_turn',
      repos: [
        {
          repoId: 'r1',
          root: '/repo/wt-1',
          preSignature: 'sig-stable',
          postSignature: 'sig-stable',
          treeSha: 'tree2',
          headSha: 'head1',
          changedPaths: ['src/app.ts', 'src/utils.ts'],
        },
      ],
    })
    expect(verified.verified).toBe(true)
    expect(verified.label).toBe('post_turn')

    // 5. Pinned layout lease protects checkout while active.
    const lease = coord.acquireLayoutLease('/repo/wt-1', 'run-1', 10_000, 1_000)
    expect(coord.isLayoutPinned('/repo/wt-1', 5_000)).toBe(true)
    expect(coord.isLayoutPinned('/repo/wt-1', 12_000)).toBe(false)
    coord.releaseLayoutLease(lease.leaseId)
    db.close()
  })

  it('provides durable SourceInbox deduplication, atomic cursors, gap rows, backpressure, and deterministic dead-letter replay', () => {
    const db = openDatabase(':memory:')
    const commit = new RuntimeCommit(db)
    const inbox = new SourceInbox(db, commit, 2)

    const first = inbox.ingest({
      source: 'webhook',
      sourceKey: 'hook:bot-1',
      externalDeliveryId: 'deliv-1',
      trustLevel: 'verified_signature',
      verified: true,
      payload: { event: 'push', ref: 'refs/heads/main' },
      nextCursor: 'cursor-1',
    })
    expect(first.deduplicated).toBe(false)
    expect(first.record.envelope.verified).toBe(true)
    expect(inbox.cursor('hook:bot-1')).toBe('cursor-1')

    // Duplicate external delivery ID deduplicates cleanly.
    const dup = inbox.ingest({
      source: 'webhook',
      sourceKey: 'hook:bot-1',
      externalDeliveryId: 'deliv-1',
      trustLevel: 'verified_signature',
      verified: true,
      payload: { event: 'push' },
    })
    expect(dup.deduplicated).toBe(true)
    expect(dup.record.id).toBe(first.record.id)

    // Second pending delivery succeeds; third triggers 429 backpressure!
    inbox.ingest({
      source: 'webhook',
      sourceKey: 'hook:bot-1',
      externalDeliveryId: 'deliv-2',
      trustLevel: 'untrusted',
      verified: false,
      payload: { event: 'ping' },
    })
    expect(() =>
      inbox.ingest({
        source: 'webhook',
        sourceKey: 'hook:bot-1',
        externalDeliveryId: 'deliv-3',
        trustLevel: 'untrusted',
        verified: false,
        payload: { event: 'burst' },
      }),
    ).toThrow(/backpressure limit/i)

    // Move first to dead_letter, replay deterministically once; identical replayKey is idempotent!
    inbox.transition(first.record.id, 'dead_letter', 'worker crashed')
    const r1 = inbox.replayDeadLetter(first.record.id, 'replay-key-1')
    expect(r1.replayed).toBe(true)
    expect(r1.record.state).toBe('prepared')
    expect(r1.record.replayCount).toBe(1)

    const r2 = inbox.replayDeadLetter(first.record.id, 'replay-key-1')
    expect(r2.replayed).toBe(false)
    expect(r2.record.replayCount).toBe(1)

    // Record cursor gap explicitly.
    const gap = inbox.recordGap('hook:bot-1', 'cursor-1', 'cursor-5', 'provider rate-limited')
    expect(inbox.listGaps('hook:bot-1')).toHaveLength(1)
    expect(gap.fromCursor).toBe('cursor-1')
    db.close()
  })

  it('enforces SurfaceControl takeover abort, disconnect persistence until explicit Hand back, and fresh observation after hand-back', () => {
    const db = openDatabase(':memory:')
    const commit = new RuntimeCommit(db)
    const obsGuard = new ObservationGuard()
    const surface = new SurfaceControl(db, commit, obsGuard)

    const surfaceKey = 'browser:tab-1'
    const queuedClick = new AbortController()
    surface.registerAgentInput(surfaceKey, queuedClick)

    // 1. Human takeover immediately aborts queued agent click and blocks agent input.
    const { lease, abortedAgentActions } = surface.takeoverByPerson({
      surfaceKey,
      surfaceKind: 'browser',
      deviceId: 'phone-1',
      deviceName: 'Dominic iPhone',
      taskId: 'task-1',
      explicitHandback: true,
    })
    expect(abortedAgentActions).toBe(1)
    expect(queuedClick.signal.aborted).toBe(true)
    expect(lease.controller).toBe('person')
    expect(() => surface.assertAgentInputAllowed(surfaceKey)).toThrow(/Human takeover is active/i)

    // 2. Controlling device disconnects: takeover STAYS PAUSED until explicit Hand back!
    const disc = surface.recordDeviceDisconnect('phone-1')
    expect(disc.keptPaused).toEqual([surfaceKey])
    expect(surface.get(surfaceKey)?.holderConnected).toBe(false)
    expect(() => surface.assertAgentInputAllowed(surfaceKey)).toThrow(/Human takeover is active/i)

    // Legacy client without explicitHandback releases cleanly on disconnect.
    surface.takeoverByPerson({
      surfaceKey: 'desktop:legacy-1',
      surfaceKind: 'desktop',
      deviceId: 'old-client',
      explicitHandback: false,
    })
    const legacyDisc = surface.recordDeviceDisconnect('old-client')
    expect(legacyDisc.releasedLegacy).toEqual(['desktop:legacy-1'])
    expect(surface.get('desktop:legacy-1')?.controller).toBe('agent')

    // 3. Another authorized paired device calls explicit Hand back -> requires fresh observation before agent input!
    const handedBack = surface.handbackToAgent({ surfaceKey, deviceId: 'mac-2' })
    expect(handedBack.controller).toBe('agent')
    expect(handedBack.requiresFreshObservation).toBe(true)
    expect(() =>
      surface.assertAgentInputAllowed(surfaceKey, { expectedGeneration: handedBack.generation }),
    ).toThrow(/Fresh observation required/i)

    // 4. Fresh observation unlocks agent input and validates ObservationGuard URL/viewport match.
    const snap = {
      runId: 'run-1',
      documentUrl: 'https://app.local/checkout',
      viewportWidth: 1280,
      viewportHeight: 800,
    }
    const { generation, observationId } = surface.recordFreshObservation(
      surfaceKey,
      'browser',
      snap,
    )
    expect(() =>
      surface.assertAgentInputAllowed(surfaceKey, {
        expectedGeneration: generation,
        observationId,
        currentSnapshot: snap,
      }),
    ).not.toThrow()

    // Stale URL after observation is rejected!
    expect(() =>
      surface.assertAgentInputAllowed(surfaceKey, {
        expectedGeneration: generation,
        observationId,
        currentSnapshot: { ...snap, documentUrl: 'https://app.local/different-page' },
      }),
    ).toThrow(/stale \(url_changed\)/i)
    db.close()
  })

  it('preserves plain HTTP routes over LAN/Tailscale/NetBird in PeerDirectory, binds peer receipts, and resumes byte-range transfers', () => {
    const db = openDatabase(':memory:')
    const commit = new RuntimeCommit(db)
    const peers = new PeerDirectory(db, commit)

    // Plain HTTP over LAN, Tailscale, and NetBird MUST NEVER be silently upgraded to HTTPS!
    const lan = peers.upsertRoute({
      runtimeId: 'rt-lan',
      profileId: 'prof-lan',
      name: 'Mac Studio LAN',
      address: 'http://192.168.1.40:4444/',
    })
    const ts = peers.upsertRoute({
      runtimeId: 'rt-ts',
      name: 'Linux Box Tailscale',
      address: 'http://100.88.12.3:4444',
    })
    const nb = peers.upsertRoute({
      runtimeId: 'rt-nb',
      name: 'Workstation NetBird',
      address: 'http://box.netbird.selfhosted:4444',
    })
    expect(lan.address).toBe('http://192.168.1.40:4444')
    expect(lan.transport).toBe('lan_http')
    expect(ts.address).toBe('http://100.88.12.3:4444')
    expect(ts.transport).toBe('tailscale_http')
    expect(nb.address).toBe('http://box.netbird.selfhosted:4444')
    expect(nb.transport).toBe('netbird_http')

    // Spoofing an existing profileId with a different runtimeId MUST fail with 409.
    expect(() =>
      peers.upsertRoute({
        runtimeId: 'rt-imposter',
        profileId: 'prof-lan',
        name: 'Imposter',
        address: 'http://192.168.1.99:4444',
      }),
    ).toThrow(/refusing rebind/i)

    // Owner-bound peer operation receipts reject digest conflicts.
    const rec = peers.recordPeerOperationReceipt({
      peerRuntimeId: 'rt-ts',
      operationId: 'op-100',
      actionKey: 'git_context.push',
      digest: 'sha256:aaa',
      state: 'dispatched',
    })
    expect(rec.state).toBe('dispatched')
    expect(() =>
      peers.recordPeerOperationReceipt({
        peerRuntimeId: 'rt-ts',
        operationId: 'op-100',
        actionKey: 'git_context.push',
        digest: 'sha256:bbb',
        state: 'succeeded',
      }),
    ).toThrow(/different digest/i)

    // Resumable manifest-bound byte-range project transfers resume cleanly from nextMissingRange!
    peers.initTransferManifest({
      manifestId: 'man-1',
      transferId: 'xfer-1',
      peerRuntimeId: 'rt-ts',
      totalBytes: 250,
      chunkSize: 100,
      fileManifestSha256: 'sha256:manifest',
    })
    expect(peers.nextMissingRange('man-1')).toEqual({ start: 0, end: 100 })
    const c1 = peers.commitTransferRange({
      manifestId: 'man-1',
      rangeStart: 0,
      rangeEnd: 100,
      chunkSha256: 'sha256:c1',
    })
    expect(c1.complete).toBe(false)
    expect(peers.nextMissingRange('man-1')).toEqual({ start: 100, end: 200 })

    // Re-committing same range with conflicting hash fails with 409.
    expect(() =>
      peers.commitTransferRange({
        manifestId: 'man-1',
        rangeStart: 0,
        rangeEnd: 100,
        chunkSha256: 'sha256:corrupt',
      }),
    ).toThrow(/different SHA-256/i)

    peers.commitTransferRange({
      manifestId: 'man-1',
      rangeStart: 100,
      rangeEnd: 200,
      chunkSha256: 'sha256:c2',
    })
    const c3 = peers.commitTransferRange({
      manifestId: 'man-1',
      rangeStart: 200,
      rangeEnd: 250,
      chunkSha256: 'sha256:c3',
    })
    expect(c3.complete).toBe(true)
    expect(peers.nextMissingRange('man-1')).toBeNull()
    db.close()
  })
})
