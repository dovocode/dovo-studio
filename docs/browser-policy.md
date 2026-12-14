# Desktop Browser Managed Policy and Offline Reputation

Dovo Desktop Browser supports an operator-provided local policy file for managed enterprise rules
and opt-in offline reputation blocklist checks.

All policy loading and reputation lookups stay strictly local:

- **No URLs leave the device.** Neither policy evaluation nor reputation matching sends URLs,
  hostnames, or hashes over the network.
- **Unmanaged by default.** When no policy file exists at the OS managed path, Dovo allows
  HTTP/HTTPS (including LAN, Tailscale, and NetBird addresses), downloads, and Google Chrome
  handoffs as usual.
- **No silent HTTPS upgrades.** Patterns preserve explicit `http://` and `https://` schemes.
- **Reversible.** Setting `reputation.enabled: false` turns off only reputation checks. Remove any
  explicit policy location and restart Studio before removing the file. Removing a policy at the
  default path takes effect on the next reload check.
- **No external accounts.** No cloud management service or login is required.

## Policy File Location

Dovo resolves one authoritative policy file in this precedence order:

1. Explicit `policyPath` passed to `createBrowserPolicyController({ policyPath })`.
2. The Windows machine policy or the forced macOS preference described below.
3. Environment override `DOVO_BROWSER_POLICY_PATH` (must be a clean absolute path with no `..`
   segments or control characters).
4. Standard OS-managed path:
   - **macOS:** `/Library/Application Support/Dovo Studio/browser-policy.json`
   - **Linux:** `/etc/dovo-studio/browser-policy.json`
   - **Windows:** `%ProgramData%\Dovo Studio\browser-policy.json` (falls back to
     `C:\ProgramData\Dovo Studio\browser-policy.json` if `PROGRAMDATA` is unset or invalid)

### Set the policy location with device management

Deploy the JSON file to a location writable only by administrators. On Windows, use Group Policy to
set the `BrowserPolicyPath` string value (`REG_SZ`) under
`HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Dovo Studio`. Use a full drive path with no environment
variables.

On macOS, set the forced string preference `BrowserPolicyPath` in the `com.dovo.studio` domain.
Nightly checks `com.dovo.studio.nightly` first. Use an absolute path. A user preference that
management does not enforce has no effect.

Restart Studio after changing or removing the registry value or forced preference. Studio checks the
configured file and reputation feeds for changes while running. An invalid configured path blocks
navigation, downloads and Chrome launches. To reverse a test, remove the test policy setting and
restart Studio.

### File Security and Fail-Closed Behavior

- Policy files and reputation feeds must be regular files (symlinks are rejected).
- On macOS and Linux, world-writable files (`mode & 0o002`) are rejected.
- Size caps: `1 MiB` for `browser-policy.json`, `16 MiB` per offline reputation feed, and `250,000`
  indexed reputation entries total.
- Unknown or misspelled keys fail schema validation (`onExcessProperty: "error"`) instead of
  silently failing open.
- **Absent default path** -> `status: "unmanaged"` (no restrictions).
- **Missing explicit path (`DOVO_BROWSER_POLICY_PATH` / `policyPath`), unreadable file, symlink,
  world-writable file, or invalid schema** -> `status: "invalid"` (**fail-closed**: blocks
  main-frame navigations other than `about:blank`, downloads, and Chrome launches).

## Policy Schema (`version: 1`)

