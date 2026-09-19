# ArkSzept — artefakty WASM (binaria referencyjne)

Zbudowane i zweryfikowane 2026-09-19. Wersja zapasowa w repo; docelowo te binaria (lub ich świeży rebuild wg receptury poniżej) wchodzą do paczki plugina w fali implementacyjnej (decyzja 24 specu — wszystko w ZIPie, bez CDN). **Uwaga:** docelowo plugin zlinkuje własny minimalny moduł libopus (bez shella opus_demo) — `libopus.a` jest po to, żeby nie budować biblioteki od zera; `opus_demo.wasm/.js` to dowód działania i referencja testowa.

## Zawartość

| Plik | Rozmiar | Co to |
|---|---|---|
| `codec2/c2enc.wasm` | 54 166 B | enkoder Codec2 (tryby 3200/2400/1300/700C), CLI: `c2enc <mode> in.raw out.c2` |
| `codec2/c2dec.wasm` | 67 599 B | dekoder Codec2, CLI: `c2dec <mode> in.c2 out.raw` |
| `libopus/libopus.a` | 545 278 B | biblioteka statyczna libopus (Emscripten), do linkowania minimalnego modułu enc+dec |
| `libopus/opus_demo.wasm` | 386 679 B | referencyjny opus_demo skompilowany do WASM |
| `libopus/opus_demo.js` | 69 021 B | glue Emscripten do opus_demo |
| `wektory/wasm_*.c2` | 315–1247 B | złote wektory enkodera Codec2 (WASM, byte-identyczne z native) — do TV-V1 |
| `wektory/op6_wasm.bit` | 3 377 B | złoty wektor Opus 6 kbps voip 48k mono, 3,1 s mowy (WASM == native) |
| `opus-modul/arkszept_opus.wasm` | 344 854 B | **docelowy modul Opus enc+dec dla plugina** (Safari i kazda przegladarka bez MediaRecorder-Opus) |
| `opus-modul/arkszept_opus.js` | 9 776 B | glue Emscripten (ESM, `createArkszeptOpus`), srodowiska web/worker/node |
| `opus-modul/webm.js` | ~7 KB | wlasny muxer/demuxer WebM (codec_id 4 na drucie) |
| `opus-modul/vos_opus.c` | ~2 KB | zrodlo modulu (receptura ponizej) |

## Zweryfikowane fakty (dowody)

- **Codec2 enkoder WASM == native bajt w bajt** we wszystkich 4 trybach (wektory powyżej).
- **Codec2 dekoder WASM vs native:** różnice max ±1–2 LSB (niesłyszalne) — wektory dekodera liczyć z WASM albo tolerancja ±2.
- **libopus enkoder WASM == native bajt w bajt** (`opus_demo -e voip 48000 1 6000`): bitstream 3 377 B identyczny.
- **libopus dekoder WASM == native bajt w bajt** (`opus_demo -d`).
- **Opus 6 kbps VBR zmierzony:** średnio 5,46 kb/s → 3,1 s mowy = ~2 117 B payloadu (+8 B/ramka overheadu opus_demo). Budżet ramki VoS = 2 305 B (korekta v1.1 specu) → mieści się z zapasem; drabinka Opus ≤2,5 s ma ~600 B marginesu.
- **Modul `arkszept_opus` (2026-09-19): enkoder bajt-w-bajt identyczny z `opus_demo.wasm`** (155/155 pakietow, ten sam PCM wejsciowy); **dekoder bajt-w-bajt identyczny** (`opus_decode24` + konwersja s16 jak opus_demo; dekodowanie złotego `op6_wasm.bit` = 299 520 B PCM identyczne z referencja).
- **WebM muxer zaakceptowany przez Chromium 151 `decodeAudioData`** (duration 3,09 s po odjeciu pre-skip 312, mono 48 kHz) i przez ffmpeg (trim pre-skip zgodny). **Demuxer czyta WebM z MediaRecordera** (pakiety 60–70 ms — dekoder wołać z cap 5760 probek!) → dekodowanie WASM poprawne (RMS sygnalu realnego). Roundtrip mux→demux bajt-w-bajt. Haczyk: WebM TrackType **2 = audio** (1 = video — ffmpeg/Chrome odrzucaja tor bez komunikatu).

