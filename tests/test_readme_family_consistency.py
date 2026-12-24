"""Straznik spojnosci README z rodzina ArkSzept (offline, stdlib)."""
import json
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXPECTED_H2 = ["## Moduły", "## Możliwości IoS", "## Możliwości VoS",
                "## Użycie w skrócie", "## Instalacja", "## Komendy",
                "## Aktualizacja", "## Wymagania", "## Licencje"]

DESC = (
    "E2E szyfrowany komunikator: teksty, obrazki i wiadomości głosowe "
    "między sparowanymi graczami. Serwer gry widzi wyłącznie zaszyfrowane "
    "ramki (alias /arkszept)."
)


class TestReadmeFamilyConsistency(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.readme = (ROOT / "README.md").read_text(encoding="utf-8")
        pj = json.loads((ROOT / "plugin.json").read_text(encoding="utf-8"))
        cls.expected_desc = pj["metadata"]["description"]

    def test_exact_h2_sequence(self):
        heads = [l for l in self.readme.splitlines() if l.startswith("## ")]
        self.assertEqual(heads, EXPECTED_H2)

    def test_description_blockquote_matches_manifest(self):
        self.assertEqual(self.expected_desc, DESC)
        self.assertIn(f"\n> {self.expected_desc}\n", self.readme)

    def test_client_interop_up_to_date(self):
        self.assertIn("Klient nie ma znaczenia — może być oficjalny WWW, Dargoth lub Mudlet.", self.readme)
        self.assertNotIn("W przyszłości również Mudlet", self.readme)

    def test_licenses_section_complete_and_last(self):
        lic = self.readme.split("## Licencje", 1)[1]
        self.assertNotIn("\n## ", lic)
        for needle in ("AGPL-3.0", "Codec2 (LGPL-2.1)", "libopus (BSD-3-Clause)",
                       "libavif (BSD-2-Clause)", "@jsquash", "Apache-2.0",
                       "Emscripten (MIT)", "THIRD-PARTY-NOTICES.md"):
            self.assertIn(needle, lic)

    def test_common_ui_phrasing(self):
        self.assertIn("Okno: alias `/arkszept`.", self.readme)
        self.assertIn("przez wtyczkę", self.readme)


if __name__ == "__main__":
    unittest.main()
