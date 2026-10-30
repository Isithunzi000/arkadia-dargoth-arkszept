/**
 * audyt-7: dynamic fit dolnego pasa (fale F11/F12) — E2E na kliencie Dargoth
 *
 * Defekt F11: sztywne min-height historii + baner SAS spychaly rzad
 * wysylki pod dolna krawedz panelu (sticky status maskowal ucieczke).
 * F12: budzet pikseli z progami - historia dostaje reszte flexa.
 *
 * REKALIBRACJA po U1/U2 (2026-09-21, pomiary sonda geo na realnym
 * kliencie, panel = .floating-panel klienta):
 *   - wowczas domyslny popup klienta to 640x288 (root 253.8x638 -> tryb
 *     JEDNOPANELOWY: 638 < progu 640), compact OFF (>=240 px)
 *   - root ma overflow-y:auto - przy ekstremalnie niskim panelu calosc
 *     scrolluje, ale "Wyslij" zostaje w widocznym obszaru
 *   - zmierzone: baner 34 px, historia 45.8 px (z banerem SAS), pusta
 *     textarea 31.1 px, 3 linie 68 px, status 18 px (1 linia)
 *   - panel 250 px wysokosci: root 215.8 -> compact ON, Wyslij w srodku
 *
 * REKALIBRACJA v4.0.18 (2026-10-29): plugin ustawia wlasny startowy
 * rozmiar okna (initialWidth/Height: min(1000px, 85vw) x min(650px, 85vh)),
 * wiec male 640x288 przestaje byc domyslne. Piny 1 i 3 pinuja to samo
 * ogniwo regresji explicite przez resizePanel(640, 288) - scenariusz
 * malych okien ma zostac pokryty na zawsze, niezaleznie od startowego
 * rozmiaru. Nowy pin 6: start 1000x650 -> ustawienia bez scrolla.
 *
 * Twarde piny geometryczne (regresja F11/F12):
 *   1. 640x288 (resize), sparowani + baner SAS + status: "Wyslij"
 *      w calosci wewnatrz .arkszept-root, compact OFF.
 *   2. waski viewport 350x720: to samo + status jedna linia (ellipsis).
 *   3. budzet z banerem SAS przy 640x288: baner <36 px, historia >=40 px,
 *      bez compact.
 *   4. textarea autoGrow: 1 linia pusta (<=33) -> >=50 px przy 3 liniach
 *      -> 1 linia po wyslaniu.
 *   5. niski panel (250 px): compact ON, "Wyslij" nadal widoczny.
 *   6. startowy 1000x650: panel w rozmiarze startowym, widok Ustawien
 *      (najgorszy przypadek: oba klawisze bindu) miesci sie w scrollporcie
 *      bez scrollowania.
 *
 * Screenshoty dowodowe do ARKSZEPT_AUDIT_DIR (przed/po dla raportu fali).
 */
import {expect, test} from '@playwright/test';
import {
    POPUP,
    addContact,
    openConversation,
    pairBoth,
    startPlayers,
    pumpAll,
} from './audit-helpers';
import type {Page} from '@playwright/test';

// Geometria przycisku "Wyslij" wzgledem widocznego obszaru .arkszept-root.
// U2: Wyslij zyje w wierszu kompozera (.arkszept-composer), nie w dawnej
// belce .arkszept-row-spread (to dzis wiersz statusu + stopki).
async function sendBtnGeo(page: Page): Promise<{
    ok: boolean; overflow: number; rootH: number; historyH: number; statusH: number;
}> {
    return await page.evaluate(() => {
        const root = document.querySelector('.arkszept-root');
        const btn = document.querySelector('.arkszept-root .arkszept-composer button.arkszept-btn');
        const hist = document.querySelector('.arkszept-root .arkszept-history');
        const status = document.querySelector('.arkszept-root .arkszept-status');
        if (!root || !btn || !hist || !status) {
            return {ok: false, overflow: -1, rootH: 0, historyH: 0, statusH: 0};
        }
        const r = root.getBoundingClientRect();
        const b = btn.getBoundingClientRect();
        return {
            ok: b.bottom <= r.bottom + 1 && b.top >= r.top - 1,
            overflow: Math.round((b.bottom - r.bottom) * 10) / 10,
            rootH: Math.round(r.height * 10) / 10,
            historyH: Math.round(hist.getBoundingClientRect().height * 10) / 10,
            statusH: Math.round(status.getBoundingClientRect().height * 10) / 10,
        };
    });
}

