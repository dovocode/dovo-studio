# Queue, steer and agent questions

On desktop and web, pasting text with an image preview from a document inserts the text in the
composer. Use **Copy image** or paste a copied image file to attach the image.

## Native goals

Claude and Codex threads support these commands on desktop, web and mobile:

| Command                  | Action                                               |
| ------------------------ | ---------------------------------------------------- |
| `/goal <objective>`      | Set a goal and start work.                           |
| `/goal`                  | Show the goal saved in the current provider session. |
| `/goal edit <objective>` | Replace the objective and start work.                |
| `/goal clear`            | Remove the goal without starting model work.         |
| `/goal pause`            | Pause a Codex goal without starting model work.      |
| `/goal resume`           | Resume a Codex goal and start work.                  |

Objectives can contain up to 4,000 characters. Select `/goal` in the command menu to insert it, then
type the objective. Selecting the command does not send the draft. Send attachments in a separate
message. Queue goal commands as separate turns; they cannot steer a running turn.

The provider saves the goal with its session. Studio does not copy goals between providers or start
a separate goal loop. **Start fresh**, a provider change, or a session replacement creates a new
session; it does not move the old goal. Use `/goal` to inspect the current session. The provider
controls its goal checks, usage limits, and continuation. Studio keeps Codex goal continuations in
the same run. Output, questions and steering follow the current Codex turn. Stop interrupts the run.
`/goal pause` pauses the saved goal. Claude has no native pause/resume command. Send a message to
continue its session or use `/goal clear` to remove the goal.

Update Codex or Claude Code on the thread computer if native goals are unavailable. Studio checks
Claude's built-in command catalog before it sends the command. Codex uses the native app-server goal
API. Codex starts work when you set or resume a goal. If Codex reports an active goal after a turn
ends, Studio waits up to two seconds for the next native turn. That wait does not limit a running
turn. Goal commands do not replace an exhausted session during context recovery.

OpenCode restores all saved continuation events after a connection loss before it checks whether the
goal run has ended. Reconnecting does not send the prompt again.

For an ordinary message, Studio can retry once with saved conversation history if the provider
reports that its context is full or the requested session is missing. Connection timeouts and
session read errors keep the saved session ID available for the next attempt.

Run the command and provider checks with:

```sh
pnpm exec vp test packages/protocol/src/conversation/workflow/goal-command.test.ts packages/runtime/src/agents/providers/codex/codex-goal.test.ts packages/runtime/src/agents/providers/codex/codex-lifecycle.test.ts packages/runtime/src/agents/providers/claude/claude.test.ts packages/runtime/src/agents/execution/handover.test.ts packages/runtime/src/agents/tasks/tasks.test.ts
pnpm exec playwright install chromium
node scripts/check-rich-composer-browser.mjs
node scripts/check-mobile-file-mentions-browser.mjs
```

The browser checks use actual composer components with mocked network/native controls. Local native
checks used Codex 0.167.0 for goal persistence across process restarts, pause and clear, and Claude
Code 2.1.319 for built-in command discovery and local goal output. These checks do not establish
physical iOS behavior or completion of an autonomous goal against a live model.

## Attachments and queues

Images in chat can be edited and attached to the active composer on desktop and mobile. Use **Edit &
attach** on a sent attachment, or the edit icon in an image preview on mobile. This also works for
tool screenshots, generated images and inline images. Saving creates a new attachment; the original
message and image stay intact. Cancel leaves the draft unchanged. If a queued message is being
edited, the new image joins that draft. Animated images are edited as a still frame. External image
hosts must allow downloading the image (and browser access on desktop/web).

If an edit to a draft image fails to upload, the original stays in the draft. Use the retry control
to upload the edited file again. A successful retry replaces the original image.

Running threads keep unread title styling, including while saving changes. Viewing a running chat
does not mark it read; its completed response must be viewed first. A successful completed turn
shows **Done** in the task list until you view its chat. Read status syncs across your connected
devices. A later completion shows Done again; opening a list, keeping the app in the background, or
viewing a different mobile task pane does not clear it. This does not settle the task. Failed tasks
show a failure indicator, and a branch icon identifies task worktrees.

