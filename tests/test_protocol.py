"""Straznik protokolu arkszept (unittest, stdlib).

Po fali "WIPE bez ACK": plugin nigdy nie wysyla niczego w reakcji na
odebrana wiadomosc. Z kodu musi zniknac cala maszyneria ACK.

Uruchomienie z repo root: python3 -m unittest discover -s tests -t . -v
"""
import re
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

NOTICE_IN = "szepcze do Ciebie tajemniczą wiadomość"
NOTICE_OUT = "Szepczesz do "
NOTICE_TAIL = "tajemniczą wiadomość"
WAVE4_BANNED_TS = ["hideLineElement", "requestHideLine", "onRender",
                   "RenderableLine", "zaszyfrowana wiadomosc"]


class TestSecretNotices(unittest.TestCase):
    """Fala 4: szyfrogram znika z ekranu i logow (return null w triggerze),
    w zamian notka 'tajemniczą wiadomość' - bez slowa 'zaszyfrowana',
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


class TestEncryptToggle(unittest.TestCase):
    """Fala 5: checkbox 'Szyfruj szepty' per kontakt. RAM-only, zawsze
    domyslnie ON; wylacza TYLKO wychodzace szyfrowanie (WIPE zawsze
    szyfrowany); jawne szepty od takiego kontaktu lustrzane do popupu."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def test_flag_default_on(self):
        m = re.search(r"function newContact[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m)
        self.assertIn("encryptOut: true", m.group(0))

    def test_flag_not_serialized(self):
        # RAM-only: restart klienta = checkbox z powrotem ON
        self.assertNotIn("encryptOut: c.", self.ts)

    def test_checkbox_ui(self):
        self.assertIn("Szyfruj szepty", self.ts)
        self.assertIn("encryptCheck", self.ts)

    def test_whisper_command_helper(self):
        self.assertIn("whisperCommand", self.wire)
        self.assertIn("whisperCommand", self.ts)

    def test_wipe_always_encrypted(self):
        m = re.search(r"async function runWipe[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m)
        self.assertNotIn("encryptOut", m.group(0))

    def test_plaintext_mirror(self):
        self.assertIn("findContactCi(sender)", self.ts)


class TestV2EngineCut(unittest.TestCase):
    """F2e2: index.ts przepiety na silnik WIRE-v2 (ContactMachine2 + Session2
    + entropia pkt. 9), a cala maszyneria v1 (PBKDF2/haslo/PBKDF2-klucz)
    wycieta zarowno z index.ts, jak i z wire.js."""

    V2_REQUIRED_TS = [
        "ContactMachine2", "clickPair", "clickAccept", "clickUnpair",
        "clickResetNotify", "makeKeygen2", "EntropyPool2", "armorPayload",
        "matchHeader2", "msgIdFromCounter", "parseFrame2", "sasFromFp8",
        "buildWipeHistoryInner", "MARKER2", "Sparuj", "Akceptuj",
        # F3d: akcje zyja w menu/banerze pod etykietami UI-v2 (stare etykiety
        # "Powiadom o resecie"/"Zweryfikowano" pilnuje TestV2UiMenu jako BANNED)
        "Napraw szyfrowanie", "Zweryfikuj", "desync",
        "REASSEMBLY_MAX_BUFFERS_PER_CONTACT = 32",
        "maxBuffersPerBucket: REASSEMBLY_MAX_BUFFERS_PER_CONTACT",
        # kontrakt silnika: clickUnpair/clickResetNotify zwracaja {frame},
        # adapter MUSI destrukturyzowac (inaczej na drut leci zbrojony
        # obiekt JS zamiast ramki - zlapane dwuinstancyjnie w repo testy)
        "const { frame } = await c.machine.clickUnpair()",
        "const { frame } = c.machine.clickResetNotify()",
    ]
    V1_BANNED_TS = [
        "PBKDF2", "passphrase", "deriveKeyMaterial", "keyInput", "applyKey",
        "buildReqInner", "matchSecretHeader", "encryptInner", "decryptBlob",
        "aesKey", "fingerprint", "randAlpha", "allocMsgId", "makeReqId",
        '"123ABC"',
    ]
    V1_BANNED_WIRE = [
        '"123ABC"', "matchSecretHeader", "buildReqInner", "buildTextInner",
        "INNER_ACK", "INNER_WIPE", "INNER_TEXT",
    ]

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def test_index_wired_to_v2_engine(self):
        for good in self.V2_REQUIRED_TS:
            self.assertIn(good, self.ts, f"index.ts nie zawiera wymaganego v2: {good}")

    def test_index_v1_machinery_gone(self):
        for bad in self.V1_BANNED_TS:
            self.assertNotIn(bad, self.ts, f"index.ts nadal zawiera v1: {bad}")

    def test_wire_v1_exports_gone(self):
        for bad in self.V1_BANNED_WIRE:
            self.assertNotIn(bad, self.wire, f"wire.js nadal zawiera v1: {bad}")


# ---------------------------------------------------------------------------
# F3a: fundament wizualny wg docs/UI-v2.md (tokeny arkszept-*, uikit ikon, kontrast)
# ---------------------------------------------------------------------------

ARKSZEPT_TOKENS_EXPECTED = {
    "bg": "#14161a",
    "surface": "#1d2026",
    "surface2": "#232730",
    "text": "#e6e8ec",
    "textDim": "#9aa0ab",
    "accent": "#d99a4e",
    "ok": "#6fbf73",
    "danger": "#d9534f",
    "border": "#2c313a",
}

# Pary obowiazkowe (UI-v2 par. 5: kontrast >= 4.5). Destrukcyjny danger
# wystepuje WYLACZNIE na tle bg (4.57) - na surface ma 4.12, wiec pary
# danger/surface swiadomie tu nie ma i dodanie jej jest bledem.
ARKSZEPT_CONTRAST_PAIRS = [
    ("text", "bg"), ("text", "surface"), ("text", "surface2"),
    ("textDim", "bg"), ("textDim", "surface"), ("textDim", "surface2"),
    ("bg", "accent"), ("accent", "bg"), ("accent", "surface2"),
    ("ok", "surface"), ("ok", "surface2"), ("danger", "bg"),
]

ARKSZEPT_ICON_NAMES = [
    "lock-open", "lock-closed", "lock-slashed", "shield-exclaim",
    "shield-check", "plus", "dots", "arrow-back", "check", "clock", "star",
    "telepathy", "mic", "image", "gear", "file", "speaker", "speaker-off", "smile",
]


def _rel_lum(hex_color):
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))

    def lin(c):
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)


