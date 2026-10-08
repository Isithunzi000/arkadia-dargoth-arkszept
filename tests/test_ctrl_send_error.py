"""Straznik fala D (2026-10-01): atrybucja bledow gry per akcja kontrolna.

Uzasadnienie: gra zwraca blad ("Szepnij komu co?") asynchronicznie linia,
bez adresata. Heurystyka SEND_ERROR_WINDOW_MS przypisywala go do ostatniej
wysylki tekstu — przy kasowaniu 1:1/usunieciu/wipe oznaczala niewinny
wpis jako niedoraczony. Kazda akcja kontrolna ustawia lastSentRef.ctrl;
handleSendError rozstrzyga status dedykowany, bez dotkniecia wpisow.
DELETE 1:1 (wariant B) jest potwierdzane echem: wpis znika dopiero
w onDelivered kind "del".
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestCtrlSendError(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_lastsentref_ma_ctrl(self):
        i = self.ts.index("type SendCtrl =")
        decl = self.ts[i:i + 200]
        for ctrl in ('"del"', '"del-leg"', '"wipe"', '"unpair"',
                     '"pair-offer"', '"pair-accept"', '"pair-reject"'):
            self.assertIn(ctrl, decl, f"SendCtrl bez {ctrl}")

    def test_akcje_kontrolne_ustawiaja_ctrl(self):
        for ctrl in ('"del"', '"wipe"', '"unpair"',
                     '"pair-offer"', '"pair-accept"', '"pair-reject"'):
            self.assertIn(f"ctrl: {ctrl}", self.ts,
                          f"akcja kontrolna bez ctrl {ctrl} w lastSentRef")

    def test_handle_send_error_ma_statusy_ctrl(self):
        i = self.ts.index("const CTRL_ERROR_MSGS")
        decl = self.ts[i:i + 500]
        for frag in ("Niedoręczono usunięcie do ",
                     "Niedoręczono wyczyszczenie do ",
                     "Niedoręczono usunięcie parowania do ",
                     "Niedoręczono ofertę parowania do ",
                     "Niedoręczono akceptację parowania do "):
            self.assertIn(frag, decl, f"CTRL_ERROR_MSGS bez „{frag}”")
        self.assertIn('if (ctrl && CTRL_ERROR_MSGS[ctrl])', self.ts,
                      "handleSendError bez gałęzi ctrl")

    def test_delete_1of1_potwierdzany_echem(self):
        i = self.ts.index("function doDeleteRemote")
        body = self.ts[i:i + 2500]
        self.assertIn('kind: "del"', body,
                      "doDeleteRemote nie rejestruje echa kind del")
        self.assertIn("deletingEntries", body,
                      "doDeleteRemote bez guardu jednego kasowania w locie")
        self.assertIn('ctrl: "del"', body,
                      "doDeleteRemote bez ctrl w lastSentRef")
        self.assertNotIn("removeEntry(c, e);", body,
                         "doDeleteRemote kasuje optymistycznie przed echem")

    def test_control_echo_del_kasuje_w_on_delivered(self):
        i = self.ts.index('meta.kind === "del"')
        frag = self.ts[i:i + 400]
        self.assertIn("removeEntry(host, meta.entry)", frag,
                      "onDelivered kind del nie kasuje wpisu")
        i2 = self.ts.index('(brak potwierdzenia z serwera)", "error")')
        self.assertIn("resolve(false)", self.ts[i2:i2 + 200],
                      "onTimeout kind del nie zwalnia oczekiwania")


if __name__ == "__main__":
    unittest.main()
