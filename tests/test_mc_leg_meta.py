"""Straznik fala C1 (2026-10-01): counter + fp sesji per noga multicastu.

Uzasadnienie: wpis grupowy celowo NIE ma countera (jedna wiadomosc, wiele
ramki o roznych licznikach - ratchet przesuwa sie per odbiorca). Zeby
reakcje i zdalne kasowanie per noga (C2/C3) mogly trafiac we wlasciwy
leg, kazda noga musi pamietac counter swojej ramki + fp8 epoki sesji
z tym odbiorca (lookup: counter + fp, jak w sciezce 1-1).
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestMcLegMeta(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_mclegr_ma_pola_meta(self):
        i = self.ts.index("type McLeg =")
        decl = self.ts[i:i + 300]
        for field in ("counter?: number", "sessionFp?: string",
                      "deleted?: boolean"):
            self.assertIn(field, decl,
                          f"McLeg bez pola {field}")

    def test_noga_dostaje_counter_po_seal(self):
        leg = self.ts.split("function sendMulticastLeg")[1].split("\n}\n")[0]
        self.assertIn("leg.counter = fr.counter", leg,
                      "noga multicastu nie zapisuje countera ramki")
        self.assertIn("leg.sessionFp = fp8Hex(rc.machine.fp8)", leg,
                      "noga multicastu nie zapisuje fp8 epoki sesji")


if __name__ == "__main__":
    unittest.main()
