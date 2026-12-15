"""Straznik metadanych arkszept (unittest, stdlib).

Pilnuje tozsamosci publicznej pluginu i domyka luke guarda wersji:
build_zip.py sprawdza entryPoint, ale NIE sprawdza spojnosci
PLUGIN_VERSION (index.ts) z plugin.json metadata.version.

Uruchomienie z repo root: python3 -m unittest discover -s tests -t . -v
"""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXPECTED_AUTHOR = "Isithunzi000"
# Fala v4.0.18 (2026-10-29, zielone swiatlo): etykieta katalogowa pluginu
# pisana przez nazwe wlasna (ArkSzept, nie arkszept) i opis katalogowy
# bez wzmianek o serwerze - dokladnie taki, jak ustalono z ownerem.
EXPECTED_NAME = "ArkSzept"
EXPECTED_DESCRIPTION = "E2E szyfrowany komunikator: teksty, obrazki i wiadomości głosowe między sparowanymi graczami. Serwer gry widzi wyłącznie zaszyfrowane ramki (alias /arkszept)."


class TestMetadata(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.pj = json.loads((ROOT / "plugin.json").read_text(encoding="utf-8"))

    def test_author_plugin_info(self):
        # PluginInfo.author to widzi uzytkownik i katalog
        m = re.findall(r'author:\s*"([^"]+)"', self.ts)
        self.assertEqual(len(m), 1, f"pol author w index.ts: {len(m)}")
        self.assertEqual(m[0], EXPECTED_AUTHOR)

    def test_author_plugin_json(self):
        self.assertEqual(self.pj["metadata"]["author"], EXPECTED_AUTHOR)

    def test_name_plugin_info(self):
        # PluginInfo.name = etykieta w katalogu pluginow i u importera
        # (top-level "name" plugin.json wygrywa z metadata.name, wiec oba
        # pola musza byc "ArkSzept")
        m = re.findall(r'\bname:\s*"([^"]+)"', self.ts)
        self.assertEqual(len(m), 1, f"pol 'name:' w index.ts: {len(m)}")
        self.assertEqual(m[0], EXPECTED_NAME)

    def test_name_plugin_json(self):
        self.assertEqual(self.pj["name"], EXPECTED_NAME)
        self.assertEqual(self.pj["metadata"]["name"], EXPECTED_NAME)

    def test_description_catalog(self):
        # opis katalogowy ustalony z ownerem: bez wzmianek o serwerze,
        # z odwolaniem do aliasu; identycznosc z PluginInfo pilnuje
        # test_description_identical_in_both (test_publication)
        self.assertEqual(self.pj["metadata"]["description"], EXPECTED_DESCRIPTION)

    def test_version_consistency(self):
        # guard: PLUGIN_VERSION == plugin.json metadata.version
        m = re.findall(r'const PLUGIN_VERSION = "([^"]+)"', self.ts)
        self.assertEqual(len(m), 1, f"PLUGIN_VERSION w index.ts: {len(m)}")
        self.assertEqual(m[0], self.pj["metadata"]["version"],
                         "PLUGIN_VERSION != plugin.json metadata.version")

    def test_no_placeholder_author(self):
        self.assertNotIn('"AI"', self.ts)


if __name__ == "__main__":
    unittest.main()
