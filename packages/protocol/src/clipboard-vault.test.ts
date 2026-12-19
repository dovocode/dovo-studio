import { describe, expect, it } from 'vite-plus/test'
import {
  clipboardAutoPassphrase,
  computeClipboardVaultId,
  createWebCryptoClipboardCipher,
  deriveClipboardVaultMaterial,
  openSharedClipboardEnvelope,
  sealSharedClipboardClip,
} from './clipboard-vault.js'

describe('clipboard-vault', () => {
  it('derives deterministic vault IDs and round-trips AES-256-GCM envelopes', async () => {
    const passphrase = clipboardAutoPassphrase('a'.repeat(64))
    const runtimeId = 'runtime-mac-studio-1'

    const first = await deriveClipboardVaultMaterial(passphrase, runtimeId)
    const second = await deriveClipboardVaultMaterial(passphrase, runtimeId)
    expect(first.vault).toBe(second.vault)
    expect(first.keyBase64).toBe(second.keyBase64)
    expect(computeClipboardVaultId(first.key)).toBe(first.vault)

    const cipher = createWebCryptoClipboardCipher()
    expect(cipher).not.toBeNull()

    const clip = {
      id: '11111111-2222-4333-8444-555555555555',
      expires: 1_900_000_000_000,
      text: 'Hello from iPhone 🚀 482910',
      source: 'iPhone',
      created: 1_899_000_000_000,
    }

    const envelope = await sealSharedClipboardClip(cipher!, first.keyBase64, first.vault, clip)
    const opened = await openSharedClipboardEnvelope(
      cipher!,
      first.keyBase64,
      first.vault,
      envelope,
    )
    expect(opened).toEqual(clip)

    await expect(
      openSharedClipboardEnvelope(cipher!, first.keyBase64, first.vault, {
        ...envelope,
        expires: clip.expires + 1,
      }),
    ).rejects.toThrow(/.+/)
  })
})
