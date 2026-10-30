"""Koszt i kompletnosc macierzy E2E Dargotha.

Gate strukturalny workflow .github/workflows/e2e.yml (fala 2026-10-30):
chromium shardowany rownolegle, push z e2e/** odpala tylko dotkniete
specy (+ baseline), wszystko poza e2e/** = pelna macierz. Test pilnuje
kontraktu na poziomie znacznikow zrodla - nie duplikuje logiki selecta.
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TestE2EMatrixGate(unittest.TestCase):
    def setUp(self):
        self.source = (ROOT / ".github" / "workflows" / "e2e.yml").read_text(
            encoding="utf-8"
        )

    def test_projekt_wszystkich_przegladarek_dostepny(self):
        for project in ("chromium", "firefox", "webkit-a", "webkit-b"):
            self.assertIn(f"project: '{project}'", self.source)

    def test_chromium_shardowany(self):
        # stala liczby shardow (strojenie = jedna zmiana tutaj)
        self.assertIn("const SHARDS = 6;", self.source)
        # shard przekazywany do playwrighta z matrixa
        self.assertIn('--shard="${{ matrix.shard }}"', self.source)

    def test_push_rozpoznaje_zakres_zmian(self):
        self.assertIn("EVENT_NAME: ${{ github.event_name }}", self.source)
        # pelna macierz gdy cokolwiek poza e2e/** ruszylo sie w pushu
        self.assertIn("!f.startsWith('e2e/')", self.source)
        # payload bez listy plikow (>20 commitow) = bezpieczny brzeg: pelna
        self.assertIn("files.length === 0", self.source)

    def test_filtr_dotknietych_specow_ma_baseline(self):
        # push z samych e2e/**: dotkniete specy + baseline smoke
        self.assertIn("arkszept.spec.ts", self.source)
        self.assertIn("c.modified || []", self.source)
        self.assertIn("c.added || []", self.source)

    def test_dispatch_ma_reczny_filtr_specow(self):
        self.assertIn("SPECS_INPUT", self.source)
        self.assertIn("specs:", self.source)

    def test_artifacty_rozdzielone_per_noga(self):
        self.assertIn("arkszept-e2e-${{ matrix.project }}-${{ matrix.label }}", self.source)


if __name__ == "__main__":
    unittest.main()
