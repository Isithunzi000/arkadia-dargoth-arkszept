#!/usr/bin/env python3
"""Deterministyczny build paczki arkszept.zip dla edytora Dargoth/Delwing.

Ten sam input -> identyczny SHA-256 bajt w bajt, niezaleznie od maszyny:
  - stala lista plikow w stalej kolejnosci (THIRD-PARTY-NOTICES.md + zrodla),
  - stale timestampy ZIP (2026-08-21 12:00:00),
  - ZIP_STORED (bez kompresji) -> wynik nie zalezy od wersji zlib,
  - stale atrybuty plikow.

Uzycie:  python3 scripts/build_zip.py
Wynik:   dist/arkszept.zip + SHA-256 na stdout.
"""
import hashlib
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# stala kolejnosc, alfabetyczna; U4b: moduly VoS (kodeki WASM jako base64
# w vos_wasm.js - bundler Dargoth obsluguje tylko ts/js/json)
FILES = [
    "avif_enc.js",
    "avif_wasm.js",
    "THIRD-PARTY-NOTICES.md",
    "arkszept_audio.js",
    "arkszept_audio_worklet.js",
    "arkszept_codec2.js",
    "arkszept_opus.js",
    "character_context.js",
    "emoji.js",
    "index.ts",
    "ios.js",
    "ios_state.js",
    "plugin.json",
    "profile.js",
    "storage.js",
    "vos.js",
    "vos_wasm.js",
    "webm.js",
    "wire.js",
    "sentlog.js",
]
FIXED_DATE = (2026, 8, 21, 12, 0, 0)
OUT_DIR = ROOT / "dist"
OUT_FILE = OUT_DIR / "arkszept.zip"


def build() -> bytes:
    OUT_DIR.mkdir(exist_ok=True)
    contents = {}
    for name in FILES:
        src = ROOT / name
        if not src.is_file():
            sys.exit(f"BLAD: brak pliku {name} w {ROOT}")
        contents[name] = src.read_bytes()

    with zipfile.ZipFile(OUT_FILE, "w", compression=zipfile.ZIP_STORED) as zf:
        for name in FILES:
            info = zipfile.ZipInfo(name, date_time=FIXED_DATE)
            info.create_system = 3
            info.external_attr = 0o644 << 16
            zf.writestr(info, contents[name])

    return contents["plugin.json"]


def self_check(expected_plugin_json: bytes) -> None:
    with zipfile.ZipFile(OUT_FILE) as zf:
        names = zf.namelist()
        assert names == FILES, f"nieoczekiwana zawartosc ZIP: {names}"
        parsed = json.loads(zf.read("plugin.json").decode("utf-8"))
        assert parsed["entryPoint"] == "index.ts", "plugin.json: entryPoint != index.ts"
        assert zf.read("index.ts") == (ROOT / "index.ts").read_bytes()
        assert zf.read("plugin.json") == expected_plugin_json


def main() -> None:
    plugin_json = build()
    self_check(plugin_json)
    digest = hashlib.sha256(OUT_FILE.read_bytes()).hexdigest()
    size = OUT_FILE.stat().st_size
    print(f"OK  {OUT_FILE.relative_to(ROOT)}  {size} B")
    print(f"SHA-256: {digest}")


if __name__ == "__main__":
    main()