async function shotPanel(page: Page, name: string): Promise<void> {
    const frame = page.locator('.managed-panel', {has: page.locator(POPUP)}).first();
    const box = (await frame.boundingBox().catch(() => null)) ?? (await page.locator(POPUP).boundingBox());
    if (box) {
        await page.screenshot({
            path: `${process.env.ARKSZEPT_AUDIT_DIR ?? 'audit-results'}/${name}.png`,
            clip: {x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: box.width + 24, height: box.height + 24},
        });
    }
}

// Deterministyczna zmiana rozmiaru panelu klienta (jak w macierzy wizualnej
// U8) - ResizeObserver pluginu sam przestawi compact/two-pane.
async function resizePanel(page: Page, w: number, h: number): Promise<void> {
    await page.evaluate(([w, h]: [number, number]) => {
        const root = document.querySelector('.arkszept-root') as HTMLElement;
        const panel = root.closest('.floating-panel') as HTMLElement;
        panel.style.width = w + 'px';
        panel.style.height = h + 'px';
        panel.style.left = '10px';
        panel.style.top = '10px';
    }, [w, h] as [number, number]);
    await page.waitForTimeout(700); // ResizeObserver
}

test.describe('audyt 7: fit dolnego pasa (F11/F12)', () => {
    test.describe.configure({mode: 'serial'});
    test.setTimeout(300000);

    test('01 640x288 (resize): Wyslij w calosci widoczny z banerem i statusem', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        try {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await pumpAll(P.A, P.B);
            // warunki scenariusza: baner SAS i status echo po parowaniu
            await expect(P.A.page.locator(`${POPUP} .arkszept-banner`)).toHaveCount(1);
            await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Sparowano');
            // v4.0.18: startowy rozmiar pluginu to 1000x650 - to ogniwo
            // regresji pinuje male okno explicite (jak przed zmiana)
            await resizePanel(P.A.page, 640, 288);
            // U1: po resize z dwoch paneli do 640px klient pokazuje
            // jednopanelowo LISTE - otwieramy rozmowe, zeby mierzyc
            // elementy konwersacji (wyslij/baner/status)
            await openConversation(P.A.page, 'Bartek');
            const geo = await sendBtnGeo(P.A.page);
            console.log(`audit-7.01 geometria: ${JSON.stringify(geo)}`);
            await shotPanel(P.A.page, 'audit7-01-domyslny-640x288');
            expect(geo.ok, `Wyslij poza widocznym obszarem .arkszept-root o ${geo.overflow} px`).toBe(true);
            // rekalibracja U1: root 253.8 px -> compact OFF (prog 240)
            const compact = await P.A.page.locator(POPUP).evaluate(el => el.classList.contains('arkszept-compact'));
            expect(compact, 'przy domyslnym 640x288 (root ~254 px) compact ma byc wylaczony').toBe(false);
        } finally {
            for (const k of Object.keys(P)) await P[k].page.context().close().catch(() => {});
        }
    });

    test('02 waski 350x720: Wyslij widoczny + status jedna linia (ellipsis)', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']],
            {importZip: true, viewport: {width: 350, height: 720}});
        try {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await pumpAll(P.A, P.B);
            await expect(P.A.page.locator(`${POPUP} .arkszept-banner`)).toHaveCount(1);
            await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Sparowano');
            const geo = await sendBtnGeo(P.A.page);
            console.log(`audit-7.02 geometria: ${JSON.stringify(geo)}`);
            await shotPanel(P.A.page, 'audit7-02-waski-350x720');
            expect(geo.ok, `Wyslij poza widocznym obszarem .arkszept-root o ${geo.overflow} px`).toBe(true);
            // status: jedna linia (~18 px), nie dwie (~36 px) - ellipsis zamiast zawijania
            expect(geo.statusH, `status ma ${geo.statusH} px - zawija sie do 2 linii`).toBeLessThan(20);
        } finally {
            for (const k of Object.keys(P)) await P[k].page.context().close().catch(() => {});
        }
    });

    // Budzet geometryczny roota: wysokosci elementow stalych vs historia.
    async function budgetGeo(page: Page): Promise<{
        bannerH: number; historyH: number; taH: number; rootH: number; compact: boolean;
    }> {
        return await page.evaluate(() => {
            const root = document.querySelector('.arkszept-root');
            const banner = document.querySelector('.arkszept-root .arkszept-banner');
            const hist = document.querySelector('.arkszept-root .arkszept-history');
            const ta = document.querySelector('.arkszept-root .arkszept-textarea');
            if (!root || !hist || !ta) {
                return {bannerH: -1, historyH: -1, taH: -1, rootH: -1, compact: false};
            }
            const r1 = (v: number) => Math.round(v * 10) / 10;
            return {
                bannerH: banner ? r1(banner.getBoundingClientRect().height) : 0,
                historyH: r1(hist.getBoundingClientRect().height),
                taH: r1(ta.getBoundingClientRect().height),
                rootH: r1(root.getBoundingClientRect().height),
                compact: root.classList.contains('arkszept-compact'),
            };
        });
    }

    test('03 budzet przy 640x288 (resize) z banerem SAS: baner <36 px, historia >=40 px, bez compact', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        try {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await pumpAll(P.A, P.B);
            await expect(P.A.page.locator(`${POPUP} .arkszept-banner`)).toHaveCount(1);
            // v4.0.18: budzet byl kalibrowany dla 640x288 - pin explicite
            await resizePanel(P.A.page, 640, 288);
            // U1: po resize z dwoch paneli do 640px jednopanelowo pokazuje
            // LISTE - otwieramy rozmowe przed pomiarem budzetu
            await openConversation(P.A.page, 'Bartek');
            const g = await budgetGeo(P.A.page);
            console.log(`audit-7.03 budzet: ${JSON.stringify(g)}`);
            await shotPanel(P.A.page, 'audit7-03-budzet-640x288');
            expect(g.bannerH, `baner ma ${g.bannerH} px - powinien byc jednoliniowy (<36)`).toBeLessThan(36);
            // rekalibracja U1: zmierzone 45.8 px na realnym kliencie
            // (budzet: root 253.8 - header 32 - baner 34 - kompozer 32
            // - meta 24 - status 18 - checkboxy - gapy; dawny pin 75 px
            // liczony dla ukladu jednokolumnowego bez pasa meta)
            expect(g.historyH, `historia ma ${g.historyH} px - budzet daje >=40 (zmierzone 45.8)`).toBeGreaterThanOrEqual(40);
            expect(g.compact, 'przy 640x288 (root ~254 px) compact ma byc wylaczony').toBe(false);
        } finally {
            for (const k of Object.keys(P)) await P[k].page.context().close().catch(() => {});
        }
    });

    test('04 textarea autoGrow: 1 linia pusta -> >=50 px przy 3 liniach -> 1 linia po wyslaniu', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        try {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await pumpAll(P.A, P.B);
            const ta = P.A.page.locator(`${POPUP} textarea`);
            await expect(ta).toBeEnabled();
            const g0 = await budgetGeo(P.A.page);
            console.log(`audit-7.04 pusta: taH=${g0.taH}`);
            // kalibracja: realna 1-linijna textarea = 31.1 px
            expect(g0.taH, `pusta textarea ma ${g0.taH} px - ma trzymac 1 linie (<=33)`).toBeLessThanOrEqual(33);
            await ta.fill('linia pierwsza\nlinia druga\nlinia trzecia');
            await expect(async () => {
                const g = await budgetGeo(P.A.page);
                expect(g.taH, `textarea z 3 liniami ma ${g.taH} px - autoGrow ma dac >=50`).toBeGreaterThanOrEqual(50);
            }).toPass();
            await P.A.page.locator(`${POPUP} button:has-text("Wyślij")`).click();
            await expect(ta).toHaveValue('');
            const g2 = await budgetGeo(P.A.page);
            console.log(`audit-7.04 po wyslaniu: taH=${g2.taH}`);
            expect(g2.taH, `po wyslaniu textarea ma ${g2.taH} px - ma wrocic do 1 linii (<=33)`).toBeLessThanOrEqual(33);
        } finally {
            for (const k of Object.keys(P)) await P[k].page.context().close().catch(() => {});
        }
    });

    test('05 niski panel (250 px): tryb compact wlaczony, Wyslij widoczny', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        try {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await pumpAll(P.A, P.B);
            await expect(P.A.page.locator(`${POPUP} .arkszept-banner`)).toHaveCount(1);
            // deterministycznie: niski panel przez resize (sonda: root 215.8)
            await resizePanel(P.A.page, 640, 250);
            // U1: po resize do 640px jednopanelowo pokazuje LISTE -
            // otwieramy rozmowe przed pomiarem (root/historia/textarea)
            await openConversation(P.A.page, 'Bartek');
            const g = await budgetGeo(P.A.page);
            console.log(`audit-7.05 budzet: ${JSON.stringify(g)}`);
            expect(g.rootH, `root ma ${g.rootH} px - scenariusz wymaga <240`).toBeLessThan(240);
            expect(g.compact, 'przy root <240 px compact ma byc wlaczony').toBe(true);
            const geo = await sendBtnGeo(P.A.page);
            console.log(`audit-7.05 geometria: ${JSON.stringify(geo)}`);
            await shotPanel(P.A.page, 'audit7-05-compact-250');
            expect(geo.ok, `Wyslij poza widocznym obszarem .arkszept-root o ${geo.overflow} px`).toBe(true);
        } finally {
            for (const k of Object.keys(P)) await P[k].page.context().close().catch(() => {});
        }
    });

    test('06 startowy 1000x650: panel w rozmiarze startowym, ustawienia bez scrolla (oba bindy)', async ({browser}) => {
        // v4.0.18: plugin ustawia startowy rozmiar okna min(1000px, 85vw) x
        // min(650px, 85vh). Cel: po wejsciu w ustawienia wszystko widac
        // bez scrollowania - najgorszy przypadek to ustawiony bind (oba
        // klawisze: Ustaw + Wyczysc). Viewport domyslny PW (1280x720):
        // szerokosc = 1000, wysokosc = min(650, 612) = 612.
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        try {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            // najgorszy przypadek: bind ustawiony -> dwa klawisze w sekcji
            await P.A.page.locator(`${POPUP} .arkszept-settings-btn`).click();
            await expect(P.A.page.locator(`${POPUP} .arkszept-settings`)).toBeVisible();
            await P.A.page.locator(`${POPUP} .arkszept-bind-set`).click();
            await P.A.page.locator(`${POPUP} .arkszept-bind-label`).first()
                .filter({hasText: 'naciśnij kombinację'}).waitFor();
            await P.A.page.keyboard.press('Control+v');
            await expect(P.A.page.locator(`${POPUP} .arkszept-bind-label`).first()).toContainText('CTRL+V');

            const geo = await P.A.page.evaluate(() => {
                const root = document.querySelector('.arkszept-root');
                const panel = root?.closest('.floating-panel');
                const settings = document.querySelector('.arkszept-root .arkszept-settings');
                const host = settings?.parentElement; // .arkszept-history = scrollport
                const setBtn = document.querySelector('.arkszept-root .arkszept-bind-set');
                const clearBtn = document.querySelector('.arkszept-root .arkszept-bind-clear');
                if (!root || !panel || !settings || !host || !setBtn || !clearBtn) {
                    return {ok: false, why: 'brak elementow'};
                }
                const r1 = (v: number) => Math.round(v * 10) / 10;
                const hostR = host.getBoundingClientRect();
                return {
                    ok: true,
                    panelW: r1(panel.getBoundingClientRect().width),
                    panelH: r1(panel.getBoundingClientRect().height),
                    hostScrolls: host.scrollHeight > host.clientHeight + 1,
                    setVisible: setBtn.getBoundingClientRect().bottom <= hostR.bottom + 1,
                    clearVisible: clearBtn.getBoundingClientRect().bottom <= hostR.bottom + 1,
                };
            });
            console.log(`audit-7.06 geometria: ${JSON.stringify(geo)}`);
            await shotPanel(P.A.page, 'audit7-06-start-1000x650-ustawienia');
            expect(geo.ok).toBe(true);
            expect(geo.panelW, `startowa szerokosc panelu ${geo.panelW} - ma byc ~1000`).toBeGreaterThanOrEqual(950);
            expect(geo.panelH, `startowa wysokosc panelu ${geo.panelH} - ma byc ~612-650`).toBeGreaterThanOrEqual(590);
            expect(geo.hostScrolls, 'widok ustawien ma sie miescic w scrollporcie bez scrolla').toBe(false);
            expect(geo.setVisible, 'klawisz Ustaw bind ma byc widoczny bez scrolla').toBe(true);
            expect(geo.clearVisible, 'klawisz Wyczysc bind ma byc widoczny bez scrolla').toBe(true);
        } finally {
            for (const k of Object.keys(P)) await P[k].page.context().close().catch(() => {});
        }
    });
});
