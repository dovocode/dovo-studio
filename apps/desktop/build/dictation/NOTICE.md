# Local dictation attribution

Bundled default speech-to-text engine and starter pack:

- **TinyASR** by Telegram (`dkaraush/tinyasr` and `TelegramMessenger/TinyASR`), licensed Apache-2.0.
  - Upstream source: https://github.com/dkaraush/tinyasr
  - Models: https://huggingface.co/TelegramMessenger/TinyASR
  - Bundled starter assets include `en-es-it-pt.tzf`, `tinylid.bin`, `tinypar.tpar`, and Silero VAD
    (`silero_vad.onnx`, MIT license, https://github.com/snakers4/silero-vad).

Supported downloadable local GGUF speech-to-text models (Q8_0 quantizations from
https://huggingface.co/handy-computer, unmodified by Dovo Studio):

- **Cohere Transcribe 2.0** & **Cohere Transcribe 2.0 Nano** by Cohere Labs, licensed Apache-2.0.
  - Upstream: https://huggingface.co/CohereLabs/cohere-transcribe-2.0 and
    https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano
  - GGUF conversions: https://huggingface.co/handy-computer/cohere-transcribe-2.0-gguf and
    https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf
- **Nemotron Labs Unified ASR 0.6B** by NVIDIA, licensed under the OpenMDW License Agreement,
  version 1.1 (OpenMDW-1.1). Full terms are included in LICENSE.model.txt.
  - Upstream: https://huggingface.co/nvidia/nemotron-labs-unified-asr-0.6b
  - GGUF conversion: https://huggingface.co/handy-computer/nemotron-labs-unified-asr-0.6b-gguf
- **Whisper Large v3 Turbo** by OpenAI, licensed MIT.
  - Upstream: https://huggingface.co/openai/whisper-large-v3-turbo
  - GGUF conversion: https://huggingface.co/handy-computer/whisper-large-v3-turbo-gguf

Inference engines:

- TinyASR, Apache-2.0 license (https://github.com/dkaraush/tinyasr), see LICENSE.tinyasr.
- transcribe.cpp, MIT license (https://github.com/NairoDorian/transcribe.cpp), see
  LICENSE.transcribe. Engine and dependency licenses accompany the packaged native executables.
  Audio is processed locally.
