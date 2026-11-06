/**
 * arkszept E2E: telepatia (nosnik "pomysl do <dopelniacz>", cap 2 linii,
 * linie bledow gry) na PRAWDZIWYM kliencie - do fali E2 pokryte tylko w
 * vitest (arkszept-formy-telepatia, arkszept-telepatia-limity, kompozer).
 *
 * Relay (audit-helpers startPlayers) obsluguje "pomysl do" jak prawdziwy
 * serwer: wzor zdalny "W twoim umysle rozbrzmiewa glos <dop. nadawcy>:",
 * echo "Myslisz do <Dop.>: ..." z kapitalizacja i kropka, cel nieznany ->
 * "Wydaje sie, ze nikt cie nie uslyszal."
 *
 * Gracz A: Adam (kontakt: Bartek/bartka/bartkowi)
 * Gracz B: Bartek (kontakt: Adam/adama/adamowi)
 */
import {Browser, expect, test} from '@playwright/test';
import {
    addContact,
    clickMenuItem,
    gotoList,
    launchGameBrowser,
    openConversation,
    openPopup,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rawGameCommands,
    rebootPlayer,
    sentWhisperCount,
    startPlayers,
} from './audit-helpers';
import {pushText} from './support/mocks';

const OUTPUT = '#main_text_output_msg_wrapper';
const SEND = `${POPUP} .arkszept-send`;

async function sendText(page: Player['page'], text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(SEND).click();
}

