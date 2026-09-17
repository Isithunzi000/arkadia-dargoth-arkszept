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



class TestF7UiFixes(unittest.TestCase):
    """Fala F7 (2026-09-17, zielone swiatlo po audycie 4):
    F-2: checkbox szyfrowania musi przerenderowac strefe parowania
         (baner znika po OFF i wraca po ON),
    F-3: etykieta przycisku wysylki z pelnymi ogonkami,
    F-4: teksty z imionami bez odmiany przypadkow (wzorzec "Imie:")."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_f2_checkbox_rerenders_pair_zone(self):
        # handler change checkboxa: sam renderShield() zostawial stary baner
        m = re.search(
            r'encryptCheck\.addEventListener\("change"[\s\S]{0,700}?\}\);',
            self.ts)
        self.assertIsNotNone(m, "nie znaleziono handlera change checkboxa")
        self.assertIn("renderPairZone()", m.group(0),
                      "F-2: handler musi przerenderowywac baner")

    def test_f3_send_button_diacritics(self):
        self.assertIn('"Wyślij"', self.ts)
        self.assertNotIn('"Wyslij"', self.ts,
                         "F-3: wariant bez ogonka ma zniknac")

    def test_f4_name_texts_case_free(self):
        for s in ['"Sparowano: "', '"Oferta parowania: "',
                  '"Wysłano ofertę parowania: "']:
            self.assertIn(s, self.ts, f"F-4: brak nowego tekstu: {s}")
        for s in ['"Sparowano z "', '"Oferta parowania od "',
                  '"Otrzymano ofertę parowania od "',
                  '"Wysłano ofertę parowania do "']:
            self.assertNotIn(s, self.ts, f"F-4: stary tekst ma zniknac: {s}")

    def test_f1b_menu_is_overlay(self):
        # F-1b: menu musi byc warstwa nad trescia, zeby nie bylo przycinane
        self.assertIn(".sw-menu-host{position:absolute", self.ts,
                      "F-1b: host menu musi byc warstwa absolutna")
        self.assertIn('menuHost.className = "sw-menu-host"', self.ts,
                      "F-1b: host menu musi miec klase sw-menu-host")
        root_rule = re.search(r'"\.sw-root\{"[\s\S]{0,400}?\}"', self.ts)
        self.assertIsNotNone(root_rule, "nie znaleziono reguly .sw-root")
        self.assertIn("position:relative", root_rule.group(0),
                      "F-1b: korzen popupu jest kontekstem pozycjonowania")
        menu_rule = re.search(r'"\.sw-menu\{[\s\S]{0,400}?\}"', self.ts)
        self.assertIsNotNone(menu_rule, "nie znaleziono reguly .sw-menu")
        for prop in ("max-height:100%", "overflow-y:auto"):
            self.assertIn(prop, menu_rule.group(0),
                          f"F-1b: menu ma scrollowac wewnetrznie ({prop})")
        item_rule = re.search(r'"\.sw-menu-item\{[\s\S]{0,400}?\}"', self.ts)
        self.assertIsNotNone(item_rule, "nie znaleziono reguly .sw-menu-item")
        self.assertIn("min-height:32px", item_rule.group(0),
                      "F-1b: cel dotyku pozycji menu musi zostac >= 32px")


if __name__ == "__main__":
    unittest.main()


class TestHistoryFlexWins(unittest.TestCase):
    """F-UI-1 (2026-09-16) + F-1 z audytu 4 (2026-09-17): regula historii
    musi wygrywac specyficznoscia z gwiazdkowa .sw-root>*{flex:0 0 auto}
    i rosna na wolne miejsce, ALE min-height:0 z F-UI-1 zwijal historie
    do ~13 px przy domyslnej wysokosci okna (klient: 40% viewportu,
    clamp 250-500 px), przez co widok kodu bezpieczenstwa, dymki, CTA
    Sparuj i pigulka byly praktycznie niewidoczne. Zamiast zera:
    min-height:5 rem, a przy zbyt niskim oknie scrolluje caly root
    (overflow-y:auto) - dolne wiersze sa osiagalne, nie ucinane."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_history_override_rule_exists(self):
        # override .sw-root>.sw-history (0,2,0) wygrywa z .sw-root>* (0,1,1)
        self.assertIn(".sw-root>.sw-history{flex:1 1 auto;min-height:5rem;}",
                      self.ts)

    def test_history_never_collapses_to_zero(self):
        # F-1: regula min-height:0 na historii byla zrodlem defektu
        self.assertNotIn(".sw-history{flex:1 1 auto;min-height:0;}", self.ts)

    def test_textarea_min_height_compact(self):
        # F-1: pole tekstowe ma byc kompaktowe (2.5 rem zamiast 4.5 rem),
        # zeby w oknie 250-500 px zostalo miejsce na historie
        m = re.search(r'"\.sw-textarea\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .sw-textarea")
        self.assertIn("min-height:2.5rem", m.group(0))

    def test_override_after_star_rule(self):
        star = self.ts.find(".sw-root>*{flex:0 0 auto;}")
        over = self.ts.find(".sw-root>.sw-history{flex:1 1 auto;min-height:5rem;}")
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
