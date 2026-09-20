"""Straznik swiezosci vos_wasm.js: base64 w bundle'u musi dekodowac sie
bajt w bajt do binariow zrodlowych w docs/arkszept-wasm/ (regeneracja:
python3 scripts/build_wasm_b64.py)."""
import base64
import hashlib
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

PAIRS = {
    "CODEC2_WASM_B64": "docs/arkszept-wasm/codec2/arkszept_codec2.wasm",
    "OPUS_WASM_B64": "docs/arkszept-wasm/opus-modul/arkszept_opus.wasm",
}


class TestVosWasmFresh(unittest.TestCase):
    def test_b64_matches_wasm_sources(self):
        js = (ROOT / "vos_wasm.js").read_text(encoding="utf-8")
        for const, rel in PAIRS.items():
            m = re.search(const + r'\s*=\s*\n\s*"([A-Za-z0-9+/=]+)";', js)
            self.assertIsNotNone(m, f"brak stalej {const} w vos_wasm.js")
            decoded = base64.b64decode(m.group(1))
            src = (ROOT / rel).read_bytes()
            self.assertEqual(
                hashlib.sha256(decoded).hexdigest(),
                hashlib.sha256(src).hexdigest(),
                f"{const} niezgodna z {rel} — regeneruj: scripts/build_wasm_b64.py",
            )

    def test_zip_contains_vos_modules(self):
        # build_zip.py pakuje moduly VoS (kolejnosc alfabetyczna, stala)
        script = (ROOT / "scripts/build_zip.py").read_text(encoding="utf-8")
        for name in ["vos.js", "vos_wasm.js", "webm.js",
                     "arkszept_codec2.js", "arkszept_opus.js"]:
            self.assertIn(f'"{name}"', script, f"brak {name} w FILES build_zip.py")


if __name__ == "__main__":
    unittest.main()
