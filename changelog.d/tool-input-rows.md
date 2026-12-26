---
category: Changed
clients: server
---

Activity no longer lists each small piece of a tool call while Claude writes it, so the runtime
writes less to disk and keeps tool history for longer. The finished call still shows its input. If
you stop a turn first, the unfinished input is not kept.
