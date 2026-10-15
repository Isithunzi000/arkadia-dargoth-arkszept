"""Straznik stanu kontrolek po zakonczeniu nagrywania VoS (fala 4.0.10/1).

Zgloszenie z produkcji: komputer, na ktorym getUserMedia udaje sie, ale
urzadzenie dostarcza wylacznie cisze (brak mikrofonu / dummy input).
Scenariusz: start nagrywania -> stop -> galaz "Za cicho - nic nie
nagrano" wracala BEZ updateControlsEnabled(). Stan logiczny byl
posprzatany (vosRecording = null, timery zdjete), ale micBtn wisial
z klasa arkszept-tool-active, a fileBtn zostawal disabled (gate liczony
z !!vosRecording). Cooldown nie startuje (nic nie wyslano - prawidlowo),
wiec interwal renderMicGate nie przeliczal stanu: UI utknal do pierwszego
updateControlsEnabled() z zewnatrz (np. toggle "Szyfruj szepty").
Ta sama dziura istniala w galezi bledu vos.stop().

Test pilnuje, zeby KAZDA sciezka wyjscia finishVosRecording po teardownie
stanu nagrywania odswiezala kontrolki (updateControlsEnabled ->
renderMicGate przelicza klase micBtn i disabled fileBtn wzgledem
aktualnego vosRecording).
Uruchomienie z repo root: python3 -m unittest tests.test_rec_finish_controls -v
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = (ROOT / "index.ts").read_text(encoding="utf-8")

GUARD = "if (!vosRecording) return;"


def fn_body(name: str) -> str:
    m = re.search(r"function " + re.escape(name) + r"\([^)]*\)[^{]*\{", SRC)
    if not m:
        return ""
    depth = 0
    for i in range(m.end() - 1, len(SRC)):
        if SRC[i] == "{":
            depth += 1
        elif SRC[i] == "}":
            depth -= 1
            if depth == 0:
                return SRC[m.start():i + 1]
    return ""


class TestRecFinishControls(unittest.TestCase):
    """Kazde wyjscie z finishVosRecording (po teardownie) odswieza kontrolki."""

    @classmethod
    def setUpClass(cls):
        cls.body = fn_body("finishVosRecording")
        cls.assertTrue(cls.body, "brak funkcji finishVosRecording w index.ts")

    def test_guard_clause_na_wejsciu(self):
        self.assertIn(GUARD, self.body,
                      "wariant 'brak nagrywania' ma wracac przed teardownem")

    def test_kazde_wyjscie_po_teardown_odswieza_kontrolki(self):
        work = self.body.split(GUARD, 1)[1]
        prev = 0
        for m in re.finditer(r"\breturn;", work):
            seg = work[prev:m.start()]
            self.assertIn(
                "updateControlsEnabled()", seg,
                "sciezka wyjscia finishVosRecording bez odswiezenia "
                "kontrolek - ikonki zostaja w stanie z !!vosRecording "
                "z chwili nagrywania",
            )
            prev = m.end()
        # sciezka sukcesu (koniec funkcji, brak return;)
        self.assertIn("updateControlsEnabled()", work[prev:],
                      "sukces bez odswiezenia kontrolek")


class TestVosAbortRefresh(unittest.TestCase):
    """Fala 4.0.11/1: vosAbort musi odswiezyc kontrolki i poinformowac.

    Bez odswiezenia aborcja z jakiejkolwiek sciezki (nawigacja, przyszle
    call-site'y) zostawia te same wiszace ikonki co fala 4.0.10. Komunikat
    zdejmuje guchote - user wie, ze nagranie przepadlo."""

    @classmethod
    def setUpClass(cls):
        cls.body = fn_body("vosAbort")
        cls.assertTrue(cls.body, "brak funkcji vosAbort w index.ts")

    def test_abort_odswieza_kontrolki(self):
        self.assertIn("updateControlsEnabled()", self.body,
                      "vosAbort bez odswiezenia gate'ow kontrolek")

    def test_abort_komunikat(self):
        self.assertIn("Nagrywanie przerwane", self.body,
                      "abort aktywnego nagrywania bez komunikatu dla usera")

    def test_abort_render_wskaznika(self):
        self.assertIn("renderVosRecIndicator()", self.body,
                      "kropka nagrywania musi zgasnac przy aborcie")


class TestRecBlocksModalToggles(unittest.TestCase):
    """Fala 4.0.11/2: w trakcie nagrywania zablokowane ⏱ ⚙ 🖼.

    Gate musi byc bezwzgledny (disabled = !!vosRecording), a start
    nagrywania zamyka widoki toggle'ow - inaczej kazda sciezka zamykania
    widoku (ESC, toggle, switchTo) bylaby dziura w blokadzie (przycisk
    do zamkniecia musialby zostac aktywny, a po zamknieciu gate juz nie
    przelicza)."""

    def test_start_zamyka_widoki_toggleow(self):
        body = fn_body("startVosRecording")
        self.assertIn("ttlMenuOpen = false", body,
                      "start nagrywania ma zamykac widok TTL")
        self.assertIn("settingsOpen = false", body,
                      "start nagrywania ma zamykac Ustawienia")

    def test_ttl_gate_nagrywanie(self):
        body = fn_body("updateControlsEnabled")
        m = re.search(r"ui\.toolTtl\.disabled = ([^;]+);", body)
        self.assertIsNotNone(m, "brak gate'u toolTtl w updateControlsEnabled")
        self.assertIn("vosRecording", m.group(1),
                      "toolTtl nie blokowana podczas nagrywania")
        self.assertIn("Dostępne po zakończeniu nagrywania", body,
                      "tooltip blokady toolTtl")

    def test_settings_btn_w_ui(self):
        self.assertIn("settingsBtn:", SRC,
                      "settingsBtn musi byc w structcie ui, aby gate dzialal")

    def test_settings_gate_nagrywanie(self):
        body = fn_body("updateControlsEnabled")
        m = re.search(r"ui\.settingsBtn\.disabled = ([^;]+);", body)
        self.assertIsNotNone(m, "settingsBtn nie jest gate'owany")
        self.assertIn("vosRecording", m.group(1),
                      "settingsBtn nie blokowana podczas nagrywania")
        self.assertIn("Dostępne po zakończeniu nagrywania", body,
                      "tooltip blokady settingsBtn")

    def test_img_gate_nagrywanie(self):
        body = fn_body("renderImgGate")
        self.assertIn("vosRecording", body,
                      "imgBtn nie gate'owany na nagrywanie")
        self.assertIn("po zakończeniu nagrywania", body,
                      "tooltip blokady imgBtn")

    def test_switchto_zachowuje_komunikat(self):
        body = fn_body("switchTo")
        self.assertIn("Nagrywanie przerwane", body,
                      "switchTo czysci status po vosAbort - komunikat o "
                      "aborcie nigdy nie bylby widoczny")


if __name__ == "__main__":
    unittest.main()
