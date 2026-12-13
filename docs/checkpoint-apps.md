# Try two running apps from a model race

Use **Review checkpoints** to try two saved versions of a Node app from desktop, web or a paired
phone. Each version has its own server, temporary files and browser. Switching between them keeps
both running. Stop one to discard its temporary data without affecting the other.

## Prepare the computer

1. On a Linux runtime with local Docker, make the image `node:26.13.1-trixie-slim` available. Studio
   uses the local Docker socket and never pulls images on a preview request.
2. Install the Chromium revision for the runtime's Playwright package, or set
   `DOVO_BROWSER_EXECUTABLE` to a compatible Chromium executable. Its sandbox must work.
3. Start the runtime with `DOVO_CHECKPOINT_APPS=1`. Enable artifacts in Studio. Clients hide the app
   controls when the runtime lacks support. The [HTML preview](checkpoint-review.md) still works
   without Docker.
4. Use a disposable Git project with synthetic data. Review the saved code and Docker image before
   running them. A preview executes the project's JavaScript. All files in the Git archive and the
   image are available to that code. Keep secrets out of both.

To turn this off, stop the previews, unset `DOVO_CHECKPOINT_APPS` and restart the runtime. Disabling
artifacts also closes running app previews.

## Check a saved static site

When the archive has no `dovo-preview.mjs`, Studio looks for `dist/index.html`, then `index.html`.
It starts a small static file server in the preview container. Include the built assets in Git. No
build or package install runs. Use **Check phone and desktop widths** to measure the current page at
390 × 600 and 1280 × 800. The preview returns to phone width after the check. The page receives
resize events. **Add findings to note** copies the measurements for review.

## Run a small example

Save this as `dovo-preview.mjs` at the project root. Include it in both competitors' checkpoints.
Ask them to implement different layouts while retaining the same counter API.

```js
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'

const db = new DatabaseSync('demo.sqlite')
db.exec('CREATE TABLE visits (id INTEGER PRIMARY KEY)')
const count = () => db.prepare('SELECT COUNT(*) AS n FROM visits').get().n

createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/click') {
    db.exec('INSERT INTO visits DEFAULT VALUES')
    return res.end(String(count()))
  }
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end(`<!doctype html>
    <title>Try this version</title>
    <button style="padding:32px">Clicks ${count()}</button>
    <script>
      document.querySelector('button').onclick = async function () {
        const response = await fetch('/click', { method: 'POST' })
        this.textContent = 'Clicks ' + await response.text()
      }
    </script>`)
}).listen(Number(process.env.PORT), '127.0.0.1')
```

1. Choose **Review checkpoints**, select the first version and choose **Start app preview**. Tap the
   counter twice. Expect **Clicks 2**.
2. Select the second version and start its preview. Expect **Clicks 0**. Tap it once.
3. Switch back. The first version should still show **Clicks 2**. Stop it, start it again and expect
   **Clicks 0**. The second version should still show **Clicks 1**.
4. On mobile, choose **Mark a point on the preview** and tap the part you want changed. The tap
   records coordinates in the feedback field. Select **Draft a change** to keep your notes in an
   independent thread.
5. Stop each version with **Stop app preview**. Closing the review panel leaves previews running
   until you stop them or the ten-minute limit expires. Other paired clients on this runtime share
   the same session for each checkpoint. Refresh the view after another client interacts.

## Adapt an existing project

The runtime runs `node dovo-preview.mjs` from the saved tree. Start a single HTTP listener on
`127.0.0.1:3000` within ten seconds. Serve the built frontend and API on that listener, with
relative URLs. The default image supports Node built-ins. For offline dependencies the host operator
can set `DOVO_CHECKPOINT_APP_IMAGE` to a trusted local image with dependencies installed under
`/node_modules`. The image needs the `node` user, Node, sleep, tar and test. Use a clean image
without credentials. Studio does not install dependencies, run Compose or copy files from the active
checkout.

- The Git archive limit is 16 MiB. Ignored or omitted files and external services are unavailable.
- At most two sessions run per runtime. Each container has a read-only root, a 64 MiB writable work
  area, one CPU, 512 MiB of memory, 64 processes and no external network or published ports.
- A separate sandboxed Chromium on the runtime renders the app at 390 × 600. Studio relays
  same-origin HTTP requests through Docker. It sends a JPEG view to the client after each action.
  **Refresh app view** captures delayed changes. There is no continuous video.
- Tap a field, enter test text and choose **Type in preview**. Tab, Enter, Backspace and vertical
  scrolling are available. The preview supports up to eight concurrent requests, 512 KiB request
  bodies and responses up to 4 MiB including the relay header. WebSockets, service workers, cookie
  sessions, redirects and third-party assets are outside this first version.
- Treat the rendered page and title as untrusted. Use test data only. Pairing and device tokens
  remain required. Studio sends neither the device token nor the host browser profile to the app.

## What informed this design

I reviewed recent default-branch commits and the linked implementation changes on 13 December 2026.

| Source                                                                                                                        | Change reviewed                                                                                          | Decision for Studio                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| T3 Code [#52822](https://github.com/pingdotgg/t3code/pull/52822) and [#54326](https://github.com/pingdotgg/t3code/pull/54326) | Julius Marminge kept control across viewer resizes. t3dotgg paused preview scanning without subscribers. | Resize the rendered image locally and request frames on demand. No preview discovery loop.                         |
| T3 Code [#52265](https://github.com/pingdotgg/t3code/pull/52265) and [#50651](https://github.com/pingdotgg/t3code/pull/50651) | Closing waits for pending profile cleanup. The browser reports launch failures separately.               | Wait for startup during cleanup and distinguish missing entry points, Docker failures and Chromium failures.       |
| Orca [#66506](https://github.com/stablyai/orca/pull/66506)                                                                    | nwparker routed WSL ports through the paired computer that owns the guest.                               | Keep execution on the computer that owns the checkpoint. Never assume localhost on a phone points to the host.     |
| Vibe Kanban [#3527](https://github.com/BloopAI/vibe-kanban/pull/3527)                                                         | anastasiya1155 restricted preview access and isolated proxied content.                                   | Require a paired human client. Serve frames through Studio and keep application HTML on a separate browser origin. |

Two recent T3 changes suggest follow-up checks outside previews.
[#54827](https://github.com/pingdotgg/t3code/pull/54827) keeps a queued attachment ahead of its
follow-up after a transient upload failure. Dovo already
[tests per-thread message ordering](../packages/protocol/src/runtime/connection/mutations.test.ts).
Add a combined upload and follow-up interruption case before changing that logic.
[#54844](https://github.com/pingdotgg/t3code/pull/54844) measures event-loop stalls across sample
boundaries. Dovo's [duration samples](../packages/runtime/src/diagnostics/timings.ts) measure
individual operations. A separate event-loop test could distinguish slow operations from a blocked
runtime. These checks are proposals. I have yet to reproduce either failure in Dovo.

## Reproduce the checks

Build the protocol and runtime first. The opt-in checks use the local Docker image and sandboxed
Chromium. The HTTP test exercises a separate client script, a POST route and SQLite. The browser
test runs two competing servers and drives both layouts, including resizing and mobile marking.

```sh
pnpm --filter @dovo/runtime... -r build
DOVO_CHECKPOINT_APPS=1 pnpm exec vp test packages/runtime/src/http/endpoints/checkpoint-app.test.ts
DOVO_CHECKPOINT_APPS=1 DOVO_OFFLINE_NODE_TRIAGE=1 node scripts/check-race-comparison-browser.mjs
node scripts/check-race-comparison-browser.mjs
```
