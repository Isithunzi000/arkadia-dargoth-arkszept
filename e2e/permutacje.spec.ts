/**
 * arkszept E2E: permutacje ustawien (fala 4.0.9, luka z audytu).
 *
 * Macierz TTL x nosnik x multicast x szyfrowanie ON/OFF NIE jest
 * wyczerpywana iloczynem kartezjanskim (minut CI rosną kwadratowo, a
 * wartosc maleje). Zamiast tego 5 interakcji ocenionych za najbardziej
 * ryzykowne — kazda krzyzuje co najmniej DWA wymiary:
 *
 *   T1: TTL(2 min) x telepatia x szyfrowanie ON — znikająca szyfrowana
 *       telepatia E2E: ramka "pomysl do" na drucie, placeholder u B,
 *       odliczanie u A.
 *   T2: TTL(30 s) x multicast x szyfrowanie ON — znikający multicast:
 *       B I C dostają placeholder, oboje odsłaniają treść. TTL jest
 *       per kontakt (loadTtlSec(c.name)) — ustawiony dla OBU odbiorców.
 *   T3: szyfrowanie OFF x telepatia — jawna telepatia: tekst CZYTELNY
 *       na drucie (zero bloba szyfrowanego), trafia do B jako zwykła
 *       linia gry.
 *   T4: emoji x telepatia x szyfrowanie ON — UTF-8 emoji przez ramki
 *       telepatii: B dekoduje bajtowo identyczny tekst.
 *   T5: telepatia x multicast — picker gate 1:1 (v1.4): radio wyłączone
 *       + notka "Telepatia jest 1:1".
 *
 * Trzej gracze: A=Adam (kontakty Bartek+Czeslaw), B=Bartek, C=Czeslaw.
 * Parowania: A<->B i A<->C (jak w multicast.spec.ts).
 */
import {Browser, expect, test} from '@playwright/test';
import {
    addContact,
    launchGameBrowser,
    OUTPUT,
    openConversation,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rawGameCommands,
    startPlayers,
} from './audit-helpers';

const SEND = `${POPUP} .arkszept-btn:has-text("Wyślij")`;
const PICKER = `${POPUP} .arkszept-picker`;
const ENCRYPT_LABEL = `${POPUP} .arkszept-encrypt`;

async function sendText(page: Player['page'], text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(SEND).click();
}

// przelacz nosnik kontaktu chipem w naglowku rozmowy (wzorzec telepatia.spec)
async function setBearer(page: Player['page'], bearer: 'Szept' | 'Telepatia'): Promise<void> {
    await page.locator(`${POPUP} .arkszept-bearer-chip`).click({timeout: 15000});
    await page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("${bearer}")`).click({timeout: 15000});
    await expect(page.locator(`${POPUP} .arkszept-bearer-chip`)).toContainText(bearer, {timeout: 15000});
}

// ustaw preset TTL w aktywnej rozmowie (wzorzec audit-5); wyłączenie ma
// inny tekst statusu ("wyłączone", nie ": Wyłączone")
async function setTtl(page: Player['page'], preset: 'Wyłączone' | '30 sekund' | '2 minuty'): Promise<void> {
    await page.locator(`${POPUP} .arkszept-tool-ttl`).click({timeout: 15000});
    await page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: preset}).click({timeout: 15000});
    const status = preset === 'Wyłączone'
        ? 'Znikające wiadomości wyłączone'
        : 'Znikające wiadomości: ' + preset;
    await expect(page.locator(`${POPUP} .arkszept-status`))
        .toContainText(status, {timeout: 15000});
    await page.locator(`${POPUP} .arkszept-help-back`).click();
}

// parowanie A <-> player X (wzorzec multicast.spec)
async function pairWith(P: Record<'A' | 'B' | 'C', Player>, contactAtA: string, peerTag: 'B' | 'C'): Promise<void> {
    await openConversation(P.A.page, contactAtA);
    const cta = P.A.page.locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`).first();
    await cta.click({timeout: 15000});
    await pumpAll(P.A, P[peerTag]);
    await openConversation(P[peerTag].page, 'Adam');
    await P[peerTag].page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 15000});
    await expect.poll(async () => {
        await pumpAll(P.A, P[peerTag]);
        return (await popupHistoryText(P.A.page)).includes('Sparowano z ' + contactAtA);
    }, {timeout: 30000}).toBe(true);
}

