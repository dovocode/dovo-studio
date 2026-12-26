---
category: Fixed
clients: server
---

PR babysitting now wakes one thread for each PR update. A child thread that shares its parent's
checkout no longer starts a second watch on a PR that the parent already watches.