If the reply finished but saving changes failed, **Retry saving changes** finishes the same turn.
The reply and its outcome stay in that conversation. Queued follow-ups stay paused until you resume
them. A read-only child can finish this retry even if its turn has no Git checkpoint. Finish saving
before switching the thread's harness or moving the thread to another computer.

Right-click a desktop task (or press Shift+F10 on its row) for task actions, including rename,
pinning, snooze, settle/reopen, read/unread, project filtering and copying task details. Marking the
open chat unread closes its conversation so it stays unread until you open it again. Task actions
target the computer that owns the thread, including in the unified list.

Answer or dismiss a pending question in the thread or its subthreads before settling it. When the
thread list offers **Undo** for Settle or Snooze, the runtime keeps the Undo record for 30 seconds,
including across a runtime restart. A change to the affected thread or subthread lifecycle can
invalidate Undo before the deadline.

Open **…** on a queued message on desktop, web or mobile to move it earlier or later, pause or
resume it, edit it, duplicate it, send it immediately, remove it or return it to the composer. The
trash icon also removes the message directly.

Choose **Send immediately** to run just that message while the agent is idle. Its files, Plan choice
and turn settings stay with it. Other messages keep their order and stay paused. **Resume** runs the
queue from the front. During a turn, **Send immediately** uses **Steer** for that turn. Messages
with Plan or their own turn settings need a separate turn. The action requires a connection. Older
computers keep the existing steering and queue controls.

While an agent runs, write a message to reveal **Queue** and **Steer**. **Stop** stays available.
Stop errors stay with the current run until it ends. Retry errors clear when the failure they refer
to is resolved. Earlier turn details remain available in the conversation.

- **Queue** saves the message for a separate turn after current work finishes. Reorder or remove
  pending messages in the queue. Pausing prevents automatic follow-ups; Stop also pauses the queue.
- **Steer** sends guidance into an active turn using native steering when the provider supports it.
  Harnesses without native steering interrupt and resume with that instruction first. A finished
  turn cannot be steered: send a follow-up instead.
- Message IDs deduplicate retries. When native steering cannot be confirmed, the instruction remains
  queued and paused with an explanation. Check the conversation before explicitly resuming it; a
  lost harness acknowledgement cannot establish whether it received the input.

On mobile, an edit to a queued message keeps its own draft, including attached files and turn
settings. Leave the thread and reopen it to continue editing. The ordinary composer draft stays
separate. If the save reply is lost, Dovo checks the current queue. It clears the edit only after
the computer confirms the save and you have made no newer changes. If the original message is
unchanged, you can try Save again. If the message changed, started or was removed, your edit stays
in the composer. Copy the text if you still need it, then select **Cancel edit** to return to the
ordinary draft. Dovo does not send these edits again on reconnect without your action.

Changing the model or reasoning while a turn runs applies to the queued message and all following
turns. The active turn keeps its original model. The new model becomes this thread's default when
that queued turn starts, so removing, pausing or reordering messages cannot change earlier turns.
Later queued messages without their own model choice inherit the new default. The choice survives
reconnecting and runtime restarts and does not change project defaults or saved agents. Other
per-message harness settings, such as permissions, stay scoped to that message. Older runtimes
without persistent turn-model support retain their one-turn behavior.

The reasoning picker uses options for the selected model. **Provider default** leaves the effort
choice to the harness. OpenCode v2 applies a selected variant to the project's default model when
you leave the model on **Provider default**. The picker shows variants when OpenCode reports a
default model. ACP checks the model and reasoning values that the agent reports after a change. If
the agent keeps the old value, Studio reports the error before it sends the prompt.

On startup, Studio briefly waits for OpenCode v2 to populate an initially empty model catalog.

**Try again** sends the original request, attachments, and any access settings set for that turn.
Choosing another model resets reasoning and service tier to their defaults for that model.

Steering a queued follow-up keeps its original message ID. Provider acknowledgement moves it into
the conversation atomically; a failed or unconfirmed handoff leaves the original in a paused queue.
Desktop and mobile hide queued messages already present in history, including while a newer queue
snapshot is still in transit.

