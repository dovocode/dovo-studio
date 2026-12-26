# GitHub pull requests

Dovo performs GitHub operations on the selected runtime host against GitHub's API, using a token
that GitHub CLI (`gh`) mints for the host and account in use. The CLI itself still resolves the
checkout's repository, reads check rollups, reports login status and creates repositories. The
phone, desktop renderer and web client never need a GitHub token. Each registered project can use
its checkout's GitHub remote or an explicitly saved GitHub connection and `owner/repository`
binding.

## Connect a host

In Studio’s **Settings → Source control**, each computer shows its automatic GitHub CLI connection
as well as saved connections. The automatic section lists Git projects without an explicit forge
binding; folders and scratch projects are excluded. Saved GitHub connections list their explicitly
linked projects. Automatic detection does not create a saved connection or change GitHub CLI’s
active account.

Opening the page verifies the account in the runtime’s default context, reusing the existing
credential-keyed account verification cache. **Test connection** forces fresh account verification.
**Test project connection** also resolves that checkout’s effective account and checks repository
and Actions read access. Project checks run only when requested, so opening settings does not fetch
every project’s repository. Checkout-specific CLI configuration can select a different account from
the runtime default. Successful checks show the login, host, repository when applicable and check
time; a later failed check retains the last successful check time while the view remains open.

Authentication, permissions/organization SSO, repository discovery, network and rate-limit failures
have recovery guidance. Account verification alone does not establish repository access, and a
readable repository does not establish write permission or satisfaction of branch rules. Checks use
credentials on their owning runtime and never switch a global login or perform provider writes.

Project connection tests also request one Actions run using the same captured credential. Repository
access and Actions read access are reported separately; successful read access does not promise
rerun/cancel permissions. Automatic pipeline list/detail reads and thread-owned polling preserve the
GitHub quota reserve for interactive use. Explicit UI refresh and initial watch registration remain
interactive. Watch status retains `lastSuccessAt` across failures separately from the last check
time; desktop and mobile waiting panels expose the last successful pipeline poll. Existing persisted
watches without this field show no recorded success until a poll succeeds.

Install Git and GitHub CLI on the runtime machine, then authenticate as the account you want Dovo to
use:

```sh
gh auth login --hostname github.com
gh auth status --hostname github.com
```

For GitHub Enterprise Server, use its hostname in both commands and the saved connection. Dovo
passes the host and repository explicitly so a parent shell's `GH_REPO` or `GH_HOST` cannot redirect
a project operation. A saved connection can select a named `gh` account, a custom wrapper's
non-secret environment selector, or a token from the runtime environment. Each project's binding
controls its GitHub operations; selecting it never switches the global CLI login.

The CLI normally uses the system credential store. On machines without a working credential store,
GitHub CLI can fall back to its own plaintext configuration; inspect `gh auth status` and protect
the runtime user's home directory. Headless deployments can supply the CLI's documented
`GH_TOKEN`/`GITHUB_TOKEN` or enterprise equivalents through their service environment. Do not put
tokens into a repository URL or workspace configuration.

Tokens follow the CLI's own precedence: `GH_TOKEN`/`GITHUB_TOKEN` for github.com and
`GH_ENTERPRISE_TOKEN`/`GITHUB_ENTERPRISE_TOKEN` for other hosts win; otherwise Dovo runs
`gh auth token --hostname HOST` in the project's checkout, so per-directory CLI configuration still
selects the account, and `--user LOGIN` for a saved connection's named account. A minted token is
reused for five minutes and dropped when GitHub rejects it, so a new login applies on the next
request. Conditional requests reuse responses that GitHub reports unchanged, which do not count
against the quota.

Dovo namespaces PR caches by repository, host, active account and an opaque fingerprint of relevant
token environment variables. Successful account checks share a runtime-private, credential-keyed
cache for up to ten minutes, including concurrent identity discovery and reads of other
repositories. Every request still captures its credential and validates the project/connection
binding; changed credentials or connection revisions cannot reuse another account's verification.
Explicit refresh rechecks the account immediately; use it after `gh auth switch`. Authentication
rejection invalidates all contexts sharing that verification, and failed account checks are never
cached.

