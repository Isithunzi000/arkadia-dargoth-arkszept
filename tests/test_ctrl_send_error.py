"""Straznik fala D (2026-10-01): atrybucja bledow gry per akcja kontrolna.

Uzasadnienie: gra zwraca blad ("Szepnij komu co?") asynchronicznie linia,
bez adresata. Heurystyka SEND_ERROR_WINDOW_MS przypisywala go do ostatniej
wysylki tekstu — przy kasowaniu 1:1/usunieciu/wipe oznaczala niewinny
wpis jako niewyslany. Kazda akcja kontrolna ustawia lastSentRef.ctrl;
handleSendError rozstrzyga status dedykowany, bez dotkniecia wpisow.
Sukces DELETE 1:1 jest lokalnym wynikiem transportu: wpis znika po wyslaniu
zadania, a echo sluzy wylacznie do technicznej korelacji.
"""
import re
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
        # fala 4.0.9/2: pair-offer/pair-accept maja dedykowane galezie
        # (rollback maszyny + wpis w historii) — w tabeli zostal pair-reject
        for frag in ("Nie wysłano usunięcia do ",
                     "Nie wysłano wyczyszczenia do ",
                     "Nie wysłano usunięcia parowania do ",
                     "Nie wysłano odrzucenia parowania do "):
            self.assertIn(frag, decl, f"CTRL_ERROR_MSGS bez „{frag}”")
        self.assertNotIn("Nie wysłano ofertę parowania do ", decl,
                         "pair-offe ma byc obsluzony dedykowana galazia")
        self.assertNotIn("Nie wysłano akceptację parowania do ", decl,
                         "pair-accept ma byc obsluzony dedykowana galazia")
        self.assertIn('if (ctrl && CTRL_ERROR_MSGS[ctrl])', self.ts,
                      "handleSendError bez gałęzi ctrl")

    def test_pair_offer_blad_rollbackuje_maszyne(self):
        """Fala 4.0.9/2: blad gry przy wysylce oferty = rollback maszyny
        (symetria rxReject), wpis w historii, wyrejestrowanie echa i flaga
        pilnujaca doPairClick przed nadpisaniem statusu sukcesem."""
        i = self.ts.index('if (ctrl === "pair-offer")')
        body = self.ts[i:i + 1200]
        self.assertIn("clickPairFailed()", body, "brak rollbacku maszyny")
        self.assertIn('"Nie wysłano oferty parowania do "', body,
                      "brak wpisu w historii o niewysłaniu oferty")
        self.assertIn('controlEcho.discard(ctlKey("AAA"), controlOperationId)', body,
                      "wiszące echo musi zostać wyrejestrowane")
        self.assertIn("operation.failed = true", self.ts, "brak bledu konkretnej operacji")

    def test_pair_accept_blad_bez_rollbacku_z_wpisem(self):
        """Akceptacja: rekey juz dokonany lokalnie — BEZ rollbacku maszyny
        (cofniecie zostawiloby desync), ale wpis w historii ma kazac
        ponowic 'Sparuj'."""
        i = self.ts.index('if (ctrl === "pair-accept")')
        body = self.ts[i:i + 1200]
        self.assertNotIn("clickPairFailed", body,
                         "akceptacji NIE wolno rollbackowac")
        self.assertIn('"Nie wysłano akceptacji parowania do "', body)
        self.assertIn("operation.failed = true", self.ts)

    def test_do_pair_click_ustala_wynik_po_transporcie(self):
        """Sukces oferty jest lokalny: historia, printGame i status nastepuja
        po transporcie; rozpoznany blad w trakcie await nie jest nadpisywany."""
        i = self.ts.index("function doPairClick")
        body = self.ts[i:i + 2500]
        self.assertIn("sentRef.failed", body, "doPairClick bez ochrony bledu operacji")
        self.assertIn('"Wysłano ofertę parowania dla " + c.name', body,
                      "brak lokalnego wyniku wyslania oferty")
        self.assertIn('printGame("Wysłano zaproszenie do tajemniczej rozmowy dla " + c.name)',
                      body, "brak printu po wyslaniu oferty")
        self.assertLess(body.index("if (!r.ok)"), body.index("appendHistory(c"),
                        "sukces musi nastepowac po sprawdzeniu transportu")

    def test_delete_1of1_ustala_wynik_po_transporcie(self):
        i = self.ts.index("function doDeleteRemote")
        body = self.ts[i:i + 2500]
        self.assertIn('kind: "del"', body,
                      "doDeleteRemote nie rejestruje korelacji kind del")
        self.assertIn("deletingEntries", body,
                      "doDeleteRemote bez guardu jednego kasowania w locie")
        self.assertIn('ctrl: "del"', body,
                      "doDeleteRemote bez ctrl w lastSentRef")
        self.assertIn("removeEntry(c, e);", body,
                      "brak lokalnego usuniecia po wyslaniu zadania")
        self.assertLess(body.index("if (!r.ok)"), body.index("removeEntry(c, e);"),
                        "lokalne usuniecie musi nastepowac po sukcesie transportu")

    def test_control_echo_del_jest_wylacznie_korelacja(self):
        i = self.ts.index("function doDeleteRemote")
        body = self.ts[i:i + 2500]
        self.assertIn("registerControlEcho", body)
        self.assertIn("controlEcho.discard(ctlKey(msgId), controlOperationId)", body,
                      "blad transportu musi kasowac tylko wlasna korelacje")
        self.assertNotIn("onTimeout", body, "timeout echa nie moze zmieniac wyniku DELETE")