def _contrast(fg, bg):
    l1, l2 = _rel_lum(fg), _rel_lum(bg)
    if l1 < l2:
        l1, l2 = l2, l1
    return (l1 + 0.05) / (l2 + 0.05)


class TestV2UiFoundation(unittest.TestCase):
    """Straznik F3a: tokeny, uikit ikon, kontrast, zero zasobow zewnetrznych."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def _tokens(self):
        m = re.search(r"ARKSZEPT_TOKENS\s*=\s*\{(.*?)\}", self.ts, re.S)
        self.assertIsNotNone(m, "brak bloku ARKSZEPT_TOKENS w index.ts")
        return dict(re.findall(r'(\w+):\s*"(#[0-9a-fA-F]{6})"', m.group(1)))

    def test_tokens_defined(self):
        tokens = self._tokens()
        for name, hexv in ARKSZEPT_TOKENS_EXPECTED.items():
            self.assertEqual(tokens.get(name), hexv,
                             f"token {name} != {hexv} (jest: {tokens.get(name)})")

    def test_css_uses_sw_vars_only(self):
        self.assertNotIn("var(--popup", self.ts,
                         "STYLE_CSS nadal uzywa tokenow klienta var(--popup-*)")
        for name in ARKSZEPT_TOKENS_EXPECTED:
            css_name = "--arkszept-" + name.replace("surface2", "surface-2").replace(
                "textDim", "text-dim")
            self.assertIn(css_name, self.ts, f"brak zmiennej CSS {css_name}")

    def test_contrast_pairs(self):
        tokens = self._tokens()
        for fg, bg in ARKSZEPT_CONTRAST_PAIRS:
            ratio = _contrast(tokens[fg], tokens[bg])
            self.assertGreaterEqual(
                ratio, 4.5,
                f"kontrast {fg}-na-{bg} = {ratio:.2f} < 4.5")

    def test_uikit_icons(self):
        self.assertIn("function swIcon(", self.ts, "brak konstruktora swIcon()")
        for name in ARKSZEPT_ICON_NAMES:
            self.assertIn(f'"{name}"', self.ts, f"brak ikony {name} w uikicie")
        self.assertIn('viewBox="0 0 24 24"', self.ts, "siatka ikon != 24")
        self.assertIn('stroke-width="1.5"', self.ts, "obrys ikon != 1.5")
        self.assertIn("currentColor", self.ts, "ikony nie dziedzicza koloru")

    def test_no_external_resources(self):
        # jedyny dozwolony URL: statyczny odnosnik do licencji w widoku
        # Ustawien (U2) - otwiera sie w przegladarce, nic nie jest
        # pobierane w runtime
        ts = self.ts.replace(
            "https://github.com/Isithunzi000/arkadia-dargoth-arkszept/blob/main/THIRD-PARTY-NOTICES.md",
            "",
        )
        self.assertNotIn("http", ts,
                         "index.ts odwoluje sie do zasobu zewnetrznego (http)")

    def test_channel_marker_present(self):
        self.assertIn("arkszept-msg-chan", self.ts,
                      "brak znacznika kanalu (ikona klodki) przy wiadomosci")
        self.assertIn("arkszept-msg-own", self.ts, "brak klasy dymka wlasnego")
        self.assertIn("arkszept-msg-in", self.ts, "brak klasy dymka przychodzacego")


# ---------------------------------------------------------------------------
# F3b: tarcza stanu w naglowku + widok SAS (UI-v2 par. 3-4, WIRE-v2 L10)
# ---------------------------------------------------------------------------

class TestV2UiShield(unittest.TestCase):
    """Straznik F3b: 4 stany tarczy, podwidok SAS, L10, kolory dymkow."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_shield_present(self):
        for s in ["function renderShield(", "arkszept-shield", 'swIcon("lock-open")',
                  'swIcon("shield-exclaim")', 'swIcon("shield-check")',
                  'swIcon("lock-slashed")']:
            self.assertIn(s, self.ts, f"brak elementu tarczy: {s}")

    def test_sas_view(self):
        for s in ["arkszept-sasview", 'swIcon("arrow-back")', "Porównaj z rozmówcą",
                  "sasViewOpen", "arkszept-sas-back"]:
            self.assertIn(s, self.ts, f"brak elementu widoku SAS: {s}")

    def test_l10_checkbox_drives_shield(self):
        # WIRE-v2 L10: checkbox MUSI zmieniac ikone naglowka - renderShield
        # wywolany co najmniej w renderPairZone i w handlerze change checkboxa
        self.assertGreaterEqual(
            self.ts.count("renderShield()"), 2,
            "renderShield() wywolany zbyt rzadko - L10 nie trzyma")

    def test_bubble_colors_per_doc(self):
        # UI-v2 par. 5: dymki WLASNE = surface, OBCE = surface-2
        self.assertIn(".arkszept-msg-own{background-color:var(--arkszept-surface);}",
                      self.ts, "dymek wlasny ma byc na surface (par. 5)")
        self.assertIn(".arkszept-msg-in{background-color:var(--arkszept-surface-2);}",
                      self.ts, "dymek obcy ma byc na surface-2 (par. 5)")


