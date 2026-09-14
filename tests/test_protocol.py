"""Straznik protokolu secret_whisper (unittest, stdlib).

Po fali "WIPE bez ACK": plugin nigdy nie wysyla niczego w reakcji na
odebrana wiadomosc. Z kodu musi zniknac cala maszyneria ACK.

Uruchomienie z repo root: python3 -m unittest discover -s tests -t . -v
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

BANNED = ["INNER_ACK", "pendingAck", "ackPrompt", "wipeLog", "pendingWipes",
          "registerControlEcho", "sendAck", "WIPE_ACK_TIMEOUT", "WIPE_LOG_MAX"]


class TestNoAckProtocol(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_no_ack_machinery(self):
        for bad in BANNED:
            self.assertNotIn(bad, self.ts, f"index.ts nadal zawiera {bad}")


if __name__ == "__main__":
    unittest.main()

NOTICE_IN = "szepcze do Ciebie tajemnicza wiadomosc"
NOTICE_OUT = "Szepczesz do "
NOTICE_TAIL = "tajemnicza wiadomosc"
WAVE4_BANNED_TS = ["hideLineElement", "requestHideLine", "onRender",
                   "RenderableLine", "zaszyfrowana wiadomosc"]


class TestSecretNotices(unittest.TestCase):
    """Fala 4: szyfrogram znika z ekranu i logow (return null w triggerze),
    w zamian notka 'tajemnicza wiadomosc' - bez slowa 'zaszyfrowana',
    bo output.print laduje w logach sesji."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def test_notice_strings_in_wire(self):
        self.assertIn(NOTICE_IN, self.wire)
        self.assertIn(NOTICE_OUT, self.wire)
        self.assertIn(NOTICE_TAIL, self.wire)

    def test_index_uses_notices(self):
        self.assertIn("noticeIncoming", self.ts)
        self.assertIn("noticeEcho", self.ts)

    def test_hide_machinery_gone(self):
        # linie szyfrogramu sa odrzucane w triggerze (null), wiec chowanie
        # DOM po renderze to martwy kod - ma zniknac
        for bad in WAVE4_BANNED_TS:
            self.assertNotIn(bad, self.ts, f"index.ts nadal zawiera {bad}")
