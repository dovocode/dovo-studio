# Thread pull requests

## Experimental PR feedback watcher

Enable **PR feedback watcher (experimental)** under a computer’s **Pull requests & pipelines**
settings (desktop: Settings → Tasks & projects → Pull requests & pipelines; mobile: the computer
settings). It is disabled by default. The flag is saved on the runtime and shared by connected
devices.

With the flag enabled, writable harness sessions receive `dovo_task pull_request_watch`:

- `action: "watch", url: "https://github.com/owner/repo/pull/123"` watches any accessible PR,
  including repositories with no checkout or Studio project, and returns `watches` and current
  `failedChecks`. It inherits the primary Git project’s forge account, or the sole editable linked
  Git project’s account in General. Add `repositoryId` to choose an editable linked account source.
  With no Git project, General uses an unambiguous matching runtime account. With multiple matching
  accounts, `connectionId` chooses a configured runtime account in General without a Git project;
  linked threads continue using their project’s account. A thread can watch one PR per target
  repository; choosing another PR replaces only that repository’s watch.
- `action: "status"` returns all watches and their refresh errors. Optional `repositoryId` or `url`
  selects a particular project or PR.
- `action: "stop"` stops all watches and pending registrations, or only those selected by
  `repositoryId` or `url`. A stopped PR remains stopped across runtime restarts and when a different
  PR replaces the active watch in the same repository. Use `action: "watch"` with the stopped PR's
  URL to restart it.

Registration verifies the URL against the selected forge account and records existing comments as
its baseline. Dovo then checks every two minutes, reusing credential-scoped caches and the existing
GitHub rate limiter. GitHub feedback reads skip diffs, review-thread metadata, repository settings
and check annotations; other configured forges use their existing detail adapters. New conversation
comments, edits to previously seen comments, submitted reviews, changed review decisions, inline
comments and newly failing checks are queued as external feedback in the same thread. An idle thread
wakes through its normal message queue; an active turn finishes before handling that feedback. Long
comments are sent as excerpts with links. Large batches drain over subsequent polls. Successful or
pending checks do not wake the agent.

Watches and delivery cursors survive turns and runtime restarts. Re-registering the same active
watch preserves its cursor. Queue admission and cursor updates commit together, preventing duplicate
deliveries after a restart. Failed reads retain progress and show an error in watch status; stale or
unavailable sections cannot generate notifications. Polls await fresh feedback and share one read
across threads watching the same PR. Existing single-project watches migrate automatically; legacy
comment cursors acquire edit tracking on their first fresh read without replaying old feedback.

When a provider refuses a turn at its usage limit, Dovo holds PR follow-ups for that account until
the reported reset. It keeps checking the PR, and **Watching** shows when follow-ups resume. The
first check after the reset sends one update with only the feedback that still applies. Threads on
another account continue. The hold ends early when you switch the account or a new reading shows
quota left. Stop the watch to receive nothing after the reset.

Paused queues remain paused, and read-only threads are not awakened. Finished threads with active
watches move into **Waiting**. New actionable feedback revives them through the normal message
queue. Settling or archiving removes their watches; restoring a thread does not restore a watch.
Disabling the feature pauses existing watches and rejects calls from older harness sessions;
enabling it again resumes them. A watch ends when the PR closes or merges, or is stopped explicitly.
Changing the thread’s primary project stops its watches. Removing a linked project or changing its
access to read-only stops only that project’s watches. One PR closing leaves the thread in Waiting
while another watch remains active. Deleted threads’ watch records are cleaned up by the watcher.
Automatic settlement or archiving on PR closure waits for active monitoring to end. Commands from
retired agent turns are rejected, including registrations still waiting on a forge read. Agents are
instructed to use this tool for requested ongoing monitoring and finish their turn, rather than
keeping their own polling loop alive. Creating a PR alone does not start a watch.

