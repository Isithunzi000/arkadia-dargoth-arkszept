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
        self.assertIn("4.2.5", head, "stan musi wskazywac wersje docelowa 4.2.5")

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
        self.assertIn('"version": "4.7.0-dev.1"', read("plugin.json"))

    def test_index_ts_version(self):
        self.assertIn('PLUGIN_VERSION = "4.7.0-dev.1"', read("index.ts"))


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
        for rel in ("wire.js", "vos.js"):
            with self.subTest(rel=rel):
                self.assert_no_contradiction(rel)

    def test_receiving_scope_is_normative(self):
        self.assertIn(
            "Odbiorca akceptuje i dekoduje Codec2 700C (`codec_id 3`), "
            "ale nadawcza drabinka nigdy go nie wybiera.",
            read("docs/ARKSZEPT-v1.md"),
        )


class TestConsciousTransportDocumentation(unittest.TestCase):
    """Aktualne UI i lokalny wynik wysylki; zadnych statusow odbiorcy."""

    @staticmethod
    def prose(text):
        return re.sub(r"\s+", " ", text)

    def assertProseRegex(self, text, pattern):
        self.assertIsNotNone(
            re.search(pattern, self.prose(text), re.I),
            f"brak wymaganej reguły: {pattern}",
        )

    current_docs = (
        "README.md",
        "docs/UI-v3.md",
        "docs/WIRE-v2.md",
        "docs/ARKSZEPT-v1.md",
    )

    # Kontrakty normatywne dokumentowane wylacznie w docs/ — README to
    # opis dla gracza (uproszczony 2026-12-15), bez regul transportu.
    contract_docs = (
        "docs/UI-v3.md",
        "docs/WIRE-v2.md",
        "docs/ARKSZEPT-v1.md",
    )

    def test_no_delivery_read_or_echo_timeout_status(self):
        forbidden = (
            re.compile(r"\bdelivered\b", re.I),
            re.compile(r"\bread\b", re.I),
            re.compile(r"dostarczono|niedostarczono|dostarczone do serwera", re.I),
            re.compile(r"pending\s*(?:→|->)\s*echo", re.I),
            re.compile(r"timeout[^\n]{0,100}niedostarcz", re.I),
        )
        for rel in self.current_docs + ("docs/PORT.md", "docs/PARITY-v1.json"):
            text = read(rel)
            for pattern in forbidden:
                with self.subTest(rel=rel, pattern=pattern.pattern):
                    self.assertIsNone(pattern.search(text))

    def test_readme_names_controls_present_in_code(self):
        code = read("index.ts")
        self.assertIn('ui.bearerChip.textContent = (eff === "telepatia" ? "Telepatia" : "Szept") + " ▾"', code)
        self.assertIn('arkszept-banner-cta", "Sparuj"', code)
        self.assertIn('arkszept-empty-cta", "Sparuj"', code)
        self.assertNotIn('menuItem("Usuń parowanie lokalnie"', code)
        self.assertNotIn("Usuń parowanie lokalnie", code)
        # README (opis dla gracza) nie nosi nazw kontrolek — pilnujemy
        # wylacznie braku wycofanych zwrotow.
        text = read("README.md")
        for stale in (
            "checkbox **Telepatia**",
            "Usuń parowanie lokalnie",
            "menu ⋮ → **Nośnik: telepatia**",
            "Menu ⋮ → **Sparuj**",
        ):
            self.assertNotIn(stale, text)

    def test_local_results_and_echo_contract_everywhere(self):
        for rel in self.contract_docs:
            text = read(rel)
            for status in ("wyslano", "wyslano-czesciowo", "nie-wyslano"):
                with self.subTest(rel=rel, status=status):
                    self.assertIn(status, text)
            self.assertProseRegex(text, r"brak echa.{0,140}(?:nie jest błędem|nie zmienia wyniku)")
            self.assertProseRegex(text, r"(?:ACK|potwierdzenia).{0,100}(?:brak|nie)")

    def test_multipart_stops_and_preserves_draft(self):
        for rel in self.contract_docs:
            text = read(rel)
            with self.subTest(rel=rel):
                self.assertProseRegex(text, r"wszystkie linie.{0,100}wyslano")
                self.assertProseRegex(text, r"co najmniej jedna.{0,160}wyslano-czesciowo")
                self.assertProseRegex(text, r"zero skutecznie przekazanych.{0,100}nie-wyslano")
                self.assertProseRegex(text, r"po błędzie.{0,160}(?:zatrzym|nie wysyła)")
                self.assertProseRegex(text, r"szkic.{0,120}(?:zachowan|pozostaje)")

    def test_multicast_has_independent_leg_results(self):
        for rel in self.contract_docs:
            text = read(rel)
            with self.subTest(rel=rel):
                self.assertProseRegex(text, r"(?:każda noga|wynik per noga|per noga multicastu)")
                self.assertProseRegex(text, r"noga.{0,180}niezależ")
                self.assertProseRegex(text, r"mieszane wyniki.{0,100}wyslano-czesciowo")

    def test_ttl_starts_locally_without_synchronization(self):
        sentence = (
            "TTL nadawcy startuje po pełnym, pomyślnym wysłaniu, "
            "a TTL odbiorcy po poprawnym złożeniu i odszyfrowaniu."
        )
        for rel in self.contract_docs:
            text = read(rel)
            with self.subTest(rel=rel):
                self.assertIn(sentence, self.prose(text))
                self.assertProseRegex(text, r"bez synchronizacji TTL")
                self.assertProseRegex(text, r"(?:częściowa wysyłka|wyslano-czesciowo).{0,160}(?:nie startuje|nie rozpoczyna).{0,80}TTL")

    def test_one_offer_and_uint32_exhaustion(self):
        exact_error = (
            "Nie wysłano. Osiągnięto limit numerów wiadomości dla tego parowania. "
            "Sparuj ponownie, aby kontynuować."
        )
        for rel in ("docs/WIRE-v2.md", "docs/ARKSZEPT-v1.md"):
            text = read(rel)
            with self.subTest(rel=rel):
                self.assertIn("najwyżej jedna własna oczekująca oferta", text)
                self.assertNotIn("≤8", text)
                self.assertNotIn("2^63", text)
                self.assertIn("0..0xffffffff", text)
                self.assertIn("nextSend = 0x100000000", text)
                self.assertIn(exact_error, text)
                self.assertProseRegex(text, r"DELETE/REACTION.{0,100}uint32")
                self.assertProseRegex(text, r"rekey.{0,100}nextSend = 0.{0,60}lastRecv = -1")

    def test_reassembly_key_contains_character_epoch_and_bearer(self):
        code = read("wire.js")
        self.assertIn("context.owner", code)
        self.assertIn("context.epoch", code)
        self.assertIn("context.bearer", code)
        for rel in ("docs/WIRE-v2.md", "docs/ARKSZEPT-v1.md"):
            text = read(rel)
            with self.subTest(rel=rel):
                self.assertIn("nadawca + właściciel postaci + epoka parowania + nośnik + msgId", text)
                self.assertProseRegex(text, r"kolizj.{0,160}(?:rekey|epok)")

    def test_remote_unpair_is_the_only_removal(self):
        # WIRE-v2.md cytuje ten zwrot wprost (celowo udokumentowane
        # historyczne zachowanie lokalnego kasowania), README nie nosi
        # regul transportu — audyt obu wyłącznie w UI-v3 i ARKSZEPT-v1.
        for rel in ("docs/UI-v3.md", "docs/ARKSZEPT-v1.md"):
            text = read(rel)
            with self.subTest(rel=rel):
                self.assertNotIn("Usuń parowanie lokalnie", text)
                self.assertProseRegex(text, r"Usuń parowanie.{0,200}UNPAIR")
                self.assertProseRegex(text, r"(?:błąd|błędzie|niepowodzenie).{0,180}(?:klucze|parowanie).{0,100}(?:zostają|pozostaje|bez zmian)")

    def test_ui_covers_operation_lifecycle_and_accessibility(self):
        text = read("docs/UI-v3.md")
        for needle in (
            "wersję szkicu",
            "wersję podglądu",
            "IME",
            "Ctrl+Enter",
            "Shift+Enter",
            "aria-busy",
            "fokus",
            "strzałki",
            "Home/End",
        ):
            with self.subTest(needle=needle):
                self.assertIn(needle, text)


