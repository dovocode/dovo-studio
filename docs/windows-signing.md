# Windows signing setup

Release signs Windows x64 apps with Azure Artifact Signing using GitHub OIDC. No client secret or
certificate export is needed. Use the Azure portal in the intended Dovo account; the local Azure CLI
account is unrelated.

## Azure portal

1. Follow Microsoft's
   [Artifact Signing quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)
   in your intended tenant and subscription. Register `Microsoft.CodeSigning`, create an Artifact
   Signing account, complete identity validation, and create a **Public Trust** certificate profile.
   Public Trust Test and Private Trust profiles are unsuitable for public releases. Identity
   validation requires your participation and must finish before releases can be signed.
2. Copy the account's regional signing endpoint, account name, certificate profile name, and the
   certificate subject's **Common Name (CN)**. The CN must match the configured publisher exactly;
   it may be your verified legal name rather than “Dovocode”. Keep this publisher stable across
   releases because electron-updater checks it.
3. In Microsoft Entra ID, create an app registration for `dovo-studio-windows-signing`. Copy its
   Application (client) ID and Directory (tenant) ID. Do not create a client secret.
4. Under **Certificates & secrets → Federated credentials**, add a GitHub Actions credential:
   organization `dovocode`, repository `dovo-studio`, entity **Environment**, environment name
   `windows-signing`. The subject must be `repo:dovocode/dovo-studio:environment:windows-signing`,
   issuer `https://token.actions.githubusercontent.com`, audience `api://AzureADTokenExchange`.
5. Assign the app's service principal the **Artifact Signing Certificate Profile Signer** role
   scoped to the certificate profile. It does not need Contributor or subscription-wide signing
   access. See
   [resources and roles](https://learn.microsoft.com/en-us/azure/artifact-signing/concept-resources-roles).

## GitHub environment

Create **Settings → Environments → windows-signing** in `dovocode/dovo-studio`. Add these
environment variables (not secrets; they identify resources and contain no private credential):

| Variable                  | Value                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------- |
| `AZURE_CLIENT_ID`         | App registration's Application (client) ID                                              |
| `AZURE_TENANT_ID`         | Directory (tenant) ID                                                                   |
| `AZURE_SUBSCRIPTION_ID`   | Subscription containing the signing account                                             |
| `AZURE_SIGNING_ENDPOINT`  | Regional endpoint copied from the account, such as `https://weu.codesigning.azure.net/` |
| `AZURE_SIGNING_ACCOUNT`   | Artifact Signing account name                                                           |
| `AZURE_SIGNING_PROFILE`   | Public Trust certificate profile name                                                   |
| `AZURE_SIGNING_PUBLISHER` | Exact certificate Common Name (CN)                                                      |

Restrict deployments to `main` and release tags matching `v*`. Add required reviewers if you want
manual signing approval; leaving them unset preserves automatic nightly releases. A manual release
from another branch needs that branch allowed by the environment. Only the signing job receives
`id-token: write`; pull-request checks have no signing access.

## Build, schedule, monthly signing bucket and verification

Windows builds cross-compile and package on Linux x64 (`ubuntu-24.04`) and sign on Linux x64 with
`jsign` using an Azure Artifact Signing OIDC access token; Windows ARM64 builds remain disabled.
`windows-verify` then verifies the signed installer, embedded signatures, bundled runtime, server
and dictation helper on `windows-2025` before release upload.

- **Nightly-only Windows schedule:** Daytime scheduled runs (`17 5,8,11,14,17,20,23 * * *` UTC) and
  default manual **Release** dispatches (`include_windows: false`) build and publish macOS and Linux
  only. Windows builds, signs and verifies on the once-per-night `17 2 * * *` UTC schedule (when
  commits exist since the last published release with Windows assets), on stable `v*` tags, or when
  `include_windows: true` is explicitly selected on manual dispatch.
- **Verified signed-PE cache:** Reusable binaries (Electron DLLs, `node.exe`, native `.node` addons,
  `dovo-dictation.exe`, `elevate.exe`) are cached across runs after verifying their PKCS#7
  signature, RFC 3161 timestamp, publisher CN and Authenticode PE digest. Per-release binaries
  (`Dovo Studio*.exe`, NSIS uninstaller and NSIS installer) are always signed fresh.
- **Monthly 5,000 signing-action bucket & month pause:**
  `scripts/packaging/windows-signing-budget.mjs` enforces a monthly UTC bucket of **5,000 individual
  signing actions** (overridable via the `WINDOWS_SIGNING_MONTHLY_LIMIT` environment variable;
  optional `WINDOWS_SIGNING_MONTH_OFFSET` accepts `YYYY-MM:COUNT` for an already-elapsed month;
  optional `WINDOWS_SIGNING_PAUSED_MONTHS` defaults to `2026-12` to pause Windows signing for the
  remainder of December 2026 and resume automatically on `2027-01-01` UTC — set to `none` to
  re-enable early). Every `jsign` invocation — including individual PE files, installer/uninstaller
  and transient retries — counts as one action; verified PE cache hits count as zero. `windows-sign`
  runs under a repository-wide `windows-signing` concurrency group, checks pause status and reserves
  the planned count from that month's `windows-signing-ledger-<arch>-YYYY-MM` workflow artifacts
  before Azure OIDC login, refuses any invocation that would exceed the bucket or run in a paused
  month, and reconciles exact executed actions (`if: always()`) into the 90-day ledger artifact.

Update manifests and blockmaps are generated from the final signed installers. The embedded update
configuration includes the publisher CN. Windows x64 keeps its existing stable/nightly feed names,
and Windows desktop update checks filter for published releases that include `nightly.yml` or
`latest.yml` so daytime macOS/Linux-only nightlies do not break Windows checks. Signing
configuration is mandatory when Windows is included in Release; missing configuration fails the job.
Standalone server ZIP archives retain their existing packaging; this setup signs desktop artifacts.
Local `package:platform` builds remain unsigned.

Once configured, run Release for a matching version/tag. The `windows-sign` x64 job verifies
Authenticode trust and publisher on the app binaries and installer before upload. Test installation
and an update on Windows x64 before publishing a stable draft. Existing unsigned installations do
not yet have the embedded publisher check; after installing a signed build, subsequent updates
verify that publisher. Signing does not guarantee SmartScreen reputation.
