import { botResultSchema, decode } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { computeWebhookSignature } from '../connectors/external-connectors.js'
import { setupBotRuntime } from '../testing/bots.js'

async function postSignedWebhook(
  port: number,
  hookId: string,
  secret: string,
  rawBody: string,
  nonce: string,
  contentType = 'application/json',
) {
  const tsSec = Math.floor(Date.now() / 1000)
  const sig = computeWebhookSignature(secret, tsSec, rawBody)
  return fetch(`http://127.0.0.1:${port}/webhooks/bot/${hookId}`, {
    method: 'POST',
    headers: {
      'content-type': contentType,
      'x-dovo-timestamp': String(tsSec),
      'x-dovo-signature-256': sig,
      'x-dovo-delivery-id': nonce,
    },
    body: rawBody,
  })
}

describe('Integration request validation', () => {
  it('validates signed webhook sender fields while preserving plain text and default deliveries', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create()
    expect(created.response.status).toBe(200)
    const botId = decode(botResultSchema, await created.response.json()).id

    const hook = s.externalTrust.createWebhook(botId, 'Boundary Hook')

    // Malformed sender/author objects must be rejected with 400 and never create access requests.
    const malformedPayloads = [
      JSON.stringify({ senderId: { id: 'u1' }, text: 'hello' }),
      JSON.stringify({ senderId: '   ', text: 'hello' }),
      JSON.stringify({ sender: { login: 'octocat' }, text: 'hello' }),
      JSON.stringify({ senderId: 'ok-1', senderName: { name: 'Alice' }, text: 'hello' }),
      JSON.stringify({ senderId: 'ok-2', author: ['Alice'], text: 'hello' }),
      JSON.stringify({ senderId: ['u1'], text: 'hello' }),
    ]
    for (const [index, payload] of malformedPayloads.entries()) {
      const res = await postSignedWebhook(
        f.runtime.port,
        hook.id,
        hook.primarySecret,
        payload,
        `malformed-${index}`,
      )
      expect(res.status).toBe(400)
    }
    expect(s.externalTrust.listAccessRequests(botId)).toHaveLength(0)

    // Plain text signed delivery must succeed using defaults.
    const plainRes = await postSignedWebhook(
      f.runtime.port,
      hook.id,
      hook.primarySecret,
      'Deploy failed on staging',
      'valid-plain-1',
      'text/plain',
    )
    expect(plainRes.status).toBe(200)
    const plainData = (await plainRes.json()) as { ok: boolean; outcome: string }
    expect(plainData).toMatchObject({ ok: true, outcome: 'access-requested' })

    const plainReq = s.externalTrust.listAccessRequests(botId)[0]
    expect(plainReq).toMatchObject({
      externalUserId: `webhook:${hook.id}`,
      senderName: 'Signed Webhook',
      preview: 'Deploy failed on staging',
    })

    // Non-object JSON body (e.g. null) must not crash with 500; uses defaults.
    const nullRes = await postSignedWebhook(
      f.runtime.port,
      hook.id,
      hook.primarySecret,
      'null',
      'valid-null-json',
    )
    expect(nullRes.status).toBe(200)

    // Valid JSON using fallback alias fields (sender, author, message) and explicit null primary keys.
    const aliasRes = await postSignedWebhook(
      f.runtime.port,
      hook.id,
      hook.primarySecret,
      JSON.stringify({
        senderId: null,
        sender: 'ci-runner',
        senderName: null,
        author: 'CI Runner',
        message: 'Nightly build green',
      }),
      'valid-alias-1',
    )
    expect(aliasRes.status).toBe(200)
    const aliasReq = s.externalTrust
      .listAccessRequests(botId)
      .find((entry) => entry.externalUserId === 'ci-runner')
    expect(aliasReq).toMatchObject({
      externalUserId: 'ci-runner',
      senderName: 'CI Runner',
      preview: 'Nightly build green',
    })

    const numeric = await postSignedWebhook(
      f.runtime.port,
      hook.id,
      hook.primarySecret,
      JSON.stringify({ senderId: 42, text: 'Numeric sender' }),
      'numeric-sender',
    )
    expect(numeric.status).toBe(200)
    expect(s.externalTrust.listAccessRequests(botId)).toContainEqual(
      expect.objectContaining({ externalUserId: '42', preview: 'Numeric sender' }),
    )

    // Primary string senderId/senderName wins even if secondary alias contains a structured object.
    const primaryWinsRes = await postSignedWebhook(
      f.runtime.port,
      hook.id,
      hook.primarySecret,
      JSON.stringify({
        senderId: 'gh-relay',
        sender: { login: 'octocat' },
        senderName: 'GitHub Relay',
        author: { name: 'Octocat' },
        text: 'Release tag pushed',
      }),
      'valid-primary-wins-1',
    )
    expect(primaryWinsRes.status).toBe(200)
    const primaryReq = s.externalTrust
      .listAccessRequests(botId)
      .find((entry) => entry.externalUserId === 'gh-relay')
    expect(primaryReq).toMatchObject({
      externalUserId: 'gh-relay',
      senderName: 'GitHub Relay',
      preview: 'Release tag pushed',
    })
  })

  it('validates provider account creation labels and preserves default Account label', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services

    // Malformed label/provider payloads fail with 400 and create no account records.
    for (const badBody of [
      { provider: 'codex', label: { name: 'Work' } },
      { provider: 'codex', label: ['Work'] },
      { provider: 'codex', label: '   ' },
      { provider: { id: 'codex' }, label: 'Work' },
    ]) {
      const res = await f.request('/api/provider-accounts/create', badBody)
      expect(res.status).toBe(400)
    }
    expect(s.providerAccounts.list()).toHaveLength(0)

    // Omitting label or passing null defaults to 'Account'.
    const defaultRes = await f.request('/api/provider-accounts/create', {
      provider: 'codex',
      isSystemDefault: true,
    })
    expect(defaultRes.status).toBe(200)
    const { account: defaultAccount } = (await defaultRes.json()) as {
      account: { label: string; provider: string; isSystemDefault: boolean }
    }
    expect(defaultAccount).toMatchObject({
      provider: 'codex',
      label: 'Account',
      isSystemDefault: true,
    })

    const nullLabelRes = await f.request('/api/provider-accounts/create', {
      provider: 'claude',
      label: null,
      isSystemDefault: true,
    })
    expect(nullLabelRes.status).toBe(200)
    const { account: nullLabelAccount } = (await nullLabelRes.json()) as {
      account: { label: string; provider: string }
    }
    expect(nullLabelAccount).toMatchObject({ provider: 'claude', label: 'Account' })

    // Explicit string label works as before.
    const namedRes = await f.request('/api/provider-accounts/create', {
      provider: 'codex',
      label: 'Work Codex',
      isSystemDefault: false,
    })
    expect(namedRes.status).toBe(200)
    const { account: namedAccount } = (await namedRes.json()) as {
      account: { label: string }
    }
    expect(namedAccount.label).toBe('Work Codex')
    expect(s.providerAccounts.list()).toHaveLength(3)
  })

  it('validates Bot Room creation and posting without turning objects into [object Object]', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create()
    expect(created.response.status).toBe(200)
    const botId = decode(botResultSchema, await created.response.json()).id

    // Malformed room creation inputs fail with 400 and create no rooms.
    for (const badBody of [
      { title: { name: 'Ops' } },
      { title: ['Ops'] },
      { title: 'Ops', members: 'not-an-array' },
      {
        title: 'Ops',
        members: [{ botId: { id: botId }, displayName: 'Bot', runtimeId: s.runtimeId }],
      },
    ]) {
      const res = await f.request('/api/bot-rooms/create', badBody)
      expect(res.status).toBe(400)
    }
    expect(s.botRooms.list()).toHaveLength(0)

    // Omitting title/members or passing null uses defaults ('Bot Room', []).
    const defaultRoomRes = await f.request('/api/bot-rooms/create', {})
    expect(defaultRoomRes.status).toBe(200)
    const { room: defaultRoom } = (await defaultRoomRes.json()) as {
      room: { id: string; title: string; members: unknown[] }
    }
    expect(defaultRoom.title).toBe('Bot Room')
    expect(defaultRoom.members).toEqual([])

    const nullRoomRes = await f.request('/api/bot-rooms/create', { title: null, members: null })
    expect(nullRoomRes.status).toBe(200)
    const { room: nullRoom } = (await nullRoomRes.json()) as {
      room: { id: string; title: string; members: unknown[] }
    }
    expect(nullRoom.title).toBe('Bot Room')
    expect(nullRoom.members).toEqual([])

    // Create a room with a Bot member to test /api/bot-rooms/post.
    const roomRes = await f.request('/api/bot-rooms/create', {
      title: 'Ops Room',
      members: [{ botId, displayName: 'Release helper', runtimeId: s.runtimeId }],
    })
    expect(roomRes.status).toBe(200)
    const { room } = (await roomRes.json()) as { room: { id: string } }

    const before = s.botRooms.get(room.id)
    for (const members of [{}, 'invalid']) {
      const badUpdate = await f.request('/api/bot-rooms/update-members', {
        roomId: room.id,
        members,
      })
      expect(badUpdate.status).toBe(400)
      expect(s.botRooms.get(room.id)).toEqual(before)
    }
    const updated = await f.request('/api/bot-rooms/update-members', {
      roomId: room.id,
      expectedRevision: before?.revision,
      members: [{ botId, displayName: 'Release assistant', runtimeId: s.runtimeId }],
    })
    expect(updated.status).toBe(200)
    expect(s.botRooms.get(room.id)?.members[0]?.displayName).toBe('Release assistant')

    // Malformed post inputs must be rejected with 400 and create no messages or dispatches.
    for (const badPost of [
      { roomId: room.id, text: { body: 'check deploy' } },
      { roomId: room.id, text: ['check deploy'] },
      { roomId: { id: room.id }, text: 'check deploy' },
      { roomId: room.id, text: 'check deploy', authorLabel: { name: 'Dominic' } },
      { roomId: room.id, text: 'check deploy', mentionedBotIds: [{ id: botId }] },
      { roomId: room.id },
    ]) {
      const res = await f.request('/api/bot-rooms/post', badPost)
      expect(res.status).toBe(400)
    }
    expect(s.botRooms.messages(room.id)).toHaveLength(0)
    expect(s.botRooms.dispatches(room.id)).toHaveLength(0)

    // Valid post omitting authorLabel defaults to 'You' and stores message cleanly.
    const validPost = await f.request('/api/bot-rooms/post', {
      roomId: room.id,
      text: 'Status update without mention',
    })
    expect(validPost.status).toBe(200)
    const messages = s.botRooms.messages(room.id)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      authorLabel: 'You',
      text: 'Status update without mention',
    })
  })

  it('validates signed webhook creation inputs and preserves default Webhook label', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create()
    expect(created.response.status).toBe(200)
    const botId = decode(botResultSchema, await created.response.json()).id

    const countWebhooks = () =>
      s.db.prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM bot_signed_webhooks').get()
        ?.count ?? 0

    // Malformed botId or label objects must fail with 400 and insert no webhook rows.
    for (const badBody of [
      { botId, label: { name: 'CI Hook' } },
      { botId, label: ['CI Hook'] },
      { botId: { id: botId }, label: 'CI Hook' },
      { label: 'CI Hook' },
    ]) {
      const res = await f.request('/api/bot-trust/webhooks/create', badBody)
      expect(res.status).toBe(400)
    }
    expect(countWebhooks()).toBe(0)

    // Omitting label or passing null defaults to 'Webhook'.
    const defaultHookRes = await f.request('/api/bot-trust/webhooks/create', { botId })
    expect(defaultHookRes.status).toBe(200)
    const { webhook: defaultHook } = (await defaultHookRes.json()) as {
      webhook: { id: string; botId: string; label: string }
    }
    expect(defaultHook).toMatchObject({ botId, label: 'Webhook' })

    const nullHookRes = await f.request('/api/bot-trust/webhooks/create', { botId, label: null })
    expect(nullHookRes.status).toBe(200)
    const { webhook: nullHook } = (await nullHookRes.json()) as {
      webhook: { id: string; botId: string; label: string }
    }
    expect(nullHook).toMatchObject({ botId, label: 'Webhook' })

    // Explicit label works as before.
    const namedHookRes = await f.request('/api/bot-trust/webhooks/create', {
      botId,
      label: 'CI Hook',
    })
    expect(namedHookRes.status).toBe(200)
    const { webhook: namedHook } = (await namedHookRes.json()) as {
      webhook: { id: string; botId: string; label: string }
    }
    expect(namedHook).toMatchObject({ botId, label: 'CI Hook' })
    expect(countWebhooks()).toBe(3)
  })
})
