"""Testy statyczne: A1+A2 - kluczowanie pendingSends per kontakt i namespace kontrolek.

A1: pendingSends kluczowany "nazwa:msgId" (helper pendingKey), rozwiązywanie
    kontaktu po dopełniaczu/miejscowniku + fallback skanem z wymogiem jednoznaczności.
A2: ramki kontrolne (register/discard/matchEcho) pod przedrostkiem "ctl:".
Uruchomienie: python3 -m unittest tests.test_pending_sends -v
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = (ROOT / "index.ts").read_text(encoding="utf-8")


def fn_body(name: str) -> str:
    m = re.search(r"function " + re.escape(name) + r"\([^)]*\)[^{]*\{", SRC)
    if not m:
        return ""
    depth = 0
    for i in range(m.end() - 1, len(SRC)):
        if SRC[i] == "{":
            depth += 1
        elif SRC[i] == "}":
            depth -= 1
            if depth == 0:
                return SRC[m.start():i + 1]
    return ""


class TestPendingSendsKeyedByContact(unittest.TestCase):
    """A1: klucz pendingKey = "nazwa:msgId" w set/get/delete."""

    def test_pendingkey_helper_exists(self):
        body = fn_body("pendingKey")
        self.assertNotEqual(body, "", "brak pendingKey")
        self.assertIn('":"', body, 'pendingKey musi łączyć przez ":"')

    def test_set_only_keyed_args(self):
        sets_all = re.findall(r"pendingSends\.set\(", SRC)
        self.assertEqual(len(sets_all), 1, "jedyny set: bezkolizyjna rejestracja")
        register = fn_body("registerPendingSend")
        self.assertIn("pendingSends.set(key, record)", register)
        for name in ("sendText", "sendMulticastLeg"):
            body = fn_body(name)
            self.assertIn("registerPendingSend(", body)
            self.assertNotIn("pendingSends.set(", body)
        bare = re.findall(r"pendingSends\.set\(\s*msgId", SRC)
        self.assertEqual(bare, [], "pendingSends.set(msgId, ...) - klucz bez kontaktu")
        self.assertGreaterEqual(SRC.count("pendingKey("), 4,
                                "pendingKey: definicja + resolvePendingKey + 2 rejestracje")

    def test_get_delete_only_with_pendingkey(self):
        bare_get = re.findall(r"pendingSends\.get\(\s*msgId", SRC)
        bare_del = re.findall(r"pendingSends\.delete\(\s*msgId", SRC)
        self.assertEqual(bare_get, [], "bare pendingSends.get(msgId)")
        self.assertEqual(bare_del, [], "bare pendingSends.delete(msgId)")
        self.assertTrue(re.search(r"pendingKey\(", fn_body("sendText") + fn_body("sendMulticastLeg")))


class TestEchoResolution(unittest.TestCase):
    """A1: kontakt z echa przez dopełniacz/miejscownik + jednoznaczny fallback."""

    def test_find_by_dative_exists(self):
        body = fn_body("findByDative")
        self.assertNotEqual(body, "", "brak findByDative")
        self.assertIn(".dative", body)

    def test_resolver_uses_cases(self):
        body = fn_body("resolvePendingKey")
        self.assertNotEqual(body, "", "brak resolvePendingKey")
        self.assertIn("findByGenitive(", body)
        self.assertIn("findByDative(", body)
        self.assertIn('":" + msgId', body, "fallback skanem po sufiksie :msgId")
        self.assertIn("=== 1", body, "fallback wymaga jednoznaczności")

    def test_handle_echo_uses_resolver(self):
        body = fn_body("handleEcho")
        self.assertNotEqual(body, "", "brak handleEcho")
        self.assertIn("resolvePendingKey(", body)


class TestControlEchoNamespace(unittest.TestCase):
    """A2: register/discard/matchEcho wyłącznie przez ctlKey(...)."""

    def test_no_bare_register_discard(self):
        bad = re.findall(r"controlEcho\.(?:register|discard)\((?!ctlKey\()", SRC)
        self.assertEqual(bad, [], f"wywołania bez ctlKey: {bad}")

    def test_no_bare_match_echo(self):
        bad = re.findall(r"controlEcho\.matchEcho\((?!ctlKey\()", SRC)
        self.assertEqual(bad, [], f"matchEcho bez ctlKey: {bad}")

    def test_control_checked_before_pending(self):
        body = fn_body("handleEcho")
        i_ctl = body.find("controlEcho.matchEcho(")
        i_pen = body.find("pendingSends.get(")
        self.assertGreaterEqual(i_ctl, 0)
        self.assertGreaterEqual(i_pen, 0)
        self.assertLess(i_ctl, i_pen,
                        "kontrolka musi być sprawdzana PRZED pendingSends")

    def test_ctlkey_helper_exists(self):
        body = fn_body("ctlKey")
        self.assertNotEqual(body, "", "brak ctlKey")
        self.assertIn('"ctl:"', body)


class TestLocalSendResult(unittest.TestCase):
    """Echo zamyka korelacje, ale nigdy nie ustala wyniku wysylki."""

    def test_text_jest_wyslany_po_transporcie(self):
        body = fn_body("sendText")
        self.assertIn("entry.status = result.status", body)
        self.assertLess(body.index("await sendFrameLines"), body.index("entry.status = result.status"))
        self.assertLess(body.index("if (!result.ok)"), body.index("entry.expiresAt"))
        timer_start = body.index("const timer = window.setTimeout")
        timer_body = body[timer_start:timer_start + 260]
        self.assertIn("pendingSends.delete(pKey)", timer_body)
        self.assertNotIn(".status", timer_body)

    def test_echo_nie_zmienia_statusu(self):
        body = fn_body("handleEcho")
        self.assertNotIn(".status =", body)
        self.assertNotIn("onDone", body)

    def test_multicast_ma_trzy_koncowe_wyniki(self):
        aggregate = fn_body("mcAggregate")
        for status in ('"wyslano"', '"wyslano-czesciowo"', '"nie-wyslano"'):
            self.assertIn(status, aggregate)
        leg = fn_body("sendMulticastLeg")
        self.assertIn("leg.status = result.status", leg)
        self.assertNotIn("onDone", leg)


if __name__ == "__main__":
    unittest.main()
