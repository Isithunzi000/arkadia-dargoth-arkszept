/**
 * arkszept E2E: odmowa entropii na zywym kliencie (B4).
 *
 * Wodospad generateKeyPair (index.ts): CSPRNG -> zapasowa para z puli
 * entropii -> odmowa ('za malo entropii'). Do tej pory pokryte tylko w
 * vitest wire2 (keygenPool odrzuca ponizej progu). Na zywym kliencie:
 * addInitScript stubuje crypto.getRandomValues PRZED bootem pluginu,
 * pula w LS jest pusta (swiezy gracz) -> klik Sparuj konczy sie notka
 * i ZEREM ramek na drucie (oferta nie wylatuje).
 *
 * RED: ten sam test bez stuba CSPRNG pada (oferta wylatuje, notki brak).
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
    rawGameCommands,
    startPlayers,
} from './audit-helpers';

test.describe('arkszept e2e: odmowa entropii (B4)', () => {
    test.setTimeout(1_500_000);
    let browser2: Browser;
    let P: Record<'A' | 'B', Player>;

    test.beforeAll(async () => {
        browser2 = await launchGameBrowser({});
        P = (await startPlayers(browser2, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ], {
            importZip: true,
            initScripts: {
                // stub CSPRNG tylko u A: randomBytesCsprng zlapie -> null,
                // pula pusta (swiezy gracz) -> generateKeyPair rzuca
                A: () => {
                    const c = (window as any).crypto;
                    if (c) {
                        const orig = c.getRandomValues.bind(c);
                        c.getRandomValues = (arr: Uint8Array) => {
                            // Drift klienta 2026-09-26: sesja/handoff klienta
                            // dzwoni po getRandomValues przy bocie (id 12/16 B),
                            // globalny stub wywalal caly boot (#message-input
                            // nigdy nie wstawal). Plugin zada jedynie 32 B
                            // (randomBytesCsprng -> makeKeygen2), wiec bramka
                            // na rozmiar odcina tylko keygen pluginu.
                            if (arr && arr.byteLength >= 32) {
                                throw new Error('stub e2e: brak CSPRNG');
                            }
                            return orig(arr);
                        };
                    }
                },
            },
        })) as Record<'A' | 'B', Player>;
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        await openConversation(P.A.page, 'Bartek');
    });

    test.afterAll(async () => {
        if (browser2) await browser2.close();
    });

    test('brak CSPRNG i pustej puli: Sparuj odrzucone z notka, zero ramek, brak oferty u B', async () => {
        const sent0 = (await rawGameCommands(P.A.page)).filter((w) => /^szepnij/i.test(w)).length;
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Przeglądarka nie udostępniła bezpiecznego generatora liczb losowych', {timeout: 15000});
        await pumpAll(P.A, P.B);
        expect(
            (await rawGameCommands(P.A.page)).filter((w) => /^szepnij/i.test(w)).length,
            'zero ramek parowania na drucie',
        ).toBe(sent0);
        expect(await popupHistoryText(P.B.page), 'B: zadna oferta nie doszla').not.toContain('Oferta parowania');
        // B dalej niesparowany: u A brak wpisu 'Sparowano'
        expect(await popupHistoryText(P.A.page)).not.toContain('Sparowano z Bartek');
    });
});