For Codex 0.161.0 and newer, Dovo enables the experimental `features.instant_interrupt` flag on new
and resumed threads while using native `turn/steer`. Older or unrecognized Codex versions retain
their existing native steering behavior.

Claude steering sends a user message with `priority: "now"` into the existing SDK query, retaining
the process, session and Dovo turn. Running root-owned foreground subagents move to the background
first so they can continue. Backgrounding waits at most five seconds; a refusal, error or timeout
still allows the instruction through. Nested agents stay with their owner. Claude's
`aborted_streaming` and `aborted_tools` results after steering are intermediate segments; their
token usage contributes to the completed turn. Stop still cancels the active query. If the turn
finishes while subagents are moving, the instruction stays queued for an explicit follow-up.

Codex/Astra choice forms include option descriptions, custom answers and secret fields. The
harness's `isBlocking` flag determines whether the composer waits for an answer. Non-blocking
questions remain answerable while the agent works and the composer accepts queueing or steering.
Older harnesses that omit the flag retain blocking behavior. An unanswered form does not imply
approval or an automatic choice. Ordinary questions cleared by the harness or turn completion are
dismissed without invented answers. Astra’s `agentMessage.questions` forms remain available after
completion; answers steer an active turn or become a follow-up when it finishes. Declining sends an
explicit decline. Stop and runtime shutdown dismiss pending forms without sending a response.
Blocking questions take precedence when multiple requests are pending.

Permission requests show the command, working folder, and other details the agent supplied. Select
**Full JSON** to switch between those fields and the original request. Use the copy button to copy
the entire command or JSON, even if only part of it is visible. The desktop popup keeps the
decisions and **Open thread** visible while you scroll the details. **Allow once** and **Deny** sit
together. Session and project choices appear when the runtime offers them.

When several requests are waiting, the thread shows their count. On desktop and web, the list
scrolls above the composer. **Open thread** in the desktop popup focuses the matching approval or
question in its thread. If an approval has closed, the thread says it is no longer pending.

On desktop and web, focus the approval card to use `Y` or `Enter` for **Allow once** and `N` for
**Deny**. The details and buttons have their own keyboard controls. An offline popup disables
decisions until the computer reconnects.

Mobile search keeps results from reachable computers if a search fails on another computer. Select
**Retry search on [computer]** to repeat the search on that computer.

The regular `dovo_task ask_question` tool provides structured questions for providers without a
usable native question interface, including normal Cursor sessions. It is independent of Studio
Tools. Supply a stable `key`, `title`, and `questions` with unique IDs, choices and/or custom input.
The tool returns immediately with the question ID and pending status. The user can answer on desktop
or mobile; the answer steers an active turn when supported or becomes a follow-up. If work depends
on the answer, finish the turn and wait for that follow-up instead of polling. Retrying the same key
within a turn reuses the card; a different question needs a new key. Decline is explicit, and Stop
or runtime shutdown cancels pending cards. Answers become conversation messages: do not request
secrets through this tool. Native blocking questions retain their separate secret-input support.

The regular `dovo_task todos` tool reads (`action: "list"`) or replaces (`action: "set", items`) the
thread's shared checklist. Items have `text` and `status`: `pending`, `in-progress` or `completed`.
An empty list clears it. It supports up to 100 entries and does not mark the thread complete. Codex
native plan updates, successful Claude `TodoWrite` and task-tool updates, Muse native todos,
OpenCode todo snapshots, ACP/Grok plans and successful Mistral Vibe todo results feed the same
checklist. Prefer the provider's native tools where available; do not maintain a parallel list with
the fallback tool. Parent checklists exclude native child progress. Desktop and mobile attach the
checklist to the composer. When queued messages and a checklist both exist, **Queue** and
**Checklist** tabs share that bar. Switching tabs preserves unsaved queue edits. Lists scroll within
a bounded area so the composer stays reachable. The bar can be collapsed while its counts and
progress remain visible. New questions or approval requests for the thread collapse both panels
automatically; selecting a tab or expanding the bar reopens them without losing queue edits.

