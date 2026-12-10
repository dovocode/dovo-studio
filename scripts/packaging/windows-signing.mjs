import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { signFileWithJsign } from './windows-jsign.mjs'
import { openSigningBudget } from './windows-signing-budget.mjs'

// Reuse the module installed by azure/artifact-signing-action. electron-builder's
// Azure adapter still invokes the retired Invoke-TrustedSigning command.
const artifactSigningCommand = `
$ErrorActionPreference = 'Stop'
Import-Module ArtifactSigning -MinimumVersion 0.1.8 -ErrorAction Stop
$parameters = $env:DOVO_ARTIFACT_SIGNING_REQUEST | ConvertFrom-Json -AsHashtable
Invoke-ArtifactSigning @parameters
`

export function windowsArtifactSigningOptions(signing, run = execFileSync, options = {}) {
  const hostPlatform = options.platform ?? process.platform
  return {
    publisherName: signing.publisherName,
    signingHashAlgorithms: ['sha256'],
    sign: async ({ path }) => {
      if (hostPlatform !== 'win32') {
        await signFileWithJsign(path, signing, options.jsign)
        return
      }
      const budget = openSigningBudget(options.budgetFile, {
        requireBudget: options.requireBudget,
      })
      const action = await budget.acquireAction({ file: path, attempt: 1 })
      try {
        run(
          'pwsh.exe',
          ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', artifactSigningCommand],
          {
            stdio: 'inherit',
            windowsHide: true,
            timeout: 360000,
            env: {
              ...process.env,
              // Keep paths and resource names as data, never PowerShell source.
              DOVO_ARTIFACT_SIGNING_REQUEST: JSON.stringify({
                Endpoint: signing.endpoint,
                CodeSigningAccountName: signing.codeSigningAccountName,
                CertificateProfileName: signing.certificateProfileName,
                Files: path,
                FileDigest: 'SHA256',
                TimestampRfc3161: 'http://timestamp.acs.microsoft.com',
                TimestampDigest: 'SHA256',
              }),
            },
          },
        )
        await budget.recordOutcome(action.index, 'success')
      } catch (error) {
        await budget.recordOutcome(action.index, 'failed')
        throw error
      }
    },
  }
}

export function windowsReleaseConfig(root, variant) {
  return {
    // Use the modern NSIS 3.12 unified bundle (the legacy 3.0.4.1 Linux binary crashes on modern glibc).
    toolsets: { nsis: '1.2.1' },
    win: { icon: join(root, 'apps/desktop/build/icon.png') },
    nsis: {
      include: join(root, 'apps/desktop/build/browser-associations.nsh'),
      oneClick: false,
      allowToChangeInstallationDirectory: true,
      artifactName: `${variant.artifactPrefix}-\${version}-windows-\${arch}.\${ext}`,
    },
  }
}

export function windowsSigningOptions(env = process.env) {
  const required = [
    'AZURE_SIGNING_ENDPOINT',
    'AZURE_SIGNING_ACCOUNT',
    'AZURE_SIGNING_PROFILE',
    'AZURE_SIGNING_PUBLISHER',
  ]
  for (const name of required) {
    if (!env[name]?.trim()) throw new Error(`Missing ${name}`)
  }
  const endpoint = new URL(env.AZURE_SIGNING_ENDPOINT)
  if (endpoint.protocol !== 'https:' || !endpoint.hostname.endsWith('.codesigning.azure.net'))
    throw new Error('AZURE_SIGNING_ENDPOINT must be an Azure Artifact Signing HTTPS endpoint')
  return {
    endpoint: endpoint.href,
    codeSigningAccountName: env.AZURE_SIGNING_ACCOUNT,
    certificateProfileName: env.AZURE_SIGNING_PROFILE,
    publisherName: env.AZURE_SIGNING_PUBLISHER,
  }
}
