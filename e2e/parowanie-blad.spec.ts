/**
 * arkszept E2E: deterministyczne parowanie — sciezka bledu (fala 4.0.9 pkt 4).
 *
 * Bug report: wysylka oferty parowania bez celu na lokacji pisala
 * "Wyslano oferte parowania", mimo ze gra oddawala "Szepnij komu co?".
 * Fix: sukces dopiero na echo serwera (onDelivered), blad gry w trakcie
 * wysylki = rollback maszyny (clickPairFailed, symetria rxReject) + wpis
 * w historii + status z informacja o niedoreczeniu.
 *
 * Hub (startPlayers) zawsze echoje szept nadawcy, wiec test wstrzykuje
 * linie "Szepnij komu co?" RECZNIE pomiedzy klik a pompe — symuluje
 * odmowe serwera zanim echo dojdzie (w tej kolejnosci plugin zjada blad
 * przez handleSendError i wyrejestrowuje echo, wiec dochodzace pozniej
 * echo "Szepczesz do..." przechodzi jako zwykla linia gry).
 *
 * Gracz A: Adam (kontakt: Czarek/czarka/czarkowi — NIE wystartowany jako
 * gracz, wiec brak route'u w hubie; symulacja braku celu na lokacji).
 */
import {Browser, expect, test} from '@playwright/test';
import {
    addContact,
    launchGameBrowser,
    openConversation,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    startPlayers,
} from './audit-helpers';
import {pushText} from './support/mocks';

test.describe.serial('arkszept e2e: parowanie — blad wysylki bez celu na lokacji', () => {
    test.setTimeout(300_000);
    let browser: Browser;
    let P: Record<'A', Player>;

    test.beforeAll(async () => {
        browser = await launchGameBrowser({fakeMedia: true});
        P = (await startPlayers(browser, [
            ['A', 'Adam', 'adama', 'adamowi'],
        ], {importZip: true})) as Record<'A', Player>;
        await addContact(P.A.page, 'Czarek', 'czarka', 'czarkowi');
        await openConversation(P.A.page, 'Czarek');
    });

    test.afterAll(async () => {
        if (browser) await browser.close();
    });

    test('01 oferta bez celu: rollback stanu, wpis bledu, brak optymistycznego sukcesu', async () => {
        // po rollbacku historie nie jest pusta -> baner [Sparuj], nie empty-CTA
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`).first().click({timeout: 15000});
        // serwer odmawia w trakcie wysylki (brak Czarka na lokacji)
        await pushText(P.A.page, 'Szepnij komu co?');
        await pumpAll(P.A);
        // status: jednoznaczna informacja o niedoreczeniu
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Oferta parowania nie dotarła do Czarek — spróbuj ponownie');
        // historia: wpis bledu, brak klamliwego sukcesu
        const hist = await popupHistoryText(P.A.page);
        expect(hist).toContain('Oferta parowania nie dotarła do Czarek — spróbuj ponownie');
        expect(hist).not.toContain('Wysłano ofertę parowania dla Czarek');
        // stan wrocił do niesparowanego. Uwaga: wpis bledu jest juz w
        // historii, wiec NIE ma pustego CTA onboardingowego — jest baner
        // "Rozmowa niesparowana" z CTA [Sparuj] (renderBanner, U2).
        await expect(P.A.page.locator(`${POPUP} .arkszept-banner`))
            .toContainText('Rozmowa niesparowana', {timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-banner button:has-text("Sparuj")`))
            .toBeVisible({timeout: 15000});
    });

    test('02 ponowiona oferta po rollbacku przechodzi normalnie', async () => {
        // po rollbacku kolejny klik Sparuj musi dzialac jak za pierwszym razem
        // po rollbacku historie nie jest pusta -> baner [Sparuj], nie empty-CTA
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`).first().click({timeout: 15000});
        await pumpAll(P.A);
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Wysłano ofertę parowania dla Czarek — dostarczono do serwera');
        expect(await popupHistoryText(P.A.page))
            .toContain('Wysłano ofertę parowania dla Czarek');
        // i oczekuje na akceptacje (status neutralny z pierwszego kliku
        // zostal nadpisany przez delivered — empty state zostaje zamkniety)
        await expect(P.A.page.locator(`${POPUP} .arkszept-empty`)).toHaveCount(0);
    });
});
