/**
 * arkszept E2E: reakcje emoji (U6c, ramka REACTION 0x07, caps bit4) na
 * PRAWDZIWYM kliencie - do fali E1 pokryte tylko w vitest na atrapy DOM.
 *
 * Scenariusze (lustro tests/arkszept-reakcje.test.mjs):
 *   01 reakcja laduje po obu stronach; jedna szyfrowana ramka z markerem,
 *      zero jawnego emoji na drucie; odbiorca nic nie odsyla (zero auto-send)
 *   02 toggle: ta sama emotka zdejmuje reakcje po obu stronach
 *   03 zmiana reakcji: 👍 potem ❤️ = zostaje tylko ❤️
 *   04 reakcja B na wiadomosc A (kierunek odwrotny)
 *   05 peer bez caps bit4: przycisk reakcji ukryty (snapshot + reboot)
 *   06 reakcja na glosowke (fake mic; webkit skip - brak fake mic w PW)
 *   07 wipe: wyczyszczona wiadomosc nie ma kontrolki reakcji, zero ramek
 *
 * Gracz A: Adam (kontakt: Bartek/bartka/bartkowi)
 * Gracz B: Bartek (kontakt: Adam/adama/adamowi)
 */
import {Browser, expect, test} from '@playwright/test';
import {
    addContact,
    arkszeptEngine,
    clickMenuItem,
    launchGameBrowser,
    openConversation,
    openPopup,
    pickReaction,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rawWhispers,
    rebootPlayer,
    sentWhisperCount,
    startPlayers,
} from './audit-helpers';

// klik ☺ przy dymku zawierajacym tekst + wybor emoji z rzadka
// (hover przed kliknieciem — kontrolka odkrywana po najechaniu; sam wybor
// przez wspolny, odporny na flake webkita pickReaction z audit-helpers)
async function react(page: Player['page'], msgText: string, emoji: string): Promise<void> {
    const msg = page.locator(`${POPUP} .arkszept-msg`, {hasText: msgText}).first();
    await msg.hover();
    await pickReaction(msg, emoji);
}

// wiersz reakcji pod dymkiem z tekstem (pusty string gdy brak)
async function reactionsOf(page: Player['page'], msgText: string): Promise<string> {
    const msg = page.locator(`${POPUP} .arkszept-msg`, {hasText: msgText}).first();
    const row = msg.locator('.arkszept-reactions');
    return (await row.count()) ? ((await row.textContent()) ?? '') : '';
}

async function sendText(page: Player['page'], text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(`${POPUP} .arkszept-btn:has-text("Wyślij")`).click();
}

