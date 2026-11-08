"""Deterministyczne odpowiedzi bledow gry w scenariuszach E2E.

Odmowa serwera musi nastapic po zarejestrowaniu wlasciwej operacji i przed
zakonczeniem jej transportu. Reczne wpisywanie bledu po kliknieciu jest
wyscigiem: moze trafic do wczesniejszej wiadomosci albo po lokalnym sukcesie.
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(relative):
    return (ROOT / relative).read_text(encoding="utf-8")


def scenario(source, marker):
    start = source.index(marker)
    end = source.find("\n    test(", start + len(marker))
    return source[start:] if end < 0 else source[start:end]


class TestE2EErrorInjection(unittest.TestCase):
    def test_mock_odrzuca_kolejny_szept_w_trakcie_send(self):
        source = read("e2e/support/mocks.ts")
        self.assertIn("let rejectNextWhisper: string | true | null = null;", source)
        self.assertIn("globalScope.__rejectNextWhisper = (commandFragment?: string) => {", source)
        send = source[source.index("            send(message: string)"):source.index("            close()")]
        self.assertIn("const rejection = rejectNextWhisper;", send)
        self.assertIn("rejection === true || command.toLowerCase().includes(rejection.toLowerCase())", send)
        self.assertIn("rejectNextWhisper = null;", send)
        self.assertIn("globalScope.__pushText('Szepnij komu co?', 'comm');", send)
        helper = source[source.index("export async function rejectNextWhisper"):]
        self.assertIn("globalScope.__rejectNextWhisper(fragment);", helper)
        self.assertIn("}, commandFragment);", helper)

    def test_delete_1_na_1_uzbraja_blad_przed_kliknieciem(self):
        body = scenario(read("e2e/arkszept.spec.ts"), "test('22 ")
        arm = body.index("await rejectNextWhisper(pageA);")
        click = body.index('button:has-text("Usuń u obu stron")')
        self.assertLess(arm, click)
        self.assertNotIn("await pushText(pageA, 'Szepnij komu co?');", body)

    def test_delete_multicast_uzbraja_blad_przed_kliknieciem(self):
        body = scenario(read("e2e/multicast.spec.ts"), "test('16 ")
        arm = body.index("await rejectNextWhisper(P.A.page);")
        click = body.index("await rowB.locator('.arkszept-mc-del').click")
        self.assertLess(arm, click)
        self.assertNotIn("await pushText(P.A.page, 'Szepnij komu co?');", body)

    def test_oferta_uzbraja_blad_przed_kliknieciem(self):
        body = scenario(read("e2e/parowanie-blad.spec.ts"), "test('01 ")
        arm = body.index("await rejectNextWhisper(P.A.page);")
        click = body.index(".first().click({timeout: 15000})")
        self.assertLess(arm, click)
        self.assertNotIn("await pushText(P.A.page, 'Szepnij komu co?');", body)

    def test_komunikat_entropii_jest_zgodny_z_kodem(self):
        index = read("index.ts")
        message = index.split('const MSG_KEYGEN_FAIL = "', 1)[1].split('"', 1)[0]
        scenario_source = read("e2e/entropia.spec.ts")
        self.assertIn(f".toContainText('{message}'", scenario_source)

    def test_blad_drugiej_nogi_jest_wstrzykiwany_do_jej_komendy(self):
        body = scenario(read("e2e/multicast.spec.ts"), "test('04 ")
        arm = body.index("await rejectNextWhisper(P.A.page, 'czeslawowi');")
        send = body.index("await sendText(P.A.page, 'nocna zmiana posterunku');")
        self.assertLess(arm, send, "odmowa drugiej nogi musi byc uzbrojona przed wysylka")
        self.assertNotIn("await pushText(P.A.page, 'Szepnij komu co?');", body)



if __name__ == "__main__":
    unittest.main()
