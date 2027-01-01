import { describe, expect, it, vi } from 'vite-plus/test'

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => false,
    getSelectedStorageBackend: () => 'basic_text',
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

import {
  decryptWithPassphrase,
  encryptWithPassphrase,
  isPassphraseEncryptedPayload,
  linuxKeyringRecoveryMessage,
  lockPassphraseKeystore,
  unlockPassphraseKeystore,
  encryptDesktopSecret,
  decryptDesktopSecret,
} from './linux-keyring-fallback'

describe('linux-keyring-fallback', () => {
  it('round-trips AES-256-GCM scrypt encrypted secrets and rejects wrong passphrases', () => {
    const encrypted = encryptWithPassphrase('{"token":"secret-123"}', 'correct-horse-battery')
    expect(isPassphraseEncryptedPayload(encrypted)).toBe(true)
    expect(decryptWithPassphrase(encrypted, 'correct-horse-battery')).toBe('{"token":"secret-123"}')
    expect(() => decryptWithPassphrase(encrypted, 'wrong-passphrase')).toThrow(
      /Incorrect keystore passphrase/,
    )
  })

  it('requires opt-in passphrase unlock when OS keyring is basic_text', () => {
    lockPassphraseKeystore()
    expect(() => encryptDesktopSecret('secret', 'connections')).toThrow(
      /Unlock your system keychain/,
    )
    expect(linuxKeyringRecoveryMessage('connections')).toContain('Unlock your system keychain')

    unlockPassphraseKeystore('my-local-passphrase')
    const blob = encryptDesktopSecret('runtime-token-42', 'connections')
    expect(decryptDesktopSecret(blob, 'connections')).toBe('runtime-token-42')
    lockPassphraseKeystore()
  })
})
