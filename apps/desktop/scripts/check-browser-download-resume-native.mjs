#!/usr/bin/env node
/**
 * Real Electron coverage of durable download pause, network interruption, and multi-restart
 * HTTP Range resume through the production browser-downloads tracker.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(join(desktop, 'package.json'))
const work = mkdtempSync(join(tmpdir(), 'dovo-download-resume-'))
symlinkSync(join(desktop, 'node_modules'), join(work, 'node_modules'), 'junction')
const downloadsDir = join(work, 'downloads')
mkdirSync(downloadsDir, { recursive: true })

// Deterministic 3 MiB payload with non-repeating bytes so any offset/stitch error changes SHA-256.
const TOTAL_BYTES = 3 * 1024 * 1024
const payload = Buffer.alloc(TOTAL_BYTES)
for (let i = 0; i < TOTAL_BYTES; i++) {
  payload[i] = ((i * 31) ^ (i >>> 8) ^ 0x5a) & 0xff
}
const expectedSha256 = createHash('sha256').update(payload).digest('hex')
const ETAG = '"dovo-native-resume-v1"'
const LAST_MODIFIED = 'Mon, 14 Dec 2026 06:00:00 GMT'

let currentPhase = 1
const requests = []

const server = createServer((req, res) => {
  const urlPath = req.url ?? '/'
  const rangeHeader = req.headers.range
  const ifRangeHeader = req.headers['if-range']
  const entry = {
    phase: currentPhase,
    url: urlPath,
    range: rangeHeader,
    ifRange: ifRangeHeader,
    status: 0,
    bytesSent: 0,
    receivedAt: Date.now(),
  }
  requests.push(entry)

  // Force a real non-auto-recovered network interruption in Phase 1 on /interrupted.
  if (currentPhase === 1 && urlPath === '/interrupted' && rangeHeader) {
    entry.status = -1
    req.socket.destroy()
    return
  }

  let start = 0
  let end = TOTAL_BYTES - 1
  let status = 200
  const headers = {
    'Content-Type': 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    ETag: ETAG,
    'Last-Modified': LAST_MODIFIED,
  }

  if (
    rangeHeader &&
    (!ifRangeHeader || ifRangeHeader === ETAG || ifRangeHeader === LAST_MODIFIED)
  ) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader)
    if (match) {
      start = Number(match[1])
      end = match[2] ? Math.min(Number(match[2]), TOTAL_BYTES - 1) : TOTAL_BYTES - 1
      if (start >= TOTAL_BYTES || start > end) {
        entry.status = 416
        res.writeHead(416, { 'Content-Range': `bytes */${TOTAL_BYTES}` }).end()
        return
      }
      status = 206
      headers['Content-Range'] = `bytes ${start}-${end}/${TOTAL_BYTES}`
    }
  }

  entry.status = status
  headers['Content-Length'] = String(end - start + 1)
  res.writeHead(status, headers)

  let pos = start
  const chunkSize = 64 * 1024
  const intervalMs =
    currentPhase === 3 || (currentPhase === 2 && urlPath === '/interrupted')
      ? 10
      : urlPath === '/interrupted' && currentPhase === 1
        ? 20
        : 60
  const timer = setInterval(() => {
    if (res.destroyed) {
      clearInterval(timer)
      return
    }
    const nextEnd = Math.min(pos + chunkSize, end + 1)
    const slice = payload.subarray(pos, nextEnd)
    res.write(slice)
    entry.bytesSent += slice.length
    pos = nextEnd
    if (
      currentPhase === 1 &&
      urlPath === '/interrupted' &&
      !rangeHeader &&
      entry.bytesSent >= 256 * 1024
    ) {
      clearInterval(timer)
      // Give the kernel a short tick to flush written bytes before resetting the socket.
      setTimeout(() => req.socket.destroy(), 60)
      return
    }
    if (pos > end) {
      clearInterval(timer)
      res.end()
    }
  }, intervalMs)
  res.on('close', () => clearInterval(timer))
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
const origin = `http://127.0.0.1:${port}`