// otworz picker Do: i zaznacz odbiorcow (wzorzec multicast.spec)
async function pickRecipients(page: Player['page'], on: string[]): Promise<void> {
    await page.locator(`${POPUP} .arkszept-do-btn`).click({timeout: 15000});
    await page.locator(PICKER).waitFor({state: 'visible', timeout: 15000});
    for (const name of on) {
        const cb = page.locator(`${POPUP} .arkszept-pick-item:has-text("${name}") input[type=checkbox]`);
        if (!(await cb.isChecked())) await cb.check();
    }
    const picker = page.locator(PICKER);
    if (await picker.isVisible().catch(() => false)) {
        await page.keyboard.press('Escape');
        await picker.waitFor({state: 'detached', timeout: 15000}).catch(() => undefined);
    }
}

test.describe.serial('arkszept e2e: permutacje ustawien (ryzykowe interakcje)', () => {
    test.setTimeout(2_700_000);
    let browser: Browser;
    let P: Record<'A' | 'B' | 'C', Player>;

    test.beforeAll(async () => {
        browser = await launchGameBrowser({fakeMedia: true});
        P = (await startPlayers(browser, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
            ['C', 'Czeslaw', 'czeslawa', 'czeslawowi'],
        ], {importZip: true})) as Record<'A' | 'B' | 'C', Player>;
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.A.page, 'Czeslaw', 'czeslawa', 'czeslawowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        await addContact(P.C.page, 'Adam', 'adama', 'adamowi');
        await pairWith(P, 'Bartek', 'B');
        await pairWith(P, 'Czeslaw', 'C');
    });

    test.afterAll(async () => {
        if (browser) await browser.close();
    });

    test('T1: TTL 2min x telepatia x szyfr ON — znikająca szyfrowana telepatia E2E', async () => {
        await openConversation(P.A.page, 'Bartek');
        await setBearer(P.A.page, 'Telepatia');
        await setTtl(P.A.page, '2 minuty');
        const cmds0 = await rawGameCommands(P.A.page);
        const szepy0 = cmds0.filter((w) => /^szepnij/i.test(w)).length;
        await sendText(P.A.page, 'znikajaca telepatia');
        await pumpAll(P.A, P.B);
        // nosnik telepatii na drucie: ramka "pomysl do" jako komenda gry,
        // zero szeptow (wzorzec telepatia.spec 03)
        const cmds = await rawGameCommands(P.A.page);
        expect(cmds.filter((w) => /^pomysl do bartka/i.test(w)).length,
            'jedna ramka telepatii na drucie').toBe(1);
        expect(cmds.filter((w) => /^szepnij/i.test(w)).length,
            'telepatia NIE idzie szeptem').toBe(szepy0);
        // B: placeholder znikającej wiadomości, treść ukryta przed kliknięciem
        await openConversation(P.B.page, 'Adam');
        await expect(P.B.page.locator(`${POPUP} .arkszept-msg-timed`).last()).toBeVisible({timeout: 15000});
        expect(await popupHistoryText(P.B.page)).not.toContain('znikajaca telepatia');
        // A: odliczanie od wysłania
        await expect(P.A.page.locator(`${POPUP} .arkszept-msg-countdown`).last())
            .toContainText(/zniknie za [12]:\d\d/, {timeout: 15000});
        // B odsłania: dekodowanie przez telepatię działa
        await P.B.page.locator(`${POPUP} .arkszept-msg-timed`).click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('znikajaca telepatia');
        }, {timeout: 30000}).toBe(true);
        // sprzątanie: TTL wyłączone + nośnik z powrotem na szept
        await setTtl(P.A.page, 'Wyłączone');
        await setBearer(P.A.page, 'Szept');
    });

    test('T2: TTL 30s x multicast x szyfr ON — B i C dostają placeholder i dekodują', async () => {
        // TTL jest per kontakt (loadTtlSec(c.name)) — ustawiamy dla OBU nóg
        await openConversation(P.A.page, 'Bartek');
        await setTtl(P.A.page, '30 sekund');
        await openConversation(P.A.page, 'Czeslaw');
        await setTtl(P.A.page, '30 sekund');
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await sendText(P.A.page, 'znikajacy multicast');
        await pumpAll(P.A, P.B, P.C);
        for (const tag of ['B', 'C'] as const) {
            await openConversation(P[tag].page, 'Adam');
            await expect(P[tag].page.locator(`${POPUP} .arkszept-msg-timed`).last())
                .toBeVisible({timeout: 15000});
            await P[tag].page.locator(`${POPUP} .arkszept-msg-timed`).click();
            await expect.poll(async () => {
                await pumpAll(P.A, P.B, P.C);
                return (await popupHistoryText(P[tag].page)).includes('znikajacy multicast');
            }, {timeout: 30000}).toBe(true);
        }
        // sprzątanie
        await openConversation(P.A.page, 'Bartek');
        await setTtl(P.A.page, 'Wyłączone');
        await openConversation(P.A.page, 'Czeslaw');
        await setTtl(P.A.page, 'Wyłączone');
    });

    test('T3: szyfr OFF x telepatia — jawna telepatia czytelna na drucie', async () => {
        await openConversation(P.A.page, 'Bartek');
        await setBearer(P.A.page, 'Telepatia');
        await P.A.page.locator(`${ENCRYPT_LABEL} input[type=checkbox]`).uncheck();
        await sendText(P.A.page, 'jawny pomysl testowy');
        await pumpAll(P.A, P.B);
        const cmds = await rawGameCommands(P.A.page);
        const jawna = cmds.find((w) => /jawny pomysl testowy/.test(w));
        expect(jawna, 'tekst CZYTELNY na drucie przy szyfrze OFF').toBeTruthy();
        expect(jawna!).toMatch(/^pomysl do bartka/i);
        // B dostaje zwykłą linię gry (brak szyfrowanego bloba do dekodowania)
        await openConversation(P.B.page, 'Adam');
        await expect(P.B.page.locator(OUTPUT))
            .toContainText('jawny pomysl testowy', {timeout: 15000});
        // sprzątanie: szyfr z powrotem ON (inaczej emoji gate T4 padnie)
        await P.A.page.locator(`${ENCRYPT_LABEL} input[type=checkbox]`).check();
        await setBearer(P.A.page, 'Szept');
    });

    test('T4: emoji x telepatia x szyfr ON — UTF-8 emoji dekodowane bajtowo identycznie', async () => {
        await openConversation(P.A.page, 'Bartek');
        await setBearer(P.A.page, 'Telepatia');
        const EMOJI = '🗡️ tajny plan 🛡️⚔️';
        await sendText(P.A.page, EMOJI);
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes(EMOJI);
        }, {timeout: 30000}).toBe(true);
        // własna kopia u A identyczna (kodowanie znakowe po obu stronach)
        expect(await popupHistoryText(P.A.page)).toContain(EMOJI);
        await setBearer(P.A.page, 'Szept');
    });

    test('T5: telepatia x multicast — picker gate 1:1 (radio disabled + notka)', async () => {
        await openConversation(P.A.page, 'Bartek');
        await setBearer(P.A.page, 'Telepatia');
        await P.A.page.locator(`${POPUP} .arkszept-do-btn`).click({timeout: 15000});
        await expect(P.A.page.locator(PICKER)).toBeVisible({timeout: 15000});
        // jedyna pozycja: bieżący kontakt, zablokowana
        const radio = P.A.page.locator(`${POPUP} .arkszept-picker-radio`);
        await expect(radio).toHaveCount(1);
        await expect(radio).toBeDisabled();
        await expect(radio).toContainText('Bieżący kontakt (Bartek)');
        await expect(P.A.page.locator(`${POPUP} .arkszept-picker-note`))
            .toContainText('Telepatia jest 1:1 — wysyłka do wielu odbiorców działa tylko szeptem');
        // zero checkboxów odbiorców do zaznaczenia
        await expect(P.A.page.locator(`${POPUP} .arkszept-pick-item input[type=checkbox]`)).toHaveCount(0);
        await P.A.page.keyboard.press('Escape');
        await setBearer(P.A.page, 'Szept');
    });
});
