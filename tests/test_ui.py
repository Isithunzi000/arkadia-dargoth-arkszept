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


class TestHistoryFlexWins(unittest.TestCase):
    """Defekt F-UI-1 (audyt e2e 2026-09-16): regula .sw-root>*{flex:0 0 auto}
    (specyficznosc 0,1,1) nadpisywala .sw-history{flex:1 1 auto} (0,1,0),
    wiec historia nie oddawala miejsca i przy domyslnej wysokosci okna
    popupu (klient: 40% viewportu, clamp 250-500 px; 254 px przy 720p)
    wiersz wysylki byl uciety w polowie, a stopka statusu niewidoczna.
    Regula historii musi wygrywac specyficznoscia z regula gwiazdkowa
    i pozwalac kurczyc sie do zera."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_history_override_rule_exists(self):
        # override .sw-root>.sw-history (0,2,0) wygrywa z .sw-root>* (0,1,1)
        self.assertIn(".sw-root>.sw-history{flex:1 1 auto;min-height:0;}",
                      self.ts)

    def test_override_after_star_rule(self):
        star = self.ts.find(".sw-root>*{flex:0 0 auto;}")
        over = self.ts.find(".sw-root>.sw-history{flex:1 1 auto;min-height:0;}")
        self.assertGreater(star, -1, "regula gwiazdkowa nadal istnieje")
        self.assertGreater(over, star,
                           "override musi byc pozniej niz regula gwiazdkowa")

    def test_root_scrolls_as_fallback(self):
        # sztywne wiersze + baner (~282 px) przekraczaja minimalna wysokosc
        # okna (250 px) — root ma scrollowac, nie pozwalac krawedzi okna ciac
        m = re.search(r'"\.sw-root\{"[\s\S]{0,500}', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .sw-root")
        self.assertIn("overflow-y:auto", m.group(0),
                      "przy zbyt niskim oknie root scrolluje zamiast ciac")


class TestContactSelectAccessibleName(unittest.TestCase):
    """Defekt F-A11Y-1 (audyt e2e 2026-09-16): select wyboru kontaktu nie
    mial zadnej dostepnej nazwy (ani aria-label, ani title, ani powiazanego
    elementu label) - czytnik ekranu czytal go bez kontekstu."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_contact_select_has_aria_label(self):
        m = re.search(r'select\.className = "sw-select sw-grow";[\s\S]{0,200}',
                      self.ts)
        self.assertIsNotNone(m, "nie znaleziono tworzenia selecta kontaktow")
        self.assertIn("aria-label", m.group(0),
                      "select kontaktow ma dostawac aria-label przy tworzeniu")
