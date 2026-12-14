# Dovo Chrome Tab Export

A small, self-contained Manifest V3 Chrome extension for reviewing open regular `http://` and
`https://` tabs and exporting selected tabs (with titles, pinned state, and tab groups) as a local
JSON file readable by Dovo Studio's Chrome tabs JSON importer
(`packages/extension-tasks/src/browser/browser-migration.ts`).

## Security and Privacy Boundaries

- **Minimal permissions:** `tabs` and `tabGroups` only. No `host_permissions`, no `content_scripts`,
  no background service worker, and no `downloads` permission.
- **No incognito access:** `"incognito": "not_allowed"` in `manifest.json`, plus defensive filtering
  of any tab with `incognito: true`.
- **No network or shell access:** Enforced by strict CSP (`default-src 'none'; connect-src 'none'`)
  and zero remote requests. Export happens locally via an in-memory `Blob` download.
- **No secrets or Chrome profile files:** Never reads or copies passwords, cookies, history,
  bookmarks, autofill/form state, encrypted files, or extension data.
- **URL hygiene:**
  - Skips tabs with embedded credentials (`https://user:pass@host/...`) and non-web URLs
    (`chrome://`, `chrome-extension://`, `file://`, `about:`, `javascript:`, `data:`).
  - Preserves `http://` LAN/VPN URLs (such as `http://100.64.x.x` or `http://dev.lan`) without
    upgrading them to `https://`.
  - Strips query strings (`?...`) and fragments (`#...`) by default before export, while showing
    complete URLs during review so you can inspect them.
  - Warns about token-like query/fragment parameters, URL fragments (`#...`), and token-like URL
    path segments (which query/fragment stripping cannot remove).
- **Safe DOM:** All UI rendering uses `document.createElement` and `textContent` with no `innerHTML`
  or inline scripts.

## Load Unpacked in Chrome

1. In Dovo Desktop, choose **Bookmarks → Manage bookmarks → Save Chrome tab export helper**. Choose
   a folder. Then open `chrome://extensions` in Google Chrome or Chrome for Testing.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the new **Dovo Chrome Tab Export** folder. Developers can also
   select `tools/chrome-tab-export` in this repository.
4. Click the **Dovo Chrome Tab Export** toolbar action.
5. Review the listed regular HTTP(S) tabs, keep **Strip query strings (`?...`) and fragments
   (`#...`)** checked unless you explicitly need full URLs, uncheck any tabs you do not want to
   export, and click **Export JSON**.
6. In Dovo Studio, choose **Import Chrome / Dovo**, select the downloaded `dovo-chrome-tabs.json`
   file and review the preview. Choose **Import selected**.
7. Remove the helper in Chrome, restore your previous Developer mode setting and delete the export
   when you finish. Titles and URL paths can contain private information.

## Export Format

The extension writes a `dovo-chrome-tabs.json` file shaped for `parseChromeTabsJson` /
`parseMigrationFile`:

```json
{
  "exportedAt": "2026-12-14T08:00:00.000Z",
  "tabGroups": [
    {
      "id": 11,
      "title": "Sprint",
      "color": "red"
    }
  ],
  "tabs": [
    {
      "url": "https://mail.example.test/inbox",
      "title": "Mail Inbox",
      "pinned": true,
      "homeUrl": "https://mail.example.test/inbox"
    },
    {
      "url": "https://linear.example.test/issue/42",
      "title": "Issue 42",
      "pinned": false,
      "groupId": 11
    }
  ]
}
```

Note: Dovo Studio imports up to 100 unique open tabs per file (prioritizing pinned tabs), maps
Chrome tab group colors into Dovo's palette, and imports tabs from untitled Chrome groups as
ungrouped.

## Verification

Run the fixture and integration tests with Node 26.13.1:

```bash
export PATH="$HOME/.local/share/mise/installs/node/26.13.1/bin:$HOME/.local/share/mise/installs/pnpm/12.29.0:$HOME/.local/bin:$PATH"
node --test tools/chrome-tab-export/chrome-tab-export.test.mjs
```

The test suite verifies:

- MV3 manifest permissions, `incognito: "not_allowed"`, and strict CSP.
- Safe-DOM and no-network static checks across all extension source files.
- URL filtering, HTTP LAN/VPN preservation, token/fragment/path warnings, and 4,096-char URL bounds.
- Interactive popup selection, XSS-safe rendering, and export behavior against a synthetic fixture.
- End-to-end parsing of exported JSON with the current
  `packages/extension-tasks/src/browser/browser-migration.ts` `parseMigrationFile` parser.
