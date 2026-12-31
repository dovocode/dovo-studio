---
category: Added
clients: desktop, web, mobile, server
---

Bundle Telegram's TinyASR (`dkaraush/tinyasr` and `TelegramMessenger/TinyASR`) as the default local
speech-to-text engine with live streaming preview, second-pass refinement, automatic language
detection (`tinylid`), and Silero VAD. English, Spanish, Italian, and Portuguese work offline out of
the box, while additional language packs download automatically on demand with SHA-256 verification.
Existing downloadable models (Cohere Transcribe 2.0, Cohere 2.0 Nano, Nemotron Unified 0.6B, and
Whisper Large v3 Turbo) remain available, and older runtimes without `tinyAsrSupported` fall back
cleanly to Cohere Transcribe 2.0.
