"""Straznik bloklisty imion (unittest, stdlib) — regula repo 2026-09-29:
zero prawdziwych imion postaci z gry w tracked files OBU repo.

Lista imion NIE moze trafic do repo (sama by bylaby wyciekiem), wiec test
czyta lokalny, gitignored plik .name-blocklist (jedno imie na linie,
'#' = komentarz). Brak pliku = pomijamy (CI-neutralne); jesli jest —
skanujemy tracked files (git ls-files). Komunikat bledu wymienia pliki,
bez wypisywania wzorcow (listy nie ma w repo, logi CI sa jawne).

Uruchomienie z repo root: python3 -m unittest discover -s tests -t .
"""
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BLOCKLIST = ROOT / ".name-blocklist"


def tracked_files() -> list[str]:
    out = subprocess.run(
        ["git", "ls-files"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    return [line.strip() for line in out.stdout.splitlines() if line.strip()]


def load_patterns() -> list[str]:
    if not BLOCKLIST.exists():
        return []
    pats = []
    for line in BLOCKLIST.read_text(encoding="utf-8").splitlines():
        w = line.strip()
        if not w or w.startswith("#"):
            continue
        pats.append(w.casefold())
    return pats


# Binaria i pliki z wbudowanym base64 (skompilowany wasm) maja losowe
# bajty — dowolny krotki substring typu "qxzz" pojawi sie tam przypadkiem
# (fala C: aktywna lista 3 imion trafiala w avif_wasm.js 10+ razy). Dla
# nich wymagamy granicy slowa; dla plikow tekstowych zostaje containment
# (imie jako substring komentarza/stringa tez sie liczy).
BINARY_NAMES = {"avif_wasm.js", "vos_wasm.js"}


def is_binary_embedded(path: str) -> bool:
    name = path.rsplit("/", 1)[-1]
    return name in BINARY_NAMES or path.endswith(".wasm")


def contains_pattern(text: str, pat: str, binary: bool) -> bool:
    if binary:
        import re
        return re.search(
            r"(?<![a-z0-9])" + re.escape(pat) + r"(?![a-z0-9])", text
        ) is not None
    return pat in text


class TestNameBlocklist(unittest.TestCase):
    def test_no_blocklisted_names_in_tracked_files(self):
        patterns = load_patterns()
        if not patterns:
            self.skipTest(
                "brak lokalnego .name-blocklist (gitignored) — pomijam"
            )
        hits = []
        for f in tracked_files():
            if f == "tests/test_name_blocklist.py":
                continue  # straznik sam zawiera wzorce w komentarzu — wykluczamy siebie
            binary = is_binary_embedded(f)
            try:
                text = (ROOT / f).read_text(
                    encoding="utf-8", errors="ignore"
                ).casefold()
            except OSError:
                continue
            for pat in patterns:
                if contains_pattern(text, pat, binary):
                    hits.append(f)
                    break
        self.assertEqual(
            hits,
            [],
            "pliki z wpisami .name-blocklist: "
            + ", ".join(hits),
        )


if __name__ == "__main__":
    unittest.main()
