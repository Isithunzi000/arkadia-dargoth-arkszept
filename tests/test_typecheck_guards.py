"""Strazniki zrodel wymagane przez pelne tsc --noEmit.

Te przypadki maja zachowac poprawne typy przy strictNullChecks i aktualnych
typach DOM/plugin-api. Nie zastepuja kompilacji - kompilacja jest osobna
bramka kazdego commitu.
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "index.ts").read_text(encoding="utf-8")


def fn_body(name: str) -> str:
    match = re.search(r"function " + re.escape(name) + r"\([^)]*\)[^{]*\{", SRC)
    if not match:
        return ""
    depth = 0
    for i in range(match.end() - 1, len(SRC)):
        if SRC[i] == "{":
            depth += 1
        elif SRC[i] == "}":
            depth -= 1
            if depth == 0:
                return SRC[match.start():i + 1]
    return ""


class TestTypecheckGuards(unittest.TestCase):
    def test_color_whole_uzywa_dlugosci_tekstu_api(self):
        body = fn_body("colorWhole")
        self.assertIn("line.text.length", body)
        self.assertNotRegex(body, r"\bline\.length\b")

    def test_canvas_fallback_zachowuje_typ_dla_starego_safari(self):
        self.assertIn(
            'const g3 = scaled.getContext("2d") as '
            "(Omit<CanvasRenderingContext2D, \"filter\"> & { filter?: string }) | null;",
            SRC,
        )

    def test_emoji_callback_nie_zaklada_globalnego_ui_po_renderze(self):
        body = fn_body("renderEmojiPanel")
        self.assertIn("const current = ui;", body)
        callback = body.split('search.addEventListener("input", () => {', 1)[1].split("    });", 1)[0]
        self.assertNotRegex(callback, r"\bui\.emojiHost\b")
        self.assertIn("ui.emojiHost.appendChild(panel);", body)
        self.assertIn("positionEmojiPanel();", body)
        position = fn_body("positionEmojiPanel")
        self.assertIn("const hostRect = ui.emojiHost.getBoundingClientRect();", position)
        self.assertIn("const btnRect = ui.toolEmoji.getBoundingClientRect();", position)

    def test_zrodlo_nie_ma_tsc_nocheck(self):
        self.assertNotIn("@ts-nocheck", SRC)
        self.assertNotIn("@ts-ignore", SRC)


if __name__ == "__main__":
    unittest.main()
