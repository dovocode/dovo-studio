# Prompt queues

On desktop and mobile, **Add to queue** starts an idle agent automatically. Further prompts wait
behind the current turn and run in order without pressing **Run queue**. You can type the next
prompt while the current send finishes.

Choose **Add without starting** to build a paused queue for later. Adding to an existing paused
queue keeps it paused; **Run queue** or **Add and run queue** explicitly starts it. Queued prompts
can be duplicated and reordered before they run. Normal **Send** keeps its existing behavior.
Updated runtimes also preserve pauses made by another client while an automatic addition is in
flight. Retries keep that intent; **Add and run queue** remains an explicit resume action.

A waiting queue keeps its order. While the agent works, the default send action adds behind waiting
prompts, also when you prefer **Steer**. Choose **Steer** for one prompt to send it ahead. The send
button shows which of the two applies.

A queued prompt remembers the access that you saw when you queued it. If the thread later gets more
access, Dovo holds the prompt until you review it and send it again. Less access applies at once.

Staging a follow-up checks its message ID without loading the conversation into runtime memory. Both
current submission receipts and messages saved by older runtimes still prevent duplicate queue
entries.

To start separate threads, choose **Start in background** from the Start thread composer. On mobile,
hold **Send** to open this action; tapping **Send** starts the thread normally. After the first
prompt is confirmed, the thread continues in the task list and a fresh composer keeps your computer,
project, model, permissions and checkout settings. Failed or unconfirmed sends stay in the current
thread so they can be retried safely. On desktop, **Alt+Enter** starts in the background.

Each queued prompt keeps its attachments, plan mode and turn settings. A paused prompt blocks the
prompts after it until resumed or moved. **Resume first prompt** explicitly releases a paused head;
**Run queue** respects pauses later in the queue. The queue supports up to 50 prompts and is saved
by the runtime across restarts.

Use **Move earlier / Move later**, desktop drag or mobile touch-and-hold to reorder. Pending sends
cannot be reordered until confirmed. If another client changes the queue before a move arrives, the
runtime rejects the stale move and leaves the current order intact.

Duplicate and move requests use the durable client journal on runtimes that advertise queue mutation
recovery. If a duplicate response is lost, retrying after navigation or restart reuses the original
copy ID. Completed duplicate requests allow a subsequent intentional copy. Rejected stale moves do
not block later actions. Older runtimes retain their foreground queue controls; staging requires an
updated runtime.

**Return to composer** on mobile and the cancel button on a queued prompt on desktop and web send
the Plan values shown on screen for the prompt and the draft. The runtime rejects the restore if
another client changed either value. The prompt stays in the queue and the draft stays as it is.
Check the composer, then try again. Mobile also saves the restore on the phone before it sends the
request. It compares text, attachments and model settings too. To retry or discard a saved restore,
use the controls mobile shows for it. Clients send Plan values only to runtimes that advertise
`queueRestorePlanSupported`. If a request has no Plan values, for example from an older client, it
cannot change Plan. If the prompt and the draft have different Plan values, match Plan in the
composer or update Dovo on that device.

If a reorder unblocks a prompt but the runtime cannot start it, the new order stays saved and the
queue pauses with a resumable error. The successful reorder is still acknowledged.

## Queue templates

In a project thread, open the composer’s **+** menu and select **Queue templates**. On desktop and
web, use the arrow next to **+**. To save a sequence, queue its plain-text messages in order, enter
a name, and choose **Save queue as template**. Each template belongs to that project on its
computer. You can remove it from the same dialog.

In another thread from the project, select the template, review its messages, and choose **Add
template to queue**. Studio appends editable copies in order and pauses the queue, including any
existing messages. Edit, reorder, or remove the copies before you choose **Run queue**. Your
composer draft stays in place.