const commonHelpers = String.raw`
import assert from 'node:assert/strict'
import { app, BrowserWindow, session } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  browserDownloads,
  disposeBrowserDownloads,
} from ${JSON.stringify(join(desktop, 'electron/browser-downloads.ts'))}

const work = process.env.SMOKE_DIR!
const downloadsDir = join(work, 'downloads')
const origin = process.env.SMOKE_ORIGIN!
const expectedSha256 = process.env.SMOKE_SHA256!
const totalBytes = Number(process.env.SMOKE_TOTAL_BYTES!)
app.setPath('userData', join(work, 'user-data'))
app.setPath('downloads', downloadsDir)
app.on('window-all-closed', () => {})
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const sha256File = (filePath: string) => createHash('sha256').update(readFileSync(filePath)).digest('hex')
`

writeFileSync(
  join(work, 'phase1.ts'),
  `${commonHelpers}
void (async () => {
  const resultPath = join(work, 'phase1-result.json')
  await app.whenReady()
  const keepalive = new BrowserWindow({ show: false })
  const ses = session.fromPartition('persist:dovo-browser:default')
  const privSes = session.fromPartition('dovo-browser-private:private-00000000-0000-4000-8000-000000000042')
  const tracker = browserDownloads(ses, 'default')
  const privTracker = browserDownloads(privSes, 'private-00000000-0000-4000-8000-000000000042')
  try {
    // 1. Network-interrupted download (socket dropped mid-stream and retries rejected).
    const interruptedId = await tracker.download({
      url: origin + '/interrupted',
      filename: 'interrupted.bin',
    })
    for (let i = 0; i < 200; i++) {
      const rec = tracker.search({ id: interruptedId })[0]
      if (rec?.state === 'interrupted') break
      await wait(40)
    }
    const interruptedRec = tracker.search({ id: interruptedId })[0]
    assert.equal(interruptedRec?.state, 'interrupted', 'Network drop transitions download to interrupted')
    assert.equal(interruptedRec?.canResume, true, 'Interrupted download reports canResume=true')
    assert.ok((interruptedRec?.bytesReceived ?? 0) >= 256 * 1024, 'Interrupted download saved partial bytes')

    // 2. User-paused download (will survive clean shutdown via .crdownload preservation).
    const pausedId = await tracker.download({ url: origin + '/paused', filename: 'paused.bin' })
    for (let i = 0; i < 200; i++) {
      const rec = tracker.search({ id: pausedId })[0]
      if ((rec?.bytesReceived ?? 0) >= 256 * 1024) break
      await wait(30)
    }
    tracker.pause(pausedId)
    await wait(250)
    assert.equal(tracker.search({ id: pausedId })[0]?.paused, true, 'Paused download reflects paused=true')

    // 3. Paused downloads whose partial files will be tampered / collided before Phase 2.
    const tamperedId = await tracker.download({ url: origin + '/tampered', filename: 'tampered.bin' })
    const occupiedId = await tracker.download({ url: origin + '/occupied', filename: 'occupied.bin' })
    for (let i = 0; i < 200; i++) {
      const t = tracker.search({ id: tamperedId })[0]
      const o = tracker.search({ id: occupiedId })[0]
      if ((t?.bytesReceived ?? 0) >= 128 * 1024 && (o?.bytesReceived ?? 0) >= 128 * 1024) break
      await wait(30)
    }
    tracker.pause(tamperedId)
    tracker.pause(occupiedId)
    await wait(250)

    // 4. Private profile download must cancel on dispose and never persist resume metadata.
    const privId = await privTracker.download({ url: origin + '/paused', filename: 'private.bin' })
    for (let i = 0; i < 200; i++) {
      const rec = privTracker.search({ id: privId })[0]
      if ((rec?.bytesReceived ?? 0) >= 64 * 1024) break
      await wait(30)
    }
    privTracker.pause(privId)
    await wait(150)
    disposeBrowserDownloads(privSes)
    assert.equal(
      existsSync(join(work, 'user-data', 'browser-downloads', 'private-00000000-0000-4000-8000-000000000042.json')),
      false,
      'Private profile never persists download history or resume metadata',
    )

    // Match production main.ts shutdown order: will-quit disposes browserDownloads before Chromium teardown.
    app.once('will-quit', () => {
      disposeBrowserDownloads(ses)
    })

    writeFileSync(
      resultPath,
      JSON.stringify({
        ok: true,
        ids: { interruptedId, pausedId, tamperedId, occupiedId },
      }),
    )
    keepalive.destroy()
    app.quit()
  } catch (error) {
    writeFileSync(
      resultPath,
      JSON.stringify({ ok: false, error: error instanceof Error ? error.stack : String(error) }),
    )
    keepalive.destroy()
    app.exit(1)
  }
})().catch((error) => {
  console.error(error)
  app.exit(1)
})
`,
)

