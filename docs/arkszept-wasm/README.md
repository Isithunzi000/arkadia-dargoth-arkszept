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

## Zweryfikowane fakty (dowody)

- **Codec2 enkoder WASM == native bajt w bajt** we wszystkich 4 trybach (wektory powyżej).
- **Codec2 dekoder WASM vs native:** różnice max ±1–2 LSB (niesłyszalne) — wektory dekodera liczyć z WASM albo tolerancja ±2.
- **libopus enkoder WASM == native bajt w bajt** (`opus_demo -e voip 48000 1 6000`): bitstream 3 377 B identyczny.
- **libopus dekoder WASM == native bajt w bajt** (`opus_demo -d`).
- **Opus 6 kbps VBR zmierzony:** średnio 5,46 kb/s → 3,1 s mowy = ~2 117 B payloadu (+8 B/ramka overheadu opus_demo). Budżet ramki VoS = 2 306 B → mieści się z zapasem; drabinka Opus ≤2,5 s ma ~600 B marginesu.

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

### Docelowy moduł dla plugina (fala implementacyjna)
Własny `vos_opus.c`: `opus_encoder_create(48000,1,OPUS_APPLICATION_VOIP)` + `opus_encoder_ctl(OPUS_SET_BITRATE(6000), OPUS_SET_VBR(1))` + `opus_encode` po 960 próbek (20 ms), dekoder analogicznie. Linkować z `libopus.a`. Własny minimalny WebM muxer/demuxer wg specu §16. Oczekiwany rozmiar modułu: ~500–700 KB.
