"""Etap 6 (PLAN-UI-4.1.0): straznik martwego CSS.

Kazdy token klasy uzyty w selektorach STYLE_CSS musi miec odpowiednik
w literalach stringow index.ts poza samym arkuszem (className,
classList, makeButton, szablony HTML, querySelector). Wyjatki:
klasy klienta celowo targetowane z arkusza pluginu.
"""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
TS = ROOT / "index.ts"

# Klasy klienta (nie pluginu), ktore arkusz pluginu celowo stylowuje
# (portal klienta montujacy tresc okna).
ALLOWLISTA = {"dockable-popup-body"}


class TestMartwyCss(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = TS.read_text(encoding="utf-8")

    def test_kazda_klasa_selektora_ma_dom(self):
        m = re.search(r"const STYLE_CSS =(.*?)\nfunction injectStyle",
                      self.ts, re.S)
        self.assertIsNotNone(m, "nie znaleziono STYLE_CSS")
        css = m.group(1)
        poza = self.ts[:m.start()] + self.ts[m.end():]

        # Klasa zyje, gdy jej nazwa wystepuje w zrodle poza arkuszem
        # (className, classList, makeButton, szablony HTML, querySelector,
        # komentarze nie sa selektorem - wystarczy obecnosc nazwy).
        martwe = set()
        for sel, _body in re.findall(r'"((?:[^"\\]|\\.)*)\{((?:[^"\\]|\\.)*)\}"', css):
            for poj in sel.split(","):
                for klasa in re.findall(r"\.([a-zA-Z][\w-]*)", poj):
                    if klasa in ALLOWLISTA:
                        continue
                    if not re.search(r"(?<![\w-])" + re.escape(klasa) + r"(?![\w-])", poza):
                        martwe.add(klasa)

        self.assertEqual(martwe, set(),
                         f"klasy bez odpowiednika w DOM/zrodle: {sorted(martwe)}")


if __name__ == "__main__":
    unittest.main()
