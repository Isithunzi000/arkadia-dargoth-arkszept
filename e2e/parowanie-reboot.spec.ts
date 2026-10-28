/**
 * arkszept E2E: reboot klienta w trakcie parowania (fala 4.0.9).
 *
 * Luka pokrycia z audytu: persistencja pending offer po restarcie klienta
 * mid-flow nigdy nie byla zweryfikowana empirycznie. Ground truth z
 * wire.js (ContactMachine2): snapshot() persistuje state + pending, a
 * konstruktor przywraca je z opts.snapshot — wiec oferta WISZACA ma
 * PRZEZYĆ reboot i dopiąć parowanie, gdy rozmówca kliknie Akceptuj.
 * Ten spec przypina to zachowanie kontraktem e2e:
 *
 *   01 A: klik Sparuj -> oferta do B -> REBOOT A -> UI bez crasha,
 *      tarcza "Rozmowa nie jest szyfrowana" (stan oczekuje NIE jest
 *      sparowany, brak klamliwego "Sparowano"), brak banera bledu.
 *   02 B: klika Akceptuj OFERTY WISZACEJ (wyslanej przed rebootem A)
 *      -> A dopina parowanie ("Sparowano z Bartek") — oferta nie
 *      przepadla wraz z restartem klienta.
 *   03 szyfrowana wymiana tekstu w obie strony dziala po parowaniu
 *      z reboootem w tle (sesja z restored machine jest zywa).
 *
 * Gracze: A=Adam, B=Bartek (sparowani w tescie, nie w beforeAll — reboot
 * jest czescia scenariusza).
 */
import {Browser, expect, test} from '@playwright/test';
import {
    addContact,
    launchGameBrowser,
    openConversation,
    openPopup,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rebootPlayer,
    startPlayers,
} from './audit-helpers';

const SHIELD = `${POPUP} .arkszept-shield`;

test.describe.serial('arkszept e2e: reboot w trakcie parowania', () => {
    test.setTimeout(300_000);
    let browser: Browser;
    let P: Record<'A' | 'B', Player>;

    test.beforeAll(async () => {
        browser = await launchGameBrowser({fakeMedia: true});
        P = (await startPlayers(browser, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ], {importZip: true})) as Record<'A' | 'B', Player>;
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
    });

    test.afterAll(async () => {
        if (browser) await browser.close();
    });

    test('01 oferta wyslana -> reboot A: UI zyje, brak sparowania, brak bledu', async () => {
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta`).click({timeout: 15000});
        await pumpAll(P.A, P.B);
        // oferta wyszla (sukces potwierdzony echem serwera)
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Wysłano ofertę parowania dla Bartek — dostarczono do serwera');
        // === REBOOT klienta A w trakcie oczekiwania na akceptację ===
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        // UI zyje: tarcza niesparowana (stan oczekuje NIE jest sparowany)
        await expect(P.A.page.locator(SHIELD))
            .toHaveAttribute('aria-label', 'Rozmowa nie jest szyfrowana', {timeout: 15000});
        // zero klamliwego sukcesu i zero wpisu bledu — oferta po prostu wisi
        const hist = await popupHistoryText(P.A.page);
        expect(hist).not.toContain('Sparowano z Bartek');
        expect(hist).not.toContain('nie dotarła');
        // B widzi oferte do zaakceptowania
        await openConversation(P.B.page, 'Adam');
        await expect(P.B.page.locator(`${POPUP} .arkszept-banner`))
            .toContainText('Oferta parowania od Adam', {timeout: 15000});
    });

    test('02 B akceptuje oferte wiszaca przez reboot: A dopina parowanie', async () => {
        await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 15000});
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.A.page)).includes('Sparowano z Bartek');
        }, {timeout: 30000}).toBe(true);
        // A: tarcza przechodzi na "sparowano, zweryfikuj" — sesja z maszyny
        // odtworzonej po rebocie jest pelnowartosciowa
        await expect(P.A.page.locator(SHIELD))
            .toHaveAttribute('aria-label', 'Sparowano — zweryfikuj kod bezpieczeństwa', {timeout: 15000});
        // B po wlasnej akceptacji tez sparowany
        await expect(P.B.page.locator(SHIELD))
            .toHaveAttribute('aria-label', 'Sparowano — zweryfikuj kod bezpieczeństwa', {timeout: 15000});
    });

    test('03 szyfrowana wymiana tekstu dziala po parowaniu z reboootem', async () => {
        await P.A.page.locator(`${POPUP} textarea`).fill('tajne po rebocie A');
        await P.A.page.locator(`${POPUP} .arkszept-btn:has-text("Wyślij")`).click();
        await pumpAll(P.A, P.B);
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('tajne po rebocie A');
        }, {timeout: 30000}).toBe(true);
        // w druga strone: B -> A
        await openConversation(P.B.page, 'Adam');
        await P.B.page.locator(`${POPUP} textarea`).fill('odpowiedz B');
        await P.B.page.locator(`${POPUP} .arkszept-btn:has-text("Wyślij")`).click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.A.page)).includes('odpowiedz B');
        }, {timeout: 30000}).toBe(true);
    });
});