When the thread stops with work left, both clients label the list **Unfinished** and stop its
running indicator without marking items complete. Unfinished lists survive provider-session
replacement and are included as progress context on the next turn. The agent reconciles that list
with the latest request; the list itself never authorizes more work. After every turn, the runtime
automatically removes completed entries, including after failure or Stop and before the next queued
turn. Pending and in-progress entries retain their order and IDs. An all-completed checklist
disappears. Expanded checklists also offer **Clear checklist** on desktop and mobile, with a
confirmation before removing unfinished items. Clearing is saved on the thread, leaves messages and
the queue intact, and rejects changes made since confirmation. An active agent can publish new
checklist items after a manual clear.

Codex native image generation and image viewing appear as tool activity with image previews on
desktop and mobile. Previews stay visible when work is folded. Generated raster data stays on the
runtime; clients receive task/event references and request thumbnails or larger previews from that
computer. Native file-backed images authorize only the path recorded by the completed event,
including outputs outside the checkout. Pairing and thread ownership are required; clients cannot
substitute a path.

Both regular tools are restricted to their own active thread/run. Runtime authorization permits them
for read-only agents because they affect conversation and progress, not project access. Provider
restrictions still apply: for example, Cursor's read-only mode excludes all MCP tools.

Answer validation happens before delivery; secrets are redacted in question history. An identical
answer retry is acknowledged for the most recent 256 answers within the running runtime. Conflicting
answers and replies to cancelled questions are rejected. Pending forms and retry acknowledgements
are not restored after a runtime restart.

The desktop composer groups harness, model, reasoning, service tier and Daybreak in one picker. An
icon rail on the left chooses which harness to browse, and a dot marks the one the thread uses. The
models take one line each, and the reasoning levels have their own column beside them. In a narrow
pane that column becomes a strip below the models. Hover a model to read its description. Fast is
indicated with a bolt and only enabled when advertised by the current Codex harness/model. Access
has a separate menu with descriptions of each supported permission mode.

New tasks start with an explicit project and host device choice, even when only one device is
connected. Desktop lists projects under their host; mobile chooses the device, then its project.
Offline devices cannot start tasks. The chat opens as an unsent draft, where you choose the agent
and checkout before submitting the first message.

Choose a built-in provider or a saved custom agent from the composer's **Agent and model** picker
(**Agent & model** on mobile). Custom agents bring their instructions, connection, skills and MCP
servers. On mobile, the model and reasoning show as one small line inside the composer. Select the
composer, or that line, to show the model and access buttons below it. Changing the model, reasoning
or access keeps the custom agent selected and applies to this task only. On desktop, **Use
[provider] directly** switches back to a fresh built-in configuration; on mobile, select the
built-in agent in the same picker. Reselecting the current custom agent keeps its task-specific
settings.

Tasks opened from a PR also start as unsent drafts, with “I want to work on this PR.” and the PR
link in the composer. Choose the agent and edit the message before sending; the linked PR still
determines the task's worktree and commit. In the **New task** dropdown (mobile: **PR actions**),
choose **New branch from PR** (the default) for a separate Dovo branch, or **Use PR branch** to
check out the actual PR branch in a new worktree and push updates to its source repository,
including fork PRs. Direct checkout refuses branches checked out elsewhere, divergent local tips and
incompatible upstreams. Both choices start at the PR's recorded head commit, even when **Start from
origin** is enabled. Draft checkout controls show that source branch; older drafts without a
recorded branch name show the PR number.

Before the first message, a draft can switch providers freely. Sending or queueing that first
message fixes the conversation's provider, including if the queued message is later removed. Between
turns, you can still change models, reasoning, speed, permissions and custom agents within that
provider. Start a new task to use another provider. Shared custom agents referenced by sent
conversations also keep their provider; create another agent to use a different one. The runtime
enforces these rules for desktop, mobile and API clients.

Implementation follows the installed Codex app-server schema and the
[app-server protocol](https://learn.chatgpt.com/docs/app-server). Verification uses isolated runtime
and JSON-RPC harness fixtures, including native steering, completion races, queue pause/stop, lost
acknowledgements and asynchronous question cancellation. A live GPT-6-Astra check also verified
steering, receiving a message form, delivering its answer and completing the turn. These checks do
not guarantee every provider or network condition.