```json
{
  "version": 1,
  "managedBy": "Acme IT Security",
  "navigation": {
    "urlBlocklist": ["*"],
    "urlAllowlist": ["https://corp.example", "http://100.64.0.12:8080", "http://[::1]:3000"],
    "allowLocalFiles": false,
    "allowPrivateProfiles": false
  },
  "downloads": {
    "restrictions": "block_dangerous",
    "urlBlocklist": ["untrusted-cdn.example"],
    "urlAllowlist": ["https://releases.corp.example/"],
    "inheritNavigationPolicy": true,
    "blockedExtensions": [".exe", ".dmg", ".msi", ".sh"],
    "requireMalwareScan": true
  },
  "chromeLaunch": {
    "policy": "block_app_mode",
    "allowedProfiles": ["default", "work"],
    "blockedProfiles": ["sandbox"],
    "urlBlocklist": ["internal-only.corp.example"],
    "urlAllowlist": [],
    "inheritNavigationPolicy": true
  },
  "reputation": {
    "enabled": true,
    "failMode": "closed",
    "applyTo": {
      "navigation": true,
      "downloads": true,
      "chromeLaunch": true
    },
    "feeds": [
      {
        "id": "corp-malware",
        "path": "./feeds/malware.json",
        "format": "json",
        "category": "malware"
      },
      {
        "id": "hosts-phishing",
        "path": "./feeds/phishing-hosts.txt",
        "format": "auto",
        "category": "phishing"
      }
    ],
    "allowlist": ["false-positive.corp.example"]
  }
}
```

### Section Reference

- `navigation`
  - `urlBlocklist` / `urlAllowlist`: URL patterns applied to main-frame loads, navigations,
    redirects, and popups. `urlAllowlist` overrides `urlBlocklist`.
  - `allowLocalFiles` (default `true`): Set `false` to block `file://` pages.
  - `allowPrivateProfiles` (default `true`): Set `false` to block private browser profiles
    (`private-<uuid>`).
- `downloads`
  - `restrictions`: `"none"` (default), `"block_dangerous"` (blocks dangerous file types and known
    threats. Unverified files still need a scan to assess their contents), or `"block_all"`.
  - `urlBlocklist` / `urlAllowlist`: Checked across the initial URL and every hop in Electron's
    `item.getURLChain()`, plus inner origins of `blob:https://...` downloads.
  - `inheritNavigationPolicy` (default `true`): Also enforces `navigation.urlBlocklist` /
    `navigation.urlAllowlist` unless overridden by `downloads.urlAllowlist`.
  - `blockedExtensions` / `allowedExtensions`: Lowercase file extensions (leading dot optional;
    trailing dots/spaces on filenames are stripped before comparison).
  - `requireMalwareScan` (default `false`): Signals `browser-downloads.ts` that local malware
    scanning is required by policy (`controller.isDownloadMalwareScanRequired()`).
- `chromeLaunch`
  - `policy`: `"allow"` (default), `"block_app_mode"` (blocks `--app=...` / installed web-app
    launches while keeping regular Chrome handoff), or `"block_all"`.
  - `allowedProfiles` / `blockedProfiles`: Restricts which Dovo profile IDs may launch Google
    Chrome.
  - `urlBlocklist` / `urlAllowlist` and `inheritNavigationPolicy` (default `true`): URL rules
    enforced before launching Google Chrome.
- `reputation` (opt-in; `enabled` defaults to `false`)
  - `enabled`: Must be `true` to load feeds. When `true`, `feeds` must contain at least one local
    file.
  - `failMode`: `"closed"` (default; blocks covered surfaces if any configured feed fails to load)
    or `"open"` (logs status `"degraded"` in snapshot and continues with loaded entries).
  - `applyTo`: Per-surface toggles (`navigation`, `downloads`, `chromeLaunch`; all default `true`
    when enabled).
  - `feeds`: Array of
    `{ id?, path, format?: "auto" | "json" | "hosts" | "lines", category?: "malware" | "phishing" | "unwanted" | "blocked" }`.
    Relative `path` values resolve inside the policy file's directory and cannot traverse outside it
    (`..` is rejected).
  - `allowlist`: Explicit operator exemptions from reputation matches. `navigation.urlAllowlist`
    does **not** bypass reputation hits, so default-deny navigation allowlists still benefit from
    offline reputation checks.

## URL Pattern Syntax

- `*`: Matches web, `file:`, `data:`, and `blob:` URLs while keeping `about:blank` and
  `chrome-extension://` functional unless explicitly targeted by scheme.
- `<scheme>://*` or `<scheme>:*`: Matches all URLs of that scheme (for example `http://*`,
  `file://*`, `data:*`, `chrome-extension://*`).
