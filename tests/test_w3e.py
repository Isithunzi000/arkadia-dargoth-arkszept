# Straznik W3e (2026-09-25, decyzje ownera po testach na kliencie):
# A) ikona telepatii wariant B wylacznie przy wpisach historii niesionych
#    telepatia (in+out, tooltip "telepatia"); znika z listy kontaktow
#    i pickera nosnika; ikony autoplay wariant 4 (prosty glosnik ON/OFF)
# B) lista kontaktow: pigulki "telepatia" (status, nieklikalna, tylko
#    sparowani) / "sparuj" (klikalna, paruje) / "bez szyfr." (klikalna,
#    wlacza z powrotem szyfrowanie); niesparowany = wylacznie "sparuj";
#    tarcza usuwana; mute zostaje klikalna ikona; zegarek TTL zostaje
# C) interlocki: chip TTL + zegarek ukrywane przy wyl. szyfrowaniu (G1);
#    guard ev.repeat na bindzie (G2); stop nagrywania na blur okna (G3);
#    tryb PTT (przytrzymaj) per bind klawiszowy, mysz zawsze przelacznik
# D) nazwy UI: "glosowka" -> "wiadomosc glosowa"; "Autoplay" ->
#    "Automatyczne odtwarzanie"; "(VoS)" wyciety z UI; bind z wyjasnieniem
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestW3eIkony(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_telepatia_wariant_b(self):
        # glowa + promienie (decyzja ownera, 2026-09-25)
        for s in ['cx="12" cy="14" r="4.2"', "M12 5.5V3",
                  "M6.5 7.5L5 5", "M17.5 7.5L19 5"]:
            self.assertIn(s, self.ts, f"brak wariantu B telepatii: {s}")

    def test_telepatia_tylko_w_historii(self):
        # ikona = jedno miejsce uzycia: meta wpisu w historii
        self.assertEqual(self.ts.count('swIcon("telepathy")'), 1,
                         "ikona telepatii poza meta wpisu historii")
        self.assertIn('e.bearer === "telepatia"', self.ts,
                      "brak bramki nośnika wpisu")
        self.assertIn('chan.title = "No' + chr(347) + 'nik: telepatia"', self.ts,
                      "brak tooltipu No\u015bnik: telepatia przy wpisie")
        # definicja pola na typie wpisu
        m = re.search(r"type HistoryEntry = \{[\s\S]*?\n\};", self.ts)
        self.assertIsNotNone(m, "brak typu HistoryEntry")
        self.assertIn("bearer", m.group(0), "HistoryEntry bez pola bearer")

    def test_telepatia_poza_lista_i_pickerem(self):
        self.assertNotIn("arkszept-ico-tele", self.ts,
                         "resztka mini-ikony telepatii na liscie")
        self.assertNotIn('swIcon("telepathy") + " "', self.ts,
                         "resztka ikony w pickerze nosnika")

    def test_autoplay_wariant_4(self):
        # prosty glosnik ON/OFF (decyzja ownera, 2026-09-25)
        self.assertIn('M11 6 7 9.5H4v5h3l4 3.5z', self.ts,
                      "brak wariantu 4 glosnika ON")
        self.assertIn("M15 9.5a4 4 0 0 1 0 5", self.ts,
                      "brak fali ON w wariancie 4")
        self.assertIn("m15.5 9.5 5 5", self.ts,
                      "brak krzyzyka OFF w wariancie 4")
        self.assertNotIn('M15.5 8.5a5 5 0 0 1 0 7', self.ts,
                         "stara ikona glosnika ON do podmiany")
        self.assertNotIn('m16 9 5 6', self.ts,
                         "stara ikona glosnika OFF do podmiany")


class TestW3eListaPigulki(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_pigulki_na_liscie(self):
        for s in ["arkszept-pill", '"telepatia"', '"sparuj"',
                  '"bez szyfr."', "arkszept-pill-sparuj",
                  "arkszept-pill-plain", "arkszept-pill-tele"]:
            self.assertIn(s, self.ts, f"brak pigulki: {s}")

    def test_zasada_niesparowanego(self):
        # renderContactList: sparowanie bramkuje telepatie/mute/zegarek;
        # niesparowany = wylacznie "sparuj"
        m = re.search(
            r"function renderContactList\(\)[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "brak renderContactList")
        seg = m.group(0)
        self.assertIn('c.machine.state === "sparowany"', seg,
                      "bramka sparowania na liscie")
        self.assertIn('if (paired)', seg, "bramka sparowania")
        self.assertIn("if (!c.encryptOut)", seg,
                      "pigulka bez szyfr. tylko przy wyl. szyfrowaniu")

    def test_tarcza_usunieta_z_listy(self):
        m = re.search(
            r"function renderContactList\(\)[\s\S]*?\n\}\n", self.ts)
        seg = m.group(0)
        self.assertNotIn("arkszept-ico-shield", seg,
                         "tarcza ma zniknac z wiersza listy")
        self.assertNotIn("shield-check", seg)
        self.assertNotIn("shield-exclaim", seg)
        # osierocona regula CSS mini-tarczy tez precz
        self.assertNotIn(".arkszept-mini .arkszept-ico-shield-ok",
                         self.ts)

    def test_sparuj_klikalna(self):
        # klik w pigulke = przejscie do rozmowy + start parowania
        m = re.search(
            r"function renderContactList\(\)[\s\S]*?\n\}\n", self.ts)
        seg = m.group(0)
        self.assertIn("arkszept-pill-sparuj", seg)
        self.assertRegex(seg, r"addEventListener\(\"click\"")
        self.assertIn('switchTo(c.name, true)', seg,
                      "klik sparuj ma przelaczyc rozmowe na kontakt")


class TestW3eInterlocki(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_g1_ttl_ukrywane_przy_jawnym(self):
        # chip TTL w kompozerze: widoczny tylko gdy TTL ustawiony
        # I szyfrowanie wlaczone (jawne wiadomosci nie znikaja)
        m = re.search(
            r"function renderTtlChip\(\)[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "brak renderTtlChip")
        seg = m.group(0)
        self.assertIn("encryptOut", seg,
                      "chip TTL bez bramki szyfrowania")
        # zegarek na liscie: ta sama bramka
        m2 = re.search(
            r"function renderContactList\(\)[\s\S]*?\n\}\n", self.ts)
        seg2 = m2.group(0)
        i_clk = seg2.index("arkszept-ico-ttl")
        self.assertLess(seg2.index("encryptOut", 0), i_clk,
                        "zegarek TTL na liscie bez bramki szyfrowania")

    def test_g2_guard_repeat(self):
        m = re.search(
            r"function onRootKeydown\([\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "brak onRootKeydown")
        self.assertIn("ev.repeat", m.group(0),
                      "brak guarda na przytrzymany klawisz")

    def test_g3_blur_stop_nagrywania(self):
        # W8 fala B: handler blur jest named (onWindowBlur) — zdejmowalny
        # w destroy(); guard pilnuje kontraktu, nie ksztaltu inline arrow
        self.assertIn('window.addEventListener("blur", onWindowBlur);', self.ts,
                      "brak nasluchu blur (named handler)")
        m = re.search(
            r'function onWindowBlur\(\)[\s\S]*?\n\}', self.ts)
        self.assertIsNotNone(m, "brak definicji onWindowBlur")
        self.assertIn("vosRecording", m.group(0),
                      "blur nie stopuje nagrywania")
        self.assertIn("finishVosRecording", m.group(0),
                      "blur nie wywoluje finishVosRecording")

    def test_ptt_tryb(self):
        # opcja w Ustawieniach + preferencja + obsluga keyup
        for s in ["arkszept.voice_ptt", "loadVoicePtt", "saveVoicePtt",
                  "PTT (przytrzymaj)", 'window.addEventListener("keyup"']:
            self.assertIn(s, self.ts, f"brak PTT: {s}")
        # mysz zawsze przelacznik: klik nie zalezy od trybu PTT
        self.assertIn("voiceBindToggle", self.ts)


class TestW3eNazwy(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_glosowka_precz(self):
        # wszystkie odmiany (głosówka/głosówki/głosówkę/głosówek) - UI
        self.assertNotIn("głosówk", self.ts,
                         "resztka slowa glosowka w UI")
        for s in ["wiadomość głosowa", "Wiadomości głosowe"]:
            self.assertIn(s, self.ts, f"brak nowej nazwy: {s}")

    def test_autoplay_nazwa(self):
        # identyfikatory wewnetrzne (loadVoiceAutoplay) nie sa UI;
        # zakaz = literaly stringow zaczynajace sie od "Autoplay
        self.assertNotIn('"Autoplay', self.ts,
                         "angielski 'Autoplay' w UI")
        self.assertIn("Automatyczne odtwarzanie", self.ts)

    def test_vos_precz(self):
        # akronim wewnetrznej specyfikacji nie moze trafiac do UI
        self.assertIsNone(
            re.search(r'"[^"\n]*\(VoS\)', self.ts),
            "akronim (VoS) w stringach UI")

    def test_bind_wyjasnienie(self):
        self.assertIn("Klawisz szybkiego nagrywania wiadomości głosowej",
                      self.ts, "brak wyjasnienia binda")


if __name__ == "__main__":
    unittest.main()
