---
category: Changed
clients: server
---

Running threads now keep their conversation history in memory in a separate heap-bounded cache instead of reloading from SQLite on every update.
