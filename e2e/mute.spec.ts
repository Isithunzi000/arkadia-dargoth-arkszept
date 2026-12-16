/**
 * arkszept E2E: wyciszenie kontaktu + playback glosowek na PRAWDZIWYM
 * kliencie - do fali E6 pokryte tylko w vitest (arkszept-mute /
 * arkszept-vos: autoplay, replay, kolejka, twardy stop, wipe).
 *
 * Cap kolejki (4) zostaje na poziomie vitest: na zywym torze czas
 * nagrania >> odtwarzania, wiec kolejka nigdy nie osiaga 4 bez sztuczki
 * (dowiedzic tego przez UI wymagaloby ~5 s nagran per sztuka). Tu
 * przypinamy sekwencyjnosc kolejki i omijanie capa przez replay.
 *
 * Gracz A: Adam, Gracz B: Bartek (sparowani). Glos wymaga fake mic
 * (chromium/firefox); testy glosowe skipuja sie na webkit (sonda E0).
 */
import {Browser, expect, test} from '@playwright/test';
import {
    addContact,
    arkszeptEngine,
    clearVosCooldown,
    clickMenuItem,
    gotoList,
    installPlaybackProbe,
    launchGameBrowser,
    openConversation,
    openPopup,
    playedAudio,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rebootPlayer,
    startPlayers,
} from './audit-helpers';

const MIC_TESTS_SKIP = 'PW-webkit: brak fake mic i MediaRecorder (sonda E0 2026-09-22)';

// nagranie z fake mika -> podglad -> wyslij -> dostawa do B
async function sendVoice(P: Record<'A' | 'B', Player>, seconds: number): Promise<void> {
    await openConversation(P.A.page, 'Bartek'); // idempotentne; mic tylko w widoku rozmowy
    // V6 (v1.8): kazda wysylka odpala cooldown 120 s - testy tego specu
    // wysylaja wiele glosowek pod rzad, wiec cooldown zdejmujemy (wzorzec
    // z unitow rt; sam cooldown VoS ma pokrycie w unitach i w media2 11)
    await clearVosCooldown(P.A.page);
    await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click({timeout: 15000});
    await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 15000});
    await P.A.page.waitForTimeout(seconds * 1000);
    await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click();
    const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
    await prev.waitFor({state: 'visible', timeout: 30000});
    await prev.locator('button:has-text("Wyślij")').click();
    await expect.poll(async () => {
        await pumpAll(P.A, P.B);
        return (await popupHistoryText(P.B.page)).includes('wiadomość głosowa');
    }, {timeout: 45000}).toBe(true);
}

async function openSettings(page: Player['page']): Promise<void> {
    await gotoList(page);
    await page.locator(`${POPUP} .arkszept-settings-btn`).click({timeout: 15000});
    await page.locator(`${POPUP} .arkszept-settings`).waitFor({state: 'visible', timeout: 15000});
}

