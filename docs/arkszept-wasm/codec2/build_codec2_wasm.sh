#!/bin/sh
# ============================================================================
# ArkSzept — kanoniczny build modulu codec2 (arkszept_codec2.wasm/.js)
#
# Zrodlo: drowe67/codec2 @310777b1c6f1af0bc7c72f5b32f80f6fd9136962 (= v1.2.0)
# Narzedzia: emsdk 6.0.9 (emcc), cmake, gcc (build natywny codebookow)
#
# Co robi skrypt:
#   1. native build codec2 (wygenerowanie codebook*.c — wymagane, nie sa w repo)
#   2. kompilacja bibliotki do WASM (emcc -O2, bez cmake — build-time tool
#      generate_codebook budowalby sie jako wasm i padalby)
#   3. link modulu: wrapper vos_codec2.c (ABI VOS) + vos_alloc.c (shim
#      deterministycznego alokatora) + PRNG per-state (--wrap=codec2_rand)
#
# Dlaczego shimy (2 deterministyczne ingerencje w semantyke procesu):
#   - upstream codec2 czyta niezainicjowana pamiec heap (pierwszy malloc
#     w swiezym procesie native dostaje zerowane strony — to referencja);
#     w dlugo zyjacym module WASM malloc reuse'uje pamiec i dekodowanie
#     dryfuje miedzy sesjami. vos_alloc.c zeruje kazda alokacje.
#   - codec2_rand() trzyma ziarno w staticu (sine.c: "todo: this should
#     probably be in some states"); w module WASM sekwencja zalezalaby od
#     liczby wczesniejszych stanow. --wrap=codec2_rand + reset ziarna w
#     c2_create() daje kazdemu stanowi kanoniczna sekwencje fresh-process.
#   Oba shimy reprodukuja bajt-w-bajt zachowanie c2dec/c2enc w swiezym
#   procesie — zlote wektory dekodowania w docs/arkszept-wasm/wektory/.
#
# Uzycie: sh build_codec2_wasm.sh [katalog-zrodla-codec2] [katalog-wyjsciowy]
# ============================================================================
set -e

CODEC2_SRC="${1:-$HOME/src/codec2}"
OUT="${2:-$(pwd)}"
EMCC="${EMCC:-emcc}"

[ -f "$CODEC2_SRC/src/codec2.c" ] || { echo "BŁĄD: brak $CODEC2_SRC/src/codec2.c"; exit 1; }

# --- 0. weryfikacja wersji zrodla (pin) -------------------------------------
HASH=$(cd "$CODEC2_SRC" && git rev-parse HEAD)
[ "$HASH" = "310777b1c6f1af0bc7c72f5b32f80f6fd9136962" ] || \
    echo "OSTRZEŻENIE: zrodlo nie jest @310777b (v1.2.0), tylko $HASH"

# --- 1. build natywny (codebooki) --------------------------------------------
NATIVE_BUILD=$(mktemp -d)
cmake -S "$CODEC2_SRC" -B "$NATIVE_BUILD" -DCMAKE_BUILD_TYPE=Release
cmake --build "$NATIVE_BUILD" --target codec2 -j"$(nproc)"

# --- 2. staging: zrodla + wygenerowane codebooki + version.h -----------------
STAGE=$(mktemp -d)
cp -r "$CODEC2_SRC/src" "$STAGE/src"
cp "$NATIVE_BUILD"/src/codebook*.c "$STAGE/src/"
mkdir -p "$STAGE/inc/codec2"
cp "$NATIVE_BUILD"/codec2/version.h "$STAGE/inc/codec2/"

DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cp "$DIR/vos_codec2.c" "$DIR/vos_alloc.c" "$STAGE/src/"