- `example.com`: Matches `example.com` and any subdomain (`a.example.com`) over HTTP/HTTPS on any
  port or path.
- `*.example.com`: Matches subdomains only (`a.example.com`), not apex `example.com`.
- `.example.com`: Matches exact `example.com` only (no subdomains).
- `https://example.com:8443/admin`: Matches scheme, host (+ subdomains), port, and path segment
  prefix (`/admin` matches `/admin` and `/admin/users`, not `/administrator`).
- `https://example.com/dl*`: Trailing `*` matches by character prefix.
- IPv4 (`100.64.0.12:8080`), IPv6 (`[::1]:4000`), and `localhost:3000` match exact hosts without
  subdomain expansion.
- Hostnames are canonicalized with trailing dots stripped and Unicode domains converted to Punycode.

## Offline Reputation Feed Formats

1. **JSON (`format: "json"` or `.json` extension):**

   ```json
   {
     "version": 1,
     "name": "corp-offline-reputation",
     "updatedAt": "2026-12-14T00:00:00Z",
     "entries": [
       { "host": "malware.example", "category": "malware", "reason": "Known C2" },
       { "host": "*.phish.example", "category": "phishing" },
       { "url": "https://cdn.example/dropper.bin", "category": "malware" },
       { "pattern": "https://cdn.example/bad/*", "category": "unwanted" },
       { "sha256": "<64-char-hex-sha256-of-canonical-url-or-host>", "category": "malware" }
     ]
   }
   ```

   Each entry must specify exactly one of `host`, `url`, `pattern`, or `sha256`.

2. **Hosts (`format: "hosts"` or auto-detected):** Standard `0.0.0.0 bad.example` or
   `127.0.0.1 bad.example` lines (`#` comments and `localhost` boilerplate are ignored).

3. **Plaintext lines (`format: "lines"` or `"auto"`):** One domain, `*.subdomain`, HTTP(S)
   URL/prefix, or `sha256:<64-hex>` entry per line (`#` comments ignored).

SHA-256 entries are matched locally against the canonical URL (with and without query string) and
each domain suffix (`a.b.example`, `b.example`, `example`) using `node:crypto` only when at least
one hash entry is loaded.

## Check the policy on a test profile

1. Set the policy path for a test launch. Include a block rule for a fixture domain and an allow
   rule for an HTTP address on your LAN. Avoid changing the machine-wide file for this check.
2. Open each address in a regular desktop Browser tab. The allowed page should open. The blocked
   page should stop. Test a redirect to the blocked address and a replay of a blocked path.
3. Try a blocked download and a blocked Chrome handoff. Confirm that Dovo does not start either.
4. Remove the environment override and restart to restore the normal machine policy.

Desktop main-frame loads and the native replay session consult the same controller. Chrome handoff
checks the target before launching Chrome. The external Chrome process has its own policies after
launch. These rules apply to the desktop host. A paired runtime and a phone run separate browser
engines.

## Verification

Run the focused unit tests with Node 26.13.1:

```bash
pnpm exec vp test apps/desktop/electron/browser-policy*.test.ts
```

## Limitations

- **Native settings** supply the JSON file location. They do not import Google Chrome policies.
  Windows `reg.exe` uses the same exit code for an absent value and access denied. If the message is
  ambiguous or localized, Studio uses Windows PowerShell to check whether the value exists. If that
  check is blocked or inconclusive, Studio blocks browsing, downloads and Chrome launches. Verify
  access under the target user account before rollout.
- **Main-frame and download URLs only:** Subresource (`<img>`, `<script>`, XHR/fetch) blocking is
  intentionally out of scope for this policy controller; main-frame navigations, redirects, popups,
  download URL chains, and Chrome launches are covered.
- **Manual feed updates:** Because Dovo never sends URLs or fetches remote blocklists on its own,
  operators update local offline reputation feed files through their own distribution pipeline; Dovo
  detects file changes automatically via stat fingerprints (every 5 seconds by default) or on
  `controller.reload()`.
