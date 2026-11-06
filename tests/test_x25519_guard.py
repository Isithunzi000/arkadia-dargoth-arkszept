import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "index.ts").read_text(encoding="utf-8")


def function_body(src: str, name: str) -> str:
    marker = "async function " + name + "("
    start = src.find(marker)
    if start < 0:
        return ""
    signature_end = src.find("): Promise<void> {", start)
    if signature_end < 0:
        return ""
    opening = signature_end + len("): Promise<void> ")
    depth = 0
    for index in range(opening, len(src)):
        if src[index] == "{":
            depth += 1
        elif src[index] == "}":
            depth -= 1
            if depth == 0:
                return src[start:index + 1]
    return ""


class TestX25519UiGuard(unittest.TestCase):
    def test_nieprawidlowa_akceptacja_ma_lokalna_note_przed_sukcesem(self):
        body = function_body(SRC, "handleControlFrame2")
        self.assertNotEqual(body, "", "brak handleControlFrame2")
        invalid = body.find('if (r.kind === "invalid")')
        success = body.find('printGame(c.name + " przyjmuje zaproszenie do tajemniczej rozmowy")')
        self.assertGreaterEqual(invalid, 0, "brak odrebnej obslugi invalid")
        self.assertGreater(success, invalid, "invalid nie moze trafic do komunikatu sukcesu")
        invalid_branch = body[invalid:success]
        self.assertIn("return;", invalid_branch)
        self.assertIn("appendHistory(c", invalid_branch)
        self.assertIn("Nieprawidłowy klucz publiczny rozmówcy", invalid_branch)
        self.assertNotIn("printGame(", invalid_branch, "blad ma byc lokalna nota, nie sukcesem w grze")

    def test_swiadoma_akceptacja_ma_czytelny_powod(self):
        self.assertIn('"invalid-peer-key": "nieprawidłowy klucz publiczny rozmówcy"', SRC)


if __name__ == "__main__":
    unittest.main()
