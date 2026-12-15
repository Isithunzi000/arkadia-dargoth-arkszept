# Straznik W8 fala C (2026-09-27): twarde guardy wdrozonych poprawek.
# F-6: sendVosPreview odporny na pusta liste odbiorcow po fakcie
#      (usuniecie kontaktu w trakcie enkodowania -> komunikat, nie wyjatek).
# F-10: planMulticastVariants twardo ogranicza plan do 2 wariantow kodeka
#       (regresja drabinki = wyjatek zamiast cichego planu 3 wariantow).
# F-3:  writeVint eksportowany i odrzuca n <= 0 (ebml: rozmiar >= 1).
# CI:  node --test obejmuje wszystkie pliki *.test.mjs (nie tylko wire).
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestW8FalaC(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.vos = (ROOT / "vos.js").read_text(encoding="utf-8")
        cls.webm = (ROOT / "webm.js").read_text(encoding="utf-8")
        cls.yml = (ROOT / ".github" / "workflows" / "tests.yml").read_text(encoding="utf-8")

    def test_f6_guard_pustych_odbiorcow_glosowki(self):
        self.assertIn("legsAll.length === 0", self.ts,
                      "brak guarda pustej listy odbiorcow w sendVosPreview")
        # guard musi byc PRZED pierwszym uzyciem legsAll[0]
        i_guard = self.ts.index("legsAll.length === 0")
        i_first = self.ts.index("const firstBits = bitsByCodec.get(legsAll[0].codecId)")
        self.assertLess(i_guard, i_first,
                        "guard PO uzyciu legsAll[0] - za pozno")

    def test_f10_twardy_cap_2_wariantow(self):
        self.assertIn("pickCodecFn", self.vos,
                      "planMulticastVariants bez wstrzykiwanego pickCodecFn")
        self.assertIn("ASK_MULTICAST_VARIANTS", self.vos,
                      "brak wyjatku przy > 2 wariantach kodeka")
        self.assertIn("byCodec.size > 2", self.vos,
                      "brak twardego capu 2 wariantow")

    def test_f3_writevint_export_i_guard(self):
        self.assertIn("export function writeVint", self.webm,
                      "writeVint nieeksportowany z webm.js")
        self.assertIn("ASK_WEBM_VINT_SIZE", self.webm,
                      "writeVint bez komunikatu bledu")
        m_webm = self.webm
        i_guard = m_webm.index("export function writeVint")
        self.assertIn("throw", m_webm[i_guard:i_guard + 300],
                      "writeVint bez throw na niepoprawnym rozmiarze")

    def test_ci_node_test_wszystkie_pliki(self):
        self.assertIn("node --test tests/*.test.mjs", self.yml,
                      "CI node:test ograniczony do wire.test.mjs")


if __name__ == "__main__":
    unittest.main()