class TestReadmeCarrierAndLibraryParagraph(unittest.TestCase):
    """IoS leci szeptem lub telepatia (z nota o pojemnosci); akapit o
    bibliotece protokolu bez naglowka sekcji — wspolny lead z wersja www."""

    @staticmethod
    def prose(text):
        return re.sub(r"\s+", " ", text)

    def test_ios_carrier_and_telepathy_capacity_note(self):
        text = self.prose(read("README.md"))
        self.assertIsNotNone(
            re.search(r"\*\*IoS\*\* \(Image over Szept\).{0,260}nośnikiem jest szept lub telepatia", text),
            "README: IoS nie wspomina nośnika szept/telepatia",
        )
        self.assertIsNone(
            re.search(r"nośnikiem jest tylko szept", text),
            "README: stary zwrot „nośnikiem jest tylko szept\"",
        )
        self.assertIn(
            "Telepatia jako nośnik opcjonalny ma „mniejszą pojemność” niż szept, "
            "więc przesłane obrazki lub dźwięk muszą być mniejsze/krótsze",
            text,
        )

    def test_library_paragraph_without_section_header(self):
        raw = read("README.md")
        self.assertIsNone(
            re.search(r"## Rdzeń protokołu", raw),
            "README: nagłówek sekcji zamiast zwykłego akapitu",
        )
        # Akapit to WYLACZNIE zdanie wlasciciela z linkiem — zadnych
        # dopiskow technicznych (vendoring, piny, hasze); dyrektywa 2026-12-17.
        self.assertIsNone(
            re.search(r"vendoring|LIBRARY-PIN|PARITY-v1", raw),
            "README: dopiski techniczne w akapicie o bibliotece",
        )
        self.assertIsNotNone(
            re.search(
                r"Moduły protokołu \(wire, ios, vos, webm, emoji, storage, "
                r"character_context, kodeki WASM i adapter audio\) są wydzielone "
                r"do biblioteki \[arkszept-js\]\(https://github\.com/Isithunzi000/arkszept-js\)\.",
                self.prose(raw),
            ),
            "README: akapit o bibliotece ma byc wyłącznie zdaniem z linkiem",
        )

    def test_vos_player_language_without_dev_jargon(self):
        # VoS opisany jezykiem gracza — bez „drutu”, „cap”, „rungi” i
        # trybow enkodera (VOIP/AUDIO); dyrektywa wlasciciela 2026-12-17.
        raw = read("README.md")
        for pattern in (r"\bdrut", r"\bcap\b", r"rungi", r"\bVOIP\b", r"\bAUDIO\b"):
            self.assertIsNone(
                re.search(pattern, raw),
                f"README: zargon techniczny w opisie VoS: {pattern}",
            )
        self.assertIsNotNone(
            re.search(
                r"nagrania z mikrofonu i pliki są kodowane z ustawieniami dobranymi do źródła",
                self.prose(raw),
            ),
            "README: brak opisu kodowania dopasowanego do zrodla",
        )


if __name__ == "__main__":
    unittest.main()
