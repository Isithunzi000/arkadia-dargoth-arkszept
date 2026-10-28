/**
 * arkszept E2E: kompozer, warstwy, TTL, emoji picker, bind nagrywania na
 * PRAWDZIWYM kliencie - do fali E4 pokryte tylko w vitest
 * (arkszept-kompozer / -emoji / -bind / -escape) i audycie F9 (audit-5,
 * eksploracyjnym, poza CI).
 *
 * Gracz A: Adam (kontakt: Bartek/bartka/bartkowi)
 * Gracz B: Bartek (kontakt: Adam/adama/adamowi)
 */
import {Browser, expect, test} from '@playwright/test';
import {
    addContact,
    arkszeptEngine,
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
    startPlayers,
} from './audit-helpers';

const SEND = `${POPUP} .arkszept-btn:has-text("Wyślij")`;
const ENCRYPT_LABEL = `${POPUP} .arkszept-encrypt`;

async function sendText(page: Player['page'], text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(SEND).click();
}

async function openSettings(page: Player['page']): Promise<void> {
    await gotoList(page);
    await page.locator(`${POPUP} .arkszept-settings-btn`).click({timeout: 15000});
    await page.locator(`${POPUP} .arkszept-settings`).waitFor({state: 'visible', timeout: 15000});
}

