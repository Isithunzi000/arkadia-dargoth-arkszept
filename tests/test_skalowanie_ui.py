# -*- coding: utf-8 -*-
"""Kontrola skalowania rozmiarow czcionka okna (PLAN-UI-4.1.0, etap 2).

Specyfikacja UI klienta dg: kazda dlugosc px w arkuszu pluginu ma isc przez
calc(<px> * var(--window-font-scale, 1)), zeby interfejs podazal za skala
czcionki okna. Wyjatek: 0px. Skanujemy STYLE_CSS + ARKSZEPT_CSS_VARS;
linie bedace komentarzami JS (zaczynajace sie od //) sa pomijane - ich
wartosci px to opisy, nie reguly CSS. Wymiary okna popupu
(initialWidth/Height przy rejestracji) rusza klient, nie plugin.
"""

import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "index.ts")

WZORZEC = re.compile(r"calc\([0-9.]+px \* var\(--window-font-scale, 1\)\)")
PX = re.compile(r"(?<![-0-9.])([0-9.]+px)")


def _arkusz(ts: str) -> str:
    m = re.search(r"const STYLE_CSS =(.*?)\nfunction injectStyle", ts, re.S)
    if m is None:
        raise AssertionError("nie znaleziono arkusza STYLE_CSS")
    m2 = re.search(r"const ARKSZEPT_CSS_VARS =(.*?)\n\n", ts, re.S)
    if m2 is None:
        raise AssertionError("nie znaleziono definicji ARKSZEPT_CSS_VARS")
    return m.group(1) + m2.group(1)


def _bez_komentarzy(arkusz: str) -> str:
    return "\n".join(
        l for l in arkusz.splitlines() if not l.strip().startswith("//")
    )


class TestSkalowaniePx(unittest.TestCase):
    def setUp(self):
        with open(SRC, encoding="utf-8") as f:
            self.arkusz = _arkusz(f.read())
        self.css = _bez_komentarzy(self.arkusz)

    def test_kazdy_px_w_calc_z_font_scale(self):
        dozwolone = WZORZEC.sub("", self.css)
        pozostale = [p for p in PX.findall(dozwolone) if p != "0px"]
        self.assertEqual(
            pozostale, [],
            f"px spoza calc(... * var(--window-font-scale, 1)): {pozostale[:10]}",
        )

    def test_font_size_wszystkie_opakowane(self):
        surowe = re.findall(r"font-size:(?!calc\()[0-9.]+px", self.css)
        self.assertEqual(surowe, [], f"font-size bez calc: {surowe}")

    def test_liczba_opakowan_rownie_liczbie_px(self):
        # ani jeden px nie zgubiony w drodze: kazde opakowanie = jeden px
        n_px = len([p for p in PX.findall(self.css) if p != "0px"])
        n_calc = len(WZORZEC.findall(self.css))
        self.assertEqual(n_calc, n_px, f"calc: {n_calc} != px: {n_px}")

    def test_wariant_zmiennej_ze_spadkiem(self):
        # dokladny zapis var() ze spadkiem do 1 (bez niego skala psuje layout)
        self.assertIn("var(--window-font-scale, 1)", self.css)
        zle = re.findall(r"var\(--window-font-scale\)(?!,)", self.css)
        self.assertEqual(zle, [], f"var() bez spadku: {zle}")


if __name__ == "__main__":
    unittest.main()
