import { afterEach, expect, it } from 'vite-plus/test'
import { decode, serverFileUploadResultSchema } from '@dovo/protocol'
import { randomUUID } from 'node:crypto'
import { access, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startRuntime } from '../index'
import { sharedTaskFile } from '../http/endpoints/task-files'
import { fixture } from '../testing/fixture'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const ownerToken = 'server-upload-test-owner-token-32-chars'

async function exists(path: string) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

it('streams files larger than 5 MB to server uploads, exposes snapshot capability, and allows thread file preview only for the owning task', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(runtime.close)
  const { store, serverUploads } = runtime.services
  store.update(() => f.workspace)

  const stateRes = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  })
  expect(stateRes.status).toBe(200)
  const snapshot = (await stateRes.json()) as { serverFileUploadsSupported?: boolean }
  expect(snapshot.serverFileUploadsSupported).toBe(true)

  const task = runtime.services.tasks.create({
    title: 'Big upload thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const otherTask = runtime.services.tasks.create({
    title: 'Other thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  // 6 MB payload exceeds the 5 MB inline attachment limit.
  const payload = Buffer.alloc(6 * 1024 * 1024, 0x61)
  payload.write('BIG-UPLOAD-HEADER', 0, 'utf8')
  payload.write('BIG-UPLOAD-FOOTER', payload.length - 17, 'utf8')

  const uploadId = randomUUID()
  const params = new URLSearchParams({
    taskId: task.id,
    name: 'dataset export.bin',
    id: uploadId,
  })
  const uploadRes = await fetch(
    `http://127.0.0.1:${runtime.port}/api/tasks/files/upload?${params.toString()}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: payload,
    },
  )
  expect(uploadRes.status).toBe(200)
  const result = decode(serverFileUploadResultSchema, await uploadRes.json())
  expect(result.id).toBe(uploadId)
  expect(result.name).toBe('dataset export.bin')
  expect(result.size).toBe(payload.length)
  expect(result.path).toBe(join(serverUploads.taskDir(task.id), uploadId, 'dataset export.bin'))

  const written = await readFile(result.path)
  expect(written.length).toBe(payload.length)
  expect(written.subarray(0, 17).toString('utf8')).toBe('BIG-UPLOAD-HEADER')
  expect(written.subarray(written.length - 17).toString('utf8')).toBe('BIG-UPLOAD-FOOTER')

  // Owning task can preview/open the uploaded file via sharedTaskFile; another task cannot.
  expect(await sharedTaskFile(runtime.services, task.id, result.path)).toBe(result.path)
  await expect(sharedTaskFile(runtime.services, otherTask.id, result.path)).rejects.toThrow(
    'not shared',
  )

  // Deleting the thread cleans up its uploaded files immediately.
  const deleteRes = await fetch(`http://127.0.0.1:${runtime.port}/api/tasks/lifecycle`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ id: task.id, action: 'delete' }),
  })
  expect(deleteRes.status).toBe(200)
  expect(await exists(result.path)).toBe(false)
})

it('accepts temporary unsaved thread uploads and prunes them after 24 hours', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(runtime.close)
  const { store, serverUploads } = runtime.services
  store.update(() => f.workspace)

  const tempTaskId = randomUUID()
  const params = new URLSearchParams({ taskId: tempTaskId, name: 'clip.mp4' })
  const uploadRes = await fetch(
    `http://127.0.0.1:${runtime.port}/api/tasks/files/upload?${params.toString()}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.from('draft-video-bytes'),
    },
  )
  expect(uploadRes.status).toBe(200)
  const result = decode(serverFileUploadResultSchema, await uploadRes.json())
  expect(await exists(result.path)).toBe(true)

  // Kept while fresh (1 hour later).
  await serverUploads.prune(Date.now() + 60 * 60 * 1000)
  expect(await exists(result.path)).toBe(true)

  // Removed once older than 24 hours.
  await serverUploads.prune(Date.now() + 25 * 60 * 60 * 1000)
  expect(await exists(result.path)).toBe(false)
})

it('enforces auth, task status, validation, size limits, and cleans up aborted uploads', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(runtime.close)
  const { store, serverUploads } = runtime.services
  store.update(() => f.workspace)

  const task = runtime.services.tasks.create({
    title: 'Archived thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  // Missing auth -> 401
  const unauthRes = await fetch(
    `http://127.0.0.1:${runtime.port}/api/tasks/files/upload?taskId=${task.id}&name=a.bin`,
    { method: 'POST', body: Buffer.from('hi') },
  )
  expect(unauthRes.status).toBe(401)

  // Missing file name -> 400
  const missingNameRes = await fetch(
    `http://127.0.0.1:${runtime.port}/api/tasks/files/upload?taskId=${task.id}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: Buffer.from('hi'),
    },
  )
  expect(missingNameRes.status).toBe(400)

  // Declared Content-Length > 1 GiB -> 413 without creating files
  const tooLargeId = randomUUID()
  const tooLargeStatus = await new Promise<number>((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: runtime.port,
        path: `/api/tasks/files/upload?taskId=${encodeURIComponent(task.id)}&name=huge.iso&id=${tooLargeId}`,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Length': String(2 * 1024 * 1024 * 1024),
        },
      },
      (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
      },
    )
    req.on('error', reject)
    req.end()
  })
  expect(tooLargeStatus).toBe(413)
  expect(await exists(join(serverUploads.taskDir(task.id), tooLargeId))).toBe(false)

  // Archived task -> 409
  store.updateTask(task.id, (current) => ({ ...current, archivedAt: new Date().toISOString() }))
  const archivedRes = await fetch(
    `http://127.0.0.1:${runtime.port}/api/tasks/files/upload?taskId=${task.id}&name=a.bin`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: Buffer.from('hi'),
    },
  )
  expect(archivedRes.status).toBe(409)

  // Client abort removes partial upload directory cleanly
  store.updateTask(task.id, (current) => ({ ...current, archivedAt: undefined }))
  const abortId = randomUUID()
  await new Promise<void>((resolve) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: runtime.port,
      path: `/api/tasks/files/upload?taskId=${encodeURIComponent(task.id)}&name=aborted.bin&id=${abortId}`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Length': '1048576',
      },
    })
    req.on('error', () => resolve())
    req.write(Buffer.alloc(4096, 0x42))
    setTimeout(() => {
      req.destroy()
      resolve()
    }, 50)
  })
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(await exists(join(serverUploads.taskDir(task.id), abortId))).toBe(false)
})