GitHub response headers update separate REST (core) and GraphQL budgets for each host and actual
credential. CLI repository/PR reads share the GraphQL budget with API calls. An exhausted GraphQL
budget does not pause REST pipeline requests; secondary limits still pause both. Dovo honors the
response's reset time or Retry-After, reads only the failed resource's reset from `/rate_limit` when
neither is available, and uses a one-minute pause if GitHub cannot report a reset. HTTP 200 GraphQL
rate-limit errors are handled too. Background refreshes pause below ten percent (at least 50
requests/points), keeping capacity for interactive reads and actions. Cached data stays available.

Checkout repository discovery shares concurrent reads and reuses successful metadata for ten
minutes. Changes to Git configuration, branch, credential, CLI environment or executable invalidate
it. Unchanged metadata remains usable during a rate-limit pause. Account verification and binding
checks still apply on every source-context read. Refreshing pipeline data reuses this metadata
instead of rediscovering the same repository through GraphQL.

Successful Git and GitHub reads do not create persistent command activity, including repository
discovery, authentication checks, REST GETs and GraphQL queries. Failures, mutations and commands
that cannot be confidently classified retain their audit records. API failures and mutations include
the endpoint, method, foreground/background flag and each response's quota information when GitHub
reports it. These diagnostics expire after seven days and contain no tokens, request bodies or query
variables. Rate-limit coordination still observes successful responses in memory without issuing
additional API requests.

## PR status panel

Desktop, web and mobile show a status panel at the top of each PR detail. The header shows merge
readiness from the provider and one main action for the next step: **Mark ready for review** on a
draft, **Update branch** when the provider requires it, **Merge** when the PR is ready, **Reopen
pull request** on a closed PR, and **Review** in all other cases. Every other supported action is in
the **PR actions** menu. The actions use the existing dialogs and confirmation rules.

Select **Checks** to open check reports. Select **Comments** to open the first unresolved code
thread, or activity when no code comments are loaded. Select **Approvals** to open review activity.
Check bars show passed, failed, pending and other results. Comment bars count review threads once,
including replies. Approval bars show the latest submitted decisions and requested reviewers. These
bars describe known data; they do not claim a percentage of required approvals. Missing resolution
metadata stays unknown. Empty and unloaded sections stay neutral. Saved and offline values carry a
saved label; failed sections show unavailable.

The panel adds no requests or polling. Desktop uses its existing check-report read. Mobile keeps
check and discussion reads lazy and shows provider summaries until those sections load. Account,
destination and commit matching still control which section data can appear together.

Checks show separate running, queued and pending counts. If the provider reports pending CI before
reports arrive, the panel shows **CI pending · waiting for check reports**. Completed reports alone
do not clear this state. Desktop also uses already loaded, fresh pipeline runs for the exact PR head
commit. A pending run keeps the panel waiting even when the provider's aggregate status says passed.
Failed reports take priority. Saved runs do not establish current pipeline status.

Pipeline links in threads and PRs open the built-in viewer in a dialog on desktop, web and mobile.
The current page and draft stay in place. Select **Open details** to go to the full viewer, or
**Open URL** to open the provider page. Each reported job shows one progress block per step in the
workflow graph and job header. Colors show step status; the count includes finished and skipped
steps. Unknown steps stay neutral. Jobs without step data show **Steps not reported**. This view
uses existing pipeline reads.

Verify with:

```sh
pnpm exec playwright install chromium
pnpm --filter @dovo/protocol build
pnpm exec vp test packages/protocol/src/scm/pulls/pull-readiness.test.ts packages/protocol/src/scm/pulls/pull-sections.test.ts
node scripts/check-pull-readiness-browser.mjs
node scripts/check-pull-workspace-browser.mjs
node scripts/check-pull-stability-browser.mjs
node scripts/check-mobile-pull-handoff-browser.mjs
node scripts/check-pull-pipelines-browser.mjs
node scripts/check-section-thread-browser.mjs
node scripts/check-mobile-integration-continuity-browser.mjs
```

The panel check saves desktop and mobile screenshots under `work/pr-readiness`. Browser checks use
real React components, provider fixtures and mocked native presentation. They do not verify a
physical iPhone or live provider writes. The workspace checks use existing built desktop CSS.