test.describe.serial('arkszept e2e: reakcje emoji U6c (dwaj gracze)', () => {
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
        // poll z pompa: akceptacja to async crypto, na wolnych silnikach
        // ramka wylatuje po setkach ms (lekcja E0)
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.A.page)).includes('Sparowano z Bartek');
        }, {timeout: 30000}).toBe(true);
        await openConversation(P.A.page, 'Bartek');
    });

    test.afterAll(async () => {
        if (browser2) await browser2.close();
    });

    test('01 reakcja laduje po obu stronach, jedna ramka szyfrowana, zero auto-send u B', async () => {
        await sendText(P.A.page, 'plan na noc');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('plan na noc');
        }, {timeout: 30000}).toBe(true);
        const bSent0 = await sentWhisperCount(P.B.page);
        const aSent0 = await sentWhisperCount(P.A.page);

        await react(P.A.page, 'plan na noc', '👍');
        // optimistic u A od razu; u B po ramce (poll z pompa)
        await expect.poll(() => reactionsOf(P.A.page, 'plan na noc'), {timeout: 15000})
            .toContain('👍 ja');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return reactionsOf(P.B.page, 'plan na noc');
        }, {timeout: 30000}).toContain('👍 Adam');

        expect(await sentWhisperCount(P.B.page), 'odbior reakcji nic nie wysyla').toBe(bSent0);
        expect(await sentWhisperCount(P.A.page), 'jedna ramka reakcji').toBe(aSent0 + 1);
        // ramka szyfrowana z markerem, bez jawnego emoji na drucie
        const raw = await rawWhispers(P.A.page);
        const last = raw[raw.length - 1];
        expect(last).toContain('123ABD');
        expect(last).not.toContain('👍');
    });

    test('02 toggle: ta sama emotka zdejmuje reakcje po obu stronach', async () => {
        await sendText(P.A.page, 'cicho');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('cicho');
        }, {timeout: 30000}).toBe(true);
        await react(P.A.page, 'cicho', '❤️');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return reactionsOf(P.B.page, 'cicho');
        }, {timeout: 30000}).toContain('❤️ Adam');
        await react(P.A.page, 'cicho', '❤️'); // toggle off
        await expect.poll(() => reactionsOf(P.A.page, 'cicho'), {timeout: 15000})
            .not.toContain('❤️');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return reactionsOf(P.B.page, 'cicho');
        }, {timeout: 30000}).not.toContain('❤️');
    });

    test('03 zmiana reakcji: 👍 potem ❤️ = zostaje tylko ❤️', async () => {
        await sendText(P.A.page, 'zgoda');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('zgoda');
        }, {timeout: 30000}).toBe(true);
        await react(P.A.page, 'zgoda', '👍');
        await react(P.A.page, 'zgoda', '❤️');
        await expect.poll(() => reactionsOf(P.A.page, 'zgoda'), {timeout: 15000})
            .toContain('❤️ ja');
        expect(await reactionsOf(P.A.page, 'zgoda')).not.toContain('👍');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return reactionsOf(P.B.page, 'zgoda');
        }, {timeout: 30000}).toContain('❤️ Adam');
        expect(await reactionsOf(P.B.page, 'zgoda')).not.toContain('👍');
    });

    test('04 reakcja B na wiadomosc A (kierunek odwrotny)', async () => {
        await sendText(P.A.page, 'hej');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('hej');
        }, {timeout: 30000}).toBe(true);
        await react(P.B.page, 'hej', '🙁');
        await expect.poll(() => reactionsOf(P.B.page, 'hej'), {timeout: 15000})
            .toContain('🙁 ja');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return reactionsOf(P.A.page, 'hej');
        }, {timeout: 30000}).toContain('🙁 Bartek');
    });

    test('05 peer bez caps bit4: przycisk reakcji ukryty', async () => {
        // caps peera zdejmujemy w snapshocie maszyny A (bit4 = 16):
        // Adam:arkszept.v2.machine.bartek (mianownik, lowercase)
        await P.A.page.evaluate(() => {
            const key = 'Adam:arkszept.v2.machine.bartek';
            const snap = JSON.parse(localStorage.getItem(key) ?? '{}');
            snap.peerCaps = 0x0f; // wszystko poza reakcjami
            localStorage.setItem(key, JSON.stringify(snap));
        });
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        await sendText(P.A.page, 'stary peer');
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'stary peer'}).first();
        await msg.hover();
        await expect(msg.locator('.arkszept-react-btn'), 'brak przycisku u starego peera').toHaveCount(0);
    });

    test('06 reakcja na glosowke (fake mic)', async () => {
        test.skip(arkszeptEngine() === 'webkit',
            'PW-webkit: brak fake mic i MediaRecorder (sonda E0 2026-09-22)');
        // krotkie nagranie z fake mika (3 s - szczebel dowolny, liczy sie wpis)
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 15000});
        await P.A.page.waitForTimeout(3000);
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click();
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 30000});
        await prev.locator('button:has-text("Wyślij")').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('wiadomość głosowa');
        }, {timeout: 30000}).toBe(true);
        await react(P.B.page, 'wiadomość głosowa', '👍');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return reactionsOf(P.A.page, 'wiadomość głosowa');
        }, {timeout: 30000}).toContain('👍 Bartek');
    });

    test('07 wipe: wyczyszczona wiadomosc bez kontrolki reakcji, zero ramek zwrotnych', async () => {
        await sendText(P.A.page, 'znikam');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('znikam');
        }, {timeout: 30000}).toBe(true);
        // wipe u A kasuje historie po obu stronach (Na pewno? -> Tak;
        // przeplyw jak w arkszept.spec 08)
        await clickMenuItem(P.A.page, 'Wyczyść rozmowę');
        await expect(P.A.page.locator(`${POPUP} .arkszept-menu`)).toContainText('Na pewno?');
        await P.A.page.locator(`${POPUP} .arkszept-menu .arkszept-btn-danger`).click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('Historia wyczyszczona na żądanie rozmówcy');
        }, {timeout: 30000}).toBe(true);
        expect(await popupHistoryText(P.B.page)).not.toContain('znikam');
        const bSent = await sentWhisperCount(P.B.page);
        await pumpAll(P.A, P.B);
        // B nie ma dymka -> picker niedostepny; nic nie wyslal
        await expect(P.B.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'znikam'})).toHaveCount(0);
        await expect(P.B.page.locator(`${POPUP} .arkszept-react-btn`)).toHaveCount(0);
        expect(await sentWhisperCount(P.B.page), 'zero ramek zwrotnych').toBe(bSent);
    });
});
