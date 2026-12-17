/* ArkSzept VoS — minimalny modul Opus (enc+dec) dla przegladarki.
 * Ustawienia 1:1 z referencja `opus_demo -e voip 48000 1 6000`
 * (złoty wektor op6_wasm.bit): 48 kHz mono, OPUS_APPLICATION_VOIP,
 * bitrate 6000, VBR on, ramka 20 ms = 960 probek.
 * Fala 4.0.19: bitrate i VBR jako parametry vos_enc_create — CBR
 * (vbr=0) daje deterministyczny rozmiar ramki (bitrate/400 B), VBR
 * zachowuje złoty wektor bajt-w-bajt (opus-golden.test.mjs).
 * Biblioteka 1.3.0: trzeci parametr vos_enc_create — application:
 * 0 = OPUS_APPLICATION_VOIP (mikrofon), 1 = OPUS_APPLICATION_AUDIO
 * (tor plikowy, muzyka). Dekoder nie zmieniony.
 * Link: emcc vos_opus.c libopus.a (receptura: README.md).
 */
#include <stdlib.h>
#include <opus.h>
#include <emscripten.h>

/* Wewnetrzna funkcja libopus (src/opus_decoder.c, nie w naglowkach
 * publicznych): dekodowanie do 24-bit z referencyjna konwersja s16
 * jak w opus_demo. Sygnatura stabilna w 1.x — deklaracja lokalna. */
extern int opus_decode24(OpusDecoder *st, const unsigned char *data,
                         opus_int32 len, opus_int32 *pcm, int frame_size,
                         int decode_fec);

/* libopus.a zbudowana ze stack protector (nowszy emcc); 3.1.61 nie
 * dostarcza symboli — definicje lokalne. Guard stalozwartosciowy,
 * fail = abort; dla kodeka audio w WASM akceptowalne. */
uintptr_t __stack_chk_guard = (uintptr_t)0x5eed5eed;
void __stack_chk_fail(void) { abort(); }

#define VOS_RATE 48000
#define VOS_CH 1
#define VOS_FRAME 960 /* 20 ms @ 48 kHz */

/* app: 0 = voip (mowa), 1 = audio (muzyka/tor plikowy) */
EMSCRIPTEN_KEEPALIVE
OpusEncoder *vos_enc_create(int bitrate_bps, int vbr, int app) {
    int err = OPUS_OK;
    int application = app == 1 ? OPUS_APPLICATION_AUDIO : OPUS_APPLICATION_VOIP;
    OpusEncoder *enc = opus_encoder_create(VOS_RATE, VOS_CH,
                                           application, &err);
    if (!enc || err != OPUS_OK) return NULL;
    if (bitrate_bps > 0) {
        opus_encoder_ctl(enc, OPUS_SET_BITRATE(bitrate_bps));
    }
    opus_encoder_ctl(enc, OPUS_SET_VBR(vbr));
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