## Loading and caching PR details

Overview loads the PR header and description first. Status summaries and stack discovery load
independently. Files load when Changes opens, detailed checks and annotations when Checks opens, and
discussion when its activity, review or code-comment views need it. A slow or unavailable section
has its own loading state, warning and refresh control; it does not block the description or discard
other loaded sections.

The runtime stores each section separately in SQLite and shares concurrent requests for the same
section and verified account. Overview, status, discussion, checks and stack caches are fresh for
one minute; files for five minutes. Expired entries appear immediately while refreshing in the
background. Explicit refresh waits for a fresh read. Failed refreshes retain cached content with a
visible warning; an explicit retry bypasses the normal failure backoff. Writes invalidate the PR's
sections and lists across remembered checkout/account aliases, including after a restart.

Clients also retain sections for offline use. Files, comments and checks are combined only when
their PR URL, destination, head and base commits match Overview. A section that discovers a new
revision refreshes Overview; patches are withheld when a push happens during file pagination. Each
runtime still verifies the selected reader before serving its cache. Routed reads retain the
original runtime's destination, and writes remain on that original runtime.

The detail endpoint accepts an optional `section` and expected `revision` (`headSha:baseSha`).
Callers without a section retain the existing complete-detail response. Other forge providers
currently use their complete-detail adapter for section reads; the reduced GitHub API work described
above applies to GitHub.

## Projects on multiple computers

PR lists and open PR details keep their selected computer and verified account. If that computer is
offline, saved content stays visible and reads wait for it to reconnect. The client does not
silently use another computer with the same remote repository and account. An explicit source choice
can select another checkout. GitHub credentials stay on each runtime.

Project filters still include matching checkouts on other computers. Clients group matching remote
repositories, but keep the selected source's account and destination. The remote host is part of the
identity, so forks and repositories on different hosts remain separate.

Each guarded read, including later pages, checks the source's captured credential, verified account
and destination. An unchanged credential can reuse the account verification described above. If a
saved source is rebound to another repository without changing its source scope, recovery stops.
Refresh the project's binding or explicitly choose its source to accept the new binding.

Comments, edits, merges, task creation and drafts keep the original runtime and destination. These
actions remain unavailable while that runtime is offline. Thread-owned watches also stay on their
owning runtime. Explicit PR delegation retains its existing account and permission checks. See
[Owner-scoped threads](owner-scoped-threads.md) for connection and cache behavior.

Choose a specific project in the PR filter to use that checkout and its configured account. PR rows
keep that source's personal relationship flags; flags from different accounts are never combined.
Credentials and PR caches remain isolated by account on each runtime.

The PR category bar stays visible. **Filters** expands search, repository, state, sorting, draft and
attention controls; its badge counts active non-default controls while collapsed. Author profile
pictures appear beside author names in the list and details, with initials when an image is missing
or fails to load. Avatars use the forge-provided URL without extra API reads.

GitHub PR overviews use one basic list request per project/page, including author avatar URLs. They
use GitHub's native stack ID, number, position, size and base directly from that response. Parent
links are shown only when those members are present on the page. Branch inference remains available
for non-native stacks and older GitHub servers. Checks and review decisions load in PR details;
native stack details use one targeted stack endpoint instead of scanning PR list pages. Author,
assignment and direct review-request filters use basic response fields and the verified login. Team
review requests and participation that cannot be established from that response remain unknown.

Desktop and mobile automatically refresh only page one; **Load more** fetches subsequent pages on
demand. The runtime list cache returns saved data immediately and refreshes expired entries on
request. There is no independent background list timer: closing the view or moving its reader stops
that client's listing demand. Each runtime still watches its own tasks' linked PRs for status
changes and automatic settlement; those watches share local caches and count as background work for
the quota reserve above.

## Permissions

The runtime account needs access to the repository. Fine-grained token permissions depend on the
action:

