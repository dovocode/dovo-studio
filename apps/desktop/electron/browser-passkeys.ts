import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { Schema } from 'effect'

const entitlements = Schema.Struct({
  'com.apple.application-identifier': Schema.optional(Schema.String),
  'keychain-access-groups': Schema.optional(Schema.Array(Schema.String)),
  'com.apple.developer.associated-domains': Schema.optional(Schema.Array(Schema.String)),
})

export function macAuthenticators(
  raw: unknown,
  profile: boolean,
): Electron.ConfigureWebAuthnOptions {
  const signed = Schema.decodeUnknownSync(entitlements)(raw)
  const id = signed['com.apple.application-identifier']
  if (!id || !/^[A-Z0-9]{10}\.com\.dovo\.studio(?:\.nightly)?$/.test(id)) return {}
  const group = id + '.webauthn'
  const touch = signed['keychain-access-groups']?.includes(group)
  const associated = signed['com.apple.developer.associated-domains']?.some((domain) =>
    /^webcredentials:[a-z0-9.-]+(?:\?mode=developer)?$/i.test(domain),
  )
  return {
    ...(touch ? { touchID: { keychainAccessGroup: group } } : {}),
    ...(profile && associated ? { platformPasskeys: true } : {}),
  }
}

export function platformPasskeyOptions(
  platform: NodeJS.Platform,
): Electron.ConfigureWebAuthnOptions | null {
  if (platform === 'win32') {
    // Windows Hello / WebAuthn native platform authenticator mediation.
    return { platformPasskeys: true }
  }
  if (platform === 'linux') {
    // Linux FIDO2 / CTAP2 & platform authenticator mediation when supported by the Electron runtime.
    return { platformPasskeys: true }
  }
  return null
}

export async function configureMacPasskeys(app: Electron.App) {
  if (process.platform !== 'darwin' || !app.isPackaged) return
  const bundle = join(dirname(app.getPath('exe')), '../..')
  const run = promisify(execFile)
  try {
    const { stdout } = await run('/usr/bin/codesign', ['-d', '--entitlements', ':-', bundle], {
      timeout: 5000,
    })
    const conversion = run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], {
      timeout: 5000,
    })
    conversion.child.stdin?.on('error', () => undefined)
    conversion.child.stdin?.end(stdout)
    const { stdout: json } = await conversion
    const options = macAuthenticators(
      JSON.parse(json),
      existsSync(join(bundle, 'Contents/embedded.provisionprofile')),
    )
    if (options.platformPasskeys || options.touchID) app.configureWebAuthn(options)
  } catch {
    console.warn('Platform passkeys unavailable for this macOS build.')
  }
}

/** Configure platform WebAuthn/Passkey support across macOS, Windows Hello, and Linux FIDO2. */
export async function configurePlatformPasskeys(
  app: Electron.App,
  platform: NodeJS.Platform = process.platform,
) {
  if (platform === 'darwin') {
    await configureMacPasskeys(app)
    return
  }
  const options = platformPasskeyOptions(platform)
  if (!options) return
  if (typeof app.configureWebAuthn !== 'function') return
  try {
    app.configureWebAuthn(options)
  } catch {
    console.warn(`Platform passkeys unavailable for this ${platform} build.`)
  }
}