# --- 3. kompilacja + link ----------------------------------------------------
LIBSRCS="dump lpc nlp postfilter sine codec2 codec2_fft cohpsk codec2_fifo fdmdv fm fsk fmfsk kiss_fft kiss_fftr linreg interp lsp mbest newamp1 ofdm ofdm_mode phase quantise pack codebook codebookd codebookjmv codebookge codebooknewamp1 codebooknewamp1_energy codebooknewamp2 codebooknewamp2_energy golay23 freedv_api freedv_1600 freedv_700 freedv_2020 freedv_fsk freedv_vhf_framing freedv_data_channel varicode modem_stats mpdecode_core phi0 gp_interleaver interldpc filter HRA_112_112 HRA_56_56 HRAb_396_504 H_256_768_22 H_256_512_4 HRAa_1536_512 H_128_256_5 H_2064_516_sparse H_4096_8192_3d H_16200_9720 H_1024_2048_4f H_212_158 ldpc_codes lpcnet_freq reliable_text"

OBJS=""
for f in $LIBSRCS; do
    "$EMCC" -O2 -w -DGIT_HASH=\"310777b\" -c "$STAGE/src/$f.c" \
        -o "$STAGE/$f.o" -I"$STAGE/src" -I"$STAGE/inc"
    OBJS="$OBJS $STAGE/$f.o"
done

# shellcheck disable=SC2086
"$EMCC" -O2 -o "$OUT/arkszept_codec2.js" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createArkszeptCodec2 \
  -sEXPORTED_FUNCTIONS=[_c2_create,_c2_samples_per_frame,_c2_bytes_per_frame,_c2_encode,_c2_decode,_c2_destroy,_malloc,_free] \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16 \
  -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web,worker,node -sFILESYSTEM=0 \
  -Wl,--wrap=codec2_rand \
  -I"$STAGE/src" -I"$STAGE/inc" $OBJS "$STAGE/src/vos_codec2.c" "$STAGE/src/vos_alloc.c"

# --- 4. patch glue: regresje generatora MODULARIZE w emcc 6.0.9 --------------
# Adapter VoS przekazuje binaria z base64 bundle'a przez Module["wasmBinary"],
# a wygenerowany glue: (a) nie przepisuje Module["wasmBinary"] do zmiennej
# lokalnej, (b) w node ignoruje przekazane binarium i czyta .wasm z dysku.
# Ponizszy patch (deterministyczny, string-w-string) naprawia oba punkty.
python3 - "$OUT/arkszept_codec2.js" <<'PYEOF'
import sys
path = sys.argv[1]
s = open(path, encoding="utf-8").read()
subs = [
    ('var wasmBinary;var ABORT=false;',
     'var wasmBinary=Module["wasmBinary"];var ABORT=false;'),
    ('async function instantiateArrayBuffer(binaryFile,imports){try{var binary=await getWasmBinary(binaryFile);',
     'async function instantiateArrayBuffer(binary,binaryFile,imports){try{var data=binary??await getWasmBinary(binaryFile);'),
    ('var instance=await WebAssembly.instantiate(binary,imports);return instance}',
     'var instance=await WebAssembly.instantiate(data,imports);return instance}'),
    ('return instantiateArrayBuffer(binaryFile,imports)',
     'return instantiateArrayBuffer(binary,binaryFile,imports)'),
    # bundler-safe dynamic import: kanoniczny glue emcc 6.0.9 zawiera
    # await import("node:module") (createRequire dla srodowiska node).
    # Kazdy bundler z platform=browser (m.in. esbuild-wasm w edytorze
    # Dargoth) probuje go rozwinac i wybucha ('Could not resolve
    # node:module'). Rozdarta specyfikatora na czesci wylacza rozwiniecie
    # w czasie bundlowania; semantyka runtime identyczna.
    ('const{createRequire}=await import("node:module")',
     'var nodeModuleName="node:module";'
     'const{createRequire}=await import(nodeModuleName)'),
]
for old, new in subs:
    assert old in s, f"glue: nie znaleziono wzorca: {old[:60]}"
    s = s.replace(old, new)
open(path, "w", encoding="utf-8").write(s)
print("glue patched OK")
PYEOF

echo "OK: $OUT/arkszept_codec2.js + arkszept_codec2.wasm"
sha256sum "$OUT/arkszept_codec2.wasm"
rm -rf "$NATIVE_BUILD" "$STAGE"
