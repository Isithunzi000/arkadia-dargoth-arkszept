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


if __name__ == "__main__":
    unittest.main()
