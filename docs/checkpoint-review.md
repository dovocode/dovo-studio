# Try a change from a saved checkpoint

Open a thread with a saved Git checkpoint. In the top-right menu, choose **Review checkpoints**. For
a model race, the picker lists the current thread's latest checkpoint first, the latest saved
checkpoint from each available competitor, then older checkpoints from this thread. Switch between
them to compare evidence. The original conversation and checkout stay in place.

To give a builder and challenger the same task, [start an engineering team](engineering-teams.md).

## Try two solutions

For a frontend with its own API and temporary database, use
[two running app previews](checkpoint-apps.md). The following steps use a self-contained HTML page.

1. In a disposable Git project, ask each competitor to make a self-contained `dovo-preview.html` at
   the root. Give each version a button that changes the page when clicked.
2. With artifacts enabled, open **Review checkpoints** and choose **Open HTML preview**. Click the
   button. Switch competitors and open the next preview. Check the revision beside each name.
3. On mobile, choose **Mark a point on the preview**, then tap the area to change. Close the preview
   to see the viewport dimensions and coordinates in the feedback field. Add a description.
4. Choose **Draft a change**. Inspect the new draft before sending it. The fork uses the selected
   file snapshot when work starts. Repeating the same request reopens the existing fork and keeps
   subsequent edits. Changing the note or the purpose creates a different fork.

The review field keeps a separate note per checkpoint while the panel stays mounted. Create the
draft to retain the feedback across restarts. A mark records a position in the visible viewport.
Describe any scrolling or interaction needed to reach it.

The preview uses the artifact sandbox. It reads a regular file from Git, first `dovo-preview.html`,
then `index.html`. The limit is 512 KiB. Inline the scripts, styles and assets. Studio does not
install dependencies, start an application server or fetch missing Git objects for this preview. A
separate [race test comparison](performance.md#compare-model-race-checkpoints) excludes candidates
with changed non-source inputs, including HTML. Preview and test eligibility are independent.

## What you can try across the 15 features

| Feature                   | Action and result                                                                                                                                          | Current boundary                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Parallel solutions        | Switch competitors and interact with each saved preview.                                                                                                   | One page at a time or two running Node apps on an opted-in Linux runtime.                                                                      |
| Overnight engineering     | Create [Overnight regression investigation](automations.md#start-with-a-scheduled-example). Review the budget, then enable it on a computer that stays on. | The selected agent needs access to a runnable project.                                                                                         |
| Integration links         | Open a related thread from the report. Compare runs with the same work item, PR URL or thread reference.                                                   | Explicit links and the recent run list. No inference from private conversations.                                                               |
| Time travel               | Choose an earlier checkpoint and prepare an independent change.                                                                                            | Single-project Git snapshots. Omitted files, external state and running processes are not restored.                                            |
| Paired computing          | Select an eligible project under **Test matching HEAD in offline Docker**.                                                                                 | The other computer must already have the exact Git tree at HEAD. The client sends identifiers only.                                            |
| Incident reproduction     | Enter sanitized reproduction steps and choose **Draft a reproduction**. Inspect the failing checks in the draft.                                           | The agent attempts reproduction after you send it. No production capture or automatic access.                                                  |
| Mobile visual review      | Mark a point on the preview and describe the desired change.                                                                                               | The marker records coordinates. It does not identify a source component.                                                                       |
| Learning from corrections | With project memory enabled, enter feedback and choose **Save as project correction**. Undo with **Remove project correction**.                            | One explicit note per checkpoint. A changed note requires a fresh review.                                                                      |
| Project memory            | Inspect saved corrections in project memory from another thread on the same runtime.                                                                       | Uses the existing [memory settings](memory.md). No automatic replication between computers or adoption as a rule.                              |
| Impact analysis           | Check sensitive paths, concurrent edits, earlier failures and direct consumers of changed package manifests or JS and TS source.                           | Heuristics. Node consumer analysis covers up to 32 manifests in the saved tree. Confirm compatibility with real tests.                         |
| Model routing             | Open **Frontier Labs** → **Model scorecard**. Compare verification and cost for a project or computer.                                                     | Advisory. You choose the model.                                                                                                                |
| Workspace recovery        | Run [restore-check](server-setup.md) on a backup. Inspect the result before an actual restore.                                                             | Verifies SQLite and retained history in isolation. Keep separate backups of repositories, worktrees and host configuration.                    |
| Dependency maintenance    | Create **Weekly dependency update** or choose **Draft a dependency update** from a checkpoint.                                                             | One proposed update at a time. No automatic merge or deployment.                                                                               |
| Personal briefing         | Choose **Last 24 hours on this computer** and open an item that needs attention.                                                                           | Turn counts use retained histories. Failed runs use the recent run list. Up to 20 current decisions, uncertain actions and failures are shown. |
| Voice controls            | On a phone with dictation available, choose **Dictate feedback**. Say “Dovo brief me”, “Dovo preview” or “Dovo next checkpoint”.                           | These English commands navigate the review. Other speech becomes editable feedback. Speech cannot send, approve or publish.                    |

## Read the evidence

The scorecard needs at least three verified runs each for two single-model candidates in the
selected scope. A check must match the task and saved revision. Missing, undone and pending
checkpoints cannot earn a pass. A repeated revision within a thread counts once. The recommendation
requires at least a 50% pass rate. For candidates within five percentage points, the runtime looks
for complete pricing and a cost advantage of at least 15%. Different tasks can have different
difficulty. Use a model race for a controlled comparison.

Offline Node tests require the target Linux host to opt in with `DOVO_OFFLINE_NODE_TRIAGE=1` and
have the [Docker image](automations.md#investigate-a-failed-step) available locally. The target
checks its runtime ID and project HEAD before running dependency-free tests on a Git archive. The
returned counts apply to that test run. A mismatch stops the check without transferring files. The
result is displayed in the panel and does not change the thread verdict.

Older runtimes keep their existing controls and legacy scorecards. Pairing and device tokens still
apply, including over HTTP on a LAN or VPN.

## Verify locally

Build the protocol, runtime and API first. The browser check uses two local runtime processes and
temporary repositories. It supplies simulated dictation text. The Docker variant exercises the
actual test runner.

```sh
pnpm --filter @dovo/protocol build
pnpm --filter @dovo/runtime build
pnpm --filter @dovo/api build
pnpm exec vp test packages/runtime/src/http/endpoints/checkpoint-review.test.ts packages/runtime/src/jobs/engineering-starter.test.ts packages/runtime/src/agent-tools/empirical-oracle.test.ts packages/studio-core/src/model-scorecard-view.test.ts apps/api/src/server-cli.test.ts
node scripts/check-mobile-automations-browser.mjs
node scripts/check-race-comparison-browser.mjs
DOVO_OFFLINE_NODE_TRIAGE=1 node scripts/check-race-comparison-browser.mjs
```
