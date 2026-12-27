---
category: Fixed
clients: server
---

Prevent failed or cancelled handover turns from clearing `consumedMessageIds` or binding an empty
session before prompt acceptance, and self-heal threads whose `consumedMessageIds` was already
cleared to an empty list after completed turns.
