/**
 * arkszept E2E: interlock encryptOut OFF (U7a) na PRAWDZIWYM kliencie -
 * do fali E8 pokryte tylko w vitest (arkszept-interlock.test.mjs).
 *
 * Zasada: przy wylaczonym "Szyfruj szepty" tekst jawny dziala (szept i
 * telepatia), a wszystko co wymaga ramek szyfrowanych jest wylaczone
 * Z POWODEM (glos, obrazy, TTL, reakcje, zdalny WIPE). Parowanie nie
 * jest objete interlockiem (to droga DO szyfrowania).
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
    sentWhisperCount,
    startPlayers,
} from './audit-helpers';

const ENCRYPT_LABEL = `${POPUP} .arkszept-encrypt`;
const SEND = `${POPUP} .arkszept-btn:has-text("Wyślij")`;

async function sendText(page: Player['page'], text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(SEND).click();
}

test.describe.serial('arkszept e2e: interlock encryptOut OFF', () => {
    test.setTimeout(1_500_000); // webkit: 2 importy po ~200-360 s + parowanie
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

    test('01 OFF: tekst jawny leci (drut bez markera), glos/obraz/TTL/reakcje/WIPE zablokowane z powodami', async () => {
        // wylacz Szyfruj szepty
        await P.A.page.locator(`${ENCRYPT_LABEL} input[type=checkbox]`).uncheck();
        // tekst jawny dziala: u B linia w OKNIE GRY (popup lustruje jawne
        // dopiero gdy odbiorca tez ma OFF - symetria interlocku)
        await sendText(P.A.page, 'jawna depesza');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            const out = (await P.B.page.locator('#main_text_output_msg_wrapper').textContent()) ?? '';
            return out.includes('Adam szepcze do ciebie: jawna depesza');
        }, {timeout: 30000}).toBe(true);
        // drut: jawny tekst, zero markera zbrojenia
        const cmds = (await rawGameCommands(P.A.page)).filter((w) => /^szepnij/i.test(w));
        const last = cmds[cmds.length - 1];
        expect(last).toContain('jawna depesza');
        expect(last).not.toContain('123ABD');
        // wpis u A: oznaczenie "(jawnie)", bez ikony klodki
        expect(await popupHistoryText(P.A.page)).toContain('(jawnie)');
        // kontrolki ramek szyfrowanych wylaczone Z POWODEM
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-mic`)).toBeDisabled();
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-mic`))
            .toHaveAttribute('title', /wiadomości głosowe wymagają szyfrowania/i);
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-img`)).toBeDisabled();
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-img`))
            .toHaveAttribute('title', /Obrazy wymagają szyfrowania/);
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-ttl`)).toBeDisabled();
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-ttl`))
            .toHaveAttribute('title', /Znikające wiadomości wymagają szyfrowania/);
        // G1 W3e: zegarek TTL na wierszu kontaktu ukrywany (klasa arkszept-hidden)
        await expect(P.A.page.locator(`${POPUP} .arkszept-contact-row .arkszept-ttl-chip`)).toBeHidden();
        // reakcje ukryte na jawnej wiadomosci
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'jawna depesza'}).first();
        await msg.hover();
        await expect(msg.locator('.arkszept-react-btn'), 'reakcje to ramki szyfrowane').toHaveCount(0);
        // zdalny WIPE wylaczony (ramka szyfrowana); lokalny zostaje
        await clickMenuItem(P.A.page, 'Wyczyść rozmowę').catch(async () => {
            // item moze byc disabled - menu otwarte, asercja stanu
        });
        const wipeItem = P.A.page.locator(`${POPUP} .arkszept-menu-item:has-text("Wyczyść rozmowę")`);
        if (await wipeItem.count()) {
            await expect(wipeItem).toBeDisabled();
            await P.A.page.keyboard.press('Escape');
        }
    });

    test('02 OFF: telepatia jawna dziala (pomysl do bez markera)', async () => {
        // W3a: bez master toggla - nosnik telepatia od razu chipem
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-bearer-chip`).click();
        await P.A.page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("Telepatia")`).click();
        await sendText(P.A.page, 'jawna mysl');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            const out = (await P.B.page.locator('#main_text_output_msg_wrapper').textContent()) ?? '';
            return out.includes('glos adama: jawna mysl');
        }, {timeout: 30000}).toBe(true);
        const cmds = (await rawGameCommands(P.A.page)).filter((w) => /^pomysl do/i.test(w));
        const last = cmds[cmds.length - 1];
        expect(last).toContain('jawna mysl');
        expect(last).not.toContain('123ABD');
        // powrot do szeptu
        await P.A.page.locator(`${POPUP} .arkszept-bearer-chip`).click();
        await P.A.page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("Szept")`).click();
    });

    test('03 OFF nie obejmuje parowania; powrot do ON przywraca szyfrowanie', async () => {
        // nowy kontakt paruje sie mimo OFF (parowanie = droga DO szyfrow)
        await addContact(P.A.page, 'Czarek', 'czarka', 'czarkowi');
        await openConversation(P.A.page, 'Czarek');
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta`).click({timeout: 15000});
        await pumpAll(P.A, P.B);
        // oferta wyslana mimo OFF
        expect(await popupHistoryText(P.A.page)).toContain('Wysłano ofertę parowania dla Czarek');
        // sprzatanie Czarka
        await clickMenuItem(P.A.page, 'Usuń kontakt');
        await P.A.page.locator(`${POPUP} .arkszept-inline .arkszept-icon-btn`, {hasText: 'Usuń'}).click();
        await openConversation(P.A.page, 'Bartek');
        // wlacz z powrotem Szyfruj: marker wraca na drut
        await P.A.page.locator(`${ENCRYPT_LABEL} input[type=checkbox]`).check();
        await sendText(P.A.page, 'znowu tajne');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('znowu tajne');
        }, {timeout: 30000}).toBe(true);
        const cmds = (await rawGameCommands(P.A.page)).filter((w) => /^szepnij/i.test(w));
        const last = cmds[cmds.length - 1];
        expect(last).toContain('123ABD');
        expect(last).not.toContain('znowu tajne');
        // kontrolki odblokowane z powrotem
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-mic`)).toBeEnabled();
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-img`)).toBeEnabled();
    });
});
