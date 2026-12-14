import { expect, it } from 'vite-plus/test'
import { macAuthenticators } from './browser-passkeys.js'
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
