"""Etap 4 (PLAN-UI-4.1.0): pola tekstowe na klasach natywnych klienta.

Straznik: wszystkie pola tekstowe (inputy i textarea) uzywaja klas
natywnych popup-input popup-input--control zamiast wlasnych klas
wizualnych; wlasne reguly pol nie nadpisuja kolorow, tla, obramowan
ani typografii (placeholder i fokus bierze motyw klienta).
Checkboxy, selecty i ukryte inputy plikowe sa wykluczone - etap 5.
"""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
TS = ROOT / "index.ts"

NATYWNE = "popup-input popup-input--control"

# Hooki semantyczne pol, ktore moga miec wlasne reguly LAYOUTOWE
# (flex, szerokosc, wysokosc, resize) - ale nigdy wizualne.
HOOKI_POL = (
    "arkszept-search",
    "arkszept-textarea",
    "arkszept-emoji-search",
    "arkszept-vos-caption",
    "arkszept-ios-caption",
    "arkszept-add-inputs",
)

# Wlasciwosci wizualne zabronione we wlasnych regulach pol -
# motyw klienta ma pelna kontrole nad wygladem kontrolki.
WLASCIWOSCI_WIZUALNE = (
    "background", "color", "border", "outline", "box-shadow", "font-size",
)


class TestPolaNatywne(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = TS.read_text(encoding="utf-8")

    def test_brak_wlasnej_klasy_input(self):
        # .arkszept-input jako klasa wizualna znika calkowicie (rowniez
        # z selektorow CSS); kontener .arkszept-add-inputs zostaje.
        self.assertNotIn(".arkszept-input", self.ts)

    def test_kazde_pole_tekstowe_klasami_natywnymi(self):
        for m in re.finditer(
            r'document\.createElement\("(input|textarea)"\)', self.ts
        ):
            snippet = self.ts[m.start():m.start() + 700]
            typ = re.search(r'\.type = "(\w+)"', snippet)
            if typ and typ.group(1) in ("checkbox", "file"):
                continue  # etap 5: popup-check / kontrolki bez odpowiednika
            cls = re.search(r'\.className = "([^"]*)"', snippet)
            self.assertIsNotNone(
                cls,
                f"brak className po createElement({m.group(1)})",
            )
            self.assertIn(
                NATYWNE, cls.group(1),
                f"pole {m.group(1)} bez klas natywnych: {cls.group(1)}",
            )

    def test_reguly_pol_bez_wlasciwosci_wizualnych(self):
        for m in re.finditer(r'"([^"]+)\{([^"}]*)\}"', self.ts):
            sel, body = m.groups()
            if not any(h in sel for h in HOOKI_POL):
                continue
            for decl in body.split(";"):
                prop = decl.split(":")[0].strip()
                if not prop:
                    continue
                for wl in WLASCIWOSCI_WIZUALNE:
                    self.assertFalse(
                        prop == wl or prop.startswith(wl + "-"),
                        f"regula pol {sel} ustawia {prop}",
                    )


if __name__ == "__main__":
    unittest.main()