For automatic fixes in a repository the thread updated, enable **PR babysitting** on the owning
computer. This also covers verified Git commits and pushes from checkouts outside the linked
projects. Automatic registration uses that checkout's verified forge account when one checkout can
supply the PR. Unlinking a PR cancels any automatic babysitting registration still in progress.
Manual registration of a new PR still inherits the thread's forge account. See
[PR babysitting](github-integration.md#pr-babysitting).

## Linking and lifecycle

Each computer has **Smart PR linking** and **Settle when the PR closes** options in its task
settings, available on desktop and mobile. Smart linking is enabled by default; auto-settle is off.

Smart linking finds the thread's branch PR and verifies full PR URLs mentioned in user or agent
messages against the project's configured forge. It adds informational links without changing the
checkout. Unlinking a PR suppresses automatic re-linking; linking it manually again clears that
suppression. Successful agent shell commands also link newly created PRs from `gh pr create` or
`glab mr create`, after verifying their URL-only output against the project's forge. Merge and close
commands refresh PR state immediately and again when the turn finishes, including `--auto` merges.
The background watcher checks every two minutes as a fallback. Extra PR links are available in the
desktop PR menu and mobile's expandable **Linked PRs** list.

Auto-settle follows the source PR or the PR matching the thread's checkout branch. Closing a
mentioned auxiliary PR cannot settle the thread. A verified explicit shell merge/close URL can also
establish the tracked PR for a thread without a checkout branch. A freshly verified merged or closed
main PR moves an idle thread to **Settled**, retaining its history and worktree. Pinned threads,
active turns, approvals/questions, open terminals, queued or scheduled messages, and unsent drafts
stay put. Unlinked PRs do not trigger automatic settlement. Forge errors and stale status cannot
settle a thread.

When threads share a branch, a thread that explicitly owns the PR takes precedence over threads
whose only match is the branch. Those branch matches do not trigger Settle or archive.

The existing auto-archive option remains separate. If enabled too, it archives the thread instead of
just settling it. Settling alone does not set the archive timestamp or trigger archived-worktree
cleanup. Either action can be undone through the existing thread lifecycle controls.

GitHub background monitoring reads PR metadata and check summaries rather than the full review, diff
and check annotations. List/status reads share a two-minute cache; full review details share a
five-minute cache. Worktrees using the same repository and account reuse these entries. Manual
refresh and PR actions still request or invalidate current data. Already-linked message URLs are not
repeatedly loaded, and settled closed threads stop polling unless the archive-on-close option still
needs to archive them. Closing a PR is verified online before an eligible thread is settled or
archived.

GitHub CLI requests are limited to four concurrent requests per credential/host. If GitHub reports
exhausted quota, requests pause until its reported reset; secondary limits use a cooldown with
increasing backoff. Refresh cannot bypass this pause. A primary-limit failure makes one quota lookup
to learn the reset time, with a conservative fallback if unavailable. Other applications and Dovo
servers using the same GitHub account share GitHub's quota; the local limiter does not coordinate
different machines.

In the desktop and web PR header, select the plus icon to create a PR or the plug icon to manage
connections.

GitHub overviews use one basic PR list request per project and page. Author avatars come from that
response. Checks and review details load when a PR is opened. Desktop and mobile refresh only page
one automatically; additional pages load on demand through **Load more**. Account/source
verification remains separate from list data reads, with successful verification shared for the same
captured credential for up to ten minutes and rechecked on explicit refresh or credential changes.
PR views retain the selected project's machine and account while connected, offline and across
refreshes. They never borrow another machine's account automatically. An explicit **Preferred
retrieval computer** delegates provider operations to a paired executor with the same verified
account and repository access; clearing it restores local execution. List caches refresh only on
demand, without an independent server background timer. Thread-owned watches remain active on their
own runtimes.

## Reviewing changed files

Studio remembers which resolved discussions you open within each pull request when you switch panes.
A link to a comment opens its discussion so you can read the reply in context.

The Files/Changes view shows compact Code, Tests, Mocks, Docs and Generated counts, hiding
categories with zero files. Counts use the PR's returned file list, independently of hidden
whitespace changes or review ordering. Common path and filename conventions separate mocks, fixtures
and snapshots from executable tests; generated-file attributes take precedence. This is a review aid
and does not parse source code or infer test coverage.

Turn changed-file overviews use the same categories, including saved paths omitted from the diff.
Mobile includes linked checkouts in the turn's total; desktop shows counts for each checkout. The
turn's colored bar sizes categories by added plus removed lines rather than file count. Its labels
include line totals, while the filter chips retain file counts. Binary, omitted and mode-only
changes remain selectable; when no line counts are available, the bar uses file counts. Partial PR
file lists show how many files have loaded rather than implying complete counts.

Refreshes keep the selected file. While a new revision's files load, the previous diff remains
visible and read-only for the same verified PR and account. Comments and viewed changes wait for the
current revision; a different PR or account never inherits the old diff.

Unsent inline comments in **Changes** survive a desktop or web reload on the same pairing. Dovo
keeps the original range and the draft text. If the base or head changes, use **Choose new lines**
to move the draft to the current diff. When a computer supports post receipts, **Check post status**
reconciles a lost reply before another post. You can discard a saved draft from the original file or
from the saved comments above the file list.

## Stacked pull requests

Desktop and mobile show a stack icon and position when an open PR targets the head branch of a
unique open parent PR in the same repository. PR details show the dependency tree and let you open
other members. Fork-qualified branches remain distinct; ambiguous parents and cycles are excluded.
Overviews prefer native GitHub stack metadata from the requested list page, with no extra requests
for status enrichment or stack discovery. Native positions and total sizes remain accurate across
pages; missing parent/root PR numbers are never invented. Native stack details use the targeted
stack endpoint. Branch inference remains the fallback for other stacks and older GitHub servers;
incomplete inferred catalogs are marked partial, and details may inspect up to ten cached open-PR
pages. Thread indicators use the background watcher's available catalog.

**Stack a PR** opens creation with the parent branch selected. You can also choose a parent in the
creation form. Submission verifies that the parent is still open and its head commit and branch have
not changed, then adds a parent link to the new PR description. The source branch must already
exist; this action does not create commits or branches.

**Ask agent to update stack** refreshes dependencies and opens an editable thread draft. After you
choose an agent and send it, the agent is instructed to restack parent-first, retarget children of
merged parents, run checks and update PRs. The instructions preserve local work, stop on conflicts,
require explicit remote-tip leases for rewritten branches and prohibit merging or closing PRs. Dovo
does not automatically rewrite branches when the button is clicked.

## Experimental pipeline watching

Enable **Pipeline watcher (experimental)** in the computer’s runtime settings on desktop/web or
mobile. This is independent of PR feedback watching and off by default. Writable agents then have
`dovo_task pipeline_watch` beside `pull_request_watch` when both features are enabled.

Agents are instructed to proactively watch relevant CI and release runs after pushing changes,
opening or updating a PR, triggering or rerunning a pipeline, or fixing a failed check, without a
separate monitoring request. They discover provider run IDs once, register those explicit runs, and
register replacement runs after subsequent pushes or reruns. Requests not to monitor take
precedence, and unrelated runs are excluded. Failed registration must be reported as inactive
monitoring, rather than described as an installed watch.

Concurrent refreshes using the same verified forge account can complete independently. A rejected
credential interrupts reads using it and registration requires the configured account to verify.

Use `action: watch, url: "https://github.com/owner/repo/actions/runs/123"` for a direct pipeline
link without a checkout or Studio project. GitHub Actions and GitLab pipeline URLs are supported,
including configured private hosts. GitHub job links select their parent run. URL watches inherit
accounts in the same way as PR watches. Their target repository and verified account identity are
saved without credentials; an account or binding change prevents further target reads until the
watch is registered again. Waiting shows the external repository name and supports stopping it.

For project-based watches, use `action: watch` with `runIds` containing one or more provider run
IDs. Add `repositoryId` to select an editable linked project; otherwise registration uses the
primary project. Dovo uses the selected project’s configured forge and account. Run IDs are scoped
by repository, so identical IDs in different repositories remain independent. Registration adds runs
without replacing existing watches, accepts at most 20 active runs per thread, and returns current
run details. Already-finished runs are returned immediately without queuing another message.
Re-registering an active run preserves its start time and updates its current status; a returned
completion ends that watch without a duplicate queued notification. Explicit registration of a rerun
invalidates older in-flight reads. This watches explicit runs only, never a branch or future runs.

Every two minutes, the runtime checks watched runs using the existing forge adapters and caches.
When a run fails or finishes with an actionable warning, Dovo queues its result once in the same
thread, with available job context and links. Waiting, blocked, paused and postponed runs also queue
an update once per status transition while monitoring continues. An early failed job or step wakes
the thread once per attempt. Studio keeps watching through the final run state and returns the final
failed job links in watch status. Failed jobs are prioritized and available failed step diagnostics
are included. Successful, skipped and cancelled runs finish silently. Completion and queue admission
commit together. Watches survive turns and runtime restarts. Unavailable or stale reads retain
progress and expose an error in status. Agents should finish their turn after registration instead
of keeping a polling loop alive.

Use `action: status` or `action: stop` with an optional pipeline `url`, or the returned watch
`repositoryId` and `runIds`, to select runs; omit selectors to select all watches. Finished threads
with active watches move into **Waiting** on desktop/web and mobile. Failed runs revive them;
success leaves Waiting only when no active watches remain. Paused queues remain paused, and
read-only threads are not awakened. Settling or archiving removes both PR and pipeline watches;
restoring a thread does not resume them. Disabling the feature pauses existing watches and rejects
calls from older sessions; re-enabling resumes monitoring. Changing the thread’s primary project
stops its watches. Removing a linked project or changing its access to read-only stops only that
project’s watches; deleting the thread removes its watch records. Provider content is external data
and does not override thread instructions.

An hourglass marks Waiting threads. An alarm clock marks Snoozed threads.

## Project visibility in the PR overview

Open **PRs → Filters → Projects in overview**. Set each project to **All PRs**, **My PRs**, or
**Hidden**. My PRs shows PRs authored by the account used to read that project. It filters loaded
pages; use Load more for older PRs. If the runtime has no author relationship, Studio omits those
PRs and shows a notice. It does not guess from an author's display name.

Hidden projects do not make PR overview requests. They remain registered. Select one directly in the
repository picker to browse it. Direct PR links still work. **Show all projects** resets the project
choices. These choices save on this device. Copies of the same known repository on other computers
use the same choice. Global PR filters still apply.

Verify with:

```sh
pnpm exec playwright install chromium
node scripts/check-pull-list-layout-browser.mjs
node scripts/check-pr-read-continuity-browser.mjs
node scripts/check-mobile-integration-continuity-browser.mjs
node scripts/check-preference-storage-browser.mjs
node scripts/check-mobile-preference-storage-browser.mjs
```

## PR overview and detail reads

Opening a PR uses its runtime cache. Use **Refresh** to force a provider read immediately. Returning
from the background also revalidates the detail. Desktop and mobile load detail sections when needed
and share live reads for the same runtime, project and account. Unchanged responses keep the current
view and offline snapshot. Saved data remains available when the owning computer is offline.

Running checks update every 10 seconds. Settled checks update every 30 seconds. The description and
stack update every 60 seconds. Provider cache freshness can add to these intervals. The desktop
panel reuses pipeline capabilities for its project and polls settled pipeline summaries every 30
seconds. Running summaries keep a 10-second interval after the next completed poll. The overview
keeps loaded pages in place and periodically checks older pages. If a PR appears on two pages for
the same project, its earlier row supplies the title, checks and other details. A failed page
refresh preserves the last complete list. Account or project changes require the existing source
verification.

See [PR performance verification](performance.md#pr-overview-and-panels-2026-11-11) for protocol
behavior, test commands and measurement limits.
