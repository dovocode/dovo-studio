import { describe, expect, it } from 'vite-plus/test'
import { newSharingKey, type PairReviewComment, type PairReviewRoom } from '@dovo/protocol'
import {
  acceptedCommentText,
  addComment,
  guestSession,
  ownerSession,
  readInvite,
  receivePackets,
  sealMessage,
  setCommentStatus,
  type RoomMessage,
} from './pair-room-model'

const room: PairReviewRoom = {
  id: 'room',
  taskId: 'task',
  pairingCode: 'one-time-code',
  transport: 'webrtc-e2ee',
  ownerOnlyExecution: true,
  activePeerCount: 0,
  expiresAt: '2026-03-02T10:15:00.000Z',
  comments: [],
}
const comment = (updates: Partial<PairReviewComment> = {}): PairReviewComment => ({
  id: 'one',
  roomId: 'room',
  authorLabel: 'Sam',
  filePath: 'src/store.ts',
  line: 12,
  body: 'This loses an update. Größe ≠ 0',
  status: 'pending',
  createdAt: '2026-03-02T10:01:00.000Z',
  ...updates,
})
const owner = ownerSession(room)
const invite = readInvite(owner.invite!)!
const guest = guestSession(invite)
const relay = (messages: RoomMessage[], key = owner.key, from = 1) => ({
  activePeerCount: 1,
  packets: messages.map((message, index) => ({
    seq: from + index,
    kind: 'encrypted_comment',
    data: sealMessage(message, key),
  })),
})

describe('pair review room', () => {
  it('shares the key only through the invitation', () => {
    expect(invite).toEqual({
      taskId: 'task',
      roomId: 'room',
      code: 'one-time-code',
      key: owner.key,
    })
    expect(guest.key).toBe(owner.key)
    const [packet] = relay([{ type: 'comment', comment: comment() }]).packets
    expect(atob(packet!.data)).not.toContain('store.ts')
    expect(packet!.data).not.toContain(owner.key)
  })

  it.each([
    '',
    'https://example.com',
    'dovo-review:',
    'dovo-review:bm90IGpzb24=',
    'dovo-review:e30=',
  ])('rejects %j as an invitation', (text) => expect(readInvite(text)).toBeUndefined())

  it('delivers a comment from a guest and returns the decision of the owner', () => {
    const received = receivePackets(owner, relay([{ type: 'comment', comment: comment() }]))
    expect(received).toMatchObject({ cursor: 1, peers: 1, comments: [comment()] })
    const decided = receivePackets(
      addComment(guest, comment()),
      relay([{ type: 'status', roomId: 'room', commentId: 'one', status: 'accepted' }]),
    )
    expect(decided.comments[0]?.status).toBe('accepted')
  })

  it('never lets a guest accept a comment on the owner side', () => {
    const attack = receivePackets(
      owner,
      relay([
        { type: 'comment', comment: comment({ status: 'accepted' }) },
        { type: 'status', roomId: 'room', commentId: 'one', status: 'accepted' },
      ]),
    )
    expect(attack.comments).toEqual([comment({ status: 'pending' })])
  })

  it('ignores repeated packets and comments from another room', () => {
    const packets = relay([
      { type: 'comment', comment: comment() },
      { type: 'comment', comment: comment() },
      { type: 'comment', comment: comment({ id: 'other', roomId: 'elsewhere' }) },
    ])
    const once = receivePackets(owner, packets)
    expect(once.comments).toHaveLength(1)
    expect(receivePackets(once, packets)).toEqual(once)
  })

  it('counts packets it cannot open and continues with the next', () => {
    const wrongKey = relay([{ type: 'comment', comment: comment() }], newSharingKey())
    const session = receivePackets(owner, {
      activePeerCount: 1,
      packets: [
        ...wrongKey.packets,
        { seq: 2, kind: 'encrypted_comment', data: 'AAAA' },
        ...relay([{ type: 'comment', comment: comment() }], owner.key, 3).packets,
        { seq: 4, kind: 'offer', data: 'AAAA' },
      ],
    })
    expect(session).toMatchObject({ unreadable: 2, cursor: 3 })
    expect(session.comments).toHaveLength(1)
  })

  it('keeps a decision reversible and names the source of accepted text', () => {
    const accepted = setCommentStatus(addComment(owner, comment()), 'one', 'accepted')
    expect(setCommentStatus(accepted, 'one', 'dismissed').comments[0]?.status).toBe('dismissed')
    expect(acceptedCommentText(comment({ body: 'Use a lock.' }))).toBe(
      'Review comment from Sam on `src/store.ts:12`: Use a lock.',
    )
  })
})
