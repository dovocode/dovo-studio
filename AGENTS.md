# Domain policy

- Keep HTTP supported for LAN and VPN connections (including Tailscale and NetBird). Never require
  HTTPS or silently upgrade an HTTP runtime address.
- Keep pairing codes and device tokens required. Never introduce a mandatory account or external
  login service.
- Expect older runtimes: gate new runtime features behind a snapshot capability flag in
  `packages/protocol/src/runtime/connection/runtime.ts` with a clear fallback when missing.
- Make every user-toggleable state reversible (no one-way doors) and preserve drafts, settings, and
  pairings across offline/reconnect.
- Work with one coding agent unless Dominic explicitly requests otherwise, and preserve existing
  working-tree changes.

# Checks

- Several agents often share one computer. Run `pnpm check:changed`, the affected package's
  `typecheck` and the related test files while you iterate. Run `pnpm check` once, before you open a
  pull request.