// przelacz nosnik kontaktu chipem w naglowku rozmowy
async function setBearer(page: Player['page'], bearer: 'Szept' | 'Telepatia'): Promise<void> {
    await page.locator(`${POPUP} .arkszept-bearer-chip`).click({timeout: 15000});
    await page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("${bearer}")`).click({timeout: 15000});
    await expect(page.locator(`${POPUP} .arkszept-bearer-chip`)).toContainText(bearer, {timeout: 15000});
}

test.describe.serial('arkszept e2e: telepatia (dwaj gracze)', () => {
    test.setTimeout(1_500_000);
    let browser2: Browser;
    let P: Record<'A' | 'B', Player>;

    test.beforeAll(async () => {
        browser2 = await launchGameBrowser({});
        P = (await startPlayers(browser2, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ], {importZip: true})) as Record<'A' | 'B', Player>;
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta`).click({timeout: 15000});
        await pumpAll(P.A, P.B);
        await openConversation(P.B.page, 'Adam');
        await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 15000});
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.A.page)).includes('Sparowano z Bartek');
        }, {timeout: 30000}).toBe(true);
        await openConversation(P.A.page, 'Bartek');
    });

    test.afterAll(async () => {
        if (browser2) await browser2.close();
    });

    test('01 W3a: brak master toggla - Telepatia zawsze enabled, ustawienia bez wiersza', async () => {
        await expect(P.A.page.locator(`${POPUP} .arkszept-bearer-chip`)).toContainText('Szept');
        await P.A.page.locator(`${POPUP} .arkszept-bearer-chip`).click();
        await expect(
            P.A.page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("Telepatia")`),
            'Telepatia zawsze wybieralna (W3a)',
        ).toBeEnabled();
        await P.A.page.keyboard.press('Escape');
        // ustawienia nie maja juz wiersza telepatii
        await gotoList(P.A.page);
        await P.A.page.locator(`${POPUP} .arkszept-settings-btn`).click({timeout: 15000});
        await expect(
            P.A.page.locator(`${POPUP} .arkszept-settings`),
        ).not.toContainText('Telepatia');
        await P.A.page.locator(`${POPUP} .arkszept-settings-back`).click();
    });

    test('02 W3a: nosnik sesyjny - telepatia NIE przezywa reloadu, chip wraca na Szept', async () => {
        // W3a: chip chowany bez aktywnego kontaktu - test 01 konczy
        // w ustawieniach/liste, wiec najpierw wracamy do rozmowy
        await openConversation(P.A.page, 'Bartek');
        await setBearer(P.A.page, 'Telepatia');
        await expect(P.A.page.locator(`${POPUP} .arkszept-bearer-chip`)).toContainText('Telepatia');
        // telepatia = czasowy bonus w grze: reload wraca na szept, ale
        // pozycja w menu zostaje wybieralna (bez master toggla)
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        await expect(
            P.A.page.locator(`${POPUP} .arkszept-bearer-chip`),
            'po reloadzie nosnik = szept (sesyjny, W3a)',
        ).toContainText('Szept');
        await P.A.page.locator(`${POPUP} .arkszept-bearer-chip`).click();
        await expect(
            P.A.page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("Telepatia")`),
        ).toBeEnabled();
        await P.A.page.keyboard.press('Escape');
    });

    test('03 szyfrowana telepatia E2E: drut "pomysl do", marker, B dekoduje, wynik wyslano', async () => {
        await setBearer(P.A.page, 'Telepatia');
        const szepy0 = (await rawGameCommands(P.A.page)).filter((w) => /^szepnij/i.test(w)).length;
        await sendText(P.A.page, 'mysl strategiczna');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('mysl strategiczna');
        }, {timeout: 30000}).toBe(true);
        // drut: pomysl do <dopelniacz>, zbrojone (marker), zero jawnego tekstu
        const cmds = await rawGameCommands(P.A.page);
        const tele = cmds.filter((w) => /^pomysl do bartka/i.test(w));
        expect(tele.length, 'jedna ramka telepatii na drucie').toBe(1);
        expect(tele[0]).toContain('123ABD');
        expect(tele[0]).not.toContain('mysl strategiczna');
        expect(cmds.filter((w) => /^szepnij/i.test(w)).length,
            'telepatia NIE idzie szeptem').toBe(szepy0);
        // Wpis nadawcy ma wynik wysłania; brak oznaczenia błędu.
        expect(await popupHistoryText(P.A.page)).not.toContain('(nie wysłano)');
    });

    // cap liczy LINIE PROTOKOLOWE z bajtow (estimateMsgLines, CHUNK_SIZE
    // 3736 b32 -> kubelek ~2309 B tekstu przy TTL off), nie znaki \n:
    // 400 B -> 1/2, 3000 B -> 2/2, 5000 B -> 3/2
    const T1 = 'x'.repeat(400);
    const T2 = 'x'.repeat(3000);
    const T3 = 'x'.repeat(5000);

    test('04 cap 2 linii: tekst na 3 linie protokolowe odrzucany (Wyslij disabled, zero ramek), 2 linie przechodza', async () => {
        const sent0 = await sentWhisperCount(P.A.page);
        await P.A.page.locator(`${POPUP} textarea`).fill(T3);
        await expect(P.A.page.locator(SEND), 'Wyslij disabled przy 3/2').toBeDisabled({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-line-counter`)).toContainText('3/2');
        await pumpAll(P.A, P.B);
        expect(await sentWhisperCount(P.A.page), 'zero komend na drucie przy przekroczeniu').toBe(sent0);
        // 2 linie = gorna granica capu; szept NIE jest objety (drut 3 linie)
        await P.A.page.locator(`${POPUP} textarea`).fill(T2);
        await expect(P.A.page.locator(SEND)).toBeEnabled({timeout: 15000});
        await P.A.page.locator(SEND).click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes(T2.slice(0, 60));
        }, {timeout: 30000}).toBe(true);
    });

    test('05 licznik linii: 1/2 dim, 2/2 accent, 3/2 danger; powrot do szeptu chowa licznik', async () => {
        const counter = P.A.page.locator(`${POPUP} .arkszept-line-counter`);
        await P.A.page.locator(`${POPUP} textarea`).fill(T1);
        await expect(counter).toContainText('linie: 1/2', {timeout: 15000});
        await expect(counter).not.toHaveClass(/arkszept-accent-text/);
        await P.A.page.locator(`${POPUP} textarea`).fill(T2);
        await expect(counter).toContainText('linie: 2/2');
        await expect(counter).toHaveClass(/arkszept-accent-text/);
        await P.A.page.locator(`${POPUP} textarea`).fill(T3);
        await expect(counter).toContainText('linie: 3/2');
        await expect(counter).toHaveClass(/arkszept-danger-text/);
        // przelaczenie nosnika na szept chowa licznik i odblokowuje Wyslij
        await setBearer(P.A.page, 'Szept');
        await expect(counter).toHaveClass(/arkszept-hidden/);
        await expect(P.A.page.locator(SEND)).toBeEnabled();
        await P.A.page.locator(`${POPUP} textarea`).fill('');
        await setBearer(P.A.page, 'Telepatia');
    });

    test('06 telepatia 1:1: picker Do: tylko biezacy kontakt z notka', async () => {
        await P.A.page.locator(`${POPUP} .arkszept-do-btn`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-picker-radio`)).toContainText('Bieżący kontakt (Bartek)');
        await expect(P.A.page.locator(`${POPUP} .arkszept-picker-radio`)).toBeDisabled();
        await expect(P.A.page.locator(`${POPUP} .arkszept-picker-note`))
            .toContainText('Telepatia jest 1:1');
        await P.A.page.keyboard.press('Escape');
    });

    test('07 nosnik telepatia na kontakcie: ramki parowania i tak ida szepnij', async () => {
        // nowy, niesparowany kontakt z nosnikiem telepatia (telepatia
        // wymaga kluczy, wiec parowanie zawsze szeptem)
        await addContact(P.A.page, 'Czarek', 'czarka', 'czarkowi');
        await openConversation(P.A.page, 'Czarek');
        await setBearer(P.A.page, 'Telepatia');
        const cmds0 = (await rawGameCommands(P.A.page)).length;
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`).first().click({timeout: 15000});
        await pumpAll(P.A, P.B);
        const nowe = (await rawGameCommands(P.A.page)).slice(cmds0);
        expect(nowe.some((w) => /^szepnij czarkowi/i.test(w) && w.includes('123ABD')),
            'oferta parowania poszla szepnij (nie pomysl do)').toBe(true);
        expect(nowe.some((w) => /^pomysl do/i.test(w)), 'zero ramek telepatii przy parowaniu').toBe(false);
        // sprzatanie: usun kontakt Czarek (menu -> Usun kontakt -> Usun;
        // przeplyw inline jak w arkszept.spec 13)
        await clickMenuItem(P.A.page, 'Usuń kontakt');
        await expect(P.A.page.locator(POPUP)).toContainText('Usunąć kontakt Czarek?');
        await P.A.page.locator(`${POPUP} .arkszept-inline .arkszept-del-contact`, {hasText: 'Usuń'}).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-contact-row`)).toHaveCount(1);
    });

    test('08 offline: "Wydaje sie, ze nikt cie nie uslyszal." -> Nie wyslano offline', async () => {
        // wysylka BEZ pompy (gra nie dostarcza); wstrzykujemy linie bledu
        // w oknie czasowym (jak prawdziwy serwer przy offline)
        await sendText(P.A.page, 'tele offline sonda');
        await pushText(P.A.page, 'Wydaje sie, ze nikt cie nie uslyszal.');
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Nie wysłano — rozmówca niedostępny (offline?)', {timeout: 15000});
        // linia bledu znika z ekranu gry (adapter ja lyka)
        await expect(P.A.page.locator(OUTPUT)).not.toContainText('Wydaje sie, ze nikt cie nie uslyszal.');
    });

    test('09 euforia: "Pomysl sobie [co] ?" -> Nie wyslano inactive; "Euforia mija" -> status info, linia zostaje', async () => {
        await sendText(P.A.page, 'tele euforia sonda');
        await pushText(P.A.page, 'Pomysl sobie [co] ?');
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Nie wysłano — telepatia nie działa (przełącz nośnik na szept)', {timeout: 15000});
        // wygasniecie euforii: zdarzenie async, linia ZOSTAJE na ekranie
        await pushText(P.A.page, 'Euforia mija, a twoj umysl znowu zamyka sie w sobie.');
        // B4.1: handler wygasniecia euforii usuniety - status nietkniety
        // (linie gry zostaja, nośnik nie jest automatycznie przełączany)
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Nie wysłano — telepatia nie działa', {timeout: 15000});
        await expect(P.A.page.locator(OUTPUT))
            .toContainText('Euforia mija, a twoj umysl znowu zamyka sie w sobie.');
    });

    test('10 telepatia od nieznanego nadawcy: linia zostaje w oknie, zero wpisu w popupie', async () => {
        const hist0 = await popupHistoryText(P.A.page);
        await pushText(P.A.page, 'W twoim umysle rozbrzmiewa glos xenixa: obca mysl');
        await P.A.page.waitForTimeout(500);
        // linia zostaje na ekranie gry (nie jest nasza)
        await expect(P.A.page.locator(OUTPUT)).toContainText('xenixa');
        // zero reakcji w popupie
        expect(await popupHistoryText(P.A.page)).toBe(hist0);
    });

    test('11 brak echa: wpis zostaje wyslany takze po uplywie okna korelacji', async () => {
        await sendText(P.A.page, 'tele timeout sonda');
        // Zero pompy: echo nigdy nie przychodzi. Brak echa nie jest bledem
        // transportu i nie moze zmienic lokalnego wyniku wysylki.
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'tele timeout sonda'}).first();
        await expect(msg).not.toContainText('(nie wysłano)');
        await P.A.page.waitForTimeout(6500);
        await expect(msg).not.toContainText('(nie wysłano)');
    });
});
