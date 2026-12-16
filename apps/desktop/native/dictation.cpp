// Private pipe protocol: stdin is little-endian 16 kHz mono PCM16; EOF finalizes.
// stdout is length-prefixed UTF-8 cumulative text. An empty first frame means ready.
// Keep diagnostics on stderr so model output never becomes protocol data.
#include "transcribe.h"
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

static constexpr size_t MAX_SAMPLES = 16000u * 300u;

static bool emit(const char *text) {
    if (!text) text = "";
    const uint32_t size = static_cast<uint32_t>(std::strlen(text));
    if (size > 100000) return false;
    const unsigned char header[] = {
        static_cast<unsigned char>(size), static_cast<unsigned char>(size >> 8),
        static_cast<unsigned char>(size >> 16), static_cast<unsigned char>(size >> 24)
    };
    return std::fwrite(header, 1, 4, stdout) == 4 &&
           std::fwrite(text, 1, size, stdout) == size && std::fflush(stdout) == 0;
}

static bool language_supported(const transcribe_capabilities &caps, const char *code) {
    if (!code || !*code) return false;
    if (caps.n_languages <= 0 || !caps.languages) return true;
    for (int i = 0; i < caps.n_languages; ++i) {
        if (caps.languages[i] && std::strcmp(caps.languages[i], code) == 0) return true;
    }
    return false;
}

// Resolve a BCP-47 locale (e.g. "nl-NL" or "en-US") against the loaded model's advertised codes.
// Falls back to the base ISO-639 code ("nl", "en"), and finally to NULL (auto-detect) if supported.
static std::string resolve_language(const transcribe_capabilities &caps, const char *requested) {
    if (!requested || !*requested || std::strcmp(requested, "auto") == 0) return "";
    if (language_supported(caps, requested)) return requested;
    const char *dash = std::strchr(requested, '-');
    if (dash) {
        std::string base(requested, static_cast<size_t>(dash - requested));
        if (language_supported(caps, base.c_str())) return base;
    }
    if (caps.supports_language_detect) return "";
    return requested;
}

int main(int argc, char **argv) {
    if (argc != 4) return 2;
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    transcribe_model_load_params load;
    transcribe_model_load_params_init(&load);
    // Prefer Metal / Vulkan / CUDA when available; transcribe.cpp falls back to CPU automatically.
    load.backend = TRANSCRIBE_BACKEND_AUTO;

    transcribe_model *model = nullptr;
    transcribe_status status = transcribe_model_load_file(argv[1], &load, &model);
    if (status != TRANSCRIBE_OK || !model) {
        std::fprintf(stderr, "Could not load speech model: %s\n", transcribe_status_string(status));
        return 1;
    }

    transcribe_capabilities caps;
    transcribe_capabilities_init(&caps);
    status = transcribe_model_get_capabilities(model, &caps);
    if (status != TRANSCRIBE_OK) {
        std::fprintf(stderr, "Could not inspect speech model capabilities: %s\n", transcribe_status_string(status));
        transcribe_model_free(model);
        return 1;
    }

    transcribe_session_params params;
    transcribe_session_params_init(&params);
    params.n_threads = std::atoi(argv[3]);

    transcribe_session *session = nullptr;
    status = transcribe_session_init(model, &params, &session);
    if (status != TRANSCRIBE_OK || !session) {
        std::fprintf(stderr, "Could not open speech session: %s\n", transcribe_status_string(status));
        transcribe_model_free(model);
        return 1;
    }

    transcribe_run_params run;
    transcribe_run_params_init(&run);
    const std::string resolved_lang = resolve_language(caps, argv[2]);
    run.language = resolved_lang.empty() ? nullptr : resolved_lang.c_str();
    if (transcribe_model_supports(model, TRANSCRIBE_FEATURE_TRANSCRIPT_STYLE)) {
        // Remove fillers, repetitions, and false starts natively on models such as Cohere Transcribe 2.0.
        run.transcript_style = TRANSCRIBE_TRANSCRIPT_STYLE_CLEAN;
    }

    bool ok = true;
    unsigned char bytes[17920 * 2];
    float chunk_pcm[17920];
    size_t total_bytes = 0;
    bool audible = false;

    if (caps.supports_streaming) {
        // Streaming models (e.g. Nemotron Labs Unified ASR 0.6B): emit live cumulative text while recording.
        status = transcribe_stream_begin(session, &run, nullptr);
        ok = status == TRANSCRIBE_OK && emit("");
        while (ok) {
            const size_t size = std::fread(bytes, 1, sizeof(bytes), stdin);
            if (size == 0) {
                ok = !std::ferror(stdin);
                break;
            }
            total_bytes += size;
            if (size % 2 || total_bytes > MAX_SAMPLES * 2) { ok = false; break; }
            for (size_t i = 0; i < size / 2; ++i) {
                const int value = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
                const int sample = value >= 32768 ? value - 65536 : value;
                chunk_pcm[i] = sample / 32768.0f;
                audible = audible || sample != 0;
            }
            transcribe_stream_update update;
            transcribe_stream_update_init(&update);
            status = transcribe_stream_feed(session, chunk_pcm, static_cast<int>(size / 2), &update);
            ok = status == TRANSCRIBE_OK;
            if (ok && update.result_changed && audible) ok = emit(transcribe_full_text(session));
            if (size < sizeof(bytes)) { ok = ok && !std::ferror(stdin); break; }
        }
        if (ok) {
            transcribe_stream_update update;
            transcribe_stream_update_init(&update);
            status = transcribe_stream_finalize(session, &update);
            ok = status == TRANSCRIBE_OK && emit(audible ? transcribe_full_text(session) : "");
        }
        if (!ok) std::fprintf(stderr, "Speech streaming failed: %s\n", transcribe_status_string(status));
    } else {
        // Offline high-accuracy models (e.g. Cohere Transcribe 2.0, Cohere 2.0 Nano, Whisper Large v3 Turbo):
        // signal readiness immediately, buffer bounded 16 kHz PCM in memory, and transcribe cleanly on EOF.
        std::vector<float> audio;
        audio.reserve(16000u * 15u);
        ok = emit("");
        while (ok) {
            const size_t size = std::fread(bytes, 1, sizeof(bytes), stdin);
            if (size == 0) {
                ok = !std::ferror(stdin);
                break;
            }
            total_bytes += size;
            if (size % 2 || total_bytes > MAX_SAMPLES * 2) { ok = false; break; }
            const size_t count = size / 2;
            const size_t base = audio.size();
            audio.resize(base + count);
            for (size_t i = 0; i < count; ++i) {
                const int value = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
                const int sample = value >= 32768 ? value - 65536 : value;
                audio[base + i] = sample / 32768.0f;
                audible = audible || sample != 0;
            }
            if (size < sizeof(bytes)) { ok = ok && !std::ferror(stdin); break; }
        }
        if (ok) {
            if (!audible || audio.empty()) {
                ok = emit("");
            } else {
                status = transcribe_run(session, audio.data(), static_cast<int>(audio.size()), &run);
                ok = status == TRANSCRIBE_OK && emit(transcribe_full_text(session));
            }
        }
        if (!ok) std::fprintf(stderr, "Speech transcription failed: %s\n", transcribe_status_string(status));
    }

    transcribe_session_free(session);
    transcribe_model_free(model);
    return ok ? 0 : 1;
}
