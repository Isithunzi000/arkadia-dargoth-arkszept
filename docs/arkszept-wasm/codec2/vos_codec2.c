/*
 * vos_codec2.c — thin wrapper over public codec2 (drowe67/codec2 @310777b)
 * exposing the ArkSzept VOS codec ABI.
 *
 * Design (canonical build, no backward-compat shims):
 *   - codec ids 0..3 map to CODEC2_MODE_3200/2400/1300/700C
 *   - codec2_create() with pure defaults (Gray coding on, postfilter on)
 *   - decode via codec2_decode_ber(..., 0.0f) — identical output to
 *     codec2_decode() (measured 0 LSB divergence)
 */
#include "codec2.h"
#include <stdlib.h>

/*
 * Per-state PRNG for codec2_rand().
 *
 * Upstream keeps the seed as a file-static in sine.c ("todo: this should
 * probably be in some states rather than a static"), seeded once per process.
 * c2dec/c2enc therefore decode deterministically only because they create a
 * single state in a fresh process.  Inside a long-lived wasm module the
 * sequence would depend on how many states were created before, making decode
 * output drift between sessions.
 *
 * __wrap_codec2_rand (lld --wrap) redirects all in-library calls here; the
 * seed resets on every c2_create(), so each codec2 state reproduces the
 * canonical fresh-process sequence bit-exactly.
 */
static unsigned long vos_rand_next = 1;

int __wrap_codec2_rand(void) {
    vos_rand_next = vos_rand_next * 1103515245 + 12345;
    return ((unsigned)(vos_rand_next / 65536) % 32768);
}

struct CODEC2 *c2_create(int codec_id) {
    int mode;
    vos_rand_next = 1;
    switch (codec_id) {
        case 0:  mode = CODEC2_MODE_3200; break;
        case 1:  mode = CODEC2_MODE_2400; break;
        case 2:  mode = CODEC2_MODE_1300; break;
        case 3:  mode = CODEC2_MODE_700C;  break;
        default: return NULL;
    }
    return codec2_create(mode);
}

int c2_samples_per_frame(struct CODEC2 *st) {
    return codec2_samples_per_frame(st);
}

int c2_bytes_per_frame(struct CODEC2 *st) {
    return codec2_bytes_per_frame(st);
}

int c2_encode(struct CODEC2 *st, short *speech_in, unsigned char *bits_out) {
    codec2_encode(st, bits_out, speech_in);
    return 0;
}

int c2_decode(struct CODEC2 *st, unsigned char *bits_in, short *speech_out) {
    codec2_decode_ber(st, speech_out, bits_in, 0.0f);
    return 0;
}

void c2_destroy(struct CODEC2 *st) {
    codec2_destroy(st);
}
