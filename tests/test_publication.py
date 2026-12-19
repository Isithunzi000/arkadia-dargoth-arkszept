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
        self.assertEqual(self.pj["metadata"]["version"], "4.7.0-dev.1")

    def test_top_level_version_matches_metadata(self):
        # 2026-12-18: guard katalogu (publish.py) wymaga zgodnosci top-level
        # plugin.json z wersja wydania — rozjazd przepuszczalby CI, a publikacja
        # padlaby w przebiegu.
        self.assertIn("version", self.pj, "plugin.json: brak top-level version")
        self.assertEqual(self.pj["version"], self.pj["metadata"]["version"],
                         "plugin.json top-level version != metadata.version")



class TestPublicationBuildsToTmp(unittest.TestCase):
    """Fala K1 (audyt 2026-10-07): test_notices_in_zip NIE moze budowac
    dist/arkszept.zip w repo jako efekt uboczny (kwirk: pierwszy pelny
    unittest discover po zmianie zrodel pada na freshness, bo publication
    przebudowuje repo-zip PO freshness-test). Build ma isc do tmp,
    jak w test_dist_freshness."""

    def test_notices_in_zip_bez_repo_buildu(self):
        src = (ROOT / "tests" / "test_publication.py").read_text(encoding="utf-8")
        m = re.search(
            r"def test_notices_in_zip\(self\):[\s\S]*?(?=\n    def |\nclass |\Z)",
            src)
        self.assertIsNotNone(m, "brak test_notices_in_zip")
        body = m.group(0)
        self.assertNotIn("cwd=ROOT", body,
                         "build ZIP w repo zmienia dist pod nosem freshness")
        self.assertIn("TemporaryDirectory", body,
                      "build ma isc do katalogu tymczasowego")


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
        # K1: build w tmp - test nie wolno zmieniac repo-zipu pod nosem
        # freshness-guarda (kwirk pierwszego discover po zmianie zrodel)
        import subprocess
        import tempfile
        import zipfile
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            for name in ("index.ts", "wire.js", "sentlog.js", "plugin.json", "profile.js",
                         "THIRD-PARTY-NOTICES.md", "emoji.js", "ios.js",
                         "ios_state.js", "storage.js", "character_context.js",
                         "vos.js", "vos_wasm.js", "webm.js",
                         "arkszept_audio.js", "arkszept_audio_worklet.js",
                         "arkszept_codec2.js", "arkszept_opus.js",
                         "avif_enc.js", "avif_wasm.js"):
                src_f = ROOT / name
                self.assertTrue(src_f.is_file(), f"brak zrodla {name}")
                (tmp_root / name).write_bytes(src_f.read_bytes())
            (tmp_root / "scripts").mkdir()
            (tmp_root / "scripts" / "build_zip.py").write_text(
                (ROOT / "scripts" / "build_zip.py").read_text(encoding="utf-8"),
                encoding="utf-8")
            subprocess.run(["python3", "scripts/build_zip.py"],
                           cwd=tmp_root, check=True, capture_output=True)
            with zipfile.ZipFile(tmp_root / "dist" / "arkszept.zip") as zf:
                self.assertIn("THIRD-PARTY-NOTICES.md", zf.namelist(),
                              "ZIP bez THIRD-PARTY-NOTICES.md")
                self.assertIn("arkszept_audio.js", zf.namelist(),
                              "ZIP bez produkcyjnego adaptera AudioWorklet")
                self.assertIn("arkszept_audio_worklet.js", zf.namelist(),
                              "ZIP bez osadzonego zrodla workleta")