## Receptura budowy (powtarzalna)

Środowisko: emsdk (Emscripten 6.0.9), `pip install cmake`, node z emsdk.
PATH: `export PATH=$EMSDK:$EMSDK/upstream/emscripten:$EMSDK/node/<wersja>/bin:$PATH`

### Codec2
1. `git clone https://github.com/drowe67/codec2.git && cd codec2`
2. **Najpierw build natywny** (generuje pliki codebooków): `cmake -S . -B build-native && cmake --build build-native --target generate_codebook codec2`
3. `mkdir build-wasm && cd build-wasm && emcmake cmake ..`
4. **Quirk:** skopiować wygenerowane `src/codebook*.c` z `build-native/src/` do `build-wasm/src/` i `touch` (inaczej build-time tool `generate_codebook` buduje się jako wasm i pada w trakcie buildu).
5. Reconfigure z `-DCMAKE_EXE_LINKER_FLAGS="-sNODERAWFS=1"` (inaczej binarka nie zapisuje plików pod node), rebuild → `src/c2enc.wasm`, `src/c2dec.wasm`.

### libopus
1. `git clone https://github.com/xiph/opus.git && cd opus`
2. `cmake -S . -B build-native -DOPUS_BUILD_PROGRAMS=ON` (programy domyślnie OFF) → `opus_demo`
3. `mkdir build-wasm && cd build-wasm && emcmake cmake .. -DOPUS_BUILD_PROGRAMS=ON -DCMAKE_EXE_LINKER_FLAGS="-sNODERAWFS=1"` → `libopus.a`, `opus_demo.wasm/.js`

### Moduł `arkszept_opus` (docelowy dla plugina) — ZBUDOWANY 2026-09-19
`opus-modul/vos_opus.c`: `opus_encoder_create(48000,1,OPUS_APPLICATION_VOIP)` + `OPUS_SET_BITRATE(6000)` + `OPUS_SET_VBR(1)` + `opus_encode` po 960 próbek (20 ms); dekoder `opus_decode24` + konwersja s16 identyczna jak w opus_demo (clamp ±0x7fff00, +128>>8). Rozmiar: **344 854 B wasm + 9 776 B glue** (ponizej szacunku 500–700 KB — linkuje tylko uzywane obiekty z libopus.a).

Budowa (emsdk 6.0.9, aktywowane):
```
emcc -O2 vos_opus.c libopus.a -I<opus>/include -o arkszept_opus.js \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createArkszeptOpus \
  -sEXPORTED_FUNCTIONS=_vos_enc_create,_vos_enc_lookahead,_vos_enc_encode,_vos_enc_destroy,_vos_dec_create,_vos_dec_decode,_vos_dec_destroy,_malloc,_free \
  "-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16" \
  -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web,worker,node -sFILESYSTEM=0
```
API (po `await createArkszeptOpus()`): `_vos_enc_create()` → enc; `_vos_enc_encode(enc, pcmPtr, outPtr, cap)` → len pakietu (pcmPtr = 960 probek s16); `_vos_dec_create()` → dec; `_vos_dec_decode(dec, pktPtr, len, outPtr, 5760)` → probki s16 (cap 5760 — pakiety z MediaRecordera maja po 60–70 ms); `_vos_enc_lookahead(enc)` = 312 (pre-skip do WebM); `_malloc/_free` po stronie JS, pamiec przez `M.HEAPU8/HEAP16` (uwaga: kopiowac bajty od razu, widoki na HEAP sa nadpisywane).

`webm.js`: `muxOpusWebM(packets: Uint8Array[]) → Uint8Array` (OpusHead pre-skip 312, CodecDelay 6,5 ms, SeekPreRoll 80 ms, timestampy 20 ms/ramka); `demuxOpusWebM(bytes) → {packets, timestampsMs, preSkip}` (obsluguje unknown-size Segmenty z MediaRecordera, odrzuca lace'owanie).

Licencja: libopus = BSD-3-Clause (Xiph.Org) — NOTICE do paczki plugina obok LGPL Codec2.
