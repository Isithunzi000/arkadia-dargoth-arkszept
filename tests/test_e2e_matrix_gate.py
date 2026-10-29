"""Koszt i kompletnosc macierzy E2E Dargotha."""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TestE2EMatrixGate(unittest.TestCase):
    def test_push_runs_only_chromium_and_dispatch_can_run_all(self):
        source = (ROOT / ".github" / "workflows" / "e2e.yml").read_text(encoding="utf-8")
        self.assertIn("EVENT_NAME: ${{ github.event_name }}", source)
        self.assertIn(
            "process.env.EVENT_NAME === 'push' ? 'chromium' : process.env.SELECTED",
            source,
        )
        for project in ("chromium", "firefox", "webkit-a", "webkit-b"):
            self.assertIn(f"project: '{project}'", source)


if __name__ == "__main__":
    unittest.main()
