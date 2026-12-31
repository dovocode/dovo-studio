---
category: Fixed
clients: server
---

Improve Connect, Auth, Artifacts, Share, and Relay container builds and shutdown reliability by
caching pnpm dependencies in Dockerfiles, removing `init: true` where Node handles `SIGTERM`,
decoupling `@dovo/protocol` from desktop scripts, and validating artifact server origins at startup.