test.describe.serial('arkszept e2e: kompozer, warstwy, TTL, emoji, bind', () => {
    test.setTimeout(1_500_000);
    let browser2: Browser;
    let P: Record<'A' | 'B', Player>;

    test.beforeAll(async () => {
        browser2 = await launchGameBrowser({fakeMedia: true});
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

    test('01 stopka: checkboxy Szyfruj + Enter wysyla, Telepatia ZNIKNELA ze stopki', async () => {
        await expect(P.A.page.locator(`${POPUP} .arkszept-encrypt`)).toContainText('Szyfruj szepty');
        await expect(P.A.page.locator(`${POPUP} .arkszept-check`)).toContainText('Enter wysyła');
        // wiersz checkboxow stopki nie ma juz Telepatii (nosnik = chip)
        const checkRow = P.A.page.locator(`${POPUP} .arkszept-encrypt >> xpath=..`);
        await expect(checkRow).not.toContainText('Telepatia');
    });

    test('02 TTL: ⏱ otwiera presety, wybor 30 s -> chip w naglowku, persist po reboocie', async () => {
        await P.A.page.locator(`${POPUP} .arkszept-tool-ttl`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-ttl h3`)).toContainText('Znikające wiadomości');
        await expect(P.A.page.locator(`${POPUP} .arkszept-ttl-item`)).toHaveCount(5);
        await P.A.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: '30 sekund'}).click();
        await P.A.page.locator(`${POPUP} .arkszept-help-back`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-ttl-chip`)).toContainText('⏱ 30 sekund');
        // persist po reboocie
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        await expect(P.A.page.locator(`${POPUP} .arkszept-ttl-chip`)).toContainText('⏱ 30 sekund');
    });

    test('03 TTL na drucie: u B placeholder, klik odslania, po ~30 s znika u obu', async () => {
        test.setTimeout(1_500_000);
        await sendText(P.A.page, 'wiadomosc ktora zniknie');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('Znikająca wiadomość');
        }, {timeout: 30000}).toBe(true);
        // klik odsłania u B (odliczanie startuje od odczytania)
        await P.B.page.locator(`${POPUP} .arkszept-msg-timed`).first().click();
        await expect(P.B.page.locator(POPUP)).toContainText('wiadomosc ktora zniknie', {timeout: 15000});
        // wlasna kopia u A liczy od wyslania (realne wygasniecie ~30 s)
        await expect(P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'wiadomosc ktora zniknie'}))
            .toHaveCount(0, {timeout: 45000});
        await pumpAll(P.A, P.B);
        await expect(P.B.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'wiadomosc ktora zniknie'}))
            .toHaveCount(0, {timeout: 45000});
        // wylacz TTL na kolejne testy
        await P.A.page.locator(`${POPUP} .arkszept-ttl-chip`).click();
        await P.A.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: 'Wyłączone'}).click();
        await P.A.page.locator(`${POPUP} .arkszept-help-back`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-ttl-chip`)).toHaveClass(/arkszept-hidden/);
    });

    test('04 emoji picker: panel z szukajka, wstawia NA KURSORZE, fokus wraca, Esc zamyka panel nie okno', async () => {
        await P.A.page.locator(`${POPUP} textarea`).fill('ab');
        // kursor po 'a'
        await P.A.page.locator(`${POPUP} textarea`).evaluate((el: HTMLTextAreaElement) => {
            el.selectionStart = 1;
            el.selectionEnd = 1;
            el.focus();
        });
        await P.A.page.locator(`${POPUP} .arkszept-tool-emoji`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-emoji-panel`)).toBeVisible();
        await expect(P.A.page.locator(`${POPUP} .arkszept-emoji-search`)).toBeVisible();
        await P.A.page.locator(`${POPUP} .arkszept-emoji-item`, {hasText: '😀'}).first().click();
        const val = await P.A.page.locator(`${POPUP} textarea`).inputValue();
        expect(val, 'emoji wstawione na kursorze').toBe('a😀b');
        // panel zostaje otwarty po wyborze; Esc zamyka TYLKO panel
        await expect(P.A.page.locator(`${POPUP} .arkszept-emoji-panel`)).toBeVisible();
        await P.A.page.keyboard.press('Escape');
        await expect(P.A.page.locator(`${POPUP} .arkszept-emoji-panel`)).toHaveCount(0);
        await expect(P.A.page.locator(POPUP), 'popup zostaje otwarty').toBeVisible();
        await P.A.page.locator(`${POPUP} textarea`).fill('');
    });

    test('05 szukajka emoji filtruje po polskiej nazwie', async () => {
        await P.A.page.locator(`${POPUP} .arkszept-tool-emoji`).click();
        await P.A.page.locator(`${POPUP} .arkszept-emoji-search`).fill('serce');
        await expect(P.A.page.locator(`${POPUP} .arkszept-emoji-item`, {hasText: '❤️'}).first()).toBeVisible();
        await expect(P.A.page.locator(`${POPUP} .arkszept-emoji-item`, {hasText: '😀'})).toHaveCount(0);
        if (await P.A.page.locator(`${POPUP} .arkszept-emoji-panel`).isVisible().catch(() => false)) {
            await P.A.page.keyboard.press('Escape');
        }
    });

    test('06 ostatnio uzywane: wybrane emoji na gorze, persist po reboocie', async () => {
        await P.A.page.locator(`${POPUP} .arkszept-tool-emoji`).click();
        await P.A.page.locator(`${POPUP} .arkszept-emoji-item`, {hasText: '🔥'}).first().click();
        await P.A.page.keyboard.press('Escape');
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-tool-emoji`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-emoji-recent`)).toContainText('🔥', {timeout: 15000});
        await P.A.page.keyboard.press('Escape');
    });

    test('07 emoji z pickera leci E2E jako UTF-8 po szyfrze (zero jawnego na drucie)', async () => {
        await P.A.page.locator(`${POPUP} textarea`).fill('ognisko przy obozie ');
        await P.A.page.locator(`${POPUP} .arkszept-tool-emoji`).click();
        await P.A.page.locator(`${POPUP} .arkszept-emoji-item`, {hasText: '🔥'}).first().click();
        await P.A.page.keyboard.press('Escape');
        await P.A.page.locator(SEND).click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('ognisko przy obozie 🔥');
        }, {timeout: 30000}).toBe(true);
        const cmds = (await rawGameCommands(P.A.page)).filter((w) => /^szepnij/i.test(w));
        const last = cmds[cmds.length - 1]; // ostatni SZEPT (nie szum GMCP)
        expect(last).toContain('123ABD');
        expect(last).not.toContain('🔥');
    });

    test('08 bind nagrywania: key-capture CTRL+V, bind otwiera/zamyka nagrywanie, wyczysc', async () => {
        test.skip(arkszeptEngine() === 'webkit',
            'PW-webkit: brak fake mic i MediaRecorder (sonda E0 2026-09-22)');
        await openSettings(P.A.page);
        await expect(P.A.page.locator(`${POPUP} .arkszept-bind-label`).first()).toContainText('brak');
        await P.A.page.locator(`${POPUP} .arkszept-bind-set`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-bind-label`).first())
            .toContainText('naciśnij kombinację');
        // capture: CTRL+V zapisany
        await P.A.page.keyboard.press('Control+v');
        await expect(P.A.page.locator(`${POPUP} .arkszept-bind-label`).first()).toContainText('CTRL+V');
        await P.A.page.locator(`${POPUP} .arkszept-settings-back`).click();
        await openConversation(P.A.page, 'Bartek');
        // bind otwiera nagrywanie (bramka mic przeszla - fake mic)
        await P.A.page.keyboard.press('Control+v');
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 15000});
        // 2 s tonu z fake urzadzenia - za krotkie nagranie = "za cicho"
        await P.A.page.waitForTimeout(2000);
        // bind zamyka nagrywanie -> podglad
        await P.A.page.keyboard.press('Control+v');
        await expect(P.A.page.locator(`${POPUP} .arkszept-vos-preview`)).toBeVisible({timeout: 30000});
        await P.A.page.locator(`${POPUP} .arkszept-vos-preview button:has-text("Anuluj")`).click();
        // klawisz bez modyfikatora w polu tekstowym NIE odpala
        await P.A.page.locator(`${POPUP} textarea`).click();
        await P.A.page.keyboard.type('v');
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).not.toContainText('Nagrywanie');
        // wyczysc bind: CTRL+V przestaje dzialac
        await openSettings(P.A.page);
        await P.A.page.locator(`${POPUP} .arkszept-bind-clear`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-bind-label`).first()).toContainText('brak');
        await P.A.page.locator(`${POPUP} .arkszept-settings-back`).click();
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.keyboard.press('Control+v');
        await P.A.page.waitForTimeout(500);
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).not.toContainText('Nagrywanie');
    });

    test('09 Esc warstwy na zywym kliencie: menu znika (okno zostaje); bez warstw Esc zamyka popup', async () => {
        // menu kontaktu
        await P.A.page.locator(`${POPUP} .arkszept-menu-btn`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-menu`)).toBeVisible();
        await P.A.page.keyboard.press('Escape');
        await expect(P.A.page.locator(`${POPUP} .arkszept-menu`)).toHaveCount(0);
        await expect(P.A.page.locator(POPUP), 'popup zostaje po Esc na menu').toBeVisible();
        // bez warstw: Esc dociera do klienta i zamyka popup
        await P.A.page.keyboard.press('Escape');
        await expect(P.A.page.locator(POPUP), 'bez warstw popup zamyka sie').not.toBeVisible({timeout: 15000});
        // reopen aliasem
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
    });

    test('10 ustawienia: autoplay glosowek OFF persystuje; bez notki THIRD-PARTY (W3d)', async () => {
        await openSettings(P.A.page);
        const autoBox = P.A.page.locator(`${POPUP} .arkszept-settings label:has-text("Automatyczne odtwarzanie") input[type=checkbox]`);
        await expect(autoBox).toBeChecked();
        await autoBox.uncheck();
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Automatyczne odtwarzanie wyłączone');
        await expect(P.A.page.locator(`${POPUP} .arkszept-settings-note`), 'notka THIRD-PARTY usunieta (W3d)').toHaveCount(0);
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openSettings(P.A.page);
        await expect(
            P.A.page.locator(`${POPUP} .arkszept-settings label:has-text("Automatyczne odtwarzanie") input[type=checkbox]`),
            'autoplay OFF przezywa reboot',
        ).not.toBeChecked();
        // przywroc ON na wypadek kolejnych fal
        await P.A.page.locator(`${POPUP} .arkszept-settings label:has-text("Automatyczne odtwarzanie") input[type=checkbox]`).check();
        await P.A.page.locator(`${POPUP} .arkszept-settings-back`).click();
    });

    test('11 4.0.9: emoji gate — niesparowany = disabled + tooltip, OFF szyfru = disabled', async () => {
        // fala 4.0.9 pkt 2: bez sparowania zwyklym szeptem emoji nie pojdzie,
        // wiec picker ma byc zablokowany z wyjasniajacym tooltip
        await addContact(P.A.page, 'Czarek', 'czarka', 'czarkowi');
        await openConversation(P.A.page, 'Czarek');
        const emoji = P.A.page.locator(`${POPUP} .arkszept-tool-emoji`);
        await expect(emoji).toBeDisabled();
        expect(await emoji.getAttribute('title'))
            .toContain('Emoji wymagają szyfrowania — sparuj kontakt, aby używać');
        // sprzatanie Czarka
        await clickMenuItem(P.A.page, 'Usuń kontakt');
        await P.A.page.locator(`${POPUP} .arkszept-inline .arkszept-icon-btn`, {hasText: 'Usuń'}).click();
        await openConversation(P.A.page, 'Bartek');
        // sparowany, ale Szyfruj OFF = emoji tez gate'owane (inny tooltip)
        await P.A.page.locator(`${ENCRYPT_LABEL} input[type=checkbox]`).uncheck();
        const emoji2 = P.A.page.locator(`${POPUP} .arkszept-tool-emoji`);
        await expect(emoji2).toBeDisabled();
        expect(await emoji2.getAttribute('title'))
            .toContain('Emoji działają tylko przy szyfrowaniu — włącz „Szyfruj szepty”');
        await P.A.page.locator(`${ENCRYPT_LABEL} input[type=checkbox]`).check();
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-emoji`)).toBeEnabled();
    });

    test('12 4.0.9: TTL — drugi klik w ⏱ zamyka panel (toggle jak ustawienia)', async () => {
        await P.A.page.locator(`${POPUP} .arkszept-tool-ttl`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-ttl h3`))
            .toContainText('Znikające wiadomości');
        // drugi klik = zamkniecie (parzystosc jak ⚙ i chipa TTL), nie martwy klik
        await P.A.page.locator(`${POPUP} .arkszept-tool-ttl`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-ttl`)).toHaveCount(0);
    });

    test('13 W32: panel emoji jako overlay - layout historii nietkniety, kotwica nad przyciskiem', async () => {
        // 4.0.14: panel emoji nie jest juz doklejany inline (rozpychal
        // kompozer i historie w malym oknie) - renderuje sie w overlay
        // hoscie absolutnym, kotwiczonym nad przyciskiem emoji.
        const history = P.A.page.locator(`${POPUP} .arkszept-history`);
        const histBefore = await history.boundingBox();
        await P.A.page.locator(`${POPUP} .arkszept-tool-emoji`).click();
        const panel = P.A.page.locator(`${POPUP} .arkszept-emoji-panel`);
        await expect(panel).toBeVisible();
        // struktura: panel w overlay hoscie, poza przeplywem layoutu
        const info = await panel.evaluate((el) => ({
            parentClass: el.parentElement?.className ?? '',
            position: getComputedStyle(el).position,
        }));
        expect(info.parentClass, 'rodzic panelu = overlay host').toContain('arkszept-emoji-host');
        expect(info.position, 'panel poza przeplywem (absolute)').toBe('absolute');
        // historia nie skurczyla sie po otwarciu (stary inline panel ja rozpychal)
        const histAfter = await history.boundingBox();
        expect(histAfter?.y, 'pozycja historii bez zmian').toBe(histBefore?.y);
        expect(histAfter?.height, 'wysokosc historii bez zmian').toBe(histBefore?.height);
        // kotwica: panel NAD przyciskiem emoji, lewa krawedz rowno z lewa
        // przycisku (4.0.15b: kotwica do prawej wypychala panel poza waski
        // popup); panel w calosci wewnatrz roota (clamp 4.0.15b/c)
        const btnBox = await P.A.page.locator(`${POPUP} .arkszept-tool-emoji`).boundingBox();
        const panelBox = await panel.boundingBox();
        const rootBox = await P.A.page.locator(POPUP).boundingBox();
        expect(panelBox!.y + panelBox!.height, 'panel konczy sie nad przyciskiem')
            .toBeLessThanOrEqual(btnBox!.y + 2);
        expect(Math.abs(panelBox!.x - btnBox!.x),
            'lewa krawedz panelu rowno z lewym bokiem przycisku').toBeLessThanOrEqual(2);
        expect(panelBox!.y, 'panel nie wchodzi pod suffit roota')
            .toBeGreaterThanOrEqual(rootBox!.y - 2);
        // zamkniecie toggle'em: host pusty, layout dalej nietkniety
        await P.A.page.locator(`${POPUP} .arkszept-tool-emoji`).click();
        await expect(panel).toHaveCount(0);
        const histClosed = await history.boundingBox();
        expect(histClosed?.height, 'historia po zamknieciu bez zmian').toBe(histBefore?.height);
    });
});
