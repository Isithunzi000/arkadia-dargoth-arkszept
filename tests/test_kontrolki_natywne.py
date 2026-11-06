"""Etap 5 (PLAN-UI-4.1.0): pozostale kontrolki z natywnymi odpowiednikami.

Straznik: checkboxy uzywaja klasy natywnej popup-check na labelce
(tak jak w specyfikacji UI klienta), select bindu klas
popup-input popup-input--control, a wlasne reguly wizualne tych
kontrolek sa wygaszone. Checkbox w .arkszept-pick-item (wiersz listy
wielokrotnego wyboru) zostaje wlasny - uzasadnienie w docs/UI-v3.md.
"""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
TS = ROOT / "index.ts"


class TestKontrolkiNatywne(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = TS.read_text(encoding="utf-8")

    def test_label_autoplay_popup_check(self):
        self.assertIn('autoplayLabel.className = "popup-check";', self.ts)

    def test_label_encrypt_popup_check_z_hakiem(self):
        m = re.search(r'encryptLabel\.className = "([^"]+)";', self.ts)
        self.assertIsNotNone(m, "nie znaleziono encryptLabel.className")
        self.assertIn("popup-check", m.group(1))
        self.assertIn("arkszept-encrypt", m.group(1), "hak semantyczny E2E")

    def test_label_enter_popup_check_z_hakiem(self):
        m = re.search(r'enterLabel\.className = "([^"]+)";', self.ts)
        self.assertIsNotNone(m, "nie znaleziono enterLabel.className")
        self.assertIn("popup-check", m.group(1))
        self.assertIn("arkszept-check", m.group(1), "hak semantyczny E2E")

    def test_label_grayrow_popup_check(self):
        m = re.search(r'grayRow\.className = "([^"]+)";', self.ts)
        self.assertIsNotNone(m, "nie znaleziono grayRow.className")
        self.assertEqual(m.group(1), "popup-check")

    def test_select_bindu_natywny(self):
        m = re.search(r'pttSelect\.className = "([^"]+)";', self.ts)
        self.assertIsNotNone(m, "nie znaleziono pttSelect.className")
        self.assertIn("popup-input popup-input--control", m.group(1))
        self.assertIn("arkszept-bind-select", m.group(1), "hak semantyczny")

    def test_reguly_kontrolek_wygaszone(self):
        for selektor in ('".arkszept-check{', '".arkszept-encrypt{',
                         '".arkszept-encrypt:has(', '".arkszept-ios-grayrow{',
                         '".arkszept-bind-select{'):
            self.assertNotIn(selektor, self.ts,
                             f"wlasna regula kontrolki nadal istnieje: {selektor}")


if __name__ == "__main__":
    unittest.main()