class TestCtrlGateTransport(unittest.TestCase):
    """Akcje kontrolne (unpair, reset, wipe, kasowanie 1:1 i nogi
    multicastu) docieraja do rozmowcy nośnikiem kontaktu — bramka form
    musi wymagać form tego samego nośnika co transport ramki. Parowanie
    pozostaje wymuszone szeptem (osoba na lokacji)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    @staticmethod
    def _fn_body(ts: str, name: str) -> str:
        m = re.search(rf"(?:async )?function {re.escape(name)}\(", ts)
        if not m:
            raise AssertionError(f"brak funkcji {name}")
        start = m.start()
        nxt = re.compile(r"\n(?:async )?function [A-Za-z]")
        ends = [x.start() for x in nxt.finditer(ts, start + 10)]
        end = min(ends) if ends else len(ts)
        return ts[start:end]

    def _assert_gate_matches_transport(self, fn_name: str, arg: str,
                                       what: str) -> None:
        body = self._fn_body(self.ts, fn_name)
        self.assertIn(f'gateForms({arg}, bearerOf({arg}), "{what}")', body,
                      f"{fn_name}: bramka form nie zgodna z transportem "
                      f"(oczekiwano bearerOf({arg}) dla „{what}”)")
        self.assertNotIn(f'gateForms({arg}, "szept"', body,
                         f"{fn_name}: bramka sztywno na szept, a transport "
                         f"nośnikiem kontaktu")

    def test_unpair_bramka_jak_transport(self):
        self._assert_gate_matches_transport("doUnpairClick", "c",
                                            "usunięcie parowania")

    def test_reset_bramka_jak_transport(self):
        self._assert_gate_matches_transport("doResetNotifyClick", "c",
                                            "naprawa szyfrowania")

    def test_wipe_bramka_jak_transport(self):
        self._assert_gate_matches_transport("runWipe", "c",
                                            "wyczyszczenie rozmowy")

    def test_delete_bramka_jak_transport(self):
        self._assert_gate_matches_transport("doDeleteRemote", "c",
                                            "usunięcie wiadomości")

    def test_mc_delete_leg_bramka_jak_transport(self):
        self._assert_gate_matches_transport("mcDeleteLeg", "rc",
                                            "usunięcie wiadomości")

    def test_parowanie_zostaje_szeptem(self):
        for fn_name, what in (("doPairClick", "parowanie"),
                              ("doAcceptClick", "parowanie"),
                              ("doRejectClick", "odrzucenie oferty")):
            body = self._fn_body(self.ts, fn_name)
            self.assertIn(f'gateForms(c, "szept", "{what}")', body,
                          f"{fn_name}: parowanie ma byc wymuszone szeptem")


if __name__ == "__main__":
    unittest.main()
