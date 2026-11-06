import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "index.ts").read_text(encoding="utf-8")
BUILD = (ROOT / "scripts" / "build_zip.py").read_text(encoding="utf-8")


def function_body(src: str, name: str) -> str:
    async_marker = "async function " + name + "("
    marker = "function " + name + "("
    start = src.find(async_marker)
    if start >= 0:
        marker = async_marker
    else:
        start = src.find(marker)
    if start < 0:
        return ""
    opening = src.find("{", src.find(")", start))
    depth = 0
    for index in range(opening, len(src)):
        if src[index] == "{":
            depth += 1
        elif src[index] == "}":
            depth -= 1
            if depth == 0:
                return src[start:index + 1]
    return ""


class TestStorageAdapter(unittest.TestCase):
    def test_zadnych_bezposrednich_zapisow_w_index(self):
        self.assertNotIn("localStorage.setItem(", SRC)
        self.assertNotIn("localStorage.removeItem(", SRC)
        self.assertIn('from "./storage.js"', SRC)
        self.assertIn('"storage.js",', BUILD)

    def test_kryptografia_uzywa_natychmiastowego_potwierdzenia(self):
        persist = function_body(SRC, "persistContactMachine")
        delete = function_body(SRC, "deleteMachineSnapshot")
        self.assertIn("checkedStorage.setSync(", persist)
        self.assertIn("return false;", persist)
        self.assertIn("return checkedStorage.removeSync(", delete)

    def test_kontakty_zapisuja_kandydata_przed_zmiana_ram(self):
        for name in ("confirmAddContact", "confirmEditContact", "confirmDeleteContact"):
            body = function_body(SRC, name)
            self.assertTrue(body.startswith("async function"), name)
            self.assertIn("await saveContacts(", body, name)
            self.assertIn("Nie zapisano", body, name)
        add = function_body(SRC, "confirmAddContact")
        self.assertLess(add.find("await saveContacts(candidate)"), add.find("contacts.set(normName"))
        edit = function_body(SRC, "confirmEditContact")
        self.assertLess(edit.find("await saveContacts(candidate)"), edit.find("c.genitive ="))
        self.assertNotIn('setStatus("Zapisano formy kontaktu', edit.split("await saveContacts(candidate)")[1].split("if (!saved)")[0])

    def test_ttl_i_ustawienia_nie_potwierdzaja_przed_await(self):
        save_ttl = function_body(SRC, "saveTtlSec")
        self.assertTrue(save_ttl.startswith("async function"))
        self.assertIn("checkedStorage.remove(", save_ttl)
        self.assertIn("checkedStorage.set(", save_ttl)
        self.assertIn("const saved = await saveTtlSec", SRC)
        self.assertIn("Nie zapisano ustawienia znikających wiadomości", SRC)
        for name in ("saveEnterSends", "saveVoiceBind", "saveIosGray", "saveVoicePtt", "saveVoiceAutoplay", "pushEmojiRecent"):
            body = function_body(SRC, name)
            self.assertTrue(body.startswith("async function"), name)
            self.assertIn("checkedStorage.", body, name)

    def test_cooldowny_sa_sprawdzone_i_zglaszane(self):
        self.assertIn("await iosCooldownStart()", SRC)
        self.assertIn("await vosCooldownStart(vosSrc)", SRC)
        self.assertIn("Nie zapisano blokady czasowej", SRC)


if __name__ == "__main__":
    unittest.main()