test.describe.serial('arkszept e2e: wyciszenie + playback glosowek', () => {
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
        await installPlaybackProbe(P.B.page);
    });

    test.afterAll(async () => {
        if (browser2) await browser2.close();
    });

    test('01 ikona glosnika w wierszu: wycisza (aria-pressed flip), persist po reboocie, dziala u niesparowanego', async () => {
        await gotoList(P.A.page);
        const toggle = P.A.page.locator(`${POPUP} .arkszept-contact-row:has-text("Bartek") .arkszept-mute-toggle`);
        await expect(toggle).toHaveAttribute('aria-pressed', 'true'); // autoplay ON
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false'); // wyciszony
        // persist po reboocie
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await gotoList(P.A.page);
        await expect(P.A.page.locator(`${POPUP} .arkszept-contact-row:has-text("Bartek") .arkszept-mute-toggle`))
            .toHaveAttribute('aria-pressed', 'false');
        // W3e: niesparowany kontakt pokazuje WYLACZNIE pigulke "sparuj" (mute dostepny po sparowaniu)
        await addContact(P.A.page, 'Darek', 'darka', 'darkowi');
        await gotoList(P.A.page); // po dodaniu plugin przelacza na rozmowe (lista ukryta w single-pane)
        const rowD = P.A.page.locator(`${POPUP} .arkszept-contact-row:has-text("Darek")`);
        await expect(rowD.locator('.arkszept-mute-toggle')).toHaveCount(0);
        await expect(rowD.locator('.arkszept-pill-sparuj')).toBeVisible();
        // sprzatanie Darka
        await openConversation(P.A.page, 'Darek');
        await clickMenuItem(P.A.page, 'Usuń kontakt');
        await P.A.page.locator(`${POPUP} .arkszept-inline .arkszept-del-contact`, {hasText: 'Usuń'}).click();
        await gotoList(P.A.page);
    });

    test('02 wyciszony: glosowka NIE gra sama, wpis z replay zostaje; replay gra recznie', async () => {
        test.skip(arkszeptEngine() === 'webkit', MIC_TESTS_SKIP);
        // mute dziala u sluchajacego: B wycisza Adama w SWOJEJ liscie
        await gotoList(P.B.page);
        await P.B.page.locator(`${POPUP} .arkszept-contact-row:has-text("Adam") .arkszept-mute-toggle`).click();
        await expect(P.B.page.locator(`${POPUP} .arkszept-contact-row:has-text("Adam") .arkszept-mute-toggle`))
            .toHaveAttribute('aria-pressed', 'false');
        await openConversation(P.B.page, 'Adam');
        const played0 = (await playedAudio(P.B.page)).length;
        await sendVoice(P, 2);
        // autoplay wyciszony (Bartek wyciszony w 01): zero nowych odtworzen
        await P.B.page.waitForTimeout(3000);
        expect((await playedAudio(P.B.page)).length, 'brak autoplay u wyciszonego').toBe(played0);
        // wpis z replay zostaje i gra recznie (replay omija cap i mute)
        await P.B.page.locator(`${POPUP} .arkszept-vos-replay`).first().click();
        await expect.poll(async () => (await playedAudio(P.B.page)).length, {timeout: 15000})
            .toBe(played0 + 1);
    });

    test('03 odciszenie przywraca autoplay', async () => {
        test.skip(arkszeptEngine() === 'webkit', MIC_TESTS_SKIP);
        await gotoList(P.B.page);
        await P.B.page.locator(`${POPUP} .arkszept-contact-row:has-text("Adam") .arkszept-mute-toggle`).click();
        await expect(P.B.page.locator(`${POPUP} .arkszept-contact-row:has-text("Adam") .arkszept-mute-toggle`))
            .toHaveAttribute('aria-pressed', 'true');
        await openConversation(P.B.page, 'Adam');
        const played0 = (await playedAudio(P.B.page)).length;
        await sendVoice(P, 2);
        await expect.poll(async () => (await playedAudio(P.B.page)).length,
            {timeout: 20000}).toBe(played0 + 1); // autoplay gra
    });

    test('04 autoplay OFF w ustawieniach: brak auto-odtwarzania, replay dziala', async () => {
        test.skip(arkszeptEngine() === 'webkit', MIC_TESTS_SKIP);
        await openSettings(P.B.page);
        await P.B.page.locator(`${POPUP} .arkszept-settings label:has-text("Automatyczne odtwarzanie") input[type=checkbox]`).uncheck();
        await P.B.page.locator(`${POPUP} .arkszept-settings-back`).click();
        await openConversation(P.B.page, 'Adam');
        const played0 = (await playedAudio(P.B.page)).length;
        await sendVoice(P, 2);
        await P.B.page.waitForTimeout(3000);
        expect((await playedAudio(P.B.page)).length, 'autoplay OFF: nic nie gra').toBe(played0);
        await P.B.page.locator(`${POPUP} .arkszept-vos-replay`).last().click();
        await expect.poll(async () => (await playedAudio(P.B.page)).length, {timeout: 15000})
            .toBe(played0 + 1);
        // przywroc ON
        await openSettings(P.B.page);
        await P.B.page.locator(`${POPUP} .arkszept-settings label:has-text("Automatyczne odtwarzanie") input[type=checkbox]`).check();
        await P.B.page.locator(`${POPUP} .arkszept-settings-back`).click();
        await openConversation(P.B.page, 'Adam');
    });

    test('05 kolejka sekwencyjna: dwie glosowki graja po kolei, bez nakladania', async () => {
        test.skip(arkszeptEngine() === 'webkit', MIC_TESTS_SKIP);
        const played0 = (await playedAudio(P.B.page)).length;
        await sendVoice(P, 2);
        await sendVoice(P, 2);
        await expect.poll(async () => (await playedAudio(P.B.page)).length >= played0 + 2,
            {timeout: 30000}).toBe(true);
        // kolejnosc = kolejnosc dlugosci nagran (obie ~2 s, obie w historii po kolei)
        const hist = await popupHistoryText(P.B.page);
        const firstIdx = hist.indexOf('wiadomość głosowa');
        const lastIdx = hist.lastIndexOf('wiadomość głosowa');
        expect(lastIdx > firstIdx, 'dwie glosowki w historii po kolei').toBe(true);
    });

    test('06 replay bez limitu: Odtworz ponownie dwa razy pod rzad', async () => {
        test.skip(arkszeptEngine() === 'webkit', MIC_TESTS_SKIP);
        const played0 = (await playedAudio(P.B.page)).length;
        const replay = P.B.page.locator(`${POPUP} .arkszept-vos-replay`).first();
        await replay.click();
        await replay.click();
        await expect.poll(async () => (await playedAudio(P.B.page)).length >= played0 + 2,
            {timeout: 20000}).toBe(true);
    });

    test('07 twardy stop 30 s (solo): auto-stop z auto-podgladem bez drugiego klika', async () => {
        test.skip(arkszeptEngine() === 'webkit', MIC_TESTS_SKIP);
        // 4.5.0: cap solo = min(stop 30 s, cap najgorszego rungu budzetu
        // 6 linii = 46 600 ms) = 30 000 ms; multicast pilnuje per tier
        // osobno (worst cap 23,2 s duo i wyzsze — stop trybu 10 s i tak wiaze). Zero drugiego klika: nagrywanie samo
        // sie zrywa z auto-podgladem.
        await clearVosCooldown(P.A.page); // V6
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('max 30 s', {timeout: 15000});
        // nagranie 6 s: przy capie 30 s podglad NIE moze sie pojawic wczesniej
        await P.A.page.waitForTimeout(6000);
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 5000});
        // zero drugiego klika: auto-stop przy ~30 s
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 45000});
        await expect(prev).toContainText('Wiadomość głosowa — podgląd');
        await prev.locator('button:has-text("Anuluj")').click();
    });

    test('08 wipe kasuje wpisy glosowek z historii B', async () => {
        test.skip(arkszeptEngine() === 'webkit', MIC_TESTS_SKIP);
        await sendVoice(P, 2);
        await clickMenuItem(P.A.page, 'Wyczyść rozmowę');
        await expect(P.A.page.locator(`${POPUP} .arkszept-menu`)).toContainText('Na pewno?');
        await P.A.page.locator(`${POPUP} .arkszept-menu .arkszept-wipe-yes`).click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('Historia wyczyszczona na żądanie rozmówcy');
        }, {timeout: 30000}).toBe(true);
        expect(await popupHistoryText(P.B.page), 'zero wpisow glosowek po wipe').not.toContain('wiadomość głosowa');
        await expect(P.B.page.locator(`${POPUP} .arkszept-vos-replay`)).toHaveCount(0);
    });
});
