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
OUT = ROOT / "vos_wasm.js"

parts = [
    "// GENEROWANE przez scripts/build_wasm_b64.py - nie edytowac recznie.",
    "// Binaria kodekow VoS (Codec2 + Opus) jako base64; zrodla i receptura:",
    "// docs/arkszept-wasm/README.md. Licencje: THIRD-PARTY-NOTICES.md.",
]
for name, path in SRC.items():
    if not path.is_file():
        raise SystemExit(f"BLAD: brak {path}")
    b64 = base64.b64encode(path.read_bytes()).decode("ascii")
    parts.append(f"export const {name} =")
    parts.append(f'    "{b64}";')
    parts.append("")
OUT.write_text("\n".join(parts), encoding="utf-8")
print(f"OK  {OUT.name}  {OUT.stat().st_size} B")
