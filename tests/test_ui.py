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


class TestReopenScroll(unittest.TestCase):
    """Fala 9 (defekt D8-1 z e2e): PONOWNE otwarcie okna tez ma scrollowac
    na dol. Klient keszuje tresc persistent popupu, wiec createContent (i
    scheduleInitialScroll z buildContent) odpala sie tylko przy pierwszym
    otwarciu - scroll przy re-openie musi isc z togglePopup."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_toggle_popup_scrolls_on_open(self):
        m = re.search(r"function togglePopup[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "brak funkcji togglePopup")
        body = m.group(0)
        self.assertIn("popup.open()", body, "galaz otwierajaca")
        self.assertIn("scheduleInitialScroll()", body,
                      "ponowne otwarcie musi scrollowac na dol historii")

    def test_scroll_after_open_call(self):
        m = re.search(r"function togglePopup[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m)
        body = m.group(0)
        open_pos = body.find("popup.open()")
        scroll_pos = body.find("scheduleInitialScroll()")
        self.assertGreater(open_pos, -1)
        self.assertGreater(scroll_pos, open_pos,
                           "scroll ma isc po otwarciu, nie przed")


if __name__ == "__main__":
    unittest.main()
