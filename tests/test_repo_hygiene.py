"""Straznik higieny repo secret_whisper (unittest, stdlib).

Pilnuje, zeby w repo nie ladowaly artefakty srodowiska:
  - zadnych sledzonych plikow __pycache__ / *.pyc,
  - .gitignore musi pokrywac __pycache__, *.pyc i dist/.

Uruchomienie z repo root: python3 -m unittest discover -s tests -t . -v
"""
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def tracked_files() -> list[str]:
    out = subprocess.run(
        ["git", "ls-files"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    return [line.strip() for line in out.stdout.splitlines() if line.strip()]


class TestRepoHygiene(unittest.TestCase):
    def test_no_tracked_pycache_or_pyc(self):
        bad = [
            f for f in tracked_files()
            if "__pycache__" in f or f.endswith(".pyc")
        ]
        self.assertEqual(bad, [], f"sledzone artefakty pythona w repo: {bad}")

    def test_gitignore_covers_python_artifacts(self):
        gi = (ROOT / ".gitignore").read_text(encoding="utf-8")
        lines = {line.strip() for line in gi.splitlines() if line.strip() and not line.startswith("#")}
        self.assertIn("__pycache__/", lines)
        self.assertIn("*.pyc", lines)
        self.assertIn("dist/", lines)

    def test_ci_workflow_runs_unittest(self):
        wf = ROOT / ".github" / "workflows" / "tests.yml"
        self.assertTrue(wf.is_file(), "brak .github/workflows/tests.yml")
        body = wf.read_text(encoding="utf-8")
        self.assertIn("unittest discover", body)


if __name__ == "__main__":
    unittest.main()
