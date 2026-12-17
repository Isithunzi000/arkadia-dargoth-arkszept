# ArkSzept — artefakty WASM (binaria referencyjne)

Zbudowane i zweryfikowane 2026-09-19. Wersja zapasowa w repo; docelowo te binaria (lub ich świeży rebuild wg receptury poniżej) wchodzą do paczki plugina w fali implementacyjnej (decyzja 24 specu — wszystko w ZIPie, bez CDN). **Uwaga:** docelowo plugin zlinkuje własny minimalny moduł libopus (bez shella opus_demo) — `libopus.a` jest po to, żeby nie budować biblioteki od zera; `opus_demo.wasm/.js` to dowód działania i referencja testowa.

## Zawartość

| Plik | Rozmiar | Co to |
|---|---|---|
| `codec2/c2enc.wasm` | 54 166 B | enkoder Codec2 (tryby 3200/2400/1300/700C), CLI: `c2enc <mode> in.raw out.c2` |
| `codec2/c2dec.wasm` | 67 599 B | dekoder Codec2, CLI: `c2dec <mode> in.c2 out.raw` |
| `codec2/arkszept_codec2.wasm` | 190 441 B | **docelowy moduł Codec2 dla pluginu** (ABI VOS: `_c2_create` 0–3, `_c2_encode/_c2_decode`), kanoniczny build ze źródła @310777b |
| `codec2/arkszept_codec2.js` | 9 870 B | glue Emscripten (ESM, `createArkszeptCodec2`), srodowiska web/worker/node |
| `codec2/vos_codec2.c` | ~2,2 KB | wrapper ABI VOS nad publicznym API codec2 (`codec2_decode_ber(..., 0.0f)`, same defaults) |
| `codec2/vos_alloc.c` | ~1,2 KB | shim deterministycznego alokatora (zerowanie malloc — upstream czyta niezainicjowaną pamięć) |
| `codec2/build_codec2_wasm.sh` | ~5,6 KB | receptura kanonicznego buildu (kroki 0–4, patch glue w sekcji 4) |
| `libopus/libopus.a` | 545 278 B | biblioteka statyczna libopus (Emscripten), do linkowania minimalnego modułu enc+dec |
| `libopus/opus_demo.wasm` | 386 679 B | referencyjny opus_demo skompilowany do WASM |
| `libopus/opus_demo.js` | 69 021 B | glue Emscripten do opus_demo |
| `wektory/wasm_*.c2` | 315–1247 B | złote wektory enkodera Codec2 (WASM, byte-identyczne z native) — do TV-V1 |
| `wektory/golden_decode_*.raw` | 49 280–49 600 B | złote wektory dekodera Codec2 (kanoniczny build, bajt-w-bajt) — 4 tryby; MANIFEST.json pinuje sha256 |
| `wektory/MANIFEST.json` | ~1,2 KB | sha256 + rozmiary wektorów dekodowania |
| `wektory/op6_wasm.bit` | 3 377 B | złoty wektor Opus 6 kbps voip 48k mono, 3,1 s mowy (WASM == native) |
| `opus-modul/arkszept_opus.wasm` | 344 854 B | **docelowy modul Opus enc+dec dla plugina** (Safari i kazda przegladarka bez MediaRecorder-Opus) |
| `opus-modul/arkszept_opus.js` | 9 776 B | glue Emscripten (ESM, `createArkszeptOpus`), srodowiska web/worker/node |
| `opus-modul/webm.js` | ~7 KB | wlasny muxer/demuxer WebM (codec_id 4 na drucie) |
| `opus-modul/vos_opus.c` | ~2 KB | zrodlo modulu (receptura ponizej) |
| `avif/avif_enc.wasm` | 3 485 872 B | enkoder AVIF (IoS) — stock `@jsquash/avif@2.1.1`, artefakt npm bez przebudowy, pin sha256 w THIRD-PARTY-NOTICES |
| `avif/avif_enc.js` | 39 621 B | glue pakietu @jsquash/avif (ESM, `encode(data,w,h,opts)`) |

