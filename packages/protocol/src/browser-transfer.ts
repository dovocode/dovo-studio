import { Schema } from 'effect'
import { scryptAsync } from '@noble/hashes/scrypt.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { decode, maxValue, mutableArray, strictStruct } from './shared/schema.js'
import {
  decryptSharing,
  encryptSharing,
  sharingBoxSchema,
  sharingKeySchema,
} from './conversation/encrypted-sharing.js'

const link = strictStruct({
  title: maxValue(Schema.String, 300),
  url: maxValue(Schema.String, 4096),
  folder: Schema.optional(maxValue(Schema.String, 256)),
})
const browserLinks = strictStruct({
  kind: Schema.Literals(['tabs', 'bookmarks']),
  links: maxValue(mutableArray(link), 2000),
})

const bookmarkReplica = strictStruct({
  links: maxValue(mutableArray(link), 2000),
  removed: maxValue(mutableArray(link), 2000),
})
export type BookmarkReplica = typeof bookmarkReplica.Type
export const browserTransferCheck = strictStruct({ vault: sharingKeySchema })
export const deviceSyncKeySchema = strictStruct({ key: sharingKeySchema })
export const browserTransferInfo = Schema.NullOr(
  strictStruct({ version: sharingKeySchema, expires: Schema.Int }),
)

export type BrowserLinks = typeof browserLinks.Type
export type BrowserLink = BrowserLinks['links'][number]

export function browserWebLink(link: BrowserLink): BrowserLink | undefined {
  if (!/^https?:\/\//i.test(link.url) || link.url.length > 4096) return
  let url: URL
  try {
    url = new URL(link.url)
  } catch {
    return
  }
  if (url.username || url.password || url.href.length > 4096) return
  const folder = link.folder?.trim().slice(0, 256)
  return {
    url: url.href,
    title: link.title.trim().slice(0, 300) || url.hostname,
    ...(folder ? { folder } : {}),
  }
}

export const browserTransferRequest = Schema.Union([
  strictStruct({ action: Schema.Literal('read'), vault: sharingKeySchema }),
  strictStruct({
    action: Schema.Literal('save'),
    vault: sharingKeySchema,
    previous: Schema.NullOr(sharingKeySchema),
    box: sharingBoxSchema,
  }),
  strictStruct({
    action: Schema.Literal('remove'),
    vault: sharingKeySchema,
    previous: sharingKeySchema,
  }),
])
export const browserTransferResult = Schema.NullOr(
  strictStruct({
    version: sharingKeySchema,
    box: sharingBoxSchema,
    expires: Schema.Int,
  }),
)
export type BrowserTransfer = typeof browserTransferResult.Type

export function browserTransferVault(passphrase: string, runtimeId: string) {
  return linkVault(passphrase, runtimeId, 'dovo-browser-transfer-v1:', browserLinks)
}

const pinnedHomes = strictStruct({
  urls: maxValue(mutableArray(maxValue(Schema.String, 4096)), 100),
  removed: maxValue(mutableArray(sharingKeySchema), 200),
})
export type BrowserPinnedHomes = typeof pinnedHomes.Type

export function browserPinVault(passphrase: string, runtimeId: string) {
  return linkVault(passphrase, runtimeId, 'dovo-browser-pins-v1:', pinnedHomes)
}

export function browserGroupVault(passphrase: string, runtimeId: string) {
  return linkVault(passphrase, runtimeId, 'dovo-browser-groups-v1:', bookmarkReplica)
}

export function browserBookmarkVault(passphrase: string, runtimeId: string) {
  return linkVault(passphrase, runtimeId, 'dovo-bookmark-sync-v1:', bookmarkReplica)
}

export function resumeBrowserBookmarkVault(encoded: string, runtimeId: string) {
  if (!/^[a-f0-9]{128}$/.test(encoded) || !runtimeId) throw new Error('Invalid bookmark key.')
  return openVault(encoded.slice(0, 64), encoded.slice(64), runtimeId, bookmarkReplica)
}

async function linkVault<S extends Schema.Codec<unknown, unknown>>(
  passphrase: string,
  runtimeId: string,
  domain: string,
  schema: S,
) {
  if (passphrase.trim().length < 12 || passphrase.length > 512 || !runtimeId)
    throw new Error('Use a separate browser passphrase of 12 to 512 characters.')
  const secret = await scryptAsync(passphrase, domain + runtimeId, {
    N: 65536,
    r: 8,
    p: 2,
    dkLen: 64,
  })
  const vault = bytesToHex(secret.subarray(0, 32))
  const key = bytesToHex(secret.subarray(32))
  secret.fill(0)
  return openVault(vault, key, runtimeId, schema)
}
function openVault<S extends Schema.Codec<unknown, unknown>>(
  vault: string,
  key: string,
  runtimeId: string,
  schema: S,
) {
  return {
    exportKey: () => vault + key,
    vault,
    runtimeId,
    seal(value: S['Type']) {
      const box = encryptSharing(decode(schema, value), key)
      if (box.ciphertext.length > 4_000_000)
        throw new Error('This transfer exceeds 2 MB. Send fewer links.')
      return box
    },
    open(value: NonNullable<BrowserTransfer>) {
      if (value.version !== bytesToHex(sha256(utf8ToBytes(value.box.nonce + value.box.ciphertext))))
        throw new Error('The saved browser transfer changed.')
      return decode(schema, decryptSharing(value.box, key))
    },
  }
}