writeFileSync(
  join(work, 'phase2.ts'),
  `${commonHelpers}
void (async () => {
  const resultPath = join(work, 'phase2-result.json')
  const { ids } = JSON.parse(readFileSync(join(work, 'phase1-result.json'), 'utf8'))
  await app.whenReady()
  const keepalive = new BrowserWindow({ show: false })
  const ses = session.fromPartition('persist:dovo-browser:default')
  const tracker = browserDownloads(ses, 'default')
  try {
    // Startup must inspect local files only and reflect accurate resumability.
    const interruptedBefore = tracker.search({ id: ids.interruptedId })[0]
    const pausedBefore = tracker.search({ id: ids.pausedId })[0]
    const tamperedBefore = tracker.search({ id: ids.tamperedId })[0]
    const occupiedBefore = tracker.search({ id: ids.occupiedId })[0]

    assert.equal(interruptedBefore?.state, 'interrupted')
    assert.equal(interruptedBefore?.canResume, true)
    assert.equal(interruptedBefore?.exists, true)
    assert.ok((interruptedBefore?.bytesReceived ?? 0) > 0 && (interruptedBefore?.bytesReceived ?? 0) < totalBytes)

    assert.equal(pausedBefore?.state, 'interrupted')
    assert.equal(pausedBefore?.canResume, true)
    assert.equal(pausedBefore?.exists, true)
    assert.ok((pausedBefore?.bytesReceived ?? 0) > 0 && (pausedBefore?.bytesReceived ?? 0) < totalBytes)

    // Tampered partial file and destination-occupied file must both be rejected before any network call.
    assert.equal(tamperedBefore?.canResume, false, 'Tampered .crdownload is rejected at startup')
    assert.throws(() => tracker.resume(ids.tamperedId), /cannot be resumed|changed/i)

    assert.equal(occupiedBefore?.canResume, false, 'Occupied destination savePath is rejected at startup')
    assert.throws(() => tracker.resume(ids.occupiedId), /cannot be resumed|changed/i)
    assert.equal(
      readFileSync(join(downloadsDir, 'occupied.bin'), 'utf8'),
      'USER-OWNED-CONTENT',
      'Refusing resume never clobbers a user file at savePath',
    )

    // Wait briefly to confirm startup performs zero background network traffic before explicit resume.
    await wait(200)
    writeFileSync(join(work, 'phase2-startup-checked.json'), JSON.stringify({ checkedAt: Date.now() }))

    // 1. Resume network-interrupted download to completion under the SAME download ID.
    const countBefore = tracker.search({}).length
    tracker.resume(ids.interruptedId)
    for (let i = 0; i < 300; i++) {
      const rec = tracker.search({ id: ids.interruptedId })[0]
      if (rec?.state === 'complete') break
      await wait(40)
    }
    const interruptedDone = tracker.search({ id: ids.interruptedId })[0]
    assert.equal(interruptedDone?.state, 'complete', 'Interrupted download resumed to completion')
    assert.equal(interruptedDone?.bytesReceived, totalBytes)
    assert.equal(interruptedDone?.fileSize, totalBytes)
    assert.equal(interruptedDone?.exists, true)
    assert.equal(tracker.search({}).length, countBefore, 'Durable resume updates the original download ID')
    assert.equal(
      sha256File(interruptedDone!.filename),
      expectedSha256,
      'Resumed interrupted download content is byte-for-byte identical',
    )

    // Verify completed-file identity protection: tampering with the completed file blocks open() and removeFile().
    writeFileSync(interruptedDone!.filename, 'TAMPERED-COMPLETED-CONTENT')
    await assert.rejects(tracker.open(ids.interruptedId), /original downloaded file could not be verified/i)
    assert.throws(() => tracker.removeFile(ids.interruptedId), /original downloaded file could not be verified/i)

    // 2. Resume paused download (restores .crdownload -> paused.bin), let it advance, then pause again for Phase 3!
    const pausedOffsetPhase1 = pausedBefore!.bytesReceived
    tracker.resume(ids.pausedId)
    assert.equal(
      existsSync(join(downloadsDir, 'paused.bin.crdownload')),
      false,
      'Restoring preserved partial removes the .crdownload sibling',
    )
    assert.equal(
      existsSync(join(downloadsDir, 'paused.bin')),
      true,
      'Restoring preserved partial places the partial file at savePath before createInterruptedDownload',
    )
    const targetPhase2Bytes = Math.min(totalBytes - 256 * 1024, pausedOffsetPhase1 + 256 * 1024)
    for (let i = 0; i < 300; i++) {
      const rec = tracker.search({ id: ids.pausedId })[0]
      if (rec && rec.state === 'in_progress' && rec.bytesReceived >= targetPhase2Bytes) break
      await wait(30)
    }
    tracker.pause(ids.pausedId)
    await wait(250)
    const pausedMid = tracker.search({ id: ids.pausedId })[0]
    assert.equal(pausedMid?.paused, true, 'Resumed download can be paused again for a second restart')
    assert.ok(
      (pausedMid?.bytesReceived ?? 0) > pausedOffsetPhase1 && (pausedMid?.bytesReceived ?? 0) < totalBytes,
      'Paused download advanced strictly past its Phase 1 offset before second pause',
    )

    app.once('will-quit', () => {
      disposeBrowserDownloads(ses)
    })
    writeFileSync(
      resultPath,
      JSON.stringify({
        ok: true,
        interruptedOffsetPhase1: interruptedBefore!.bytesReceived,
        pausedOffsetPhase1,
        pausedOffsetPhase2: pausedMid!.bytesReceived,
      }),
    )
    keepalive.destroy()
    app.quit()
  } catch (error) {
    writeFileSync(
      resultPath,
      JSON.stringify({ ok: false, error: error instanceof Error ? error.stack : String(error) }),
    )
    keepalive.destroy()
    app.exit(1)
  }
})().catch((error) => {
  console.error(error)
  app.exit(1)
})
`,
)

