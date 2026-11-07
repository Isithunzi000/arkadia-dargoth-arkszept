"""Straznik fali discard (2026-11-05): kasowanie echa kontrolnego przy
bledzie gry + atrybucja resetu i reakcji.

Kontekst: ramki DELETE/WIPE/UNPAIR/REACTION szyfrowane sa w FRAME_MSG, wiec
msgIdOfMsgFrame daje im unikalny msgId z licznika sesji. Stale "AAA" maja
tylko ramki pozasesyjne (PAIR_OFFER/ACCEPT/REJECT/RESET_NOTIFY). Gdy gra
odrzuca wysylke (handleSendError), wpis w controlEcho musi zostac
wyrejestrowany — inaczej wisi do timeoutu 5 s. Wzorzec discard istnial
w galeziach pair-offer/pair-accept; ta fala domyka reszte galezi
(symetria) i atrybucje dla resetu oraz reakcji.
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class TestCtrlDiscard(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def _body(self, marker: str, length: int = 1400) -> str:
        i = self.ts.index(marker)
        return self.ts[i:i + length]

    # --- D1: reset dostaje atrybucje bledu gry ---
    def test_reset_ustawia_lastsentref(self):
        body = self._body("async function doResetNotifyClick")
        self.assertIn('const sentRef: SendOperationRef = { contactName: c.name, ctrl: "reset", controlOperationId: controlOperationId }', body,
                      "doResetNotifyClick bez lastSentRef z ctrl reset")
        self.assertIn("lastSentAt = Date.now()", body,
                      "doResetNotifyClick bez lastSentAt")

    def test_sendctrl_i_msgy_zawieraja_reset(self):
        i = self.ts.index("type SendCtrl =")
        decl = self.ts[i:i + 220]
        self.assertIn('"reset"', decl, "SendCtrl bez reset")
        i = self.ts.index("const CTRL_ERROR_MSGS")
        decl = self.ts[i:i + 700]
        self.assertIn('"reset"', decl, "CTRL_ERROR_MSGS bez statusu dla resetu")

    # --- D2: discard we wszystkich galeziach handleSendError ---
    def test_del_leg_kasuje_echo(self):
        body = self._body('if (ctrl === "del-leg")', 450)
        self.assertIn("controlEcho.discard(", body,
                      "galaz del-leg bez kasowania echa")

    def test_catch_all_kasuje_echo(self):
        body = self._body("if (ctrl && CTRL_ERROR_MSGS[ctrl])")
        self.assertIn("controlEcho.discard(", body,
                      "galaz catch-all (pair-reject/wipe/unpair/react) bez kasowania echa")

    def test_lastsentref_ma_msgid(self):
        i = self.ts.index("type SendOperationRef = {")
        decl = self.ts[i:i + 400]
        self.assertIn("msgId?", decl, "lastSentRef bez pola msgId")

    def test_akcje_ustawiaja_msgid(self):
        for marker in ("async function doDeleteRemote",
                       "async function mcDeleteLeg",
                       "c.history = []",  # cialo wipe
                       "async function doUnpairClick"):
            body = self._body(marker)
            self.assertIn("msgId", body, f"{marker} bez msgId w lastSentRef")
        # Pelne cialo obejmuje takze pozniejsze guardy lifecycle; nie wolno
        # obciac atrybucji ramki po dodaniu kontroli aktualnosci operacji.
        body = self._body("async function sendReactionQueued", 2400)
        self.assertIn('ctrl: "react"', body, "sendReactionQueued bez ctrl react")
        self.assertIn("msgId", body, "sendReactionQueued bez msgId w lastSentRef")
        self.assertIn("lastSentAt = Date.now()", body, "sendReactionQueued bez lastSentAt")

    # --- D6: react w typach i tabeli komunikatow ---
    def test_sendctrl_i_msgy_zawieraja_react(self):
        i = self.ts.index("type SendCtrl =")
        decl = self.ts[i:i + 260]
        self.assertIn('"react"', decl, "SendCtrl bez react")
        i = self.ts.index("const CTRL_ERROR_MSGS")
        decl = self.ts[i:i + 800]
        self.assertIn('"react"', decl, "CTRL_ERROR_MSGS bez statusu dla reakcji")

    # --- D3: komentarze nieprawdziwe o stalym msgId AAA dla DELETE ---
    def test_komentarze_bez_falszywego_AAA(self):
        self.assertNotIn('ramki DELETE mają msgId "AAA"', self.ts,
                         "komentarz w doDeleteRemote nadal twierdzi o stalym AAA")
        self.assertNotIn('ramki DELETE maja msgId "AAA"', self.ts,
                         "komentarz w mcDeleteLeg nadal twierdzi o stalym AAA")
        self.assertNotIn('rejestruje pod msgId "AAA"', self.wire,
                         "komentarz EchoTracker.discard nadal twierdzi o stalym AAA")


class TestMcDelLegStatusSuccess(unittest.TestCase):
    """D4: po udanym kasowaniu nogi multicastu ma byc status sukcesu,
    nie wiszacy wczesniejszy blad. Fala B: sukces warunkowy — dopiero
    przy domknietym wpisie grupowym albo swiadomym kasowaniu pojedynczej
    nogi (announce); sukces jednej nogi nie zaslania bledu innej."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_wyslanie_delete_nogi_ma_status_sukcesu(self):
        i = self.ts.index("async function mcDeleteLeg")
        body = self.ts[i:i + 2600]
        self.assertIn("const completed = mcDelLegSent(", body,
                      "brak lokalnego wyniku po wyslaniu DELETE nogi")
        self.assertIn("setStatus(", body,
                      "wyslanie DELETE nogi bez statusu sukcesu")
        self.assertIn('"success"', body,
                      "wyslanie DELETE nogi bez statusu success")
        self.assertIn("completed || announce", body,
                      "brak warunku pierwszenstwa bledu")
        self.assertLess(body.index("if (!r.ok)"), body.index("mcDelLegSent("),
                        "wynik lokalny musi nastepowac po transporcie")


class TestMulticast16Hardened(unittest.TestCase):
    """D5: test 16 multicast asertuje stan wpisu po retry."""

    @classmethod
    def setUpClass(cls):
        cls.spec = (ROOT / "e2e" / "multicast.spec.ts").read_text(encoding="utf-8")

    def test_test16_asertuje_wpis_po_retry(self):
        i = self.spec.index("// Retry: żądanie zostaje wysłane")
        body = self.spec[i:i + 1600]
        self.assertIn("toBeVisible", body,
                      "test 16 bez asercji widocznosci wpisu po retry")
        self.assertIn("Czeslaw", body,
                      "test 16 bez asercji nietknietosci nogi C po retry")


if __name__ == "__main__":
    unittest.main()
