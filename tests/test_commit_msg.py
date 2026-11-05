"""Straznik komunikatow commitow (2026-11-05): konwencja nazewnictwa.

Zasady (PG 2026-11-05, spojne miedzy repozytoriami):
- wylacznie ASCII (bez diakrytykow),
- krotka pierwsza linia (max 100 znakow),
- zero zargonu wewnetrznego: fala, RED/GREEN, HUNT, lustro, interop,
  mirror, e2e, numery runow, kody fal (W37, B4-3c, 7K-B1), identyfikatory
  commitow (@418b4fb8), nazwy techniczne camelCase (pickReaction).

Dowod RED: testy wzorcow ponizej odrzucaja komunikaty historyczne
(z zestawu danych, bez zmiennych srodowiskowych). Dowod GREEN: wzorce
poprawne przechodza. W CI test zmiennej COMMIT_MSG odpala sie tylko
gdy zmienna jest ustawiona (krok workflow z github.event.head_commit.message);
bez zmiennej = pomijany, zeby lokalne uruchomienie discover nie czerwienilo.
"""
import os
import re
import unittest

MAX_FIRST_LINE = 100

_WORDS = ["fala", "red", "green", "hunt", "lustro", "interop", "mirror",
          "e2e", "dg", "www", "harness", "spec"]
_PATTERNS = (
    [(re.compile(r"\b" + w + r"\b", re.IGNORECASE), "slowo '" + w + "'")
     for w in _WORDS]
    + [
        (re.compile(r"\brun\s+\d{4,}\b", re.IGNORECASE), "numer runu"),
        (re.compile(r"\bW\d{1,3}\b"), "kod fali W.."),
        (re.compile(r"\bM\d{1,3}\b"), "kod fali M.."),
        (re.compile(r"\bB\d{1,3}\b"), "kod fali B.."),
        (re.compile(r"\b\d[A-Z]-[A-Z]\d\b"), "kod typu 7K-B1"),
        (re.compile(r"\b\d[A-Z]/[A-Z]\d\b"), "kod typu 7J/A3"),
        (re.compile(r"@\s*[0-9a-f]{7,}\b"), "identyfikator commita"),
        (re.compile(r"\b[a-z]{2,}[A-Z]\w*\b"), "nazwa techniczna camelCase"),
    ]
)


def validate(msg: str) -> list:
    """Zwraca liste bledow; pusta lista = komunikat zgodny z konwencja."""
    errors = []
    if not msg or not msg.strip():
        return ["pusty komunikat"]
    first = msg.splitlines()[0]
    if len(first) > MAX_FIRST_LINE:
        errors.append("pierwsza linia za dluga: %d > %d" % (len(first), MAX_FIRST_LINE))
    non_ascii = sorted({ch for ch in msg if ord(ch) > 127})
    if non_ascii:
        errors.append("znaki spoza ASCII: %s" % "".join(non_ascii[:10]))
    for rx, label in _PATTERNS:
        if rx.search(msg):
            errors.append("zargon: " + label)
    return errors


_BAD = [
    # komunikaty historyczne z tego repo (dane, nie wzorzec)
    "fala B6: fix podpisu na prowizorce (4.0.25, lustro 1:1 www 1.5.16)",
    "B4-1 RED: testy maszyny stanow podgladu obrazu (ios_state)",
    "e2e: helper pickReaction odporny na gubiony click na palecie (webkit)",
    "W37: interop voice 07b - observer mutacji na shadow root zamiast poll 20 ms",
    "7K-B1: dg 4.0.22 - prowizorka WebP rung-0, ravif w Workerze, adaptacyjna drabinka",
    "e2e multicast 04: pompa do odczytu ramki nogi 1 zamiast jednorazowego pump()",
    "ci(e2e): tryb filtered odpala spec tylko na projektach z testMatch",
    "e2e: revert fixture szarosci do 900x675 + sprzatanie podgladu w 01d",
    "docs(parity): PARITY-v1.json zsynchronizowany z www @ aa44b9f0 (F1.3)",
    "test(e2e): twardnienie RED 4.0.21 - asercja 01b w jednym kroku,",
    "Fala B4bis: www 1.5.14 (fix placeholdera) - mirror, pin, e2e specs",
    "e2e multicast 04: poprawka fazy 1 - warunek > n0 zamiast == n0+1",
    "Synchronizacja mirrora e2e-dargoth z pluginem @418b4fb8",
    "M10: re-vendoring mirrora portu Mudlet do f603181d (v1.2.0)",
]

_GOOD = [
    "docs: plan napraw kontroli bledow i nazewnictwa wydan",
    "test: straznik komunikatow commitow",
    "fix: status sukcesu po udanym usunieciu u odbiorcy",
    "fix: kasowanie oczekiwanego potwierdzenia przy odrzuconej wysylce",
    "release: ArkSzept v4.0.26",
    "docs: korekta komentarzy o identyfikatorach ramek kasowania",
]


class TestCommitMsgPatterns(unittest.TestCase):
    def test_historyczne_komunikaty_sa_odrzucane(self):
        """Dowod RED: zargon historyczny musi byc wykrywany."""
        for msg in _BAD:
            errors = validate(msg)
            self.assertTrue(errors, "przepuszczono zly komunikat: %r" % msg)

    def test_poprawne_wzorce_przechodza(self):
        """Dowod GREEN: komunikaty zgodne z konwencja."""
        for msg in _GOOD:
            errors = validate(msg)
            self.assertEqual(errors, [], "odrzucono dobry komunikat: %r (%s)" % (msg, errors))


class TestCommitMsgCI(unittest.TestCase):
    def test_commit_msg_z_ci(self):
        msg = os.environ.get("COMMIT_MSG")
        if not msg:
            self.skipTest("COMMIT_MSG nieustawione (poza CI)")
        errors = validate(msg)
        self.assertEqual(errors, [], "komunikat commita niezgodny z konwencja: %s" % errors)


if __name__ == "__main__":
    unittest.main()
