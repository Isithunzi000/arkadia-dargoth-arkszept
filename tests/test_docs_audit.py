"""Straznicy dokumentacji (fala F6 - korekty z audytu 2026-09-20).

Kazdy test tu odpowiada jednemu znalezisku audytu:
1. THIRD-PARTY-NOTICES.md sekcja B = wierny tekst COPYING z repo xiph/opus
   (klauzula 3 + akapit patentowy), nie parafraza.
2. ARKSZEPT-v1.md: tytul z IoS + jawny stan implementacji CHUNK_SIZE
   (kod 1800 vs spec 3736, bump przy fali VoS/IoS).
3. WIRE-v2.md: status "zrealizowane" (nie "bramka przed F2").
4. UI-v2.md: naglowek odnotowuje rozszerzenia F3a/F4 i UI-v3.
5. Wersja 3.5.13 spojna: plugin.json + index.ts.
"""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestNoticesOpusVerbatim(unittest.TestCase):
    """Sekcja B notices = wierny COPYING libopus (znalezisko 4 audytu)."""

    def setUp(self):
        self.t = read("THIRD-PARTY-NOTICES.md")

    def test_opus_clause3_verbatim(self):
        self.assertIn(
            "Neither the name of Internet Society, IETF or IETF Trust",
            self.t,
            "klauzula 3 BSD musi byc wiernym tekstem COPYING opus",
        )

    def test_opus_patent_rider(self):
        self.assertIn("royalty-free patent licenses", self.t)
        for ipr in ("ipr/1524", "ipr/1914", "ipr/1526"):
            self.assertIn(ipr, self.t, f"brak linku patentowego {ipr}")

    def test_opus_copyright_current(self):
        self.assertIn("2001-2023", self.t)
        self.assertIn("Mozilla, Amazon", self.t)


class TestSpecHeaders(unittest.TestCase):
    """Naglowki statusowe specow (znaleziska 1, 2, 3, 6 audytu)."""

    def test_wire_v2_status_implemented(self):
        head = "\n".join(read("docs/WIRE-v2.md").splitlines()[:6])
        self.assertRegex(head, r"Status: zrealizowane")

    def test_ui_v2_status_extensions(self):
        head = "\n".join(read("docs/UI-v2.md").splitlines()[:8])
        self.assertIn("F3a", head)
        self.assertIn("UI-v3", head)

    def test_arkszept_title_ios(self):
        first = read("docs/ARKSZEPT-v1.md").splitlines()[0]
        self.assertIn("IoS", first)

    def test_arkszept_chunk_implementation_note(self):
        t = read("docs/ARKSZEPT-v1.md")
        m = re.search(r"Stan implementacji(?:[^\n]*\n){1,8}", t)
        self.assertIsNotNone(m, "brak bloku 'Stan implementacji' w ARKSZEPT-v1")
        block = m.group(0)
        self.assertIn("1800", block, "notka musi nazywac stan kodu (1800)")
        self.assertIn("3736", block, "notka musi nazywac stan docelowy (3736)")


class TestVersion262(unittest.TestCase):
    def test_plugin_json_version(self):
        self.assertIn('"version": "3.5.13"', read("plugin.json"))

    def test_index_ts_version(self):
        self.assertIn('PLUGIN_VERSION = "3.5.13"', read("index.ts"))


if __name__ == "__main__":
    unittest.main()
