#!/usr/bin/env python3
"""Generator vos_wasm.js: binaria WASM kodekow jako base64 (modul JS).

Edytor Dargoth bundluje pluginy przez esbuild-wasm z loaderami ts/js/json —
binaria .wasm wchodza do paczki jako moduly JS z base64 (dekodowane
w runtime przez adapter VoS). Zrodlo prawdy: docs/arkszept-wasm/.
Regeneracja po zmianie wasm: python3 scripts/build_wasm_b64.py
Straznik swiezosci: tests/test_vos_wasm.py (sha256 zdekodowanych bajtow).
"""
import base64
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = {
    "CODEC2_WASM_B64": ROOT / "docs/arkszept-wasm/codec2/arkszept_codec2.wasm",
    "OPUS_WASM_B64": ROOT / "docs/arkszept-wasm/opus-modul/arkszept_opus.wasm",
}
SRC_AVIF = {
    "AVIF_WASM_B64": ROOT / "docs/arkszept-wasm/avif/avif_enc.wasm",
}
OUT = ROOT / "vos_wasm.js"
OUT_AVIF = ROOT / "avif_wasm.js"


def emit(consts, out, header):
    parts = [
        "// GENERATED - do not edit manually.",
        header,
        "// Sources, recipe and licenses: origin repository",
        "// Isithunzi000/arkadia-dargoth-arkszept (docs/arkszept-wasm/, THIRD-PARTY-NOTICES.md).",
    ]
    for name, path in consts.items():
        if not path.is_file():
            raise SystemExit(f"BLAD: brak {path}")
        b64 = base64.b64encode(path.read_bytes()).decode("ascii")
        parts.append(f"export const {name} =")
        parts.append(f'    "{b64}";')
        parts.append("")
    out.write_text("\n".join(parts), encoding="utf-8")
    print(f"OK  {out.name}  {out.stat().st_size} B")


emit(SRC, OUT, "// VoS codec binaries (Codec2 + Opus) as base64.")
emit(SRC_AVIF, OUT_AVIF, "// AVIF encoder (IoS) binary as base64.")