it('returns canonical paths when uploads live behind a symlinked data root (such as macOS /var -> /private/var)', async () => {
  const realRoot = await mkdtemp(join(tmpdir(), 'dovo-upload-real-root-'))
  const linkParent = await mkdtemp(join(tmpdir(), 'dovo-upload-link-parent-'))
  const symlinkRoot = join(linkParent, 'data-link')
  await symlink(realRoot, symlinkRoot)

  const previousDataRoot = process.env.DOVO_DATA_ROOT
  process.env.DOVO_DATA_ROOT = symlinkRoot
  cleanups.push(async () => {
    if (previousDataRoot === undefined) delete process.env.DOVO_DATA_ROOT
    else process.env.DOVO_DATA_ROOT = previousDataRoot
    await rm(linkParent, { recursive: true, force: true })
    await rm(realRoot, { recursive: true, force: true })
  })

  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(runtime.close)
  runtime.services.store.update(() => f.workspace)

  const task = runtime.services.tasks.create({
    title: 'Symlinked root thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  const uploadId = randomUUID()
  const params = new URLSearchParams({
    taskId: task.id,
    name: 'archive.tar.gz',
    id: uploadId,
  })
  const uploadRes = await fetch(
    `http://127.0.0.1:${runtime.port}/api/tasks/files/upload?${params.toString()}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.from('symlinked-root-payload'),
    },
  )
  expect(uploadRes.status).toBe(200)
  const result = decode(serverFileUploadResultSchema, await uploadRes.json())
  const canonicalRealRoot = await realpath(realRoot)

  expect(result.path).toBe(join(canonicalRealRoot, 'uploads', task.id, uploadId, 'archive.tar.gz'))
  expect(await sharedTaskFile(runtime.services, task.id, result.path)).toBe(result.path)
  const symlinkedFilePath = join(symlinkRoot, 'uploads', task.id, uploadId, 'archive.tar.gz')
  expect(await sharedTaskFile(runtime.services, task.id, symlinkedFilePath)).toBe(result.path)
})

it('isolates uploads next to a custom databasePath and preserves user .part uploads during prune', async () => {
  const customDir = await mkdtemp(join(tmpdir(), 'dovo-upload-custom-db-'))
  const previousDataRoot = process.env.DOVO_DATA_ROOT
  delete process.env.DOVO_DATA_ROOT
  cleanups.push(async () => {
    if (previousDataRoot !== undefined) process.env.DOVO_DATA_ROOT = previousDataRoot
    await rm(customDir, { recursive: true, force: true })
  })

  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: join(customDir, 'runtime.sqlite'),
    ownerToken,
    port: 0,
  })
  cleanups.push(runtime.close)
  runtime.services.store.update(() => f.workspace)

  const task = runtime.services.tasks.create({
    title: 'Custom data-dir thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  const uploadId = randomUUID()
  const params = new URLSearchParams({
    taskId: task.id,
    name: 'archive.tar.gz.part',
    id: uploadId,
  })
  const uploadRes = await fetch(
    `http://127.0.0.1:${runtime.port}/api/tasks/files/upload?${params.toString()}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: Buffer.from('user-part-file-content'),
    },
  )
  expect(uploadRes.status).toBe(200)
  const result = decode(serverFileUploadResultSchema, await uploadRes.json())
  const canonicalCustomDir = await realpath(customDir)
  expect(result.path).toBe(
    join(canonicalCustomDir, 'uploads', task.id, uploadId, 'archive.tar.gz.part'),
  )

  // Drop an internal stale staging file alongside the completed user .part file.
  const stalePart = join(canonicalCustomDir, 'uploads', task.id, uploadId, `.${uploadId}.part`)
  await writeFile(stalePart, 'partial')

  // Prune 48 hours later: stale internal .<id>.part is removed, user archive.tar.gz.part survives.
  await runtime.services.serverUploads.prune(Date.now() + 48 * 60 * 60 * 1000)
  expect(await exists(stalePart)).toBe(false)
  expect(await exists(result.path)).toBe(true)
})
