---
category: Fixed
clients: desktop, server
---

Dovo no longer starts a Git file watcher for every open checkout when Git's file system monitor is
turned on. Computers with many worktrees keep file watches free for builds and dev servers.
