import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "index.ts").read_text(encoding="utf-8")


def function_body(src: str, name: str) -> str:
    marker = "function " + name + "("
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


class TestSnapshotStorage(unittest.TestCase):
    def test_loader_korzysta_z_jednego_parsera_i_zachowania_bledu(self):
        body = function_body(SRC, "loadMachineSnapshot")
        self.assertIn("parseMachineSnapshot2(parsed, b64ToBytes)", body)
        self.assertIn("return null;", body, "null rozroznia uszkodzony wpis od braku wpisu")
        self.assertNotIn("removeItem(", body, "odczyt nie moze kasowac surowego wpisu")

    def test_zapis_ma_jawna_wersje(self):
        body = function_body(SRC, "persistContactMachine")
        self.assertIn("version: MACHINE_SNAPSHOT_VERSION", body)

    def test_uszkodzony_zapis_jest_zglaszany_lokalnie_bez_tresci(self):
        body = function_body(SRC, "newContact")
        self.assertIn("loadedSnapshot === null", body)
        self.assertIn("Odrzucono uszkodzony zapis szyfrowania", body)
        self.assertIn("Sparuj ponownie", body)
        self.assertNotIn("printGame(", body)


if __name__ == "__main__":
    unittest.main()
