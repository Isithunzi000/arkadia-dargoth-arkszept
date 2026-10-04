"""Straznik swiezosci dist/arkszept.zip (fala po audycie tekstow 6f9d75e).

Znalezisko z pelnej macierzy QA 2026-10-04: commit audytowy zmienil
teksty w zrodlach (index.ts, wire.js), ale nikt nie przebudowal
dist/arkszept.zip - release'owy ZIP dystrybuowal pre-audytowe brzmienia
(3 wzmianek o euforii), podczas gdy zrodla i README byly juz po audycie.
Zaden istniejacy test tego nie lapal: asercje tekstowe biegaja po src,
a walidator ZIP-a robi smoke bez porownania tresci.

Ten test odpala deterministyczny build_zip.py do katalogu tymczasowego
i wymaga, zeby KAZDY plik tekstowy w committnietym dist/arkszept.zip
byl bajtowo identyczny ze zrodlami w repo. Skoro build jest
deterministyczny (stala data ZIP, ZIP_STORED), jedynym dozwolonym
rozjazdem sa swiadome zmiany niekrytyczne - a i te wymuszaja tu
przebudowe dista w tym samym commicie co zmiana zrodel.

Jesli dist/arkszept.zip nie istnieje (stan pre-release), test sie
skipuje - walidator release'owy CI robi to samo.

Uruchomienie z repo root: python3 -m unittest discover -s tests -t .
"""
import re
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist" / "arkszept.zip"


def _files_from_build_script() -> list:
    """FILES z build_zip.py - jedyna prawda o zawartosci paczki."""
    text = (ROOT / "scripts" / "build_zip.py").read_text(encoding="utf-8")
    return re.findall(
        r'^\s*"([A-Za-z0-9_-]+\.(?:js|ts|json|md))",$', text, re.M
    )


@unittest.skipUnless(DIST.is_file(), "brak dist/arkszept.zip - stan pre-release")
class TestDistFreshness(unittest.TestCase):
    def test_dist_zip_matches_sources_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            for name in _files_from_build_script():
                src = ROOT / name
                self.assertTrue(src.is_file(), f"brak zrodla {name}")
                (tmp_root / name).write_bytes(src.read_bytes())
            (tmp_root / "scripts").mkdir()
            build_src = (ROOT / "scripts" / "build_zip.py").read_text(
                encoding="utf-8")
            (tmp_root / "scripts" / "build_zip.py").write_text(
                build_src, encoding="utf-8")
            subprocess.run(
                ["python3", "scripts/build_zip.py"],
                cwd=tmp_root, check=True, capture_output=True,
            )
            with zipfile.ZipFile(tmp_root / "dist" / "arkszept.zip") as zf:
                fresh = {n: zf.read(n) for n in zf.namelist()}
        with zipfile.ZipFile(DIST) as zf:
            committed = {n: zf.read(n) for n in zf.namelist()}
        self.assertEqual(
            sorted(committed), sorted(fresh),
            "rozjazd listy plikow dist vs build_zip.py",
        )
        stale = [
            n for n in fresh
            if committed[n] != fresh[n]
        ]
        self.assertEqual(
            stale, [],
            "dist/arkszept.zip jest starszy niz zrodla: "
            f"{stale} - przebuduj dist w tym samym commicie co zmiany",
        )


if __name__ == "__main__":
    unittest.main()
