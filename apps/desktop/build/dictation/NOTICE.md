# Local dictation attribution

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

Inference engine: transcribe.cpp, MIT license (https://github.com/NairoDorian/transcribe.cpp).
Engine and dependency licenses accompany the packaged native executable. Audio is processed locally.
