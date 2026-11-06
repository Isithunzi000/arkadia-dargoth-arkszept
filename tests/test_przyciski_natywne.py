# -*- coding: utf-8 -*-
"""Kontrola przyciskow na klasach natywnych (PLAN-UI-4.1.0, etap 3).

Specyfikacja UI klienta dg: przyciski z gotowych klas popup-btn
popup-btn--control (+ warianty --solid/--ghost/--danger/--sm/--icon).
Stare rodziny .arkszept-btn / .arkszept-icon-btn / .arkszept-tool-btn /
.arkszept-btn-danger znikaja calkowicie; haczyki semantyczne
(arkszept-send, arkszept-sas-cta itd.) zostaja. Inne rodziny kontrolek
(menu-item, ttl-item, picker-radio, chip, shield, menu-btn, react-btn,
react-pick, emoji-item, vos-replay, mc-toggle, mc-del, do-btn) to etap 5
— tu tylko na liscie dozwolonych.
"""

import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "index.ts")

ZABRONIONE = [
    "arkszept-btn",
    "arkszept-icon-btn",
    "arkszept-tool-btn",
    "arkszept-btn-danger",
]

# rodziny kontrolek poza zakresem tego etapu (etap 5)
RODZINY_ETAP5 = [
    "arkszept-menu-item", "arkszept-ttl-item", "arkszept-picker-radio",
    "arkszept-chip", "arkszept-shield", "arkszept-menu-btn",
    "arkszept-react-btn", "arkszept-react-pick", "arkszept-emoji-item",
    "arkszept-vos-replay", "arkszept-mc-toggle", "arkszept-mc-del",
    "arkszept-do-btn",
]


def _make_button_calls(ts: str):
    # pierwszy argument makeButton: literał albo literał + zmienna;
    # definicja funkcji (function makeButton(cls...)) pomijana
    out = []
    for m in re.finditer(r'makeButton\(\s*((?:"[^"]*"(?:\s*\+\s*\w+)?)|\w+)', ts):
        if ts[max(0, m.start() - 10):m.start()].rstrip().endswith("function"):
            continue
        out.append(m.group(1))
    return out


class TestPrzyciskiNatywne(unittest.TestCase):
    def setUp(self):
        with open(SRC, encoding="utf-8") as f:
            self.ts = f.read()

    def test_stare_klasy_usuniete(self):
        for klasa in ZABRONIONE:
            self.assertNotIn(klasa, self.ts,
                             f"stara klasa przycisku nadal w zrodle: {klasa}")

    def test_kazdy_przycisk_z_rodziny_popup_btn(self):
        dozwolone = "|".join(RODZINY_ETAP5)
        for call in _make_button_calls(self.ts):
            if re.search(dozwolone, call):
                continue
            self.assertIn("popup-btn", call,
                          f"makeButton bez klasy natywnej: {call}")

    def test_warianty_kluczowych_przyciskow(self):
        piny = {
            "wyslij": 'makeButton(\n        "popup-btn popup-btn--control popup-btn--solid arkszept-send",\n        "Wyślij"',
            "narzedzia": '"popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-tool arkszept-tool-mic"',
            "wipe_tak": '"popup-btn popup-btn--control popup-btn--ghost popup-btn--danger arkszept-wipe-yes"',
            "baner_cta": '"popup-btn popup-btn--control popup-btn--sm popup-btn--solid arkszept-banner-cta"',
            "kasowanie": '"popup-btn popup-btn--control popup-btn--sm popup-btn--ghost popup-btn--danger arkszept-del-all"',
            "ikona_tylko": '"popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-sas-back"',
            "tekstowy_ghost": 'makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Anuluj"',
        }
        for nazwa, pin in piny.items():
            self.assertIn(pin, self.ts, f"brak pinu wariantu: {nazwa}")

    def test_css_starych_rodzin_usuniety(self):
        m = re.search(r"const STYLE_CSS =(.*?)\nfunction injectStyle",
                      self.ts, re.S)
        self.assertIsNotNone(m)
        css = m.group(1)
        for klasa in ZABRONIONE:
            self.assertNotIn(klasa, css,
                             f"stara klasa przycisku nadal w STYLE_CSS: {klasa}")


if __name__ == "__main__":
    unittest.main()
