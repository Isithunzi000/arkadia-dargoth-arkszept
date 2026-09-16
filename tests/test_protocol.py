"""Straznik protokolu secret_whisper (unittest, stdlib).

Po fali "WIPE bez ACK": plugin nigdy nie wysyla niczego w reakcji na
odebrana wiadomosc. Z kodu musi zniknac cala maszyneria ACK.

Uruchomienie z repo root: python3 -m unittest discover -s tests -t . -v
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

BANNED = ["INNER_ACK", "pendingAck", "ackPrompt", "wipeLog", "pendingWipes",
          "registerControlEcho", "sendAck", "WIPE_ACK_TIMEOUT", "WIPE_LOG_MAX"]


class TestNoAckProtocol(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")

    def test_no_ack_machinery(self):
        for bad in BANNED:
            self.assertNotIn(bad, self.ts, f"index.ts nadal zawiera {bad}")


if __name__ == "__main__":
    unittest.main()

NOTICE_IN = "szepcze do Ciebie tajemnicza wiadomosc"
NOTICE_OUT = "Szepczesz do "
NOTICE_TAIL = "tajemnicza wiadomosc"
WAVE4_BANNED_TS = ["hideLineElement", "requestHideLine", "onRender",
                   "RenderableLine", "zaszyfrowana wiadomosc"]


class TestSecretNotices(unittest.TestCase):
    """Fala 4: szyfrogram znika z ekranu i logow (return null w triggerze),
    w zamian notka 'tajemnicza wiadomosc' - bez slowa 'zaszyfrowana',
    bo output.print laduje w logach sesji."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def test_notice_strings_in_wire(self):
        self.assertIn(NOTICE_IN, self.wire)
        self.assertIn(NOTICE_OUT, self.wire)
        self.assertIn(NOTICE_TAIL, self.wire)

    def test_index_uses_notices(self):
        self.assertIn("noticeIncoming", self.ts)
        self.assertIn("noticeEcho", self.ts)

    def test_hide_machinery_gone(self):
        # linie szyfrogramu sa odrzucane w triggerze (null), wiec chowanie
        # DOM po renderze to martwy kod - ma zniknac
        for bad in WAVE4_BANNED_TS:
            self.assertNotIn(bad, self.ts, f"index.ts nadal zawiera {bad}")


class TestEncryptToggle(unittest.TestCase):
    """Fala 5: checkbox 'Szyfruj szepty' per kontakt. RAM-only, zawsze
    domyslnie ON; wylacza TYLKO wychodzace szyfrowanie (WIPE zawsze
    szyfrowany); jawne szepty od takiego kontaktu lustrzane do popupu."""

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def test_flag_default_on(self):
        m = re.search(r"function newContact[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m)
        self.assertIn("encryptOut: true", m.group(0))

    def test_flag_not_serialized(self):
        # RAM-only: restart klienta = checkbox z powrotem ON
        self.assertNotIn("encryptOut: c.", self.ts)

    def test_checkbox_ui(self):
        self.assertIn("Szyfruj szepty", self.ts)
        self.assertIn("encryptCheck", self.ts)

    def test_whisper_command_helper(self):
        self.assertIn("whisperCommand", self.wire)
        self.assertIn("whisperCommand", self.ts)

    def test_wipe_always_encrypted(self):
        m = re.search(r"async function runWipe[\s\S]*?\n\}\n", self.ts)
        self.assertIsNotNone(m)
        self.assertNotIn("encryptOut", m.group(0))

    def test_plaintext_mirror(self):
        self.assertIn("findContactCi(sender)", self.ts)


class TestV2EngineCut(unittest.TestCase):
    """F2e2: index.ts przepiety na silnik WIRE-v2 (ContactMachine2 + Session2
    + entropia pkt. 9), a cala maszyneria v1 (PBKDF2/haslo/PBKDF2-klucz)
    wycieta zarowno z index.ts, jak i z wire.js."""

    V2_REQUIRED_TS = [
        "ContactMachine2", "clickPair", "clickAccept", "clickUnpair",
        "clickResetNotify", "makeKeygen2", "EntropyPool2", "armorPayload",
        "matchHeader2", "msgIdFromCounter", "parseFrame2", "sasFromFp8",
        "buildWipeHistoryInner", "MARKER2", "Sparuj", "Akceptuj",
        "Powiadom o resecie", "Zweryfikowano", "desync",
        "REASSEMBLY_MAX_BUFFERS_PER_CONTACT = 32",
        "maxBuffersPerBucket: REASSEMBLY_MAX_BUFFERS_PER_CONTACT",
        # kontrakt silnika: clickUnpair/clickResetNotify zwracaja {frame},
        # adapter MUSI destrukturyzowac (inaczej na drut leci zbrojony
        # obiekt JS zamiast ramki - zlapane dwuinstancyjnie w repo testy)
        "const { frame } = await c.machine.clickUnpair()",
        "const { frame } = c.machine.clickResetNotify()",
    ]
    V1_BANNED_TS = [
        "PBKDF2", "passphrase", "deriveKeyMaterial", "keyInput", "applyKey",
        "buildReqInner", "matchSecretHeader", "encryptInner", "decryptBlob",
        "aesKey", "fingerprint", "randAlpha", "allocMsgId", "makeReqId",
        '"123ABC"',
    ]
    V1_BANNED_WIRE = [
        '"123ABC"', "matchSecretHeader", "buildReqInner", "buildTextInner",
        "INNER_ACK", "INNER_WIPE", "INNER_TEXT",
    ]

    @classmethod
    def setUpClass(cls):
        cls.ts = (ROOT / "index.ts").read_text(encoding="utf-8")
        cls.wire = (ROOT / "wire.js").read_text(encoding="utf-8")

    def test_index_wired_to_v2_engine(self):
        for good in self.V2_REQUIRED_TS:
            self.assertIn(good, self.ts, f"index.ts nie zawiera wymaganego v2: {good}")

    def test_index_v1_machinery_gone(self):
        for bad in self.V1_BANNED_TS:
            self.assertNotIn(bad, self.ts, f"index.ts nadal zawiera v1: {bad}")

    def test_wire_v1_exports_gone(self):
        for bad in self.V1_BANNED_WIRE:
            self.assertNotIn(bad, self.wire, f"wire.js nadal zawiera v1: {bad}")
