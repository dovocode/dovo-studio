---
category: Fixed
clients: mobile, desktop, web, server
---

Fixed iOS paired-computer dictation failing in `prepareToRecordAsync` by using Core Audio compatible
32 kbps mono AAC settings with a WAV fallback, and enabled streaming live preview for
paired-computer dictation when the target runtime advertises support.