# ---------------------------------------------------------------------------
# F3c: baner warunkowy (UI-v2 par. 1 strefa 2) + flaga desync (RAM-only)
# ---------------------------------------------------------------------------

class TestV2UiBanner(unittest.TestCase):
    """Straznik F3c: baner z priorytetem desync > oferta > SAS, flaga RAM."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_banner_present(self):
        for s in ["function renderBanner(", "arkszept-banner", "bannerHost",
                  "Napraw szyfrowanie"]:
            self.assertIn(s, self.ts, f"brak elementu banera: {s}")

    def test_desync_flag_ram_only(self):
        self.assertIn("desync: boolean", self.ts, "brak flagi desync w Contact")
        self.assertIn("c.desync = true", self.ts, "reportDesync nie stawia flagi")
        body = self.ts.split("function saveContacts")[1].split("\n}\n")[0]
        self.assertNotIn("desync", body,
                         "saveContacts persistuje flage desync (ma byc RAM-only)")

    def test_banner_priority(self):
        body = self.ts.split("function renderBanner")[1]
        i_desync = body.index("c.desync")
        i_offer = body.index("canAcceptOffer")
        i_sas = body.index("m.verified")
        self.assertLess(i_desync, i_offer, "priorytet: desync przed oferta")
        self.assertLess(i_offer, i_sas, "priorytet: oferta przed SAS")

    def test_desync_flag_cleared(self):
        # sciezki czyszczace: pomyslny decrypt, re-pair (rxAccept), reset od
        # rozmowcy, akceptacja, unpair, reset-notify - co najmniej 4 miejsca
        self.assertGreaterEqual(self.ts.count("c.desync = false"), 4,
                                "za malo sciezek czyszczenia flagi desync")


# ---------------------------------------------------------------------------
# F3d: menu ⋮ wg stanu (UI-v2 par. 1-2) + Pomoc-overlay + usuniecie paska akcji
# ---------------------------------------------------------------------------

class TestV2UiMenu(unittest.TestCase):
    """Straznik F3d: menu trojkropkowe, potwierdzenia, Pomoc, smieci po v1."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_menu_present(self):
        for s in ["function renderMenu(", "arkszept-menu", "menuOpen", "menuHost",
                  "arkszept-menu-danger", "Na pewno?", '"Tak"', '"Nie"',
                  "Dodaj kontakt", "Usuń kontakt", "Zweryfikuj",
                  "Wyczyść rozmowę", "Usuń parowanie",
                  "Napraw szyfrowanie", "Pomoc"]:
            self.assertIn(s, self.ts, f"brak elementu menu: {s}")

    def test_pair_tooltips_verbatim(self):
        # UI-v2 par. 2: tooltip adaptacyjny, obowiazkowy w tej samej formie
        for s in ["Ustal szyfrowane połączenie z tym kontaktem",
                  "Wygeneruj nowe klucze szyfrowania (stare przestaną działać)",
                  "Wygeneruj nowe klucze i przywróć szyfrowanie"]:
            self.assertIn(s, self.ts, f"brak tooltipu par. 2: {s}")

    def test_help_overlay(self):
        for s in ["arkszept-help", "helpOpen", "arkszept-help-back"]:
            self.assertIn(s, self.ts, f"brak elementu Pomocy: {s}")

    def test_old_actionbar_gone(self):
        for bad in ["pairHost", "wipeInlineHost", "confirmWipe",
                    "Wyczysc historie", "Powiadom o resecie", "Zweryfikowano"]:
            self.assertNotIn(bad, self.ts,
                             f"resztka starego paska akcji: {bad}")


