"""Straznik neutralnego jezyka w plikach zrodlowych repozytorium."""
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
_SUFFIXES = {".js", ".json", ".md", ".mjs", ".py", ".ts", ".txt", ".yml", ".yaml"}
_SKIPPED_DIRS = {".git", "dist", "node_modules", "__pycache__"}
# Czesci skladane w kodzie, aby wzorce nie byly same trafieniami skanu.
_STEMS = ("ch" + "uj", "ku" + "rw", "pie" + "rdol", "je" + "b", "piz" + "d")
_PATTERN = re.compile(r"\b(?:" + "|".join(_STEMS) + r")\w*\b", re.IGNORECASE)


class TestRepositoryLanguage(unittest.TestCase):
    def test_pliki_zrodlowe_maja_neutralny_jezyk(self):
        hits = []
        scanned = 0
        for path in sorted(ROOT.rglob("*")):
            if not path.is_file() or path.suffix not in _SUFFIXES:
                continue
            relative = path.relative_to(ROOT)
            if any(part in _SKIPPED_DIRS for part in relative.parts):
                continue
            if path.name.endswith("_wasm.js"):
                continue
            try:
                text = path.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            scanned += 1
            for number, line in enumerate(text.splitlines(), 1):
                if _PATTERN.search(line):
                    hits.append(f"{relative.as_posix()}:{number}")
        self.assertGreater(scanned, 100, "skan musi objac rzeczywiste zrodla repo")
        self.assertEqual(hits, [], "niedozwolone slownictwo: " + ", ".join(hits))


if __name__ == "__main__":
    unittest.main()
