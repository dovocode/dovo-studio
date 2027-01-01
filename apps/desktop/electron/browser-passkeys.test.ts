import { expect, it, vi } from 'vite-plus/test'
import {
  configurePlatformPasskeys,
  macAuthenticators,
  platformPasskeyOptions,
} from './browser-passkeys.js'

it('enables Windows Hello and Linux FIDO2 platform passkey mediation', async () => {
  expect(platformPasskeyOptions('win32')).toEqual({ platformPasskeys: true })
  expect(platformPasskeyOptions('linux')).toEqual({ platformPasskeys: true })
  const configureWebAuthn = vi.fn<(...args: unknown[]) => void>()
  await configurePlatformPasskeys({ configureWebAuthn } as unknown as Electron.App, 'win32')
  await configurePlatformPasskeys({ configureWebAuthn } as unknown as Electron.App, 'linux')
  expect(configureWebAuthn).toHaveBeenCalledTimes(2)
  expect(configureWebAuthn).toHaveBeenNthCalledWith(1, { platformPasskeys: true })
  expect(configureWebAuthn).toHaveBeenNthCalledWith(2, { platformPasskeys: true })
})
it('requires a matching signed identifier, access group and associated-domain provisioning for the respective authenticators', () => {
  const id = 'TEST123456.com.dovo.studio.nightly'
  const signed = {
    'com.apple.application-identifier': id,
    'com.apple.developer.associated-domains': ['webcredentials:example.org'],
    'keychain-access-groups': [id + '.webauthn'],
  }
  const touchID = { keychainAccessGroup: id + '.webauthn' }
  expect(macAuthenticators(signed, false)).toEqual({ touchID })
  expect(macAuthenticators(signed, true)).toEqual({ touchID, platformPasskeys: true })
  expect(macAuthenticators({ ...signed, 'keychain-access-groups': ['different'] }, true)).toEqual({
    platformPasskeys: true,
  })
  expect(
    macAuthenticators({ ...signed, 'com.apple.application-identifier': 'OTHER.app' }, true),
  ).toEqual({})
  expect(
    macAuthenticators(
      { ...signed, 'com.apple.developer.associated-domains': ['applinks:example.org'] },
      true,
    ),
  ).toEqual({ touchID })
  expect(macAuthenticators({}, true)).toEqual({})
})
