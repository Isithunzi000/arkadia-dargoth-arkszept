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
