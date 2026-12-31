#include "DovoTinyAsrBridge.h"
#include <stdio.h>
#include <zlib.h>

int dovo_tinyasr_gunzip_file(const char *src_path, const char *dst_path) {
  if (!src_path || !dst_path) return -1;
  gzFile in = gzopen(src_path, "rb");
  if (!in) return -2;

  FILE *out = fopen(dst_path, "wb");
  if (!out) {
    gzclose(in);
    return -3;
  }

  unsigned char buf[65536];
  int read_bytes = 0;
  int status = 0;
  while ((read_bytes = gzread(in, buf, sizeof(buf))) > 0) {
    if (fwrite(buf, 1, (size_t)read_bytes, out) != (size_t)read_bytes) {
      status = -4;
      break;
    }
  }
  if (read_bytes < 0) {
    status = -5;
  }

  if (fclose(out) != 0 && status == 0) {
    status = -6;
  }
  if (gzclose(in) != Z_OK && status == 0) {
    status = -7;
  }
  return status;
}
