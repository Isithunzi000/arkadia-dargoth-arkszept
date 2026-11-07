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
import os
import pathlib
import re
import unittest

ROOT = pathlib.Path(os.environ.get(
    "ARKSZEPT_TEST_ROOT",
    pathlib.Path(__file__).resolve().parent.parent,
)).resolve()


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
        self.assertIn("4.1.0", head, "stan musi wskazywac wersje docelowa 4.1.0")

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



class TestB6DocErrata(unittest.TestCase):
    """Errata dokumentacji po fali B6 (F1-F3) i notka o heurystyce B1.

    1. PAIR_REJECT to ramka zewnetrzna 0x05 (0x03 = MSG od engine v3),
       wiersz tabeli ramek musi to pinowac.
    2. Zadna strona dokumentacji/testow nie moze nazywac reject ramka
       0x03.
    3. Macierz stan x ramka, kolumna P: odrzucenie dziala tez przy
       re-pair (kasuje najnowsza oczekujaca oferte, sesja nietknieta);
       guard-ignor tylko przy pustym buforze.
    4. Skrzyzowanie 8a PRxPR: oba pending kasowane -> oba w N;
       guard-ignor tylko przy juz pustym buforze (nie "dwa guard-
       ignory").
    5. Tryb "wszyscy na lokacji" (B1): dopasowanie po imieniu z GMCP
       to swiadoma heurystyka - Dargoth nie rozroznia przedmiotow/
       zwlok/graczy spoza druzyny.
    """

    def test_reject_is_0x05_row(self):
        t = read("docs/ARKSZEPT-v1.md")
        self.assertIn("0x05 | PAIR_REJECT", t)

    def test_no_reject_0x03_anywhere(self):
        for rel in ("docs/ARKSZEPT-v1.md", "docs/ARKSZEPT-v2.md",
                    "tests/test_ui.py"):
            self.assertNotIn("PAIR_REJECT (0x03)", read(rel),
                             f"{rel}: reject to 0x05, nie 0x03")

    def test_matrix_p_column_repair(self):
        t = read("docs/ARKSZEPT-v1.md")
        m = re.search(r"\| PAIR_REJECT \|[^\n]*\|[^\n]*\|([^\n]*)\|", t)
        self.assertIsNotNone(m, "brak wiersza PAIR_REJECT w macierzy")
        pcol = m.group(1)
        self.assertIn("re-pair", pcol)
        self.assertIn("sesja nietknięta", pcol)

    def test_crossing_8a_pr_pr(self):
        t = read("docs/ARKSZEPT-v1.md")
        m = re.search(r"8a\..{0,700}", t, re.S)
        self.assertIsNotNone(m, "brak skrzyzowania 8a")
        block = m.group(0)
        self.assertIn("PR⊗PR", block)
        self.assertIn("oba pending", block)
        self.assertIn("guard", block)

    def test_b1_location_heuristic_deliberate(self):
        t = read("docs/ARKSZEPT-v1.md")
        self.assertIn("świadoma heurystyka", t)
        self.assertIn("rest-noncombat", t)

    def test_ui_docstring_frame_no(self):
        t = read("tests/test_ui.py")
        m = re.search(r'class TestB6Reject.*?\n    """(.*?)"""', t, re.S)
        self.assertIsNotNone(m)
        self.assertIn("0x05", m.group(1))


class TestVersion262(unittest.TestCase):
    def test_plugin_json_version(self):
        self.assertIn('"version": "4.1.0"', read("plugin.json"))

    def test_index_ts_version(self):
        self.assertIn('PLUGIN_VERSION = "4.1.0"', read("index.ts"))


class TestCodec700CDocumentation(unittest.TestCase):
    """ID 3: odbior i dekodowanie tak, nadawczy auto-dobor nie."""

    current_docs = (
        "docs/ARKSZEPT-v1.md",
        "docs/WIRE-v2.md",
        "docs/UI-v3.md",
        "README.md",
    )
    forbidden = (
        re.compile(r"\b700C\b[\s\S]{0,180}\breserved\b|\breserved\b[\s\S]{0,180}\b700C\b", re.I),
        re.compile(r"\b700C\b[\s\S]{0,180}\bodrzucone na zawsze\b|\bodrzucone na zawsze\b[\s\S]{0,180}\b700C\b", re.I),
        re.compile(r"\b700C\b[\s\S]{0,180}\bmartw(?:e|a|y)\b|\bmartw(?:e|a|y)\b[\s\S]{0,180}\b700C\b", re.I),
    )

    def assert_no_contradiction(self, rel):
        text = read(rel)
        for block in re.split(r"\n\s*\n", text):
            if "700C" not in block:
                continue
            for pattern in self.forbidden:
                self.assertIsNone(
                    pattern.search(block),
                    f"{rel}: sprzeczny opis 700C: {block.strip()}",
                )

    def test_docs_do_not_reject_or_reserve_700c(self):
        for rel in self.current_docs:
            with self.subTest(rel=rel):
                self.assert_no_contradiction(rel)

    def test_source_comments_match_700c_contract(self):
        for rel in ("wire.js", "vos.js", "tests/vos-diet.test.mjs"):
            with self.subTest(rel=rel):
                self.assert_no_contradiction(rel)

    def test_receiving_scope_is_normative(self):
        self.assertIn(
            "Odbiorca akceptuje i dekoduje Codec2 700C (`codec_id 3`), "
            "ale nadawcza drabinka nigdy go nie wybiera.",
            read("docs/ARKSZEPT-v1.md"),
        )


if __name__ == "__main__":
    unittest.main()
