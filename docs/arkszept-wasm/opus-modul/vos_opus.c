/* ArkSzept VoS — minimalny modul Opus (enc+dec) dla przegladarki.
 * Ustawienia 1:1 z referencja `opus_demo -e voip 48000 1 6000`
 * (złoty wektor op6_wasm.bit): 48 kHz mono, OPUS_APPLICATION_VOIP,
 * bitrate 6000, VBR on, ramka 20 ms = 960 probek.
 * Link: emcc vos_opus.c libopus.a (patrz README.md, receptura).
 */
#include <stdlib.h>
#include <opus.h>
#include <emscripten.h>

#define VOS_RATE 48000
#define VOS_CH 1
#define VOS_FRAME 960 /* 20 ms @ 48 kHz */

EMSCRIPTEN_KEEPALIVE
OpusEncoder *vos_enc_create(void) {
    int err = OPUS_OK;
    OpusEncoder *enc = opus_encoder_create(VOS_RATE, VOS_CH,
                                           OPUS_APPLICATION_VOIP, &err);
    if (!enc || err != OPUS_OK) return NULL;
    opus_encoder_ctl(enc, OPUS_SET_BITRATE(6000));
    opus_encoder_ctl(enc, OPUS_SET_VBR(1));
    return enc;
}

EMSCRIPTEN_KEEPALIVE
int vos_enc_lookahead(OpusEncoder *enc) {
    opus_int32 la = 0;
    opus_encoder_ctl(enc, OPUS_GET_LOOKAHEAD(&la));
    return (int)la;
}

/* pcm: 960 probek s16le; out: bufor na pakiet; cap: pojemnosc bufora.
 * Zwraca dlugosc pakietu (>0) albo kod bledu (<0). */
EMSCRIPTEN_KEEPALIVE
int vos_enc_encode(OpusEncoder *enc, const short *pcm,
                   unsigned char *out, int cap) {
    return opus_encode(enc, pcm, VOS_FRAME, out, cap);
}

EMSCRIPTEN_KEEPALIVE
void vos_enc_destroy(OpusEncoder *enc) {
    if (enc) opus_encoder_destroy(enc);
}

EMSCRIPTEN_KEEPALIVE
OpusDecoder *vos_dec_create(void) {
    int err = OPUS_OK;
    OpusDecoder *dec = opus_decoder_create(VOS_RATE, VOS_CH, &err);
    if (!dec || err != OPUS_OK) return NULL;
    return dec;
}

/* pkt/len: pakiet Opus; out: bufor PCM s16le; cap: max probek na kanal.
 * Zwraca liczbe probek (>0) albo kod bledu (<0). fec=0.
 * Sciezka opus_decode24 + konwersja do s16 1:1 jak opus_demo
 * (clamp +/-0x7fff00, zaokraglenie +128 >> 8) — dekodowanie jest
 * bajt-w-bajt zgodne z referencja (złoty wektor op6_wasm.bit). */
EMSCRIPTEN_KEEPALIVE
int vos_dec_decode(OpusDecoder *dec, const unsigned char *pkt, int len,
                   short *out, int cap) {
    opus_int32 buf[5760]; /* max 120 ms @ 48 kHz */
    if (cap > 5760) cap = 5760;
    int n = opus_decode24(dec, pkt, len, buf, cap, 0);
    if (n <= 0) return n;
    for (int i = 0; i < n; i++) {
        opus_int32 v = buf[i];
        if (v > 0x007fff00) v = 0x007fff00;
        if (v < -0x007fff00) v = -0x007fff00;
        v = (v + 128) >> 8;
        out[i] = (short)v;
    }
    return n;
}

EMSCRIPTEN_KEEPALIVE
void vos_dec_destroy(OpusDecoder *dec) {
    if (dec) opus_decoder_destroy(dec);
}
