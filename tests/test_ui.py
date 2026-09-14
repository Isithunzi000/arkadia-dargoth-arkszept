"""Strazniki UI secret_whisper (unittest, stdlib).

Uruchomienie z repo root: python3 -m unittest discover -s tests -t . -v
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TestOpenScrollRetry(unittest.TestCase):
    """Fala 6: otwarcie popupu zawsze scrolluje do dolu (najnowsze
    wiadomosci). Layout moze dojsc async po pierwszym rAF, wiec scroll
    jest ponawiany, az scrollHeight sie ustabilizuje - z twardym
    ograniczeniem liczby prob."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_retry_constant(self):
        self.assertIn("OPEN_SCROLL_RETRIES", self.ts)

    def test_retry_in_scheduler(self):
        m = re.search(r"function scheduleInitialScroll[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m)
        body = m.group(0)
        self.assertIn("scrollHistoryToBottom()", body, "otwarcie ma isc na dol")
        self.assertIn("scrollHeight", body, "warunek stabilizacji layoutu")
        self.assertIn("attempts", body, "licznik prob")


if __name__ == "__main__":
    unittest.main()