## Zweryfikowane fakty (dowody)

- **Codec2 enkoder WASM == native bajt w bajt** we wszystkich 4 trybach (wektory powyżej).
- **Codec2 dekoder WASM vs native:** różnice max ±1–2 LSB (niesłyszalne) — wektory dekodera liczyć z WASM albo tolerancja ±2.
- **Kanoniczny build @310777b (v1.2.0), zweryfikowany 2026-10-08:** dekoder modułu vs `c2dec` native w bramce ≤7 LSB (zmierzone: 3200 = 1, 2400 = 7, 1300 = 2, 700C = 2 LSB); enkoder bit-exact ze wszystkimi 4 trybami; moduł deterministyczny między cyklami create/destroy (dwa shimy: zerowanie alokacji + per-state reset PRNG `--wrap=codec2_rand` — patrz build_codec2_wasm.sh). Złote wektory dekodowania: `wektory/golden_decode_*.raw` (bajt-w-bajt, MANIFEST.json pinuje sha256); strażnik: `tests/vos-codec-dekodowanie.test.mjs`.
- **libopus enkoder WASM == native bajt w bajt** (`opus_demo -e voip 48000 1 6000`): bitstream 3 377 B identyczny.
- **libopus dekoder WASM == native bajt w bajt** (`opus_demo -d`).
- **Opus 6 kbps VBR zmierzony:** średnio 5,46 kb/s → 3,1 s mowy = ~2 117 B payloadu (+8 B/ramka overheadu opus_demo). Budżet ramki VoS = 2 305 B (korekta v1.1 specu) → mieści się z zapasem; drabinka Opus ≤2,5 s ma ~600 B marginesu.
- **Modul `arkszept_opus` (2026-09-19): enkoder bajt-w-bajt identyczny z `opus_demo.wasm`** (155/155 pakietow, ten sam PCM wejsciowy); **dekoder bajt-w-bajt identyczny** (`opus_decode24` + konwersja s16 jak opus_demo; dekodowanie złotego `op6_wasm.bit` = 299 520 B PCM identyczne z referencja).
- **WebM muxer zaakceptowany przez Chromium 151 `decodeAudioData`** (duration 3,09 s po odjeciu pre-skip 312, mono 48 kHz) i przez ffmpeg (trim pre-skip zgodny). **Demuxer czyta WebM z MediaRecordera** (pakiety 60–70 ms — dekoder wołać z cap 5760 probek!) → dekodowanie WASM poprawne (RMS sygnalu realnego). Roundtrip mux→demux bajt-w-bajt. Haczyk: WebM TrackType **2 = audio** (1 = video — ffmpeg/Chrome odrzucaja tor bez komunikatu).

## Receptura budowy (powtarzalna)

Środowisko: emsdk (Emscripten 6.0.9), `pip install cmake`, node z emsdk.
PATH: `export PATH=$EMSDK:$EMSDK/upstream/emscripten:$EMSDK/node/<wersja>/bin:$PATH`

### Codec2 — moduł kanoniczny (od 2026-10-08)
Jeden skrypt robi wszystko (native codebooki → kompilacja WASM → link z
wrapperem → patch glue):
```
sh docs/arkszept-wasm/codec2/build_codec2_wasm.sh <katalog-zrodla-codec2> <out>
```
Wymaga: emsdk 6.0.9 (`emcc` w PATH), cmake, gcc. Pin źródła:
`310777b1c6f1af0bc7c72f5b32f80f6fd9136962` (= v1.2.0; skrypt ostrzega
przy innym hashu). CLI `c2enc.wasm`/`c2dec.wasm` (sekcja 1 notices)
buduje się dawniej opisanym torem cmake — zostały jako referencja
testowa, plugin używa wyłącznie modułu kanonicznego.

