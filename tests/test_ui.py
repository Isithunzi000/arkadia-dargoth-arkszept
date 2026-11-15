"""Strazniki UI arkszept (unittest, stdlib).

Uruchomienie z repo root: python3 -m unittest discover -s tests -t . -v
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TestOpenScrollRetry(unittest.TestCase):
    """Fala 6: otwarcie popupu scrolluje do dolu historii wiadomosci
    (najnowsze); fala F8 (F-5b): dla empty state cel = gora (onboarding
    czytany od gory, CTA sticky). Layout moze dojsc async po pierwszym
    rAF, wiec scroll jest ponawiany, az scrollHeight sie ustabilizuje -
    z twardym ograniczeniem liczby prob."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_retry_constant(self):
        self.assertIn("OPEN_SCROLL_RETRIES", self.ts)

    def test_retry_in_scheduler(self):
        m = re.search(r"function scheduleInitialScroll[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m)
        body = m.group(0)
        # F-5b: cel scrolla = dol dla wiadomosci, gora dla empty state
        self.assertIn("scrollHistoryToTarget()", body,
                      "otwarcie scrolluje do celu (dol wiadomosci / gora empty)")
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
        scroll_pos = self.body.find("scrollHistoryToTarget()")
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
        # handler change checkboxa: sam renderShield() zostawial stary baner;
        # U7a: + renderHistory (interlock rusza kontrolki w dymkach)
        m = re.search(
            r'encryptCheck\.addEventListener\("change"[\s\S]{0,1400}?\}\);',
            self.ts)
        self.assertIsNotNone(m, "nie znaleziono handlera change checkboxa")
        self.assertIn("renderPairZone()", m.group(0),
                      "F-2: handler musi przerenderowywac baner")
        self.assertIn("renderHistory()", m.group(0),
                      "U7a: handler musi przerenderowywac historie (interlock)")

    def test_f3_send_button_diacritics(self):
        self.assertIn('"Wyślij"', self.ts)
        self.assertNotIn('"Wyslij"', self.ts,
                         "F-3: wariant bez ogonka ma zniknac")

    def test_f4_name_texts_case_free(self):
        # Fala 4.0.9: wychodzace = "dla", sparowanie = "z", przychodzace =
        # "od"/"przez", niedoreczenia = "do" (katalog tekstow fali 4.0.9).
        for s in ['"Sparowano z "', '"Oferta parowania od "',
                  '"Odrzucono ofertę parowania przez "',
                  '"Wysłano ofertę parowania dla "']:
            self.assertIn(s, self.ts, f"F-4: brak nowego tekstu: {s}")
        for s in ['"Sparowano: "', '"Oferta parowania: "',
                  '"Odrzucono ofertę parowania: "',
                  '"Wysłano ofertę parowania: "']:
            self.assertNotIn(s, self.ts, f"F-4: stary tekst ma zniknac: {s}")

    def test_4_0_9_emoji_gate(self):
        # Fala 4.0.9 pkt 2: emoji jedzie wylacznie po szyfrze — gate tak
        # sam jak mic/img: disabled bez canSend albo przy wylaczonym szyfrowaniu.
        i = self.ts.index("function updateControlsEnabled")
        body = self.ts[i:i + 2500]
        self.assertIn("ui.toolEmoji.disabled", body,
                      "updateControlsEnabled bez gate emoji (toolEmoji.disabled)")

    def test_4_0_9_ttl_toggle(self):
        # Fala 4.0.9 pkt 1: zegarek TTL dziala jak toggle (wzorcem ⚙):
        # drugi klik zamyka. 3 miejsca: ikona w kompozerze, chip w naglowku,
        # istniejacy handler ESC.
        self.assertGreaterEqual(self.ts.count("if (ttlMenuOpen)"), 3,
                                "TTL: brak toggle na drugi klik (ikona/chip)")

    def test_4_0_12_settings_menu_item(self):
        # Fala 4.0.12 (W28/W26-5): "Ustawienia" na pierwszej pozycji menu
        # rozmowy — w 1-panelu ⚙ ze stopki listy znika, wiec z poziomu
        # rozmowy nie bylo jak wejsc w ustawienia (1:1 z www W22).
        m = re.search(r"function renderMenu\(\): void \{[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "brak renderMenu")
        body = m.group(0)
        i = body.rindex("const c = activeContact();")
        head = body[i:i + 2600]
        self.assertIn('"Ustawienia"', head,
                      "4.0.12: brak pozycji Ustawienia na poczatku menu (w if (c))")
        self.assertLess(head.index('"Ustawienia"'), head.index('"Zweryfikuj"'),
                        "4.0.12: Ustawienia musi byc przed Zweryfikuj (pierwsza pozycja)")
        self.assertLess(head.index('"Ustawienia"'), head.index('"Edytuj kontakt"'),
                        "4.0.12: Ustawienia musi byc przed Edytuj kontakt")
        self.assertIn("openSettingsView()", head,
                      "4.0.12: pozycja Ustawienia musi otwierac openSettingsView()")
        self.assertIn("settingsItem.disabled = !!vosRecording", head,
                      "4.0.12: gate nagrywania jak ⚙ w stopce (abort nagrywania)")

    def test_f1b_menu_is_overlay(self):
        # F-1b: menu musi byc warstwa nad trescia, zeby nie bylo przycinane
        self.assertIn(".arkszept-menu-host{position:absolute", self.ts,
                      "F-1b: host menu musi byc warstwa absolutna")
        self.assertIn('menuHost.className = "arkszept-menu-host"', self.ts,
                      "F-1b: host menu musi miec klase arkszept-menu-host")
        root_rule = re.search(r'"\.arkszept-root\{"[\s\S]{0,400}?\}"', self.ts)
        self.assertIsNotNone(root_rule, "nie znaleziono reguly .arkszept-root")
        self.assertIn("position:relative", root_rule.group(0),
                      "F-1b: korzen popupu jest kontekstem pozycjonowania")
        menu_rule = re.search(r'"\.arkszept-menu\{[\s\S]{0,400}?\}"', self.ts)
        self.assertIsNotNone(menu_rule, "nie znaleziono reguly .arkszept-menu")
        for prop in ("max-height:100%", "overflow-y:auto"):
            self.assertIn(prop, menu_rule.group(0),
                          f"F-1b: menu ma scrollowac wewnetrznie ({prop})")
        item_rule = re.search(r'"\.arkszept-menu-item\{[\s\S]{0,400}?\}"', self.ts)
        self.assertIsNotNone(item_rule, "nie znaleziono reguly .arkszept-menu-item")
        self.assertIn("min-height:calc(32px * var(--window-font-scale, 1))",
                      item_rule.group(0),
                      "F-1b: cel dotyku pozycji menu musi zostac >= 32px")


class TestF8UiFixes(unittest.TestCase):
    """Fala F8 (2026-09-17, zielone swiatlo po audycie v2.0.3):
    F-5: empty state ucinal naglowek od gory (flex center + height:100%
         w scrollowanym kontenerze) - min-height:100% rosnie w dol,
    F-6: CTA widoku SAS i empty state sticky na spodzie obszaru historii,
    F-7: stopka + status w jednym sticky wierszu na spodzie roota."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def css(self, sel):
        i = self.ts.index(f'"{sel}' + '{')
        return self.ts[i:i + 600].split("}")[0]

    def test_f5_empty_grows_down(self):
        rule = self.css(".arkszept-empty")
        self.assertIn("min-height:100%", rule,
                      "F-5: empty state ma rosnac w dol, nie ucinac gory")
        self.assertNotIn("height:100%", rule.replace("min-height:100%", ""),
                         "F-5: sztywne height:100% ucinalo naglowek")

    def test_f5_scroll_target_top(self):
        # F-5b: min-height samo w sobie nie wystarczylo - swieze kontakty
        # mialy scrollTop=-1 ("dol"), wiec historia z empty statem
        # zjezdzala na sam dol i naglowek zostawal uciety. Empty state
        # to onboarding czytany od gory: cel scrolla = 0.
        self.assertIn("scrollHistoryToTarget", self.ts,
                      "F-5b: cel scrolla zalezny od tresci historii")
        i = self.ts.index("function scrollHistoryToTarget")
        body = self.ts[i:i + 400]
        self.assertIn('querySelector(".arkszept-empty")', body)
        self.assertIn("scrollTop = empty ? 0", body)
        j = self.ts.index("function applyScrollForActive")
        self.assertIn("scrollHistoryToTarget()", self.ts[j:j + 500],
                      "F-5b: applyScrollForActive dla empty state celuje w gore")

    def test_f5_compact_icon(self):
        # F-5c: przy domyslnym popupie (288 px) historia ma ok. 80 px -
        # ikona 48 px + paddingi zjadaly caly viewport i naglowek byl
        # uciety od dolu nawet przy scrollu na gorze. Ikona kompaktowa.
        rule = self.css(".arkszept-empty-icon .arkszept-ic")
        self.assertIn("width:calc(28px * var(--window-font-scale, 1))", rule,
                      "F-5c: ikona empty state kompaktowa, inaczej naglowek uciety")
        self.assertNotIn("48px", rule)

    def test_f6_sticky_ctas(self):
        # SAS: CTA sticky na spodzie scrollportu historii (kod SAS zostaje
        # czytelny od gory, akcja zawsze pod reka).
        self.assertIn("position:sticky", self.css(".arkszept-sasview .arkszept-sas-cta"),
                      "F-6: CTA widoku SAS ma byc sticky")
        # Empty state: sticky CTA nakladalo sie na naglowek przy 80 px
        # viewporcie - tam CTA siedzi w naturalnym rytmie (naglowek, CTA),
        # a ikona zjezdza na koniec (order), wiec akcja miesci sie w kadrze.
        self.assertNotIn("position:sticky", self.css(".arkszept-empty-cta"),
                         "F-6: CTA empty state bez sticky (overlap na naglowku)")
        self.assertIn("order:5", self.css(".arkszept-empty-icon"),
                      "F-6: ikona empty state po CTA, dzieki temu CTA w kadrze")

    def test_f7_status_row_sticky(self):
        rule = self.css(".arkszept-status-row")
        self.assertIn("position:sticky", rule)
        self.assertIn("bottom:0", rule)
        self.assertIn("bottomRow.appendChild(footer)", self.ts,
                      "F-7: stopka mieszka w wierszu statusu")
        self.assertNotIn("root.appendChild(footer)", self.ts,
                         "F-7: stopka nie jest osobnym wierszem roota")


class TestF9Disappearing(unittest.TestCase):
    """Fala F9 (zielone swiatlo 2026-09-17): znikajace wiadomosci.
    - przelacznik per kontakt, domyslnie wylaczony (swiadomy opt-in),
    - presety stale: wylaczone / 30 s / 2 min / 10 min / 1 h, bez pola
      dowolnego czasu (precedens WhatsApp: maly popup, zero walidacji),
    - nieretroaktywne: dziala tylko na wiadomosci wyslane po wlaczeniu,
    - przychodzaca wiadomosc czasowa = placeholder do klikniecia
      (odliczanie od odczytania, bezpieczne przy AFK), placeholder sam
      nigdy nie wygasa; wlasne kopie licza od wyslania,
    - wygasniecie = ciche usuniecie wpisu (sweep 1 s),
    - zero zargonu w UI: slowo "TTL" nie wolno pojawic sie w tekstach."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def css(self, sel):
        i = self.ts.index(f'"{sel}' + '{')
        return self.ts[i:i + 600].split("}")[0]

    def test_menu_label_and_tooltip(self):
        self.assertIn("Znikające wiadomości", self.ts,
                      "F9: pozycja menu per kontakt")
        self.assertIn("Nowe wiadomości znikają po wybranym czasie od odczytania",
                      self.ts, "F9: tooltip wyjasnia zasade prostym jezykiem")

    def test_presets_locked_no_custom_field(self):
        # Piec sztywnych presetow; brak pola dowolnego czasu (maly popup,
        # zero walidacji). 0 = wylaczone.
        self.assertIn("[0, 30, 120, 600, 3600]", self.ts,
                      "F9: presety 30 s / 2 min / 10 min / 1 h, sztywna lista")
        for label in ("Wyłączone", "30 sekund", "2 minuty", "10 minut", "1 godzina"):
            self.assertIn(label, self.ts, f"F9: etykieta presetu: {label}")

    def test_default_off_persisted_per_contact(self):
        # Klucz LS wg wzorca charPrefix + LS_BASE + "." + nazwa + ".disappearing";
        # brak wpisu = wylaczone (swiadomy opt-in).
        self.assertIn('".disappearing"', self.ts,
                      "F9: stan przelacznika persystowany per kontakt")
        i = self.ts.index("function loadTtlSec")
        self.assertIn("return null", self.ts[i:i + 400],
                      "F9: domyslnie wylaczone (brak wpisu = null)")

    def test_placeholder_click_to_reveal(self):
        # Placeholder nigdy nie wygasa; tresc ukryta do klikniecia;
        # odliczanie startuje od odczytania.
        self.assertIn("Znikająca wiadomość — kliknij, aby odczytać", self.ts,
                      "F9: placeholder zamiast tresci do klikniecia")
        self.assertIn('swIcon("clock")', self.ts,
                      "F9: placeholder z ikona zegara (rezerwa ARKSZEPT_ICON_PATHS)")
        i = self.ts.index("function revealTimed")
        self.assertIn("expiresAt = Date.now() + e.ttlSec * 1000",
                      self.ts[i:i + 500],
                      "F9: odliczanie od klikniecia, nie od odebrania")

    def test_countdown_format(self):
        self.assertIn("zniknie za ", self.ts, "F9: meta odliczania")
        i = self.ts.index("function formatCountdown")
        body = self.ts[i:i + 300]
        self.assertIn('padStart(2, "0")', body, "F9: sekundy z zerem wiodacym")
        self.assertIn("Math.floor(s / 60)", body, "F9: format M:SS")

    def test_css_placeholder(self):
        rule = self.css(".arkszept-msg-timed")
        self.assertIn("dashed", rule,
                      "F9: placeholder z przerywana ramka (odroznienie od zwyklej)")
        self.assertIn("cursor:pointer", rule, "F9: placeholder jest klikalny")

    def test_status_feedback_texts(self):
        self.assertIn('"Znikające wiadomości: "', self.ts,
                      "F9: potwierdzenie wlaczenia z etykieta czasu")
        self.assertIn('"Znikające wiadomości wyłączone"', self.ts,
                      "F9: potwierdzenie wylaczenia")

    def test_no_ttl_jargon_in_ui_strings(self):
        # Regula tekstowa fali: zero skrotow technicznych w UI. Kazdy
        # tekst musi istniec w kodzie i nie moze zawierac "TTL".
        for s in ("Znikające wiadomości",
                  "Znikająca wiadomość — kliknij, aby odczytać",
                  "Znikające wiadomości wyłączone",
                  "zniknie za "):
            self.assertIn(s, self.ts, f"F9: tekst UI obecny: {s}")
            self.assertNotIn("TTL", s)

    def test_ttl_view_scrolls_top(self):
        # Podwidok presetow czytany od gory (naglowek + "Wylaczone" na
        # gorze); historia po renderze dziedziczy scroll z dolu listy
        # wiadomosci, wiec widok musi jawnie celowac w gore.
        i = self.ts.index("if (c && ttlMenuOpen)")
        self.assertIn("scrollTop = 0", self.ts[i:i + 300],
                      "F9: podwidok presetow scrollowany do gory")

    def test_sweep_and_unseen_clamp(self):
        # Sweep 1 s w init; wygasniecie = ciche usuniecie; licznik
        # nieprzeczytanych nigdy powyzej dlugosci historii.
        self.assertIn("function sweepExpired", self.ts, "F9: sweep wygaslonych")
        i = self.ts.index("function sweepExpired")
        # W9 (audyt): kotwica na GRANICY CIALA funkcji (do nastepnej
        # funkcji top-level), nie na stalym oknie znakow — clamp i revoke
        # musza siedziec WEWNATRZ sweepExpired
        nxt = re.search(r"\nfunction ", self.ts[i + 10:])
        end = i + 10 + nxt.start() if nxt else len(self.ts)
        body = self.ts[i:end]
        self.assertIn("Math.min(c.unseenCount, c.history.length)",
                      body,
                      "F9: clamp unseenCount po usunieciu wygaslonych")
        self.assertIn("revokeImageUrl(e)",
                      body,
                      "F9: sweep zwalnia blob URL wygaslych wpisow")
        self.assertIn("window.setInterval(sweepExpired, 1000)", self.ts,
                      "F9: sweep podpiety w init (1 s)")

    def test_non_retroactive_and_own_copy_from_send(self):
        # Przychodzace: ttlSec tylko z ramki 0x03 (wiadomosci sprzed
        # wlaczenia przychodza jako zwykly TEXT bez ttlSec).
        self.assertIn("ttlSec: r.ttlSec", self.ts,
                      "F9: ttl przychodzi z ramki, nie z lokalnego toggle'a")
        # Wlasna kopia startuje jako pending, a expiresAt powstaje dopiero
        # po pomyslnym transporcie — TTL nadawcy liczy od wyslania.
        i = self.ts.index("async function sendText")
        j = self.ts.index("function mcTextInner", i)
        body = self.ts[i:j]
        self.assertIn("entry.expiresAt = Date.now() + ttlSec * 1000", body,
                      "F9: wlasna kopia czasowa liczy od wyslania")
        self.assertLess(body.index("if (!result.ok)"), body.index("entry.expiresAt"),
                        "TTL nie moze startowac przed wynikiem transportu")


class TestF10Delete(unittest.TestCase):
    """Fala F10 (zielone swiatlo objete planem F9+F10): usuwanie wiadomosci.
    - akcja na wlasnym szyfrowanym dymku (ma licznik ramki): inline
      potwierdzenie "Usun u siebie" / "Usun u obu stron" / "Anuluj",
    - "Usun u obu stron" tylko dla wpisow z BIEZACEJ epoki sesji
      (straznik fp8) i przy aktywnej sesji; ramka DELETE 0x04 leci
      istniejaca sciezka echa (generyczny status),
    - odbiorca: wpis zamieniany na nagrobek "Rozmowca usunal wiadomosc";
      brak wpisu / inna epoka = cicho (idempotentne, replay-safe),
    - wyscig DEL x TTL: wpis juz wygasl = nie ma czego usuwac."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def css(self, sel):
        i = self.ts.index(f'"{sel}' + '{')
        return self.ts[i:i + 600].split("}")[0]

    def test_entry_counter_and_session_fp(self):
        # Wpis historii niesie licznik ramki i odcisk epoki sesji.
        i = self.ts.index("type HistoryEntry")
        body = self.ts[i:i + 1000]
        self.assertIn("counter?: number", body, "F10: licznik ramki na wpisie")
        self.assertIn("sessionFp?: string", body, "F10: odcisk epoki sesji")
        # nadawca bierze licznik z zapieczetowanej ramki (parseFrame2 +
        # wezwanie typu msg - union type wymaga zawężenia)
        self.assertIn('sealedFrame.type === "msg") entry.counter = sealedFrame.counter',
                      self.ts, "F10: licznik z parseFrame2 na sciezce wysylki")

    def test_dispatch_delete_branch_and_tombstone(self):
        self.assertIn('r.kind === "delete"', self.ts, "F10: galaz DELETE")
        self.assertIn("Rozmówca usunął wiadomość", self.ts,
                      "F10: nagrobek po stronie odbiorcy")

    def test_epoch_guard_fp8(self):
        # DELETE dziala tylko na wpisy biezacej epoki sesji (fp8).
        self.assertIn("function fp8Hex", self.ts)
        i = self.ts.index("function deleteIncoming")
        self.assertIn("e.sessionFp !== fp", self.ts[i:i + 900],
                      "F10: straznik epoki - cudze/stare wpisy nietkniete")

    def test_delete_action_ui(self):
        self.assertIn("arkszept-msg-del", self.css(".arkszept-msg-del"),
                      "F10: CSS przycisku usuwania")
        self.assertIn("Usuń wiadomość", self.ts, "F10: tooltip akcji")
        for s in ("Usuń u siebie", "Usuń u obu stron", "Anuluj"):
            self.assertIn(s, self.ts, f"F10: tekst potwierdzenia: {s}")
        self.assertIn("arkszept-msg-confirm", self.ts, "F10: inline potwierdzenie")

    def test_remote_delete_gated_on_current_session(self):
        # "Usun u obu stron" wymaga zgodnosci epoki i aktywnej sesji.
        i = self.ts.index("Usuń u obu stron")
        self.assertIn("sessionFp === fp8Hex(", self.ts[max(0, i - 800):i + 300],
                      "F10: zdalne kasowanie tylko w biezacej epoce sesji")

    def test_unseen_clamp_on_delete(self):
        i = self.ts.index("function deleteIncoming")
        self.assertIn("Math.min(contact.unseenCount, contact.history.length)",
                      self.ts[i:i + 1200],
                      "F10: clamp licznika nieprzeczytanych po usunieciu")

    def test_delete_uses_generic_echo(self):
        # Ramka DELETE rejestrowana w controlEcho z kind "del" ->
        # generyczny status ("Zadanie dostarczone do serwera"), zero
        # nowego kodu sledzenia.
        self.assertIn('kind: "del"', self.ts, "F10: echo generyczne")


if __name__ == "__main__":
    unittest.main()


class TestHistoryFlexWins(unittest.TestCase):
    """F-UI-1 (2026-09-16) + F-1 z audytu 4 (2026-09-17) + F11 (2026-09-18):
    regula historii musi wygrywac specyficznoscia z gwiazdkowa
    .arkszept-root>*{flex:0 0 auto} i rosna na wolne miejsce, ALE min-height:0
    z F-UI-1 zwijal historie do ~13 px przy domyslnej wysokosci okna
    (klient: 40% viewportu, clamp 250-500 px), przez co widok kodu
    bezpieczenstwa, dymki, CTA Sparuj i pigulka byly praktycznie
    niewidoczne. F11: historia jest elementem kompresyjnym — sztywne
    min 5 rem wypychalo rzad wysylki (checkboxy + "Wyslij") o ~34 px
    pod dolna krawedz panelu przy domyslnym 640x288 z banerem SAS
    (pomiar e2e, audit-7). Min-height:1.5 rem: kontrolki zawsze
    widoczne, historia kurczy sie i przewija wlasnym scrollem; przy
    zbyt niskim oknie scrolluje caly root (overflow-y:auto)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_history_override_rule_exists(self):
        # U1: historia w .arkszept-conv-pane; override
        # .arkszept-conv-pane>.arkszept-history (0,2,0) wygrywa z
        # .arkszept-conv-pane>* (0,1,1);
        # F11: min 1.5 rem - historia kompresyjna, kontrolki zawsze na wierzchu
        self.assertIn(".arkszept-conv-pane>.arkszept-history{flex:1 1 auto;min-height:1.5rem;}",
                      self.ts)

    def test_history_never_collapses_to_zero(self):
        # F-1: regula min-height:0 na historii byla zrodlem defektu
        self.assertNotIn(".arkszept-history{flex:1 1 auto;min-height:0;}", self.ts)

    def test_textarea_min_height_compact(self):
        # F-1: pole tekstowe ma byc kompaktowe (2.5 rem zamiast 4.5 rem),
        # zeby w oknie 250-500 px zostalo miejsce na historie.
        # F-8 (F-5c): dalsza kompaktja do 2.2 rem - wciaz miesci linie
        # tekstu z paddingiem, a oddaje ~5 px historii na empty state.
        # F12: 1.6 rem - puste pole trzyma dokladnie 1 linie (rows=1),
        # autoGrow rozciaga je do max 5 rem dopiero przy pisaniu
        m = re.search(r'"\.arkszept-textarea\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-textarea")
        self.assertIn("min-height:1.6rem", m.group(0))

    def test_override_after_star_rule(self):
        star = self.ts.find(".arkszept-conv-pane>*{flex:0 0 auto;}")
        over = self.ts.find(".arkszept-conv-pane>.arkszept-history{flex:1 1 auto;min-height:1.5rem;}")
        self.assertGreater(star, -1, "regula gwiazdkowa conv-pane istnieje")
        self.assertGreater(over, star,
                           "override musi byc pozniej niz regula gwiazdkowa")

    def test_scroll_content_scrolls_as_fallback(self):
        # Warstwy zostaja w root; wrapper tresci przejmuje fallback scrolla,
        # dzieki czemu przewijanie nie przesuwa samych hostow overlay.
        m = re.search(r'"\.arkszept-scroll-content\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-scroll-content")
        self.assertIn("overflow-y:auto", m.group(0),
                      "przy zbyt niskim oknie tresc scrolluje zamiast ciac")

    def test_history_base_rule_compressible(self):
        # F11: bazowa regula historii tez 1.5 rem (nie 5 rem) - inaczej
        # sztywne minimum nadal wypycha rzad wysylki pod krawedz panelu
        m = re.search(r'"\.arkszept-history\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-history")
        self.assertIn("min-height:1.5rem", m.group(0))

    def test_status_single_line_ellipsis(self):
        # F11: status jedna linia z ellipsis zamiast zawijania (overflow-
        # wrap:anywhere lamal status do 2 linii na waskim oknie i zabieral
        # ~14 px rzędowi wysylki); pelny tekst czytelny po powiekszeniu
        m = re.search(r'"\.arkszept-status\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-status")
        rule = m.group(0)
        self.assertIn("white-space:nowrap", rule)
        self.assertIn("overflow:hidden", rule)
        self.assertIn("text-overflow:ellipsis", rule)

    def test_status_title_pelny_tekst(self):
        # W2 (2026-09-24): .arkszept-status ucina dlugi tekst ellipsis
        # (test_status_single_line_ellipsis), ale setStatus nie ustawial
        # title - uciety status nie mial tooltipu z pelna trescia, wbrew
        # regule W1 "ellipsis-by-design tylko z title==pelny tekst"
        # (banner ma: test_banner_full_text_in_title; status nie).
        # Ekspozycja: dynamiczne statusy z nazwa kontaktu, np. "Sparowano:
        # <nazwa> - porownaj kod bezpieczenstwa" przy dlugiej nazwie ASCII.
        m = re.search(r"function setStatus\([\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "nie znaleziono funkcji setStatus")
        body = m.group(0)
        self.assertIn("ui.status.title = text", body,
                      "setStatus bez title - uciety ellipsis status bez tooltipu")

    def test_textarea_border_box(self):
        # F11: min-height textarey obejmuje padding i border (border-box) -
        # content-box dawal realne ~47 px zamiast ~35 px i zabieral miejsce
        # rzędowi wysylki na waskich oknach
        m = re.search(r'"\.arkszept-textarea\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-textarea")
        self.assertIn("box-sizing:border-box", m.group(0))


class TestF12LayoutBudget(unittest.TestCase):
    """F12 (2026-09-18): budzet pikseli z progami. Pomiar na realnym
    kliencie (audit-7, v2.2.1): przy domyslnym oknie 640x288 (body
    ~251.8 px) elementy stale zjadaly ~167.6 px (66.6%), a historia
    z banerem SAS miala 26.5-38.8 px (jedna ucieta linia). Fala
    kompresuje elementy stale do ergonomicznych progow (tekst >=11 px,
    kontrolki paska 28 px, CTA banera 24 px - podloga WCAG 2.2 SC 2.5.8,
    pozycje menu zostaja 32 px), a historia dostaje reszte flexa.
    Drugi stopien: .arkszept-compact ponizej 240 px wysokosci roota."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_textarea_autogrow_css(self):
        # puste pole 1 linia (1.6 rem), autoGrow do max 5 rem
        m = re.search(r'"\.arkszept-textarea\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-textarea")
        self.assertIn("min-height:1.6rem", m.group(0))
        self.assertIn("max-height:5rem", m.group(0))

    def test_empty_hosts_no_gaps(self):
        # puste hosty (np. baner ukryty) nie moga zostawiac szczelin
        # po gap/padding; zakres: tylko div (textarea tez pasuje do :empty)
        self.assertIn('".arkszept-root>div:empty{display:none}"', self.ts)

    def test_controls_28px(self):
        # kontrolki paska: 28 px (WCAG 2.2 SC 2.5.8 dopuszcza 24 px;
        # ~8 px zysku dla historii na kazdej kontrolce)
        m = re.search(r'"\.arkszept-shield\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-shield")
        self.assertIn("width:calc(28px * var(--window-font-scale, 1));"
                      "height:calc(28px * var(--window-font-scale, 1))", m.group(0))
        m = re.search(r'"\.arkszept-menu-btn\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-menu-btn")
        self.assertIn("width:calc(28px * var(--window-font-scale, 1));"
                      "height:calc(28px * var(--window-font-scale, 1))", m.group(0))
        # U1: select zastapiony lista kontaktow (UI-v3 pkt 3)
        self.assertIn('".arkszept-contact-list{', self.ts)

    def test_send_button_native(self):
        # etap 3: wysylka na klasach natywnych (geometria po stronie klienta)
        self.assertIn('"popup-btn popup-btn--control popup-btn--solid arkszept-send"',
                      self.ts, "przycisk wysylki bez klas natywnych")

    def test_root_budget_tighter(self):
        # ciaśniejszy budzet roota: gap 0.3->0.25 rem, padding 0.6->0.45 rem
        m = re.search(r'"\.arkszept-root\{"[\s\S]{0,400}', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-root")
        self.assertIn("gap:0.25rem", m.group(0))
        self.assertIn("padding:0.45rem", m.group(0))

    def test_menu_host_offset_tracks_budget(self):
        # nakladka menu: top = padding roota 7.2 + pasek 28 + margines 4
        # = 39.2 px = 2.45 rem (przy 2.7 rem nakladka zostawiala szczeline)
        m = re.search(r'"\.arkszept-menu-host\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-menu-host")
        self.assertIn("top:2.45rem", m.group(0))
        self.assertIn("left:0.45rem;right:0.45rem", m.group(0))

    def test_banner_single_line_ellipsis(self):
        # baner jedna linia: bez zawijania, tekst z ellipsis (46.8 px -> 34 px)
        m = re.search(r'"\.arkszept-banner\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-banner")
        self.assertIn("flex-wrap:nowrap", m.group(0))
        # padding pionowy 0.15 rem: CTA banera to klasa natywna klienta
        # (28 px zamiast dawnych 24 px), wiec odzysk pikseli idzie z
        # paddingu - budzet bannerH < 36 px z audytu 7 zachowany
        self.assertIn("padding:0.15rem 0.5rem", m.group(0))
        m = re.search(r'"\.arkszept-banner-text\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-banner-text")
        rule = m.group(0)
        self.assertIn("min-width:0", rule)
        self.assertIn("white-space:nowrap", rule)
        self.assertIn("text-overflow:ellipsis", rule)

    def test_banner_cta_native(self):
        # etap 3: CTA banera na klasach natywnych --sm (geometria klienta);
        # regula wlasna pilnuje tylko, zeby CTA nie rozciagala banera
        m = re.search(r'"\.arkszept-banner \.arkszept-banner-cta\{[^}]*\}"', self.ts)
        self.assertIsNotNone(m, "nie znaleziono reguly .arkszept-banner .arkszept-banner-cta")
        self.assertIn("flex:0 0 auto", m.group(0))

    def test_banner_full_text_in_title(self):
        # ellipsis ucina tekst - pelna tresc musi byc w title (tooltip);
        # wszystkie 5 galezi renderBanner (desync/oferta/skrzyzowane/
        # wlasna oczekujaca oferta/SAS)
        count = self.ts.count("text.title = text.textContent;")
        self.assertEqual(count, 5, f"text.title = text.textContent x{count}, oczekiwano 5")

    def test_compact_mode_css(self):
        # drugi stopien kompresji ponizej 240 px wysokosci roota
        for rule in ['".arkszept-compact{gap:0.2rem;padding:0.35rem;}"',
                     '".arkszept-compact .arkszept-banner{font-size:calc(11px * var(--window-font-scale, 1));}"',
                     '".arkszept-compact .arkszept-textarea{max-height:3.4rem;}"',
                     '".arkszept-compact .arkszept-status{font-size:calc(11px * var(--window-font-scale, 1));}"',
                     '".arkszept-compact .arkszept-footer{font-size:calc(10px * var(--window-font-scale, 1));}"']:
            self.assertIn(rule, self.ts, f"brak reguly: {rule}")

    def test_compact_mode_observer(self):
        # ResizeObserver: border-box (getBoundingClientRect), NIE
        # contentRect - contentRect nie liczy paddingu, a .arkszept-compact
        # zmienia padding -> petla sprzezenia i flapping wokol progu.
        # U1: ten sam pomiar rect zasila tez auto-layout (applyLayout).
        self.assertRegex(self.ts,
            r'const rect = root\.getBoundingClientRect\(\);\s*'
            r'root\.classList\.toggle\("arkszept-compact", rect\.height < 240\)')
        self.assertNotIn("e.contentRect.height < 240", self.ts)

    def test_textarea_autogrow_js(self):
        # autoGrow: wspolny straznik szkicu + input + wstawienie emoji.
        # Obie sciezki sendText i multicast wywoluja straznika, ktory po
        # rzeczywistym wyczyszczeniu przelicza wysokosc pola.
        self.assertIn("function autoGrowTextarea(): void {", self.ts)
        calls = len(re.findall(r'^\s*autoGrowTextarea\(\);', self.ts, re.M))
        self.assertEqual(calls, 3, f"bezposrednie wywolania autoGrowTextarea: {calls}, oczekiwano 3")
        guarded = len(re.findall(r'^\s*clearDraftIfCurrent\(draft\);', self.ts, re.M))
        self.assertEqual(guarded, 3, f"strzezone czyszczenia szkicu: {guarded}, oczekiwano 3")
        guard = self.ts[self.ts.index("function clearDraftIfCurrent("):]
        guard = guard[:guard.index("\n}\n")]
        self.assertIn("autoGrowTextarea();", guard)

    def test_textarea_rows_1(self):
        # domyslne rows=2 Chromium trzyma puste pole na 41.6 px mimo
        # min-height:1.6rem (min-height to podloga, nie sufit) i psuje
        # autoGrow (scrollHeight liczy 2 linie)
        self.assertIn("textarea.rows = 1;", self.ts)


class TestSasViewHidesBanner(unittest.TestCase):
    """F11 (2026-09-18, audit-7 + macierz 04 + audit-1.06): przy kompresyjnej
    historii (min 1.5 rem) otwarty widok kodu bezpieczenstwa dostawal
    ~26 px przy banerze SAS - strzalka Wroc (32 px) i CTA Porownaj
    nakladaly sie w tak waskim viewporcie i nie daly sie kliknac
    (timeouty e2e). Baner SAS jest wtedy zbedny (jego CTA otwiera ten
    widok), wiec renderBanner pomija go przy otwartym widoku SAS -
    uwalniane jest ~52 px dla historii."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_banner_skipped_when_sas_view_open(self):
        m = re.search(r'function renderBanner\(\): void \{[\s\S]{0,700}', self.ts)
        self.assertIsNotNone(m, "nie znaleziono renderBanner")
        self.assertIn("if (sasViewOpen) return;", m.group(0),
                      "renderBanner musi pomijac baner przy otwartym widoku SAS")

    def test_sas_toggles_rerender_banner(self):
        # kazde przelaczenie widoku SAS (otwarcie x3, zamkniecie x2) musi
        # przerenderowac baner - inaczej baner zostalby ukryty/widoczny
        # niezgodnie ze stanem
        opens = len(re.findall(r'sasViewOpen = true;\s*\n\s*renderHistory\(\);\s*\n\s*renderBanner\(\);', self.ts))
        # A5/1c: przywrocenie scrolla (applyScrollForActive) moze stac
        # miedzy renderHistory a renderBanner
        closes = len(re.findall(r'sasViewOpen = false;\s*\n\s*renderHistory\(\);\s*\n\s*(applyScrollForActive\(\);[^\n]*\n\s*)?renderBanner\(\);', self.ts))
        self.assertEqual(opens, 3, f"otwarcia widoku SAS z renderBanner: {opens}")
        self.assertEqual(closes, 2, f"zamkniecia widoku SAS z renderBanner: {closes}")


class TestContactListAccessibleName(unittest.TestCase):
    """U1 (UI-v3 pkt 3/11): select wyboru kontaktu zastapiony lista.
    Dostepnosc: listbox z aria-label, pole wyszukiwania z aria-label,
    wiersze jako role=option. (Nastepca defektu F-A11Y-1 z 2026-09-16.)"""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_contact_list_has_aria(self):
        m = re.search(r'list\.className = "arkszept-contact-list";[\s\S]{0,300}',
                      self.ts)
        self.assertIsNotNone(m, "nie znaleziono tworzenia listy kontaktow")
        self.assertIn('"listbox"', m.group(0), "lista ma miec role=listbox")
        self.assertIn("aria-label", m.group(0))

    def test_search_has_aria_label(self):
        m = re.search(r'search\.className = "popup-input popup-input--control arkszept-search";[\s\S]{0,200}',
                      self.ts)
        self.assertIsNotNone(m, "nie znaleziono pola wyszukiwania")
        self.assertIn("aria-label", m.group(0))


class TestU1LayoutStatic(unittest.TestCase):
    """U1 (UI-v3 pkt 2/3): auto-dobor layoutu z progiem 640 px, badge
    liczbowy zamiast gwiazdki, paleta awatarow wylacznie z tokenow."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_two_pane_threshold_640(self):
        self.assertIn("const TWO_PANE_MIN_PX = 640", self.ts)

    def test_layout_exposed_in_dataset(self):
        self.assertIn("dataset.layout", self.ts)

    def test_unread_star_removed(self):
        self.assertNotIn("arkszept-unread-lead", self.ts,
                         "gwiazdka '*' z v2 wygaszona - badge liczbowy ja zastepuje")

    def test_avatar_palette_from_tokens(self):
        # PLAN-UI-4.1.0 etap 1: awatary na kolorach danych klienta
        # (--popup-data-*), zero sztywnych hexow - motyw klienta trzyma kontrast
        m = re.search(r"const AVATAR_COLORS(?:: [^=]+)? = \[([^\]]+)\]", self.ts)
        self.assertIsNotNone(m, "nie znaleziono palety AVATAR_COLORS")
        palette = re.findall(r"var\(--popup-data-[a-z]+\)", m.group(1))
        self.assertEqual(len(palette), 4, f"paleta != 4 kolory danych: {palette}")
        hexy = set(re.findall(r"#[0-9a-fA-F]{6}", m.group(1)))
        self.assertEqual(hexy, set(), f"sztywne hexy w palecie: {sorted(hexy)}")


# ---------------------------------------------------------------------------
# U2: kompozer + chipy naglowka + baner Sparuj + ustawienia (UI-v3 4/5/7/7.1/8)
# ---------------------------------------------------------------------------

class TestU2ComposerStatic(unittest.TestCase):
    """Straznik U2: toolbar kompozera (puste kontrolki disabled z powodami),
    licznik linii telepatii (estymata arytmetyczna z wire.js), chip nosnika
    i chip TTL w naglowku, baner Sparuj, widok Ustawien z master Telepatia,
    stopka bez checkboxa Telepatia, menu bez pozycji przeniesionych."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def test_toolbar_buttons(self):
        for s in ["arkszept-tool-mic", "arkszept-tool-img", "arkszept-tool-ttl",
                  "arkszept-tool-active"]:
            self.assertIn(s, self.ts, f"brak toolbaru: {s}")
        # VoS (U4b) i IoS (U5) maja bramki runtime (caps/cooldown) -
        # straznik pilnuje obecnosci gate'ow, nie statycznego disabled
        self.assertIn("function renderMicGate", self.ts, "bramka VoS (caps)")
        self.assertIn("function renderImgGate", self.ts, "bramka IoS (caps+cooldown)")

    def test_new_icons_in_uikit(self):
        for s in ['"mic":', '"image":', '"gear":']:
            self.assertIn(s, self.ts, f"brak ikony w uikicie: {s}")

    def test_line_counter(self):
        for s in ["arkszept-line-counter", "arkszept-accent-text",
                  "arkszept-danger-text", "estimateMsgLines",
                  "linie: ", '"/" + TELEPATHY_MAX_LINES']:
            self.assertIn(s, self.ts, f"brak licznika: {s}")
        # tooltip disabled Wyslij - verbatim ze specu (UI-v3 pkt 7.1)
        self.assertIn("Za długie na telepatię — skróć albo przełącz nośnik na szept",
                      self.ts)

    def test_estimate_in_wire(self):
        self.assertIn("export function estimateMsgLines", self.wire)
        self.assertIn("estimateMsgLines", self.ts)

    def test_bearer_chip(self):
        for s in ["arkszept-bearer-chip", "arkszept-bearer-menu",
                  '"Telepatia" : "Szept"', '+ " ▾"', "aria-expanded"]:
            self.assertIn(s, self.ts, f"brak chipa nosnika: {s}")
        # W3a: master toggle telepatii wylecial - pozycja Telepatia w menu
        # nosnika jest zawsze wybieralna (zadnego disabled od globalnego
        # przelacznika ani tooltipu "wlacz w ustawieniach")
        self.assertNotIn("Włącz Telepatię w ustawieniach", self.ts,
                         "resztka disabled-telepatii od master toggla (W3a)")
        # W3a: chip ukryty przy braku kontaktow (nie martwy 'disabled')
        m = re.search(r"function renderBearerChip\(\): void \{[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "brak funkcji renderBearerChip")
        self.assertIn("arkszept-hidden", m.group(0),
                      "chip nosnika ma sie chowac przy braku kontaktu (W3a)")

    def test_ttl_chip(self):
        self.assertIn("arkszept-ttl-chip", self.ts)

    def test_unpaired_banner(self):
        self.assertIn("Rozmowa niesparowana", self.ts)

    def test_settings_view(self):
        for s in ["arkszept-settings-btn", "arkszept-settings",
                  "arkszept-settings-back", "settingsOpen",
                  "arkszept.voice_autoplay"]:
            self.assertIn(s, self.ts, f"brak ustawien: {s}")
        # W3d: notka o komponentach 3. stron znika z Ustawien
        # (plik THIRD-PARTY-NOTICES.md w repo wystarczy)
        self.assertNotIn("THIRD-PARTY-NOTICES", self.ts)
        self.assertNotIn("arkszept-settings-note", self.ts)

    def test_master_telepathy_gone(self):
        # W3a (2026-09-24, decyzja ownera): master toggle Telepatia
        # wylatuje calkowicie - nosnik wylacznie per kontakt (domyslnie
        # szept), telepatia sesyjna. Zero globalnego stanu on/off.
        self.assertNotIn("telepathyCheck", self.ts,
                         "checkbox Telepatia ma zniknac ze stopki")
        for gone in ["LS_TELEPATHY_KEY", "telepathyEnabled",
                     "TELEPATHY_DEFAULT", "saveTelepathy", "loadTelepathy"]:
            self.assertNotIn(gone, self.ts,
                             f"resztka master toggla telepatii: {gone}")

    def test_bearer_sesyjny_szept(self):
        # W3a: telepatia to czasowy bonus w grze - nosnik NIE persistuje;
        # loadContacts wymusza szept, saveContacts nie zapisuje bearer.
        m = re.search(r"async function saveContacts\([^)]*\): Promise<boolean> \{[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "brak funkcji saveContacts")
        self.assertNotIn("bearer:", m.group(0),
                         "saveContacts ma nie zapisywac nosnika (sesyjny, W3a)")
        m2 = re.search(r"function loadContacts\(\): void \{[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m2, "brak funkcji loadContacts")
        self.assertNotIn('rawBearer', m2.group(0),
                         "loadContacts ma nie czytac nosnika z LS (W3a)")

    def test_menu_moved_items_gone(self):
        # pozycje przeniesione (chip nosnika / baner / toolbar / stopka
        # listy) znikaja z MENU; napisy moga zyc dalej jako tooltipy
        # mini-ikon wiersza listy albo przyciskow - wylacznie pozycje menu
        for bad in ['menuItem("Nośnik:', 'menuItem("Znikające wiadomości"',
                    'menuItem("Sparuj"', 'menuItem("Napraw szyfrowanie"',
                    'menuItem("Dodaj kontakt"']:
            self.assertNotIn(bad, self.ts, f"resztka menu v2: {bad}")


# ---------------------------------------------------------------------------
# U3: multicast - wiersz "Do:" z pickerem odbiorcow, status per odbiorca
# (UI-v3 pkt 6, 7.2)
# ---------------------------------------------------------------------------

class TestU3MulticastStatic(unittest.TestCase):
    """Straznik U3: przycisk Do: w meta-wierszu kompozera, picker Odbiorcy
    (radio Biezacy kontakt / Wybrani, checklista sparowanych, niesparowani
    disabled z tooltipem), auto-zaznaczenie druzyna/lokacja przez api.team
    i api.objects, telepatia 1:1, dymek ze zwijanym statusem per odbiorca,
    wysylka szeregowa szeptem."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_do_button(self):
        for s in ["arkszept-do-btn", "Do: "]:
            self.assertIn(s, self.ts, f"brak wiersza Do:: {s}")

    def test_picker(self):
        for s in ["arkszept-picker", "Odbiorcy", "Bieżący kontakt",
                  "Wybrani", "arkszept-pick-item", "arkszept-pick-count",
                  "wybrano: ", "Sparuj najpierw"]:
            self.assertIn(s, self.ts, f"brak pickera: {s}")

    def test_auto_select(self):
        # auto-zaznaczenie przez API Dargotha; NIGDY nie wysyla
        for s in ["arkszept-pick-team", "Cała drużyna",
                  "arkszept-pick-location", "Wszyscy na lokacji",
                  "getMembers", "getObjectsOnLocation"]:
            self.assertIn(s, self.ts, f"brak auto-zaznaczenia: {s}")

    def test_telepathy_1to1(self):
        # multicast wylacznie szeptem (ARKSZEPT-v1 v1.4)
        self.assertIn("Telepatia jest 1:1", self.ts)

    def test_mc_status_row(self):
        for s in ["arkszept-mc-status", "arkszept-mc-row",
                  "arkszept-mc-toggle", "✓ wysłano: ", "rozwiń"]:
            self.assertIn(s, self.ts, f"brak statusu per odbiorca: {s}")

    def test_mc_send_guards(self):
        # puste Wybrani blokuje wysylke; pomijani z powodem; multicast
        # wymusza szept niezaleznie od nosnika odbiorcy
        for s in ["Zaznacz co najmniej jednego odbiorcę",
                  "Pominięto: ", "niesparowany"]:
            self.assertIn(s, self.ts, f"brak straznika wysylki: {s}")
        leg = self.ts.split("function sendMulticastLeg")[1].split("\n}\n")[0]
        self.assertIn("forceBearer", leg,
                      "sendMulticastLeg musi przyjmowac forceBearer (B4.2)")
        self.assertIn("sendFrameLines(rc, sealed.frame, msgId, bearer, sentRef)",
                      leg, "nogi multicastu: bearer z forceBearer, nie z "
                      "nosnika odbiorcy (B4.2)")


# ---------------------------------------------------------------------------
# U4a: engine v3 (caps, cesura) + caps gate kontrolki VoS (spec 16.4)
# ---------------------------------------------------------------------------

class TestU4aEngineV3Static(unittest.TestCase):
    """Straznik U4a: OUR_CAPS = 0x09 (bit0 VoS + bit3 Opus, IoS dopiero
    w U5), caps z maszyny na kontakcie, tooltipi kontrolki VoS wg stanu
    caps peera (verbatim ze specu 16.4), notka cesury przy ramkach PAIR
    starego formatu."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_our_caps(self):
        # U5: bit1+bit2 (IoS+AVIF); U6c: bit4 (reakcje); W6: bit5 (Opus-diet);
        # W7 (3.8.0): bit3 (legacy WebM) wyciety - zero kompatybilnosci wstecznej
        self.assertIn("OUR_CAPS = 0x37", self.ts,
                      "plugin oglasia VoS + IoS + AVIF + reakcje + diet (bez bit3)")
        self.assertNotIn("OUR_CAPS = 0x3f", self.ts, "bit3 (legacy) ma byc wyciety")

    def test_mic_tooltips(self):
        # W3c: domyslny tooltip mic = "Wiadomość głosowa — nagrywanie"
        for s in ["Wiadomości głosowe — sparuj najpierw",
                  "Wiadomość głosowa — nagrywanie",
                  "Rozmówca ma starszą wersję pluginu bez głosu — sparujcie się ponownie po aktualizacji"]:
            self.assertIn(s, self.ts, f"brak tooltipu VoS: {s}")

    def test_caesura_notice(self):
        self.assertIn("starszej wersji", self.ts,
                      "brak notki o ramkach PAIR bez caps (twarda cesura)")

    def test_peer_caps_flow(self):
        # caps z parseFrame2 ląduja w maszynie (peerCaps) i snapshotach
        for s in ["peerCaps", "rxOffer(frame.pub, frame.caps)",
                  "rxAccept(frame.pub, frame.echo, frame.caps)"]:
            self.assertIn(s, self.ts, f"brak przeplywu caps: {s}")


class TestU6Static(unittest.TestCase):
    """Straznik U6: sekcja wyciszonych w Ustawieniach (U6a), bind
    nagrywania z key-capture (U6b), ramka REACTION + caps bit4 (U6c)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def test_muted_section(self):
        # U7b: sekcja w Ustawieniach usunieta - wyciszenie to ikona
        # glosnika w wierszu kontaktu (prostsze, decyzja ownera)
        # W3c: tooltip = nazwa funkcji + stan + akcja
        for s in ["arkszept-mute-toggle", "speaker-off",
                  "Automatyczne odtwarzanie wiadomości głosowych od "]:
            self.assertIn(s, self.ts, f"brak ikony wyciszenia: {s}")
        self.assertNotIn("arkszept-muted-list", self.ts, "resztka sekcji U6a")
        self.assertNotIn('"Wycisz głos"', self.ts, "resztka pozycji menu U4b")

    def test_voice_bind(self):
        for s in ["arkszept-bind-section", "Bind nagrywania", "Ustaw bind",
                  "Wyczyść bind", "arkszept.voice_bind", "bindCapturing",
                  "onRootKeydown", "voiceBindToggle"]:
            self.assertIn(s, self.ts, f"brak binda nagrywania: {s}")
        # wlasny nasluch, NIE slot klienta (konflikt z innymi pluginami)
        self.assertNotIn("api.bind.set", self.ts,
                         "bind ma nie zajmowac wspoldzielonego slotu klienta")

    def test_reactions(self):
        for s in ["arkszept-react-btn", "arkszept-react-pick",
                  "arkszept-reactions", "REACTION_EMOJIS", "sendReaction",
                  "toggleReactionLocal", "reactionIncoming"]:
            self.assertIn(s, self.ts, f"brak reakcji: {s}")
        self.assertIn("OUR_CAPS = 0x37", self.ts, "caps z bit4 (reakcje) i bit5 (diet), bez bit3")

class TestU7InterlockStatic(unittest.TestCase):
    """Straznik U7a: interlock szyfrowania - przy encryptOut OFF dostepne
    wylacznie jawne wysylanie; kontrolki VoS/IoS/TTL/reakcje/WIPE/DEL
    zdalne sa bramkowane z powodami."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_gates(self):
        for s in ["Obrazy wymagają szyfrowania — włącz „Szyfruj szepty”",
                  "Znikające wiadomości wymagają szyfrowania — włącz „Szyfruj szepty”",
                  "Wymaga włączonego szyfrowania"]:
            self.assertIn(s, self.ts, f"brak bramki: {s}")

    def test_can_react_gated(self):
        body = self.ts.split("function canReact")[1].split("\n}")[0]
        self.assertIn("!c.encryptOut", body,
                      "reakcje musza byc bramkowane encryptOut")

class TestU7EmojiStatic(unittest.TestCase):
    """Straznik U7c: emoji picker - ikona w toolbarze, panel, wstawianie
    na kursorze, ostatnie w LS; zestaw kuratorski spojny (unikalne)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.emoji = (ROOT / "emoji.js").read_text(encoding="utf-8")

    def test_picker_ui(self):
        for s in ["arkszept-tool-emoji", "arkszept-emoji-panel",
                  "arkszept-emoji-search", "arkszept-emoji-recent",
                  "arkszept-emoji-item", "arkszept.emoji_recent",
                  "selectionStart", "EMOJI_SECTIONS"]:
            self.assertIn(s, self.ts, f"brak pickera emoji: {s}")

    def test_zestaw_spojny(self):
        import re as _re
        chars = _re.findall(r'ch: "([^"]+)"', self.emoji)
        self.assertGreater(len(chars), 60, "zestaw kuratorski >= 60")
        self.assertEqual(len(chars), len(set(chars)), "emoji unikalne")
        self.assertIn('"⚔️"', self.emoji)
        self.assertIn('"❤️"', self.emoji)


class TestU8dSettingsCosmetics(unittest.TestCase):
    """U8d: audyt wizualny - sekcja binda w Ustawieniach miala surowy h4
    (domyslne style przegladarki: duzy font + szerokie marginesy) i wiersz
    bez CSS (etykieta ciasno z przyciskami). Strażnik spójności styli."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_naglowek_binda_stylowany(self):
        # h4 w ustawieniach musi miec jawne style (jak h3), nie domyslne
        self.assertIn(".arkszept-settings h4{", self.ts, "brak reguly CSS dla h4 ustawien")
        import re as _re
        m = _re.search(r'"\.arkszept-settings h4\{([^}]*)\}"', self.ts)
        self.assertIsNotNone(m)
        body = m.group(1)
        self.assertIn("margin:", body, "h4 bez wyzerowanego marginesu")
        self.assertIn("font-size:calc(13px * var(--window-font-scale, 1))",
                      body, "h4 bez rozmiaru fontu z rodziny ustawien")

    def test_wiersz_binda_flex(self):
        import re as _re
        m = _re.search(r'"\.arkszept-bind-row\{([^}]*)\}"', self.ts)
        self.assertIsNotNone(m, "brak reguly CSS arkszept-bind-row")
        body = m.group(1)
        self.assertIn("display:flex", body)
        self.assertIn("gap:", body, "wiersz binda bez odstepow miedzy etykieta a przyciskami")
        self.assertIn("align-items:center", body)

    def test_tool_btn_kotwica_absolutna(self):
        # W1 (e2e wizualny 02, RED na v3.5.4): .arkszept-img-cd ma
        # position:absolute bottom/right, a przycisk narzedzia NIE mial
        # position:relative - odliczanie cooldownu kotwiczylo sie do rogu
        # calego popupu (nakladalo sie na stopke), nie do przycisku.
        import re as _re
        m = _re.search(r'"\.arkszept-tool\{([^}]*)\}"', self.ts)
        self.assertIsNotNone(m, "brak reguly CSS .arkszept-tool")
        self.assertIn("position:relative", m.group(1),
                      "tool-btn bez position:relative - img-cd kotwiczy do popupu")

    def test_etykieta_binda_elastyczna(self):
        import re as _re
        m = _re.search(r'"\.arkszept-bind-label\{([^}]*)\}"', self.ts)
        self.assertIsNotNone(m, "brak reguly CSS arkszept-bind-label")
        self.assertIn("flex:", m.group(1), "etykieta binda nie wypełnia dostępnej szerokości")


class TestU8dEscapeLayers(unittest.TestCase):
    """U8d: Escape - klient (useDockablePopup) zamyka niepiety popup na
    keydown na window, ignorujac defaultPrevented. Nasz handler musi
    stopowac propagacje przy obsludze warstw wewnetrznych (emoji, picker,
    menu, nosnik), inaczej Escape zamyka cale okno razem z warstwa."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def _escape_branch(self, marker: str) -> str:
        import re as _re
        i = self.ts.find(marker)
        self.assertGreater(i, -1, f"brak galezi Escape dla: {marker}")
        # segment do konca nastepnej klamry zamykajacej galaz (max ~600 znakow)
        seg = self.ts[i:i + 600]
        j = seg.find("\n    if ", 10)
        if j > 0:
            seg = seg[:j]
        return seg

    def test_emoji_escape_stopuje_propagacje(self):
        seg = self._escape_branch("if (emojiOpen)")
        self.assertIn("emojiOpen = false", seg)
        self.assertIn("stopPropagation", seg, "Escape z otwartym panelem emoji nie stopuje propagacji - okno zamknie sie razem z panelem")

    def test_picker_escape(self):
        # picker Do: (multicast) tez jest warstwa zamykana Esc - w handlerze klawiatury
        i = self.ts.find("function onRootKeydown")
        self.assertGreater(i, -1)
        j = self.ts.find("\nfunction ", i + 10)
        body = self.ts[i:j if j > 0 else i + 3000]
        k = body.find("pickerOpen")
        self.assertGreater(k, -1, "handler klawiatury nie zna pickera")
        self.assertIn("pickerOpen = false", body[k:k + 300], "Escape nie zamyka pickera")
        self.assertIn("stopPropagation", body[k:k + 300], "Escape na pickerze nie stopuje propagacji")

    def test_menu_i_nosnik_escape(self):
        # menu kontaktu i dropdown nosnika zamykane Esc, propagacja stop
        seg = self._escape_branch("if (menuOpen)")
        self.assertIn("closeMenu()", seg)
        self.assertIn("stopPropagation", seg)
        seg2 = self._escape_branch("if (bearerMenuOpen)")
        self.assertIn("bearerMenuOpen = false", seg2)
        self.assertIn("stopPropagation", seg2)


class TestW3bStatic(unittest.TestCase):
    """Straznik W3b (2026-09-24, decyzje ownera z testow na kliencie):
    1) bez aktywnego kontaktu przycisk menu trojkropkowego zamienia sie
       w bezposrednia Pomoc (menu bez kontaktu bylo martwe);
    2) przycisk ⚙ zamyka otwarte ustawienia (toggle);
    3) formularz dodaj/edytuj kontakt to pelny widok w strefie historii,
       nie pasek inline nad banerem."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_menu_btn_pomoc_bez_kontaktu(self):
        self.assertIn('"help":', self.ts, "brak ikony help w uikicie")
        m = re.search(r"function renderMenuBtn\(\): void \{[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "brak renderMenuBtn")
        body = m.group(0)
        self.assertIn('swIcon("help")', body, "bez kontaktu ikona pomocy")
        self.assertIn('swIcon("dots")', body, "z kontaktem ikona menu")
        self.assertIn('"Pomoc"', body, "etykieta Pomoc")
        m2 = re.search(r"function onMenuBtn\(\): void \{[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m2, "brak onMenuBtn")
        self.assertIn("helpOpen = true", m2.group(0),
                      "klik bez kontaktu ma otwierac Pomoc od razu")
        m3 = re.search(r"function renderMenu\(\): void \{[\s\S]*?\n\}\n", self.ts)
        self.assertIn("renderMenuBtn();", m3.group(0),
                      "renderMenuBtn podpiety pod przerysowania menu")

    def test_settings_btn_toggle(self):
        m = re.search(
            r'arkszept-settings-btn[\s\S]{0,500}?addEventListener\("click", \(\) => \{([\s\S]*?)\}\);',
            self.ts)
        self.assertIsNotNone(m, "brak handlera przycisku ustawien")
        self.assertIn("closeSettingsView()", m.group(1),
                      "⚙ ma zamykac otwarte ustawienia (toggle)")
        self.assertIn("openSettingsView()", m.group(1))

    def test_formularz_kontaktu_pelny_widok(self):
        m = re.search(r"function renderHistory\(\): void \{", self.ts)
        self.assertIsNotNone(m)
        seg = self.ts[m.start():m.start() + 1500]
        self.assertIn('inlineMode === "add"', seg,
                      "renderHistory ma renderowac formularz dodawania")
        self.assertIn('inlineMode === "edit"', seg,
                      "renderHistory ma renderowac formularz edycji")
        self.assertIn("function buildAddInline(host: HTMLElement): void", self.ts)
        self.assertIn("function buildEditInline(host: HTMLElement): void", self.ts)
        m2 = re.search(
            r"function buildAddInline\(host: HTMLElement\): void \{[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m2)
        self.assertNotIn("contactInlineHost", m2.group(0),
                         "formularz dodawania ma nie trafiac do paska inline")
        m3 = re.search(
            r"function buildEditInline\(host: HTMLElement\): void \{[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m3)
        self.assertNotIn("contactInlineHost", m3.group(0))


class TestW3cdStatic(unittest.TestCase):
    """Straznik W3c/W3d (2026-09-24, decyzje ownera z testow na kliencie):
    czytelne tooltippy ikon kompozera; TTL miedzy textarea a Wyślij;
    "Odbiorcy: <nazwa> ▾" zamiast "Do:"; mini-ikona autoplay 14 px
    z tooltipem; notka THIRD-PARTY znika z Ustawien."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_tooltippy_ikon(self):
        for s in ["Wiadomość głosowa — nagrywanie",
                  "Wiadomość głosowa z pliku",
                  "Wyślij obraz"]:
            self.assertIn(s, self.ts, f"brak nowego tooltipu: {s}")
        for gone in ['"Głosówki (VoS)"', '"Obrazy (IoS)"',
                     '"Załącz głosówkę z pliku"', '"Załącz obraz"',
                     '"Nagraj głosówkę (VoS)"']:
            self.assertNotIn(gone, self.ts, f"stary tooltip do usuniecia: {gone}")

    def test_ttl_miedzy_textarea_a_wyslij(self):
        m = re.search(
            r"function buildComposerTools\(\)[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, "brak buildComposerTools")
        self.assertNotIn("host.appendChild(ttlBtn)", m.group(0),
                         "TTL ma nie byc w toolbarze ikon")
        m2 = re.search(
            r"composerRow\.appendChild\(toolRefs\.host\);[\s\S]*?"
            r"composerRow\.appendChild\(sendBtn\);", self.ts)
        self.assertIsNotNone(m2, "brak montazu wiersza kompozera")
        seg = m2.group(0)
        i_ta = seg.index("composerRow.appendChild(textarea)")
        i_ttl = seg.index("composerRow.appendChild(toolRefs.ttlBtn)")
        i_send = seg.index("composerRow.appendChild(sendBtn)")
        self.assertTrue(i_ta < i_ttl < i_send,
                        "kolejnosc: textarea | TTL | Wyślij")

    def test_odbiorcy_zamiast_do(self):
        self.assertIn('"Odbiorcy: " + mcLabel() + " ▾"', self.ts)
        self.assertNotIn('"Do: " + mcLabel()', self.ts,
                         "stara etykieta Do: do usuniecia")
        self.assertIn('makeButton("arkszept-do-btn", "Odbiorcy: —"', self.ts)

    def test_autoplay_miniikona(self):
        self.assertIn(".arkszept-mini .arkszept-ic{width:calc(14px * var(--window-font-scale, 1));"
                      "height:calc(14px * var(--window-font-scale, 1));}",
                      self.ts, "mini-ikony 14 px")
        self.assertIn("Automatyczne odtwarzanie wiadomości głosowych od ", self.ts)
        self.assertNotIn("Wycisz autoplay głosówek od ", self.ts)
        self.assertNotIn("Włącz autoplay głosówek od ", self.ts)


class TestW7MenuLabelStatic(unittest.TestCase):
    """Straznik W7: klawisz menu klienta otwierajacy/zamykajacy okienko
    pluginu nazywa sie ArkSzept (dawniej "Szyfrowane szepty" - nazwa ze
    starego working title Secret Whisper)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_menu_label(self):
        self.assertIn('addPopupMenuEntry("ArkSzept"', self.ts,
                      "klawisz menu ma sie nazywac ArkSzept")
        self.assertNotIn('addPopupMenuEntry("Szyfrowane szepty"', self.ts,
                         "stara nazwa menu do usuniecia")


class TestA5McStateResetOnDestroy(unittest.TestCase):
    """Straznik A5: destroy() zeruje stan wyboru odbiorcow multicastu
    (mcMode/mcPicked) - bez tego restart pluginu wisi z zaznaczeniami
    po kontaktach, ktorych juz nie ma w pamieci."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    @staticmethod
    def _fn_body(src: str, name: str) -> str:
        m = re.search(r"function " + re.escape(name) + r"\([^)]*\)[^{]*\{", src)
        if not m:
            return ""
        depth = 0
        for i in range(m.end() - 1, len(src)):
            if src[i] == "{":
                depth += 1
            elif src[i] == "}":
                depth -= 1
                if depth == 0:
                    return src[m.start():i + 1]
        return ""

    def test_destroy_resets_mc_state(self):
        body = self._fn_body(self.ts, "destroy")
        self.assertNotEqual(body, "", "nie znaleziono destroy()")
        self.assertIn('mcMode = "current"', body,
                      "destroy() musi resetowac mcMode")
        self.assertIn("mcPicked = new Set", body,
                      "destroy() musi resetowac mcPicked")


class TestAuditTeksty(unittest.TestCase):
    """Fala audytu tekstow 100%: jezyk, spojnosc, zargon, fakty.

    Pinuje brzmienia po audycie (euforia wykrecona jako nieistniejaca
    mechanika; zargon w user-facing statusach zunifikowany).
    """

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")
        cls.readme = (ROOT / "README.md").read_text(encoding="utf-8")

    def test_readme_bez_euforii(self):
        self.assertNotIn("euforii", self.readme.lower(),
                         "README nie moze opisywac nieistniejacej mechaniki")

    def test_komentarze_bez_euforii(self):
        self.assertNotIn("euforii", self.ts.lower(),
                         "komentarze index.ts: euforia to halucynacja")
        self.assertNotIn("euforii", self.wire.lower(),
                         "komentarze wire.js: euforia to halucynacja")

    def test_telepatia_overcap_jedno_brzmienie(self):
        # wariant ze specu (UI-v3 pkt 7.1) jest jedynym obowiazujacym
        self.assertNotIn("skróć tekst albo", self.ts,
                         "dwa brzmienia komunikatu over-cap telepatii")

    def test_wtyczka_czy_plugin(self):
        self.assertNotIn("starszej wersji wtyczki", self.ts,
                         "UI uzywa 'pluginu' jak manifest i reszta tekstow")
        self.assertIn("starszej wersji pluginu ArkSzept — zaktualizujcie go oboje",
                      self.ts, "spojny komunikat o wersji rozmowcy")

    def test_powod_vos_bez_zargonu(self):
        self.assertNotIn("przekroczono budżet tieru", self.ts,
                         "'budzet tieru' to zargon wewnetrzny, nie UI")
        self.assertIn("nagranie nie mieści się w limicie linii", self.ts,
                      "powod niepowodzenia VoS po ludzku")

    def test_tooltip_odslechu_bez_zargonu(self):
        self.assertNotIn("zdekodowanego bitstreamu", self.ts,
                         "'bitstream' to zargon wewnetrzny, nie tooltip")
        self.assertIn("Odsłuch zdekodowanej wiadomości — dokładnie to usłyszy odbiorca",
                      self.ts, "tooltip odslechu VoS po ludzku")


class TestB1LocationPicker(unittest.TestCase):
    """Fala B1: 'Wszyscy na lokacji' ma zaznaczac sparowane kontakty sposrod
    WSZYSTKICH obiektow lokacji. W Dargothie __category 'player' = my sami,
    'team' = druzyna, a inni gracze (bez druzyny) siedza w 'rest-noncombat' —
    stary filtr player||team zaznaczal 0 bez druzyny i druzyne z druzyna."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def _loc_body(self):
        m = re.search(
            r'locBtn\.addEventListener\("click", \(\) => \{([\s\S]*?)\n    \}\);',
            self.ts)
        self.assertIsNotNone(m, "brak handlera locBtn")
        return m.group(1)

    def test_bez_filtra_kategorii_allowlist(self):
        body = self._loc_body()
        self.assertNotIn('__category === "player"', body,
                         "filtr 'player' lapiacy wylacznie nas samych")
        self.assertNotIn('__category === "team"', body,
                         "filtr 'team' = przycisk dziala jak 'Cala druzyna'")

    def test_self_wylaczony(self):
        body = self._loc_body()
        self.assertIn('__category !== "player"', body,
                      "kategoria 'player' w Dargothie to my sami — exclusion")

    def test_matchowanie_nazw_zostaje(self):
        body = self._loc_body()
        self.assertIn("mcAutoSelect(names", body,
                      "wybor nadal przez matchowanie nazw sparowanych kontaktow")


class TestB2NewBelowOutsideScroll(unittest.TestCase):
    """Fala B2: chip 'nowe ponizej' musi wic do viewportu, nie do tresci.
    Jako dziecko scrollowalnego .arkszept-history (position:absolute;bottom)
    chip widac tylko przy scrollTop=0 — po przesunieciu znika wraz z trescia
    (replikacja w Chromium na CSS z repo). Fix: wrapper .arkszept-history-wrap
    (position:relative, niescrollowany) — chip rodzenstwem scrolla."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_chip_nie_dzieckiem_scrolla(self):
        self.assertNotIn("ui.history.appendChild(ui.newBelow)", self.ts,
                         "chip jako dziecko scrollowalnej historii znika po scrollu")

    def test_wrapper_istnieje(self):
        self.assertIn('historyWrap.className = "arkszept-history-wrap"', self.ts,
                      "wrapper tworzony w createUi")
        self.assertIn(".arkszept-history-wrap{position:relative", self.ts,
                      "CSS wrappera: relative = kotwica chipa bez scrollu")

    def test_scroll_zostaje_na_history(self):
        m = re.search(r"\.arkszept-history\{[^}]*\}", self.ts)
        self.assertIsNotNone(m)
        self.assertIn("overflow-y:auto", m.group(0), "scroll nadal na .arkszept-history")

    def test_convpane_dostaje_wrapper(self):
        self.assertIn("convPane.appendChild(historyWrap)", self.ts)
        self.assertNotIn("convPane.appendChild(history)", self.ts,
                         "surowa historia nie moze isc do convPane obok wrappera")


class TestB3EscapeLayers(unittest.TestCase):
    """Fala B3: Esc zamyka warstwy modalne zamiast calego okna (wzorzec
    U8d: preventDefault + stopPropagation, bo Dargoth zamyka niepiety popup
    na window-Escape i ignoruje defaultPrevented). Stos od najglebszej:
    podglad obrazu, podglad glosowki, SAS, TTL, Ustawienia, Pomoc, inline
    kontaktu — dopiero potem emoji/picker/bearer/menu i nagrywanie VoS."""

    LAYERS = ["iosPreview", "vosPreview", "sasViewOpen", "ttlMenuOpen",
              "settingsOpen", "helpOpen", "inlineMode"]

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def _escape_block(self):
        m = re.search(
            r'if \(ev\.code === "Escape" && !bindCapturing\) \{([\s\S]*?)'
            r'if \([^\n]*vosRecording[^\n]*\) void finishVosRecording\(\);', self.ts)
        self.assertIsNotNone(m, "blok Escape w onRootKeydown")
        return m.group(1)

    def test_warstwy_w_stosie(self):
        body = self._escape_block()
        pos = -1
        for layer in self.LAYERS:
            i = body.find(layer)
            self.assertGreaterEqual(i, 0, f"brak warstwy {layer} w stosie Esc")
            self.assertGreater(i, pos, f"warstwa {layer} poza kolejnoscia")
            pos = i
        # istniejace warstwy zamykaja stos za inline
        self.assertGreater(body.find("emojiOpen"), pos, "stary stos za inline")
        self.assertIn("stopPropagation", body, "kazda warstwa stopuje propagacje")


class TestB4Toggles(unittest.TestCase):
    """Fala B4: ikony naglowka jako przelaczniki. Ustawienia (⚙) toggleja
    juz od W3b — test pina zachowanie; chip TTL i tarcza SAS otwieraly
    widok bezwarunkowo (drugi klik nic nie robil / guard blokowal)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def _handler(self, name):
        m = re.search(
            name + r'\.addEventListener\("click", \(\) => \{([\s\S]*?)\n    \}\);',
            self.ts)
        self.assertIsNotNone(m, f"brak handlera {name}")
        return m.group(1)

    def test_ttl_chip_przelacza(self):
        body = self._handler("ttlChip")
        self.assertIn("ttlMenuOpen", body,
                      "drugi klik na chipie TTL ma zamykac widok")

    def test_tarcza_sas_przelacza(self):
        m = re.search(r"function onShieldClick[\s\S]*?\n\}", self.ts)
        self.assertIsNotNone(m)
        body = m.group(0)
        self.assertIn("if (sasViewOpen)", body,
                      "drugi klik na tarczy ma zamykac kody SAS")

    def test_ustawienia_toggleja_dalej(self):
        body = self._handler("settingsBtn")
        self.assertIn("if (settingsOpen)", body)
        self.assertIn("closeSettingsView()", body)


class TestB5PairPrints(unittest.TestCase):
    """Fala B5: parowanie ma byc widoczne w oknie gry (printGame,
    pomaranczowy output.print — trafia do logow, zero tresci szyfrogramu).
    Bez printu oferta/akceptacja istnieje tylko w popupie — zamkniety
    popup = zero wiedzy o zdarzeniu (live-test 2026-10-07)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def _fn(self, name):
        m = re.search(r"function " + name + r"[\s\S]*?\n\}", self.ts)
        self.assertIsNotNone(m, f"brak funkcji {name}")
        return m.group(0)

    def test_oferta_wyslana_drukuje(self):
        # Wynik jest lokalny: printGame nastepuje po swiadomym transporcie.
        # Wlasciwosc B5 (print do logow gry) pozostaje bez zmian.
        body = self._fn("doPairClick")
        self.assertIn('printGame("Wysłano zaproszenie do tajemniczej rozmowy dla " + c.name)',
                      body)

    def test_oferta_odebrana_drukuje(self):
        body = self._fn("handleControlFrame2")
        self.assertIn('printGame(c.name + " zaprasza Cię do tajemniczej rozmowy")',
                      body)

    def test_akceptacja_odebrana_drukuje(self):
        body = self._fn("handleControlFrame2")
        self.assertIn('printGame(c.name + " przyjmuje zaproszenie do tajemniczej rozmowy")',
                      body)


class TestB6Reject(unittest.TestCase):
    """Fala B6: ramka PAIR_REJECT (0x05) — odrzucenie oferty parowania w
    protokole (decyzja ownera 2026-10-07: kompatybilnosc wsteczna poza
    scope — stary klient ignoruje reject cicho przez parseFrame2 -> null)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def test_wire_const_builder_parse(self):
        self.assertIn("FRAME_PAIR_REJECT = 0x05", self.wire)
        self.assertIn("function buildPairRejectFrame", self.wire)
        self.assertIn("type === FRAME_PAIR_REJECT", self.wire)
        self.assertIn('{ type: "reject" }', self.wire)

    def test_maszyna_metody(self):
        self.assertIn("rxReject()", self.wire, "maszyna: odrzucenie NASZEJ oferty")
        self.assertIn("clearIncomingOffer()", self.wire, "maszyna: kasowanie oferty przychodzacej")
        # fala 4.0.9/2: rollback wlasnej oferty po bledzie gry (symetria rxReject)
        self.assertIn("clickPairFailed()", self.wire, "maszyna: rollback oferty po bledzie wysylki")

    def test_ui_przycisk_odrzuc(self):
        self.assertIn('"Odrzuć"', self.ts, "baner oferty ma przycisk Odrzuc")
        self.assertIn("function doRejectClick", self.ts)
        # Print po lokalnym wyslaniu odrzucenia, bez potwierdzenia odbiorcy.
        self.assertIn('printGame("Odrzucasz zaproszenie do tajemniczej rozmowy od " + c.name)',
                      self.ts, "print po stronie odrzucajacego")
        self.assertIn('printGame(c.name + " odrzuca zaproszenie do tajemniczej rozmowy")',
                      self.ts, "print po stronie odrzuconego nadawcy")


class TestC1LayerExclusion(unittest.TestCase):
    """Fala K2 (audyt 2026-10-07, F4): podglady VoS/IoS i formularz
    inline musza byc parami wzajemnie rozlaczne — otwarcie jednej
    warstwy abortuje druga (wzorzec openSettingsView/openTtlView).
    Bez tego stos ESC zamykal niewidoczna warstwe (martwe uderzenie
    klawisza) przy osiagalnych kombinacjach (nagrywanie glosowki przy
    otwartym podgladzie obrazu, Dodaj kontakt z listy w dwoch panelach
    przy otwartym podgladzie)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def _setter_window(self, var):
        """Okno 20 linii od kazdego przypisania '<var> = {{'."""
        out = []
        for m in re.finditer(re.escape(var) + r" = \{", self.ts):
            out.append(self.ts[m.start():m.start() + 1200])
        return out

    def test_vos_kasuje_ios(self):
        wins = self._setter_window("vosPreview")
        self.assertEqual(len(wins), 2, "dwa settery vosPreview (nagranie, plik)")
        for i, w in enumerate(wins):
            self.assertIn("iosAbort()", w,
                          f"setter vosPreview #{i} nie kasuje podgladu IoS")

    def test_ios_kasuje_vos(self):
        # Prowizorka jest nadal transakcją nowego picku: nie wolno nią
        # kasować ostatniego VoS przed rozstrzygnięciem finalu. Dopiero
        # final po drabince i final re-enkodu szarości atomowo zastępują VoS.
        provisional = self.ts.index("publishProvisional(gen")
        provisional_window = self.ts[provisional:provisional + 1200]
        self.assertNotIn("vosAbort()", provisional_window,
                         "prowizorka nie moze kasowac podgladu/nagrywania VoS")
        wins = []
        for marker in ("publishFinal(gen", "publishGray(gen"):
            for m in re.finditer(re.escape(marker), self.ts):
                wins.append(self.ts[m.start():m.start() + 1200])
        self.assertEqual(len(wins), 2, "dwa finalne podglady (pick i re-enkod)")
        for i, w in enumerate(wins):
            self.assertIn("vosAbort()", w,
                          f"final #{i} nie kasuje podgladu/nagrywania VoS")

    def test_enter_inline_kasuje_podglady(self):
        m = re.search("function enterInline[\\s\\S]*?\\n}", self.ts)
        self.assertIsNotNone(m, "brak enterInline")
        body = m.group(0)
        self.assertIn("vosAbort()", body, "formularz inline kasuje VoS")
        self.assertIn("iosAbort()", body, "formularz inline kasuje IoS")



class TestC1EscStackOrder(unittest.TestCase):
    """Fala K6 (defekt znaleziony przez e2e webkit-b, vos6.spec.ts test 01):
    picker odbiorcow otwiera SIE NA podgladem VoS/IoS, wiec w stosie ESC
    musi byc NAD podgladami. B3 ustawil podglady nad pickerem — Escape
    z otwartym pickerem zabijal podglad (abort nagrania) zamiast pickera,
    a .arkszept-vos-send znikal z DOM (timeout kliku w e2e)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        i = cls.ts.index('if (ev.code === "Escape" && !bindCapturing)')
        m = re.search(r'if \([^\n]*vosRecording[^\n]*\) void finishVosRecording\(\);', cls.ts[i:])
        assert m is not None, "brak koncowego finish w stosie Escape"
        j = i + m.start()
        cls.block = cls.ts[i:j]

    def test_picker_above_ios_preview(self):
        self.assertLess(self.block.index("if (pickerOpen)"),
                        self.block.index("if (iosPreview)"),
                        "picker musi zamykać się Esc PRZED podglądem IoS")

    def test_picker_above_vos_preview(self):
        self.assertLess(self.block.index("if (pickerOpen)"),
                        self.block.index("if (vosPreview)"),
                        "picker musi zamykać się Esc PRZED podglądem VoS")


class TestC1ScrollRestore(unittest.TestCase):
    """Fala K3 (audyt 2026-10-07, F7): kazde zamkniecie modalnej warstwy
    w strefie historii przywraca scroll (1c) — kanoniczne przyciski Wroc
    i closeSettingsView to robia, sciezki ESC (B3) i toggle (B4, menu
    bez kontaktu) pomijaly. Bez restore scroll skacze po zamknieciu."""

    ESC_LAYERS = ["iosPreview", "vosPreview", "sasViewOpen", "ttlMenuOpen",
                  "settingsOpen", "helpOpen"]

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def _escape_block(self):
        m = re.search(
            r'if \(ev\.code === "Escape" && !bindCapturing\) \{([\s\S]*?)'
            r'if \([^\n]*vosRecording[^\n]*\) void finishVosRecording\(\);',
            self.ts)
        self.assertIsNotNone(m, "blok Escape w onRootKeydown")
        return m.group(1)

    def test_esc_warstwy_przywracaja_scroll(self):
        body = self._escape_block()
        for layer in self.ESC_LAYERS:
            i = body.find("if (" + layer + ") {")
            self.assertGreaterEqual(i, 0, f"brak warstwy {layer} w stosie Esc")
            window = body[i:i + 500]
            self.assertIn("applyScrollForActive()", window,
                          f"Esc zamyka {layer} bez przywrocenia scrolla")

    def _handler(self, name):
        m = re.search(
            name + r'\.addEventListener\("click", \(\) => \{([\s\S]*?)\n    \}\);',
            self.ts)
        self.assertIsNotNone(m, f"brak handlera {name}")
        return m.group(1)

    def test_toggle_ttl_chip_przywraca_scroll(self):
        body = self._handler("ttlChip")
        close = body[body.find("if (ttlMenuOpen)"):]
        self.assertIn("applyScrollForActive()", close,
                      "toggle chipa TTL zamyka bez przywrocenia scrolla")

    def test_toggle_tarcza_przywraca_scroll(self):
        m = re.search(r"function onShieldClick[\s\S]*?\n\}", self.ts)
        self.assertIsNotNone(m)
        body = m.group(0)
        close = body[body.find("if (sasViewOpen)"):]
        self.assertIn("applyScrollForActive()", close,
                      "toggle tarczy zamyka kody SAS bez przywrocenia scrolla")

    def test_toggle_pomoc_bez_kontaktu_przywraca_scroll(self):
        m = re.search(r"function onMenuBtn[\s\S]*?\n\}", self.ts)
        self.assertIsNotNone(m)
        body = m.group(0)
        close = body[body.find("if (helpOpen)"):]
        self.assertIn("applyScrollForActive()", close,
                      "toggle Pomocy (bez kontaktu) zamyka bez przywrocenia scrolla")


class TestW32PreviewTtl(unittest.TestCase):
    """W32 (2026-10-18): luka prywatnosci - podglad ostatniej wiadomosci
    na liscie kontaktow pokazywal plaintext wpisu z TTL: przychodzaca
    wiadomosc znikajaca byla czytelna przed kliknieciem dymka (tekst,
    a takze podpis obrazu TTL, ktory siedzi w text przez imageLabelText),
    a wlasna kopia TTL nadawcy ladowala w podgladzie do wygasniecia.
    Wpis z ttlSec musi dac neutralny placeholder niezaleznie od kierunku
    i stanu revealed - spojnie z placeholderem dymka (F9)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        i = cls.ts.index("function contactPreview")
        cls.body = cls.ts[i:i + 700]

    def test_ttl_branch_before_text(self):
        i_ttl = self.body.find("last.ttlSec")
        i_txt = self.body.find("last.text.split")
        self.assertNotEqual(i_ttl, -1,
                            "W32: contactPreview nie sprawdza ttlSec - "
                            "podglad zdradza tresc wiadomosci znikajacej")
        self.assertNotEqual(i_txt, -1,
                            "W32: contactPreview bez zwrotu tresci")
        self.assertLess(i_ttl, i_txt,
                        "W32: galaz TTL musi byc PRZED zwrotem plaintextu")

    def test_placeholder_wording(self):
        # 1:1 z placeholderem dymka (F9), bez CTA - sama etykieta
        self.assertIn('"znikająca wiadomość"', self.body,
                      "W32: placeholder podgladu TTL")


class TestW32EmojiOverlay(unittest.TestCase):
    """W32 (2026-10-18): panel emoji w dg byl INLINE w pickerHost
    (w przeplywie flex convPane) - rozpychal kompozer i historie
    w malym oknie. Fix: warstwa overlay jak menu-host - dedykowany
    host absolutny w root, panel position:absolute kotwiczony nad
    przyciskiem emoji; zawartosc pickera bez zmian."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def _func(self, name):
        m = re.search(r"function " + name + r"\([\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m, f"brak funkcji {name}")
        return m.group(0)

    def test_overlay_host_css(self):
        self.assertIn('".arkszept-emoji-host{', self.ts,
                      "W32: brak CSS hosta overlay emoji")
        i = self.ts.index('".arkszept-emoji-host{')
        css = self.ts[i:i + 200]
        self.assertIn("position:absolute", css, "W32: host emoji absolutny")
        self.assertIn("pointer-events:none", css,
                      "W32: host przepuszcza kliki poza panelem")
        self.assertIn("z-index:40", css,
                      "W32: host nad menu (z30), pod overlayem obrazu (z60)")

    def test_panel_absolute_css(self):
        i = self.ts.index('".arkszept-emoji-panel{')
        css = self.ts[i:i + 400]
        self.assertIn("position:absolute", css,
                      "W32: panel emoji poza przeplywem layoutu")

    def test_panel_w_emoji_host_nie_picker_host(self):
        body = self._func("renderEmojiPanel")
        self.assertIn("emojiHost", body,
                      "W32: panel renderuje sie do overlay hosta")
        self.assertNotIn("pickerHost", body,
                         "W32: panel NIE dokleja sie do pickerHost (inline)")

    def test_kotwica_nad_przyciskiem(self):
        body = self._func("positionEmojiPanel")
        self.assertIn("toolEmoji.getBoundingClientRect()", body,
                      "W32: kotwica liczona od recta przycisku emoji")
        self.assertIn("panel.style.bottom", body,
                      "W32: panel wyrasta NAD przyciskiem")
        # 4.0.15b: kotwica pozioma do LEWEJ krawedzi przycisku z clampem
        # do hosta (kotwica do prawej wypychala panel poza waski popup)
        self.assertIn("panel.style.left", body,
                      "W32/4.0.15: kotwica pozioma left, nie right")
        self.assertIn("maxLeft", body,
                      "W32/4.0.15: clamp poziomy do szerokosci hosta")
        # 4.0.15c: clamp wysokosci pod suffit roota (szukajka nie moze
        # wchodzic pod gorna krawedz przy overflow-y:auto)
        self.assertIn("panel.style.maxHeight", body,
                      "W32/4.0.15: clamp wysokosci panelu pod suffit")
        self.assertNotIn("panel.style.right", body,
                         "W32/4.0.15: stara kotwica right usunieta")

    def test_host_w_root_i_ui(self):
        self.assertIn('emojiHost.className = "arkszept-emoji-host"', self.ts,
                      "W32: host tworzony w buildUi")
        self.assertIn("root.appendChild(emojiHost)", self.ts,
                      "W32: host doklejany do root (pusty chowa sie regula "
                      ".arkszept-root>div:empty)")
        self.assertIn("emojiHost: emojiHost", self.ts,
                      "W32: host w obiekcie ui")

    def test_wzajemna_rozlacznosc_warstw(self):
        # overlay naklada sie wizualnie z menu/dropdownem nosnika -
        # otwarcie tych warstw musi zamykac emoji (jak picker Do:)
        tm = self._func("toggleMenu")
        self.assertIn("emojiOpen = false", tm,
                      "W32: menu trojkropkowe zamyka overlay emoji")
        tb = self._func("toggleBearerMenu")
        self.assertIn("emojiOpen = false", tb,
                      "W32: dropdown nosnika zamyka overlay emoji")

    def test_kotwica_liczona_po_doklejeniu_panelu(self):
        # 4.0.15 (regresja zlapana e2e lista/kompozer W32 na zywym kliencie):
        # pusty emojiHost chowa regula .arkszept-root>div:empty{display:none},
        # wiec jego rect przed doklejeniem panelu to same zera - kotwica
        # liczona PRZED appendChild dostawala hostRect 0x0 i clampowala
        # right/bottom do 0 (panel w rogu zamiast nad przyciskiem).
        # Kolejnosc w renderEmojiPanel musi byc: appendChild -> recty.
        render = self._func("renderEmojiPanel")
        position = self._func("positionEmojiPanel")
        i_append = render.find("ui.emojiHost.appendChild(panel)")
        i_position = render.find("positionEmojiPanel()")
        i_rect = position.find("ui.emojiHost.getBoundingClientRect()")
        self.assertGreaterEqual(i_append, 0, "W32: brak doklejenia panelu")
        self.assertGreaterEqual(i_position, 0, "W32: brak wspolnego pozycjonowania")
        self.assertGreaterEqual(i_rect, 0, "W32: brak pomiaru hosta")
        self.assertLess(
            i_append, i_position,
            "W32/4.0.15: pozycjonowanie MUSI byc wywolane PO appendChild - "
            "pusty host ma display:none (root>div:empty) i rect 0x0",
        )


class TestV4018StartSizeAndFooter(unittest.TestCase):
    """Fala v4.0.18 (2026-10-29, zielone swiatlo):
    - startowy rozmiar okna popupu 1000x650 z kapami 85vw/85vh - po wejsciu
      w ustawienia wszystko widac bez scrolla (dotychczas domyslne 640x288
      klienta ucinalo sekcje bindu); rozmiar ustawiony przez usera wygrywa
      z initial (gwarancja klienta), wiec zmiana dotyczy tylko pierwszego
      otwarcia,
    - footer button w globalnym pasku klawiszy klienta (natywne API, ten
      sam mechanizm co ArkMail): label ArkSzept, komenda /arkszept,
      tone "danger" (czerwony styl klienta) i ZERO extras - bez state
      (brak is-on/kropki), bez update/badge, bez order i bez wlasnego CSS;
      dashed border dokleja sam klient przez .footer-button--plugin."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_popup_start_size(self):
        m = re.search(r"registerPersistentPopup\(\{[\s\S]*?\}\)\)", self.ts)
        self.assertIsNotNone(m, "rejestracja persistent popupu")
        body = m.group(0)
        self.assertIn("initialWidth", body, "startowa szerokosc okna popupu")
        self.assertIn("initialHeight", body, "startowa wysokosc okna popupu")
        self.assertIn('initialWidth: "min(1000px, 85vw)"', body)
        self.assertIn('initialHeight: "min(650px, 85vh)"', body)

    def test_footer_button_registered(self):
        self.assertIn("registerFooterButton(", self.ts,
                      "footer button ma byc zarejestrowany (jak w ArkMailu)")

    def test_footer_button_shape(self):
        # klawisz ma byc DOKLADNIE taki, jak oferuje klient - bez extras
        m = re.search(r"registerFooterButton\([^)]*\{[\s\S]*?\}\s*\)", self.ts)
        self.assertIsNotNone(m, "rejestracja footer buttona")
        body = m.group(0)
        self.assertIn('label: "ArkSzept"', body)
        self.assertIn('command: "/arkszept"', body)
        self.assertIn('tone: "danger"', body, "czerwony styl klienta (danger)")
        self.assertNotIn("state:", body, "bez state - brak is-on/kropki")
        self.assertNotIn("order:", body, "bez order - domyslna kolejnosc")
        self.assertNotIn("tooltip", body, "bez wlasnego tooltipa")

    def test_footer_button_destroyed(self):
        # teardown cyklu zycia: restart pluginu nie moze zostawiac buttona
        i = self.ts.index("export async function destroy")
        body = self.ts[i:i + 2500]
        self.assertIn("footerHandle.remove()", body,
                      "destroy() musi zdejmowac footer button")