writeFileSync(
  join(work, 'phase3.ts'),
  `${commonHelpers}
void (async () => {
  const resultPath = join(work, 'phase3-result.json')
  const { ids } = JSON.parse(readFileSync(join(work, 'phase1-result.json'), 'utf8'))
  const phase2 = JSON.parse(readFileSync(join(work, 'phase2-result.json'), 'utf8'))
  await app.whenReady()
  const keepalive = new BrowserWindow({ show: false })
  const ses = session.fromPartition('persist:dovo-browser:default')
  const tracker = browserDownloads(ses, 'default')
  try {
    const before = tracker.search({ id: ids.pausedId })[0]
    assert.equal(before?.state, 'interrupted')
    assert.equal(before?.canResume, true)
    assert.ok(
      (before?.bytesReceived ?? 0) > phase2.pausedOffsetPhase1 &&
        (before?.bytesReceived ?? 0) < totalBytes,
      'Second restart preserves advanced offset on paused download',
    )
    const pausedOffsetPhase2Disk = before!.bytesReceived

    const countBefore = tracker.search({}).length
    tracker.resume(ids.pausedId)
    for (let i = 0; i < 300; i++) {
      const rec = tracker.search({ id: ids.pausedId })[0]
      if (rec?.state === 'complete') break
      await wait(40)
    }
    const completed = tracker.search({ id: ids.pausedId })[0]
    assert.equal(completed?.state, 'complete', 'Paused download resumed across two restarts to completion')
    assert.equal(completed?.bytesReceived, totalBytes)
    assert.equal(completed?.fileSize, totalBytes)
    assert.equal(completed?.exists, true)
    assert.equal(tracker.search({}).length, countBefore, 'Second restart resume keeps original download ID')
    assert.equal(
      existsSync(join(downloadsDir, 'paused.bin.crdownload')),
      false,
      'No leftover .crdownload after completed resume',
    )
    assert.equal(
      sha256File(completed!.filename),
      expectedSha256,
      'Multi-restart resumed download content is byte-for-byte identical',
    )

    app.once('will-quit', () => {
      disposeBrowserDownloads(ses)
    })
    writeFileSync(
      resultPath,
      JSON.stringify({
        ok: true,
        pausedOffsetPhase2Disk,
      }),
    )
    keepalive.destroy()
    app.quit()
  } catch (error) {
    writeFileSync(
      resultPath,
      JSON.stringify({ ok: false, error: error instanceof Error ? error.stack : String(error) }),
    )
    keepalive.destroy()
    app.exit(1)
  }
})().catch((error) => {
  console.error(error)
  app.exit(1)
})
`,
)

