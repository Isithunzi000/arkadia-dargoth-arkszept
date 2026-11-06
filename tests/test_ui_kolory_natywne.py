# -*- coding: utf-8 -*-
"""Kontrola kolorow interfejsu (PLAN-UI-4.1.0, etap 1).

Arkusz STYLE_CSS ma zero wartosci hex, dziewiec zmiennych --arkszept-*
jest zdefiniowanych jako var(--popup-*), rgba() wystepuje dokladnie
w czterech znanych miejscach (cienie/scrimy - jedyne dozwolone),
a paleta awatarow jedzie na kolorach danych klienta.

Hex w logice gry (ORANGE_HEX do api.colors.fromHex) jest wg specyfikacji
klienta dozwolony i poza zakresem tej kontroli - skanujemy wylacznie
arkusz (STYLE_CSS + definicje zmiennych), nie cale zrodlo.
"""

import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "index.ts")


def _arkusz(ts: str) -> str:
    m = re.search(r"const STYLE_CSS =(.*?)\nfunction injectStyle", ts, re.S)
    if m is None:
        raise AssertionError("nie znaleziono arkusza STYLE_CSS")
    # Blok ARKSZEPT_CSS_VARS to konkatenacja lancuchow; konczy go pusta
    # linia po ostatnim '";' (linie posrednie koncza sie ';" +').
    m2 = re.search(r"const ARKSZEPT_CSS_VARS =(.*?)\n\n", ts, re.S)
    if m2 is None:
        raise AssertionError("nie znaleziono definicji ARKSZEPT_CSS_VARS")
    return m.group(1) + m2.group(1)


class TestArkuszBezHexow(unittest.TestCase):
    def setUp(self):
        with open(SRC, encoding="utf-8") as f:
            self.ts = f.read()
        self.arkusz = _arkusz(self.ts)

    def test_arkusz_zero_hex(self):
        hexy = set(re.findall(r"#[0-9a-fA-F]{6}\b", self.arkusz))
        self.assertEqual(hexy, set(), f"hexy w arkuszu: {sorted(hexy)}")

    def test_zmienne_z_motywu_klienta(self):
        m = re.search(r"const ARKSZEPT_CSS_VARS =(.*?)\n\n", self.ts, re.S)
        self.assertIsNotNone(m, "nie znaleziono ARKSZEPT_CSS_VARS")
        defs = m.group(1)
        mapping = {
            "bg": "--popup-bg",
            "surface": "--popup-section-bg",
            "surface-2": "--popup-control-hover-bg",
            "text": "--popup-text",
            "text-dim": "--popup-text-dim",
            "accent": "--popup-accent",
            "ok": "--popup-success",
            "danger": "--popup-danger",
            "border": "--popup-border",
        }
        for name, rola in mapping.items():
            self.assertRegex(
                defs,
                r"--arkszept-%s:\s*var\(%s\)" % (re.escape(name), re.escape(rola)),
                "zmienna --arkszept-%s nie wskazuje na %s" % (name, rola),
            )

    def test_tokeny_usuniete(self):
        self.assertNotIn(
            "ARKSZEPT_TOKENS", self.ts,
            "ARKSZEPT_TOKENS martwe po przepieciu - do usuniecia",
        )

    def test_rgba_tylko_w_znanych_miejscach(self):
        wystapienia = re.findall(r"rgba\([^)]+\)", self.arkusz)
        self.assertEqual(len(wystapienia), 4,
                         "oczekiwano 4 rgba (cienie), jest %d: %r"
                         % (len(wystapienia), wystapienia))
        for w in wystapienia:
            self.assertTrue(
                w.startswith("rgba(0,0,0,"),
                "dozwolone sa wylacznie ciemne scrimy rgba(0,0,0,*): %s" % w,
            )

    def test_paleta_awatarow_z_danych_klienta(self):
        m = re.search(
            r"const AVATAR_COLORS(?:: [^=]+)? = \[([^\]]+)\]", self.ts)
        self.assertIsNotNone(m, "nie znaleziono palety AVATAR_COLORS")
        paleta = set(re.findall(r"var\(--popup-data-[a-z]+\)", m.group(1)))
        self.assertEqual(len(paleta), 4,
                         "paleta awatarow ma 4 kolory danych klienta: %r"
                         % m.group(1))
        hexy = set(re.findall(r"#[0-9a-fA-F]{6}", m.group(1)))
        self.assertEqual(hexy, set(),
                         "hexy w palecie awatarow: %s" % sorted(hexy))


if __name__ == "__main__":
    unittest.main()