| Workflow                                            | Repository permission                         |
| --------------------------------------------------- | --------------------------------------------- |
| Read PRs, reviews and comments                      | Pull requests: read                           |
| Create/edit PRs, comment, review, request reviewers | Pull requests: write                          |
| Merge PRs                                           | Contents: write, plus repository branch rules |
| Read check output and annotations                   | Checks: read                                  |
| Open private GitHub Actions job logs                | Actions: read                                 |

Organization SSO, repository roles and branch rules still apply. A supported action is not a grant
of permission. GitHub decides whether an account may perform it, and failures remain visible in the
form. Thread resolution also checks GitHub's current viewer permission before submission.

## Review and author workflows

- Create a PR from explicit existing remote head/base branches, optionally as a draft. Creation does
  not push commits or create forks automatically.
- Edit the PR title, description and base; close or reopen it.
- Post a discussion comment, submit approval, request changes, or submit a review comment. Reviews
  are attached to the head commit being displayed. Comments and change requests require a body; an
  approval may be empty.
- Add inline comments on selected old/new lines or ranges. Replies target the original comment in
  the thread, including when replying to an existing reply.
- Resolve or reopen review threads where GitHub permits it. Outdated and resolved state are kept
  separate from review approval.
- Request, re-request or remove review requests for users and team slugs. Other reviewers remain
  unchanged.
- Inspect check summaries, details and file/line annotations. A failed annotation request leaves the
  check's status and available output visible. Full job logs remain on the check's external page;
  Dovo does not download every log while opening a PR.
- Merge using an enabled repository method and the displayed head SHA. The provider must confirm the
  merge; a pending check, branch restriction or changed head is not reported as success.

Every mutating action checks the current head against the displayed revision. A changed head asks
you to refresh rather than applying an action to new code silently. Merge additionally sends the
expected SHA in the GitHub request. If a connection fails after submission, refresh and inspect the
PR before retrying: Dovo does not automatically replay external writes.

## Current limits

Review submission is immediate; collecting several comments into a server-side pending review,
editing existing comment bodies and dismissing reviews are not exposed by the current action
contract. Merge queue and auto-merge management remain on GitHub. “No merge conflicts” describes Git
compatibility, not satisfaction of branch protection or review rules.

Team review requests are not treated as a definite negative for the signed-in user when team
membership is unavailable. Direct user requests drive personalized prioritization; Dovo does not
infer membership from a team name. Large PRs and insufficient scopes can produce partial results;
the missing sections are reported and previously cached sections remain available.

## References

