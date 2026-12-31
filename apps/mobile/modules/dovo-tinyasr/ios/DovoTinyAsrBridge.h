#ifndef DOVO_TINYASR_BRIDGE_H
#define DOVO_TINYASR_BRIDGE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct DovoTinyAsrSession DovoTinyAsrSession;

DovoTinyAsrSession *dovo_tinyasr_session_create(
    const char *bundled_dir,
    const char *user_dir,
    const char *requested_lang,
    const char *allowed_langs_csv,
    int threads,
    char *err_buf,
    size_t err_buf_len
);

int dovo_tinyasr_session_feed(
    DovoTinyAsrSession *session,
    const int16_t *pcm16,
    size_t num_samples,
    char *out_buf,
    size_t out_buf_len,
    char *err_buf,
    size_t err_buf_len
);

int dovo_tinyasr_session_finish(
    DovoTinyAsrSession *session,
    char *out_buf,
    size_t out_buf_len,
    char *err_buf,
    size_t err_buf_len
);

void dovo_tinyasr_session_destroy(DovoTinyAsrSession *session);

int dovo_tinyasr_gunzip_file(const char *src_path, const char *dst_path);

#ifdef __cplusplus
}
#endif

#endif
