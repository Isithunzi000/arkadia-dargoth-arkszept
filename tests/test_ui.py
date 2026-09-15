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


class TestScrollBeforeAttach(unittest.TestCase):
    """Defekt D9-1 (CI e2e, test 15): klient doklada skeszowane body
    persistent popupu do DOM asynchronicznie (render po notifyListeners).
    Scheduler, ktory w pierwszych klatkach widzi scrollHeight == 0 dwa razy
    z rzedu, uznaje wysokosc za "stabilna" i konczy - scroll nigdy sie nie
    wykonuje. Lokalnie szybki attach maskowal defekt, wolniejszy runner CI
    go obnazyl. Dopoki element ma scrollHeight == 0 (poza DOM), scheduler
    ma czekac na layout z realnym budzetem czasu, a nie konczyc petle."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        m = re.search(r"function scheduleInitialScroll[\s\S]*?\n\}\n", cls.ts)
        assert m, "brak funkcji scheduleInitialScroll"
        cls.body = m.group(0)

    def test_zero_height_detected(self):
        self.assertIn("scrollHeight === 0", self.body,
                      "scheduler ma wykrywac element jeszcze poza DOM")

    def test_zero_height_retries_with_delay(self):
        # retry przy zerowej wysokosci ma isc przez setTimeout z nazwanym
        # opoznieniem (realny czas na attach), nie przez gole rAF - na
        # wolnej maszynie rAF-y wypala wszystkie proby przed dolozeniem body
        self.assertIn("OPEN_SCROLL_RETRY_DELAY_MS", self.body)
        self.assertIn("window.setTimeout(run, OPEN_SCROLL_RETRY_DELAY_MS)",
                      self.body)

    def test_zero_height_returns_before_scrolling(self):
        zero_pos = self.body.find("scrollHeight === 0")
        scroll_pos = self.body.find("scrollHistoryToBottom()")
        self.assertGreater(zero_pos, -1)
        self.assertGreater(scroll_pos, zero_pos,
                           "galaz zerowej wysokosci ma byc przed scrollowaniem")
        # i ma konczyc sie return, zanim dojdzie do scrollowania
        between = self.body[zero_pos:scroll_pos]
        self.assertIn("return;", between,
                      "przy zerowej wysokosci nie wolno scrollowac ani liczyc stabilnosci")

    def test_retry_budget_realistic_for_slow_machines(self):
        m = re.search(r"const OPEN_SCROLL_RETRIES = (\d+)", self.ts)
        self.assertIsNotNone(m)
        self.assertGreaterEqual(int(m.group(1)), 20,
                                "budzet prob ma pokryc wolny attach na CI")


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