### libopus
1. `git clone https://github.com/xiph/opus.git && cd opus`
2. `cmake -S . -B build-native -DOPUS_BUILD_PROGRAMS=ON` (programy domyślnie OFF) → `opus_demo`
3. `mkdir build-wasm && cd build-wasm && emcmake cmake .. -DOPUS_BUILD_PROGRAMS=ON -DCMAKE_EXE_LINKER_FLAGS="-sNODERAWFS=1"` → `libopus.a`, `opus_demo.wasm/.js`

### Moduł `arkszept_opus` (docelowy dla plugina) — ZBUDOWANY 2026-09-19, przebudowany 2026-12-17 (biblioteka 1.3.x)
`opus-modul/vos_opus.c`: `opus_encoder_create(48000,1,application)` + `OPUS_SET_BITRATE(bitrate_bps)` + `OPUS_SET_VBR(vbr)` + `opus_encode` po 960 próbek (20 ms); dekoder `opus_decode24` + konwersja s16 identyczna jak w opus_demo (clamp ±0x7fff00, +128>>8). Od przebudowy 2026-12-17 enkoder przyjmuje tryb aplikacji jako parametr: `vos_enc_create(bitrate_bps, vbr, app)` — `app` 0 = VOIP (mikrofon), 1 = AUDIO (pliki). Rozmiar po przebudowie: **348 781 B wasm + glue ESM** (linkuje tylko uzywane obiekty z libopus.a master; `opus_decode24` nie istnieje w stabilnych wydaniach libopus).

Budowa (emsdk, aktywowane; przebudowa 2026-12-17 na emscripten 3.1.61 + libopus master):
```
emcc -O2 vos_opus.c libopus.a -I<opus>/include -o arkszept_opus.js \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createArkszeptOpus \
  -sEXPORTED_FUNCTIONS=_vos_enc_create,_vos_enc_lookahead,_vos_enc_encode,_vos_enc_destroy,_vos_dec_create,_vos_dec_decode,_vos_dec_destroy,_malloc,_free \
  "-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16" \
  -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web,worker,node -sFILESYSTEM=0
```
**Post-processing glue (OBOWIAZKOWY, dwie zamiany):** świeży emcc emituje wzorce, które bundler edytora Dargoth (esbuild po vfs) traktuje jak pakiety npm i bundle pluginu pada:
1. literalny `await import("module")` → wzorzec pośredni (zmienna nierozwazywalna statycznie), dokładnie jak w sprawdzonym glue codec2:
   `const{createRequire:createRequire}=await import("module");` → `var nodeModuleName="node:module";const{createRequire:createRequire}=await import(nodeModuleName);`
2. gołe require builtinów → prefix `node:` (stary build je mial):
   `require("fs")` → `require("node:fs")`, `require("path")` → `require("node:path")`, `require("url")` → `require("node:url")`.
Strzeże: `tests/opus-glue-editor-compat.test.mjs`.
API (po `await createArkszeptOpus()`): `_vos_enc_create()` → enc; `_vos_enc_encode(enc, pcmPtr, outPtr, cap)` → len pakietu (pcmPtr = 960 probek s16); `_vos_dec_create()` → dec; `_vos_dec_decode(dec, pktPtr, len, outPtr, 5760)` → probki s16 (cap 5760 — pakiety z MediaRecordera maja po 60–70 ms); `_vos_enc_lookahead(enc)` = 312 (pre-skip do WebM); `_malloc/_free` po stronie JS, pamiec przez `M.HEAPU8/HEAP16` (uwaga: kopiowac bajty od razu, widoki na HEAP sa nadpisywane).

`webm.js`: `muxOpusWebM(packets: Uint8Array[]) → Uint8Array` (OpusHead pre-skip 312, CodecDelay 6,5 ms, SeekPreRoll 80 ms, timestampy 20 ms/ramka); `demuxOpusWebM(bytes) → {packets, timestampsMs, preSkip}` (obsluguje unknown-size Segmenty z MediaRecordera, odrzuca lace'owanie).

Licencja: libopus = BSD-3-Clause (Xiph.Org) — NOTICE do paczki plugina obok LGPL Codec2.