const { build } = await import(require.resolve('vite'))
for (const name of ['phase1', 'phase2', 'phase3']) {
  await build({
    configFile: false,
    root: desktop,
    logLevel: 'warn',
    build: {
      ssr: join(work, `${name}.ts`),
      outDir: join(work, 'out', name),
      minify: false,
      emptyOutDir: true,
      target: 'node22',
      rollupOptions: {
        external: ['electron'],
        output: { format: 'cjs', entryFileNames: `${name}.cjs` },
      },
    },
    ssr: { noExternal: true, target: 'node' },
  })
}

const electron = require('electron')
const useDisplay =
  process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY

const runPhase = (name) =>
  new Promise((resolve) => {
    const entry = join(work, 'out', name, `${name}.cjs`)
    const args = [electron, '--disable-gpu', entry]
    const cmd = useDisplay ? 'xvfb-run' : args[0]
    const cmdArgs = useDisplay ? ['-a', ...args] : args.slice(1)
    const child = spawn(cmd, cmdArgs, {
      env: {
        ...process.env,
        SMOKE_DIR: work,
        SMOKE_ORIGIN: origin,
        SMOKE_SHA256: expectedSha256,
        SMOKE_TOTAL_BYTES: String(TOTAL_BYTES),
        VITE_DEV_SERVER_URL: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
    child.on('exit', (code) => {
      clearTimeout(timer)
      let result
      try {
        result = JSON.parse(readFileSync(join(work, `${name}-result.json`), 'utf8'))
      } catch {
        result = { ok: false, error: `No native result for ${name} (exit=${code})` }
      }
      resolve({ code, result, stdout, stderr })
    })
  })

let passed = false
try {
  // Phase 1: create interrupted + paused downloads and exit cleanly.
  currentPhase = 1
  const p1 = await runPhase('phase1')
  if (!p1.result.ok)
    throw new Error(`Phase 1 failed: ${p1.result.error}\n${p1.stderr.slice(-2000)}`)

  // Verify real Electron shutdown behavior on disk:
  // - interrupted.bin stays directly at savePath (Chromium keeps already-interrupted items).
  // - paused/tampered/occupied always have a preserved .crdownload sibling after dispose().
  //   Chromium's shutdown cancellation unlinks paused savePaths asynchronously on its file thread,
  //   so some savePaths may be gone immediately on exit while others may still exist.
  assert.equal(
    existsSync(join(downloadsDir, 'interrupted.bin')),
    true,
    'Interrupted file stays at savePath',
  )
  assert.equal(existsSync(join(downloadsDir, 'interrupted.bin.crdownload')), false)
  assert.equal(
    existsSync(join(downloadsDir, 'paused.bin.crdownload')),
    true,
    'Preserved .crdownload survives exit',
  )
  assert.equal(existsSync(join(downloadsDir, 'tampered.bin.crdownload')), true)
  assert.equal(existsSync(join(downloadsDir, 'occupied.bin.crdownload')), true)
  assert.equal(
    readdirSync(downloadsDir).some((name) => name.startsWith('private.bin')),
    false,
    'Private profile download leaves no partial file after dispose/exit',
  )

  // Deterministically exercise the .crdownload-only restore path for paused.bin in Phase 2
  // even if Electron exited before Chromium's async file-thread unlink ran for that item.
  rmSync(join(downloadsDir, 'paused.bin'), { force: true })

  // Tamper tampered.bin partial file(s) with same-length altered bytes and place user file at occupied.bin.
  const tamperedCr = join(downloadsDir, 'tampered.bin.crdownload')
  const tamperedSize = lstatSync(tamperedCr).size
  rmSync(join(downloadsDir, 'tampered.bin'), { force: true })
  rmSync(tamperedCr)
  writeFileSync(tamperedCr, Buffer.alloc(tamperedSize, 0xee))
  writeFileSync(join(downloadsDir, 'occupied.bin'), 'USER-OWNED-CONTENT')

  // Phase 2: restart, verify zero startup traffic, reject tampered/occupied, complete interrupted, advance+pause paused.
  currentPhase = 2
  const p2 = await runPhase('phase2')
  if (!p2.result.ok)
    throw new Error(`Phase 2 failed: ${p2.result.error}\n${p2.stderr.slice(-2000)}`)

  assert.equal(existsSync(join(downloadsDir, 'paused.bin.crdownload')), true)

  // Phase 3: second restart, resume paused.bin from advanced offset to byte-for-byte identical completion.
  currentPhase = 3
  const p3 = await runPhase('phase3')
  if (!p3.result.ok)
    throw new Error(`Phase 3 failed: ${p3.result.error}\n${p3.stderr.slice(-2000)}`)

  // Verify zero network traffic arrived during Phase 2 startup before explicit resume() was called.
  const startupCheck = JSON.parse(readFileSync(join(work, 'phase2-startup-checked.json'), 'utf8'))
  assert.equal(
    requests.filter((r) => r.phase === 2 && r.receivedAt < startupCheck.checkedAt).length,
    0,
    'Startup must not trigger any network traffic before explicit resume()',
  )

  // Verify real HTTP Range + If-Range + 206 Partial Content were used (no full-file 200 fallbacks).
  const p2Interrupted = requests.filter((r) => r.phase === 2 && r.url === '/interrupted')
  assert.equal(p2Interrupted.length, 1, 'Interrupted download resumed with a single Range request')
  assert.equal(p2Interrupted[0].status, 206)
  assert.equal(p2Interrupted[0].range, `bytes=${p2.result.interruptedOffsetPhase1}-`)
  assert.equal(p2Interrupted[0].ifRange, ETAG)
  assert.equal(p2Interrupted[0].bytesSent, TOTAL_BYTES - p2.result.interruptedOffsetPhase1)

  const p2Paused = requests.filter((r) => r.phase === 2 && r.url === '/paused')
  assert.equal(p2Paused.length, 1, 'Paused download resumed in Phase 2 with a single Range request')
  assert.equal(p2Paused[0].status, 206)
  assert.equal(p2Paused[0].range, `bytes=${p2.result.pausedOffsetPhase1}-`)
  assert.equal(p2Paused[0].ifRange, ETAG)

  const p3Paused = requests.filter((r) => r.phase === 3 && r.url === '/paused')
  assert.equal(p3Paused.length, 1, 'Paused download resumed in Phase 3 with a single Range request')
  assert.equal(p3Paused[0].status, 206)
  assert.equal(p3Paused[0].range, `bytes=${p3.result.pausedOffsetPhase2Disk}-`)
  assert.equal(p3Paused[0].ifRange, ETAG)
  assert.equal(p3Paused[0].bytesSent, TOTAL_BYTES - p3.result.pausedOffsetPhase2Disk)
  assert.ok(
    p3.result.pausedOffsetPhase2Disk > p2.result.pausedOffsetPhase1,
    'Second restart Range offset strictly advanced beyond first restart offset',
  )

  assert.equal(
    requests.filter((r) => r.phase >= 2 && (r.url === '/tampered' || r.url === '/occupied')).length,
    0,
    'Rejected tampered/occupied downloads never trigger network traffic',
  )

  assert.equal(
    createHash('sha256')
      .update(readFileSync(join(downloadsDir, 'paused.bin')))
      .digest('hex'),
    expectedSha256,
    'Final paused.bin on disk matches expected SHA-256',
  )
  assert.equal(readFileSync(join(downloadsDir, 'occupied.bin'), 'utf8'), 'USER-OWNED-CONTENT')

  console.log(
    `Native browser download resume passed: interrupted (${p2.result.interruptedOffsetPhase1} -> ${TOTAL_BYTES} via 206 Range), multi-restart paused (${p2.result.pausedOffsetPhase1} -> ${p3.result.pausedOffsetPhase2Disk} -> ${TOTAL_BYTES} via .crdownload preservation + 206 Range), identical SHA-256, tamper/no-clobber/completed-file identity protection, and private profile isolation verified.`,
  )
  passed = true
} catch (error) {
  console.error(error)
  console.error('Recorded HTTP requests:', JSON.stringify(requests, null, 2))
  console.error('Harness retained:', work)
  process.exitCode = 1
} finally {
  server.close()
  if (passed) rmSync(work, { recursive: true, force: true })
}
