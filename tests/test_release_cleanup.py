"""Straznik porzadkow po opublikowaniu wydania."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TestReleaseCleanup(unittest.TestCase):
    def test_aktywny_plan_zostal_usuniety(self):
        plan = ROOT / "docs/PLAN-NAPRAW-AUDYT-2026-11-06.md"
        self.assertFalse(plan.exists(), "zakonczony plan nadal znajduje sie w repo")

    def test_audyt_i_zasady_transportu_pozostaly(self):
        for rel in (
            "docs/AUDYT-UI-PROTOKOL-2026-11-06.md",
            "docs/ZASADY-TRANSPORTU.md",
        ):
            with self.subTest(rel=rel):
                self.assertTrue((ROOT / rel).is_file(), f"usunieto dokument {rel}")


if __name__ == "__main__":
    unittest.main()
