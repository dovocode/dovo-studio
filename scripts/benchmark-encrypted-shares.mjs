import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  encryptSharedContent,
  encryptSharing,
  newSharingKey,
  sharingHash,
  sharingSigningKey,
  sharingUUID,
} from '../packages/protocol/dist/index.js'

if (!process.argv[2]) throw new Error('Pass the previous artifact server checkout path')
const current = await realpath(resolve(import.meta.dirname, '..'))
const previous = await realpath(process.argv[2])
assert.notEqual(previous, current, 'Use a separate checkout for the baseline')

const origin = 'https://artifacts.test'
const token = () => randomBytes(32).toString('base64url')
const headers = { Authorization: 'Bearer ' + token() }
const servers = []
const stores = []
let now = Date.now()

async function listen(server) {
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

async function start(root, connectOrigin) {
  const load = (file) => import(pathToFileURL(join(root, 'apps/artifact-server/dist', file)).href)
  const { createArtifactServer } = await load('server.js')
  const { ArtifactStore } = await load('store.js')
  const { EncryptedShareStore } = await load('encrypted-store.js')
  const store = new ArtifactStore(':memory:', () => now)
  stores.push(store)
  const { server } = createArtifactServer({
    store,
    origin,
    connectOrigin,
    serviceKey: token(),
    viewerScript: '',
  })
  const url = (await listen(server)) + '/v2/shares'
  return { url, shares: new EncryptedShareStore(store), timings: [] }
}

function populate(cases) {
  const expected = []
  for (let i = 0; i < 8; i++) {
    // Distinct timestamps give both builds the same unambiguous sort order.
    now++
    const id = sharingUUID()
    const vault = {
      contentKey: newSharingKey(),
      signingSeed: newSharingKey(),
      suggestionSecret: newSharingKey(),
      grants: [],
    }
    const content = {
      kind: 'thread',
      title: 'Fixture',
      messages: [{ id: 'm', role: 'user', text: 'x'.repeat(4 * 1024 * 1024) }],
    }
    const summary = {
      id,
      source: sharingHash(id),
      kind: 'thread',
      version: 1,
      updatedAt: now,
      ownerBox: encryptSharing(vault, newSharingKey()),
    }
    const record = {
      ...summary,
      signingKey: sharingSigningKey(vault.signingSeed),
      packet: encryptSharedContent(id, sharingUUID(), content, vault),
      grants: [],
      paused: false,
    }
    for (const app of cases) app.shares.save('owner', 0, record)
    expected.unshift(summary)
  }
  return { shares: expected }
}

try {
  const connectOrigin = await listen(
    createServer((_req, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          user: { id: 'owner', name: 'Test' },
          audience: origin,
          expiresAt: now + 3600000,
        }),
      )
    }),
  )
  const baseline = await start(previous, connectOrigin)
  const updated = await start(current, connectOrigin)
  const expected = populate([baseline, updated])
  for (let i = -2; i < 15; i++) {
    for (const app of i % 2 ? [updated, baseline] : [baseline, updated]) {
      const startTime = performance.now()
      const response = await fetch(app.url, { headers })
      const result = await response.json()
      const elapsed = performance.now() - startTime
      assert.equal(response.status, 200)
      assert.deepEqual(result, expected)
      if (i >= 0) app.timings.push(elapsed)
    }
  }
  for (const [name, app] of Object.entries({ baseline, updated })) {
    const times = app.timings.sort((a, b) => a - b)
    console.log(name, {
      samples: times.length,
      minMs: times[0],
      medianMs: times[7],
      maxMs: times.at(-1),
      responseBytes: Buffer.byteLength(JSON.stringify(expected)),
    })
  }
} finally {
  for (const server of servers) {
    server.close()
    server.closeAllConnections()
  }
  for (const store of stores) store.db.close()
}