- [GitHub CLI authentication](https://cli.github.com/manual/gh_auth_login)
- [Pull request reviews](https://docs.github.com/en/rest/pulls/reviews)
- [Review comments and replies](https://docs.github.com/en/rest/pulls/comments)
- [Review requests](https://docs.github.com/en/rest/pulls/review-requests)
- [GraphQL review threads](https://docs.github.com/en/graphql/reference/pulls)
- [Pull requests and merging](https://docs.github.com/en/rest/pulls/pulls)
- [Check runs and annotations](https://docs.github.com/en/rest/checks/runs)

## GitHub Event Streams (experimental)

Open **Settings → Pull requests & pipelines** for the computer that owns the thread. Enable **PR
feedback watcher** and **GitHub Event Streams (experimental)**, then watch a GitHub.com PR. The
second switch defaults to off and applies to existing watches too. The runtime uses the watch’s
GitHub account, which needs access to GitHub’s Event Streams preview.

A review, completed check suite, new head commit, merge conflict or PR state change triggers a fresh
check of the watched PR. The runtime also checks when the stream connects. Regular PR checks
continue during outages and cover conversation comments and commit statuses. If GitHub declines the
subscription, the thread’s activity records the HTTP status and the watch continues polling.

Turn the stream switch off to close the connections and keep the watches. GitHub can reuse the same
subscription across clients, so Dovo leaves it to expire after 24 hours. Turn the switch back on to
retry after gaining preview access.
[GitHub Event Streams guide](https://docs.github.com/en/integrations/how-tos/using-github-event-streams)

## PR babysitting

Open **Settings → Pull requests & pipelines** on desktop or mobile. Select the owning computer.
Enable **PR babysitting**. The setting is off by default. Enabling it also enables the PR feedback
watcher. This permits agent runs, tests and pushes for the thread's authorized task and uses agent
tokens. Merge approval stays manual.

Dovo can follow an open PR on the editing thread's primary branch or on a branch in another
repository the thread updated. For an editable linked project, Dovo uses saved file changes on that
branch. For a checkout outside the linked projects, Dovo checks a successful Git commit or push from
the thread against the open PR's repository, branch and commit. Dovo can verify ordinary provider
shell commands and completed Dovo terminal checks. The owning computer keeps the evidence. Enable
babysitting before the turn starts to capture these updates. The thread must have access through a
configured forge account. A clone or a PR URL alone does not qualify. Dovo excludes Bots, review
checkouts, read-only threads, paused queues and settled or archived threads. A child thread that
shares its parent's checkout does not start its own watch when the parent already has one for that
PR, even if the parent's watch is stopped, paused or closed. A child in its own worktree does. An
agent can also register an authorized PR through `pull_request_watch`. A watch for an unrelated
branch only reports feedback. The thread's project information shows the current babysitting status.
Stop its PR watch there to opt out for that thread. Stopped watches survive restarts and do not
start again on their own.

The runtime checks active PRs every 30 seconds while babysitting is enabled. Normal feedback
watching keeps its two-minute interval. New check failures, review feedback, conflicts and target
branch changes wake the thread's agent. Passing checks produce one readiness update per changed
state. Missing or failed reads never establish success. A readiness update also needs a known review
decision and a resolved state for every review thread. Requested changes or an unresolved thread
block it. If the forge does not report a review decision, the status shows **review state
unavailable** and no readiness update is sent. On GitHub, each feedback read fetches the review
decision and review threads. A null decision means the target branch requires no review. Ten
consecutive feedback-only wakeups pause babysitting to stop reply loops. The agent reports the pause
and does not restart on its own. After you review the loop, ask the agent in that thread to watch
the PR again. It restarts the watch with `pull_request_watch` (`action: "watch"` and the PR URL),
which resets the wakeup count.

For GitHub, Dovo reads the comparison against the current target branch. When the PR is behind and
the thread is idle, it uses GitHub's **Update branch** action. It requests `MERGE` and sends
`expectedHeadOid`. It does not run a local rebase or force-push. The same Update branch action is
available in the PR action menu on desktop and mobile when GitHub permits it. Published commits stay
intact. Repository rules decide whether approvals remain valid.

After a server update, the agent must fetch and synchronize its checkout before making more fixes.
It must retain local commits and uncommitted work. GitHub accepts an update before it creates the
merge commit, so Dovo waits for the new PR head and then wakes the agent once. This can take a few
minutes. If another event wakes the agent first, the message says that the update is pending. If the
head has not changed after 10 minutes, Dovo wakes the agent once with a warning. A blocked or
uncertain update wakes the agent at once. Dovo does not repeat the same mutation for the same
head/target pair. Refresh the PR and explicitly restart its watch to retry that pair. A missing
action is checked again without replaying an issued mutation. Mutation outcomes survive queue
admission failures. Disabling babysitting during an update retains its outcome and does not queue
new fix work. Other forges retain CI/review monitoring; Dovo reports when branch freshness or the
server update action is unavailable.

This follows the durable-watch and expected-head update approach in T3 Code, inspected at
`4fd40e1a`: `apps/server/src/orchestration-v2/pullRequestWatch.ts` and
`packages/source-control-github/src/server/GitHubPullRequestApi.ts`. No T3 skill is required.

Verification:

```sh
pnpm exec vp test packages/runtime/src/scm/tasks/pull-request-watch.test.ts packages/runtime/src/scm/forges/providers/github-lifecycle.test.ts
pnpm --filter @dovo/runtime... -r build
pnpm exec playwright install chromium
node scripts/check-runtime-settings-browser.mjs
node scripts/check-mobile-settings-layout-browser.mjs --navigation-only
node scripts/check-pull-stability-browser.mjs
node scripts/check-mobile-integration-continuity-browser.mjs
```

Tests cover mocked GitHub mutation boundaries and real local runtime queues. They do not change a
live PR or prove that a repository will retain approvals. Native mobile layout still needs device
verification.
