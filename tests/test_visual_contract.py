"""Strazniki spojnosci wizualnego kontraktu Dargotha."""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TestVisualTokens(unittest.TestCase):
    def test_all_custom_properties_used_by_css_are_defined(self):
        source = (ROOT / "index.ts").read_text(encoding="utf-8")
        definitions = set(re.findall(r"(--arkszept-[\w-]+)\s*:", source))
        uses = set(re.findall(r"var\((--arkszept-[\w-]+)\)", source))
        self.assertEqual(set(), uses - definitions)


if __name__ == "__main__":
    unittest.main()
