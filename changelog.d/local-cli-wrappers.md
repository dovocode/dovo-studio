---
category: Fixed
clients: desktop, server
---

When the login shell is unavailable, Studio now finds wrappers in ~/.local/bin before mise shims.
This keeps Antigravity's proxy settings in use when a wrapper supplies them.
