"""Straznik gotosci publikacyjnej arkszept (unittest, stdlib).

Katalog pluginow wymaga, zeby opis byl identyczny w PluginInfo (index.ts)
i plugin.json metadata.description - to widzi katalog i uzytkownicy.
Pilnuje tez, zeby README nie wracalo do notatek o prywatnosci repo.

Uruchomienie z repo root: python3 -m unittest discover -s tests -t . -v
"""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TestPublicationReady(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.pj = json.loads((ROOT / "plugin.json").read_text(encoding="utf-8"))

    def test_description_identical_in_both(self):
        # PluginInfo.description == plugin.json metadata.description (wymog katalogu)
        m = re.findall(r'description:\s*\n?\s*"((?:[^"\\]|\\.)*)"', self.ts)
        self.assertEqual(len(m), 1, f"pol description w index.ts: {len(m)}")
        ts_desc = json.loads('"' + m[0] + '"')
        self.assertEqual(ts_desc, self.pj["metadata"]["description"],
                         "PluginInfo.description != plugin.json metadata.description")

    def test_description_nonempty(self):
        self.assertTrue(len(self.pj["metadata"]["description"]) > 20,
                        "opis katalogowy za krotki")

    def test_readme_no_private_notes(self):
        readme = (ROOT / "README.md").read_text(encoding="utf-8").lower()
        for bad in ("prywatne", "private", "collaborator", "zalogowania"):
            self.assertNotIn(bad, readme, f"README zawiera notatke o prywatnosci: {bad}")


if __name__ == "__main__":
    unittest.main()


class TestReleaseVersion(unittest.TestCase):
    """F4: release v2.0.0 - wersja spojna w kodzie i metadanych
    (footer popupu, PluginInfo.version i plugin.json to jedno zrodlo)."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.pj = json.loads((ROOT / "plugin.json").read_text(encoding="utf-8"))

    def test_version_identical_in_both(self):
        m = re.search(r'PLUGIN_VERSION = "([^"]+)"', self.ts)
        self.assertIsNotNone(m)
        self.assertEqual(m.group(1), self.pj["metadata"]["version"],
                         "PLUGIN_VERSION != plugin.json metadata.version")

    def test_version_is_release(self):
        self.assertEqual(self.pj["metadata"]["version"], "3.5.11")


class TestThirdPartyNotices(unittest.TestCase):
    """F5: atrybucja komponentow trzecich (kodeki WASM w docs/arkszept-wasm).

    Repo dystrybuuje cudze binaria (codec2 LGPL-2.1, libopus BSD-3-Clause,
    glue Emscripten MIT), a fala VoS wsadzi je do ZIP-a - notices sa
    obowiazkowe (LGPL wymaga tekstu licencji i wskazania zrodel)."""

    def test_notices_file_exists_with_all_components(self):
        p = ROOT / "THIRD-PARTY-NOTICES.md"
        self.assertTrue(p.is_file(), "brak THIRD-PARTY-NOTICES.md w korzeniu repo")
        t = p.read_text(encoding="utf-8")
        for frag in ("Codec2", "LGPL-2.1", "libopus", "BSD-3-Clause",
                     "Emscripten", "MIT"):
            self.assertIn(frag, t, f"THIRD-PARTY-NOTICES.md: brak '{frag}'")
        for url in ("github.com/drowe67/codec2", "opus-codec.org"):
            self.assertIn(url, t, f"THIRD-PARTY-NOTICES.md: brak zrodla '{url}'")

    def test_plugin_json_licenses(self):
        pj = json.loads((ROOT / "plugin.json").read_text(encoding="utf-8"))
        lics = pj.get("licenses")
        self.assertIsInstance(lics, list, "plugin.json: brak licenses[]")
        flat = " ".join(f"{e.get('component', '')} {e.get('license', '')}" for e in lics)
        for frag in ("AGPL-3.0", "Codec2", "LGPL-2.1", "libopus",
                     "BSD-3-Clause", "Emscripten", "MIT"):
            self.assertIn(frag, flat, f"plugin.json licenses: brak '{frag}'")

    def test_notices_in_zip(self):
        import subprocess
        import zipfile
        subprocess.run(["python3", "scripts/build_zip.py"], cwd=ROOT,
                       check=True, capture_output=True)
        with zipfile.ZipFile(ROOT / "dist" / "arkszept.zip") as zf:
            self.assertIn("THIRD-PARTY-NOTICES.md", zf.namelist(),
                          "ZIP bez THIRD-PARTY-NOTICES.md")