# ---------------------------------------------------------------------------
# F3e: empty state onboarding (UI-v2 par. 7) + dostepnosc (par. 9)
# ---------------------------------------------------------------------------

class TestV2UiEmptyState(unittest.TestCase):
    """Straznik F3e: onboarding niesparowanego, focus-visible, cele dotyku."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_empty_strings_verbatim(self):
        # UI-v2 par. 7: teksty onboardingowe doslownie (polskie znaki, em-dash)
        for s in ["Ta rozmowa nie jest jeszcze szyfrowana",
                  "Szyfrowane od Ciebie do rozmówcy — serwer gry nie widzi treści"]:
            self.assertIn(s, self.ts, f"brak tekstu par. 7: {s}")

    def test_empty_view_structure(self):
        body = self.ts.split("function renderEmptyOnboarding")[1].split("\n}\n")[0]
        for s in ['swIcon("lock-open")', "arkszept-empty-icon", "arkszept-empty-cta",
                  "arkszept-empty-cap", '"Sparuj"', "pairTooltip(c)", "doPairClick"]:
            self.assertIn(s, body, f"brak w renderEmptyOnboarding: {s}")

    def test_empty_branch_gating(self):
        rh = self.ts.split("function renderHistory")[1].split("\n}\n")[0]
        self.assertIn("renderEmptyOnboarding(c)", rh,
                      "renderHistory nie wywoluje empty state")
        self.assertIn('"niesparowany"', rh,
                      "empty state tylko dla stanu niesparowany")
        self.assertIn("history.length === 0", rh,
                      "empty state tylko przy pustej historii")

    def test_focus_visible_css(self):
        # UI-v2 par. 9: fokus klawiatury widoczny
        self.assertIn(":focus-visible", self.ts, "brak stylu fokusu klawiatury")
        i = self.ts.index(":focus-visible")
        self.assertIn("outline", self.ts[i:i + 200],
                      "focus-visible bez outline")

    def test_touch_targets_32px(self):
        # UI-v2 par. 9: cel dotyku >= 32px na elementach interaktywnych.
        # F12 (2026-09-18): kontrolki paska i CTA 28 px - podloga WCAG 2.2
        # SC 2.5.8 to 24 px, a ~8 px z kazdej kontrolki wraca do historii
        # wiadomosci (budzet pikseli, zatwierdzony plan fali F12);
        # pozycje menu i icon-btn zostaja na 32 px (menu to lista
        # dotykowa, tam 32 px ma znaczenie)
        for sel in ['".arkszept-icon-btn{', '".arkszept-menu-item{']:
            i = self.ts.index(sel)
            block = self.ts[i:i + 600].split("}")[0]
            self.assertIn("32px", block, f"cel dotyku < 32px: {sel}")
        for sel in ['".arkszept-btn{', '".arkszept-menu-btn{', '".arkszept-shield{']:
            i = self.ts.index(sel)
            block = self.ts[i:i + 600].split("}")[0]
            self.assertIn("28px", block, f"kontrolka paska != 28px: {sel}")
