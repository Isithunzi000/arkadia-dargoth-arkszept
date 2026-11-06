import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = (ROOT / "index.ts").read_text(encoding="utf-8")


class TestCsprngGuard(unittest.TestCase):
    def test_adapter_nie_ma_zapasowej_pary_ani_puli_w_torze_kluczy(self):
        self.assertNotIn("spareKeyPair", SRC)
        self.assertNotIn("refillSpareKeyPair", SRC)
        self.assertNotIn("pool: entropyPool", SRC)
        self.assertNotIn("stirEntropy(", SRC)
        self.assertIn("const rb = randomBytesCsprng(32);", SRC)
        self.assertIn("rb.length !== 32", SRC)


if __name__ == "__main__":
    unittest.main()
