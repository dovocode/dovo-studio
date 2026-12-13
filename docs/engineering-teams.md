# Give a builder and challenger the same objective

Open **Review checkpoints** in a paired thread on desktop, web or mobile. Choose a saved checkpoint,
enter a testable objective in **Feedback or steps to reproduce**, then choose **Start engineering
team**. This starts two paid or local agent sessions. Use a disposable project with synthetic data
for your first run.

For a small example, save `sum.js` containing `module.exports = (a,b) => a - b`. Ask the team to
make the exported function add two numbers, including a negative number. Check both worktrees. The
builder should change the function. The challenger should add `dovo-challenge.test.cjs` with a
failing example using Node's built-in test runner.

## Prepare the runtime

- Use Linux with local Docker, a cached `node:26.13.1-trixie-slim` image and
  `DOVO_OFFLINE_NODE_TRIAGE=1`. Restart the runtime after changing this setting. Older runtimes and
  hosts with checks disabled hide the team controls.
- Choose a primary thread with a complete single-project Git checkpoint. Resolve uncertain external
  actions first. Use an agent allowed to edit the worktree with approval. For Codex choose workspace
  write access. Read-only and plan-mode threads cannot start the team.
- The agents inherit conversation history and provider settings. They work in separate Git
  worktrees. Only the test runner has guaranteed offline Docker isolation. A worktree alone does not
  prevent network access or changes elsewhere. Review agent permissions, sandbox settings, files and
  project memory before starting.

## Read the evidence

1. **Open builder** and **Open challenger** show the two threads. The builder may change JS or TS
   source. The challenger may add only the named test file. No dependency installation runs in the
   verifier. React Native, Next.js and NestJS projects that need installed dependencies require
   separate project checks.
2. The runtime uses a temporary Git index to combine the test with each saved tree. The new test
   must fail by itself and the combined suite must fail on the original. The combined suite must run
   the same test names and counts on the candidate. A passing candidate must also pass the new test
   by itself and the combined suite a second time.
3. On failure, the builder can receive one repair request containing the test, revision IDs, counts
   and a proposed domain check. Each worker has a budget of up to 25,000 reported tokens and 15
   minutes. A lower thread budget carries over. Usage can arrive late. Budget checks gate repair.
   The coordinator cancels its own active turns at 15 minutes. It allows one team at a time per
   runtime.
4. Review the counts, the actual assertion and both diffs. A passing test may cover only part of
   your objective. The fix and test stay in separate worktrees. You decide what to combine, publish
   or discard. **Stop team** keeps the threads. Close and reopen checkpoint review to retrieve the
   latest run for that checkpoint. After interruption, **Recheck saved work** verifies completed
   checkpoints without sending another agent message.
5. After a successful repair, inspect the challenger's proposed instruction. **Approve specialist**
   saves it for this project. **Start with specialist** explicitly includes the instruction on a
   later run. **Remove specialist** stops future use. The proposal is a reusable prompt rule. A
   single successful repair cannot establish that the rule caused the improvement.

## Use the other controls

| Goal                            | What to try                                                                                                                             | Scope                                                                                                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route the builder               | Choose **Start with** and a recommended model. Inspect verified runs and available historical cost.                                     | Requires at least three verified runs per model and two comparable models. Only a configured model on the same provider and endpoint can replace the builder model. |
| Carry project knowledge forward | Enable project memory. Add a relevant rule and check the worker prompt.                                                                 | Up to three matching active entries from the first memory page, the checkpoint correction, linked issue title, same-project thread labels and linked run summaries. |
| Check downstream effects        | Change a shared TypeScript module and inspect the consumer list.                                                                        | Nearest package manifest and direct declared dependencies within the saved tree, up to 32 manifests.                                                                |
| Try an app                      | Start an [app preview](checkpoint-apps.md) and choose **Check phone and desktop widths**.                                               | Chromium measures overflow and accessible button names. Add findings to the note before drafting a fix.                                                             |
| Compare computers               | Under **Test matching HEAD in offline Docker**, choose **Compare with this checkpoint** for a paired project.                           | The target must have the same tree at HEAD. The client compares test name hashes and result counts. Equal counts cannot establish that individual failures match.   |
| Review the day                  | Open **Last 24 hours on this computer**.                                                                                                | Decisions, uncertain writes, failed threads and up to ten recent team results. Changed worker evidence loses its verified status on refresh.                        |
| Schedule ongoing work           | Create **Continuous code maintenance** or **Product discovery review** in [Automations](automations.md#start-with-a-scheduled-example). | Paused by default. Discovery asks an agent to cite local examples and propose an experiment for review. No automatic customer contact.                              |

## Run the checks

Use the repository's pinned Node and pnpm versions. The browser check needs local sandboxed
Chromium. It drives two paired runtimes with scripted agents.

```sh
pnpm --filter @dovo/runtime... -r build
DOVO_OFFLINE_NODE_TRIAGE=1 pnpm exec vp test packages/runtime/src/http/endpoints/engineering-team.test.ts
DOVO_CHECKPOINT_APPS=1 DOVO_OFFLINE_NODE_TRIAGE=1 node scripts/check-race-comparison-browser.mjs
node scripts/check-race-comparison-browser.mjs
```

For trusted, repeatable worktree benchmarks, the paired `POST /api/tasks/quantum-benchmark` endpoint
accepts `repetitions` of 1 or 20. The default runs each command once. Results include elapsed time
and successful sample count. Only 20 successful runs produce a nearest-rank 95th percentile. A
failure ends sampling for that candidate. Memory and visual differences remain absent when
unmeasured.
