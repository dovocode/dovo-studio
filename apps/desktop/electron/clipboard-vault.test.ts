import {
  clipboardAutoPassphrase,
  createWebCryptoClipboardCipher,
  deriveClipboardVaultMaterial,
  openSharedClipboardEnvelope,
  sealSharedClipboardClip,
} from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { clipboardVault, deriveClipboardKey } from './clipboard-vault.js'

describe('Desktop Electron clipboard-vault interop with @dovo/protocol', () => {
  it('interoperates byte-for-byte in both directions between Desktop node:crypto and protocol WebCrypto', async () => {
    const passphrase = clipboardAutoPassphrase('a'.repeat(64))
    const runtimeId = 'runtime-mac-studio-interop'

    const [desktopKey, protocolMaterial] = await Promise.all([
      deriveClipboardKey(passphrase, runtimeId),
      deriveClipboardVaultMaterial(passphrase, runtimeId),
    ])

    const desktop = clipboardVault(desktopKey)
    expect(protocolMaterial.vault).toBe(desktop.vault)
    expect(Buffer.from(protocolMaterial.key).equals(desktopKey)).toBe(true)

    const cipher = createWebCryptoClipboardCipher()
    expect(cipher).not.toBeNull()

    // Mobile/Protocol seals -> Desktop opens
    const phoneClip = {
      id: '11111111-2222-4333-8444-555555555555',
      expires: 1_900_000_000_000,
      text: 'Copied on iPhone 🚀 482910',
      source: 'iPhone',
      created: 1_899_000_000_000,
    }
    const fromPhone = await sealSharedClipboardClip(
      cipher!,
      protocolMaterial.keyBase64,
      protocolMaterial.vault,
      phoneClip,
    )
    expect(desktop.open(fromPhone)).toEqual(phoneClip)

    // Desktop seals -> Mobile/Protocol opens
    const macClip = {
      id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      expires: 1_900_500_000_000,
      text: 'Copied on Mac Studio',
      source: 'Chrome',
      created: 1_899_100_000_000,
    }
    const fromMac = desktop.seal(macClip)
    const openedOnPhone = await openSharedClipboardEnvelope(
      cipher!,
      protocolMaterial.keyBase64,
      protocolMaterial.vault,
      fromMac,
    )
    expect(openedOnPhone).toEqual(macClip)
  })
})
