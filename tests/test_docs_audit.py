"""Straznicy dokumentacji (fala F6 - korekty z audytu 2026-09-20).

Kazdy test tu odpowiada jednemu znalezisku audytu:
1. THIRD-PARTY-NOTICES.md sekcja B = wierny tekst COPYING z repo xiph/opus
   (klauzula 3 + akapit patentowy), nie parafraza.
2. ARKSZEPT-v1.md: tytul z IoS + jawny stan implementacji CHUNK_SIZE
   (kod 1800 vs spec 3736, bump przy fali VoS/IoS).
3. WIRE-v2.md: status "zrealizowane" (nie "bramka przed F2").
4. UI-v2.md: naglowek odnotowuje rozszerzenia F3a/F4 i UI-v3.
5. Wersja 3.9.1 spojna: plugin.json + index.ts (ratchet v2, ARKSZEPT-v2.md).
6. ARKSZEPT-v2.md (fala W1): naglowek statusowy ze stanem
   implementacji, sekcje 6.7 (ratchet) i 6.8 (twarde reguly v2),
   MAX_SKIP = 4096, dup klasyfikowany wylacznie po liczniku, brak
   negocjacji/fallbacku, grace wspolpracujacy z ratchetem.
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


class TestArkSzeptV2Ratchet(unittest.TestCase):
    """Straznik speca v2 (fala W1): pinuje normatywne reguly ratcheta."""

    def setUp(self):
        self.t = read("docs/ARKSZEPT-v2.md")

    def test_v2_header(self):
        first = self.t.splitlines()[0]
        self.assertIn("ArkSzept v2", first)
        head = "\n".join(self.t.splitlines()[:8])
        self.assertIn("Wersja dokumentu: 1.1", head)
        self.assertIn("Status: normatywny", head)
        self.assertIn("Stan implementacji", head, "brak jawnego stanu implementacji")
        self.assertIn("4.0.0", head, "stan musi wskazywac wersje docelowa 4.0.0")

    def test_v2_sections_present(self):
        self.assertIn("## 6.7.", self.t, "brak sekcji 6.7 (ratchet)")
        self.assertIn("## 6.8.", self.t, "brak sekcji 6.8 (twarde reguly)")

    def test_v2_ratchet_definition(self):
        self.assertIn("k_{n+1} = SHA256(k_n)", self.t, "brak definicji lancucha")
        self.assertIn("MAX_SKIP = 4096", self.t, "brak stalej MAX_SKIP = 4096")
        self.assertIn("bit-identyczna z v1", self.t,
                      "pierwsza wiadomosc musi byc bit-identyczna z v1")

    def test_v2_hard_rules(self):
        self.assertIn("bez deszyfracji", self.t,
                      "dup musi byc klasyfikowany bez deszyfracji")
        self.assertIn("brak negocjacji, brak bitu caps, brak fallbacku",
                      self.t, "v2 musi byc twardy: bez negocjacji/fallbacku")
        self.assertIn("winduje", self.t,
                      "grace musi windowac lancuch (RAM, bez persistu)")
        self.assertIn("zero migracji danych", self.t,
                      "snapshot storage nie moze sie zmieniac")


class TestVersion262(unittest.TestCase):
    def test_plugin_json_version(self):
        self.assertIn('"version": "4.0.0"', read("plugin.json"))

    def test_index_ts_version(self):
        self.assertIn('PLUGIN_VERSION = "4.0.0"', read("index.ts"))


if __name__ == "__main__":
    unittest.main()
