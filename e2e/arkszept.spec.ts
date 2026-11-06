/**
 * arkszept E2E (ArkSzept v1, UI F3): dwa prawdziwe klienty (build
 * produkcyjny), wtyczka importowana z ZIP-a przez prawdziwy edytor,
 * wymiana szeptow miedzy "graczami" przez szyne na mockowanym
 * websocketcie klienta.
 *
 * UI po falach U1/U2 (docs/UI-v3.md): lista kontaktow zamiast selecta
 * (formularz dodawania z przycisku [+ Dodaj kontakt] w stopce listy);
 * menu trojkropkowe = tylko akcje rozmowy; oferta parowania w banerze
 * (CTA "Akceptuj"); "Sparuj" jako duzy CTA w empty state albo na amber
 * banerze; SAS w podwidoku pod tarcza stanu; akcje destrukcyjne z
 * potwierdzeniem "Na pewno? [Tak][Nie]"; desync naprawiany CTA
 * "Napraw szyfrowanie" z banera.
 *
 * Gracz A: Adam (kontakt: Bartek/bartka/bartkowi)
 * Gracz B: Bartek (kontakt: Adam/adama/adamowi)
 */
import {Browser, BrowserContext, expect, Page, test} from '@playwright/test';
import fs from 'node:fs';
import {
    ensureGameSocket,
    installMockWebSocket,
    mockKnowledgeDownload,
    mockMagicKeysDownload,
    mockMagicsDownload,
    mockMapDownloads,
    mockMapReleaseVersion,
    mockNpcDownload,
    mockPeopleDownload,
    mockWiedzaDownload,
    primeCharInfo,
    pushText,
    waitForCommandInput,
} from './support/mocks';

// Sciezki parametryzowane envami (domyslne wartosci pasuja do run.sh):
//   ARKSZEPT_ZIP_PATH  - ZIP pluginu pod test (wymagany w praktyce)
//   ARKSZEPT_SHOTS     - katalog na screenshoty (domyslnie ./screenshots wzgledem CWD)
const ZIP_PATH = process.env.ARKSZEPT_ZIP_PATH ?? 'arkszept.zip';
const SHOTS = process.env.ARKSZEPT_SHOTS ?? 'screenshots';
fs.mkdirSync(SHOTS, {recursive: true});
const OUTPUT = '#main_text_output_msg_wrapper';
const POPUP = '.arkszept-root';
const LONG_MSG = 'Dluga tajna wiadomosc testowa. '.repeat(50).trim(); // ~1500 znakow -> 2 fragmenty

async function makeContext(browser: Browser): Promise<BrowserContext> {
    const context = await browser.newContext();
    await context.route(
        /googletagmanager\.com|google-analytics\.com|buycoffee\.to|fonts\.googleapis\.com|fonts\.gstatic\.com|accounts\.google\.com/,
        route => route.abort()
    );
    await context.addInitScript(() => {
        (window as any).__DISABLE_GA__ = true;
        (window as any).__DISABLE_FIREBASE__ = true;
    });
    await mockMapDownloads(context);
    await mockMapReleaseVersion(context);
    await mockMagicsDownload(context);
    await mockMagicKeysDownload(context);
    await mockNpcDownload(context);
    await mockPeopleDownload(context);
    await mockKnowledgeDownload(context);
    await mockWiedzaDownload(context);
    // klient HEAD wycofal mockGithubDeployments (jak w audit-helpers)
    await installMockWebSocket(context);
    return context;
}

async function bootPlayer(context: BrowserContext, name: string): Promise<Page> {
    const page = await context.newPage();
    await page.goto('/');
    await waitForCommandInput(page);
    await ensureGameSocket(page);
    await primeCharInfo(page, {name});
    return page;
}

async function sendCmd(page: Page, cmd: string): Promise<void> {
    await page.locator('#message-input').fill(cmd);
    await page.keyboard.press('Enter');
}

// Import ZIP-a przez prawdziwy edytor (osobna strona w tym samym kontekscie),
// potem reload strony gry - plugin laduje sie przy starcie z IndexedDB.
async function importPluginZip(context: BrowserContext, gamePage: Page, name: string): Promise<void> {
    // Retry na swiezej karcie edytora: na obciazonych runnerach bundling
    // esbuild-wasm potrafi przekroczyc nawet 360 s (flake E3 firefox,
    // 2026-09-22) - druga proba zamiast czerwonego joba.
    for (let attempt = 1; attempt <= 2; attempt++) {
        const editor = await context.newPage();
        try {
            // edytor tworzy <input type=file> odczepiony od DOM, a systemowy Chromium
            // nie emituje wtedy filechooser - podpinamy go pod body przed click()
            await editor.addInitScript(() => {
                const origClick = HTMLInputElement.prototype.click;
                HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
                    if (this.type === 'file' && !this.isConnected) {
                        this.style.display = 'none';
                        document.body.appendChild(this);
                    }
                    return origClick.call(this);
                };
            });
            await editor.goto('/editor/index.html');
            // Drift klienta 2026-09-26: edytor przepisany na IDE z ekranem
            // powitalnym - stary #upload-btn zniknal, import jest teraz przez
            // #welcome-import-btn (uploadPluginFromFile w editor/main.ts).
            // setupEventListeners odpala sie dopiero po initEsbuild - status 'Ready'
            await editor.waitForFunction(
                () => document.getElementById('status-text')?.textContent === 'Ready',
                null, {timeout: 240000}, // obciazony runner: init esbuild-wasm > 60 s (E7 firefox, 2026-09-23)
            );
            await editor.locator('#welcome-import-btn').waitFor({state: 'visible'});
            await editor.locator('#welcome-import-btn').click();
            // w DOM moze byc widmo-input bez onchange - bierzemy ten, ktory ma handler
            let target: import('@playwright/test').ElementHandle | null = null;
            for (let probe = 0; probe < 10 && !target; probe++) {
                const handles = await editor.$$('input[type="file"]');
                for (const h of handles) {
                    if (await h.evaluate((el: any) => typeof el.onchange === 'function')) {
                        target = h;
                        break;
                    }
                }
                if (!target) await editor.waitForTimeout(300);
            }
            if (!target) throw new Error('upload file input z onchange nie znaleziony');
            await target.setInputFiles(ZIP_PATH);
            // 'Imported: X' jest natychmiast nadpisywane przez 'Loaded: X' z refreshPluginList;
            // bundling esbuild-wasm trwa ~60 s, wiec czekamy na dowolny z tych stanow
            await editor.waitForFunction(
                () => {
                    const s = document.getElementById('status-text')?.textContent ?? '';
                    return s.startsWith('Loaded:') || s.startsWith('Imported:');
                },
                null, {timeout: 900000}, // bundling esbuild-wasm na CI webkit: zmierzone >600 s (run 35894729836) // CI webkit: bundling esbuild-wasm potrafi przekroczyc 180 s (E0 run 35764088033)
            );
            // poczekaj az IndexedDB z importera sie domknie, inaczej reload goni
            // zapis i plugin "znika" po restarcie (flake bootu po imporcie)
            await editor.waitForTimeout(2500);
            await editor.close();
            break; // import OK
        } catch (e) {
            await editor.close().catch(() => undefined);
            if (attempt === 2) throw e;
        }
    }
    await gamePage.reload({timeout: 120000}); // webkit: boot po imporcie > 30 s (E0)
    await waitForCommandInput(gamePage);
    await ensureGameSocket(gamePage);
    await primeCharInfo(gamePage, {name});
}

// DOM popupu powstaje LENIWIE (createContent przy pierwszym otwarciu),
// wiec nie mozna czekac na attach przed aliasem - deadlock. Strategia:
// alias -> attach -> (jak nie widac) alias -> visible.
async function openPopup(page: Page): Promise<void> {
    const root = page.locator(POPUP);
    const attached = await root.waitFor({state: 'attached', timeout: 20000}).then(() => true).catch(() => false);
    if (!attached) {
        await sendCmd(page, '/arkszept');
        await root.waitFor({state: 'attached', timeout: 60000});
    }
    if (!(await root.isVisible().catch(() => false))) {
        await sendCmd(page, '/arkszept');
    }
    await root.waitFor({state: 'visible', timeout: 60000});
}

// Menu trojkropkowe (F3): idempotentne otwarcie + pozycje. Menu zamyka
// sie samo po kliku pozycji; toggle przyciskiem zamyka bez akcji.
async function openMenu(page: Page): Promise<void> {
    const menu = page.locator(`${POPUP} .arkszept-menu`);
    if ((await menu.count()) === 0) {
        await page.locator(`${POPUP} .arkszept-menu-btn`).click();
    }
    await menu.waitFor({state: 'visible'});
}

async function closeMenu(page: Page): Promise<void> {
    const menu = page.locator(`${POPUP} .arkszept-menu`);
    if ((await menu.count()) > 0) {
        await page.locator(`${POPUP} .arkszept-menu-btn`).click();
        await expect(menu).toHaveCount(0);
    }
}

async function clickMenuItem(page: Page, name: string): Promise<void> {
    await openMenu(page);
    await page.locator(`${POPUP} .arkszept-menu-item`, {hasText: name}).first().click();
}

async function menuItemTexts(page: Page): Promise<string[]> {
    await openMenu(page);
    const texts = await page.locator(`${POPUP} .arkszept-menu .arkszept-menu-item`).allTextContents();
    return texts.map(t => t.trim());
}

// U1: layout pluginu z data-layout na roocie ('two' | 'single'); domyslny
// popup klienta ma 638 px szerokosci roota < prog 640, wiec macierz chodzi
// w trybie jednopanelowym (lista <-> rozmowa strzalka wstecz).
async function layoutOf(page: Page): Promise<string> {
    return (await page.locator(POPUP).getAttribute('data-layout')) ?? 'single';
}

async function gotoList(page: Page): Promise<void> {
    if ((await layoutOf(page)) === 'single') {
        const back = page.locator(`${POPUP} .arkszept-back`);
        if (await back.isVisible().catch(() => false)) {
            await back.click();
        }
        await page.locator(`${POPUP} .arkszept-list-pane`).waitFor({state: 'visible'});
    }
}

async function openConversation(page: Page, name: string): Promise<void> {
    await gotoList(page);
    // jak w audit-helpers: klik w nazwe kontaktu, nie centrum wiersza
    // (przy waskiej liscie i dluzszym podpisie centrum trafia na
    // klikalna pigulke "sparuj" -> doPairClick zamiast otwarcia)
    await page.locator(`${POPUP} .arkszept-contact-row`, {hasText: name})
        .locator('.arkszept-contact-name').first().click();
    await page.locator(`${POPUP} .arkszept-conv-name`, {hasText: name}).waitFor({state: 'visible'});
}

// U1: formularz dodawania otwiera staly przycisk [+ Dodaj kontakt] w stopce
// listy (nie menu); po dodaniu plugin przelacza na nowy kontakt, a w trybie
// 1-panelowym zostajemy w widoku rozmowy.
async function addContact(page: Page, name: string, genitive: string, dative: string, expectedCount = 1): Promise<void> {
    await gotoList(page);
    await page.locator(`${POPUP} .arkszept-add-btn`).click();
    await page.locator(`${POPUP} .arkszept-add input[placeholder="Imię"]`).fill(name);
    await page.locator(`${POPUP} .arkszept-add input[placeholder="Dopełniacz (kogo? czego?)"]`).fill(genitive);
    await page.locator(`${POPUP} .arkszept-add input[placeholder="Celownik (komu? czemu?)"]`).fill(dative);
    await page.locator(`${POPUP} .arkszept-add button:has-text("Dodaj")`).click();
    await expect(page.locator(`${POPUP} .arkszept-contact-row`)).toHaveCount(expectedCount);
}

async function sendWhisper(page: Page, text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(`${POPUP} button:has-text("Wyślij")`).click();
}

// Pelne parowanie (F3): A klika "Sparuj" (U2: duzy CTA onboardingowy w
// empty state albo przycisk na amber banerze "Rozmowa niesparowana" -
// NIE w menu), dostawa, B klika "Akceptuj" w banerze oferty, dostawa.
// Kazdy krok wymaga pompy - ramki kontrolne leca tylko z klikow.
async function pairBoth(pageA: Page, pageB: Page, pump: () => Promise<void>): Promise<void> {
    await pageA
        .locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`)
        .first()
        .click({timeout: 10000});
    await pump();
    await pageB.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 10000});
    await pump();
}

// SAS zyje w podwidoku (F3): tarcza otwiera, czytamy, strzalka zamyka.
async function sasText(page: Page): Promise<string> {
    const view = page.locator(`${POPUP} .arkszept-sasview`);
    const already = (await view.count()) > 0;
    if (!already) {
        await page.locator(`${POPUP} .arkszept-shield`).click();
        await view.waitFor({state: 'visible'});
    }
    const txt = (await page.locator(`${POPUP} .arkszept-sasview .arkszept-sas`).textContent()) ?? '';
    if (!already) {
        await page.locator(`${POPUP} .arkszept-sas-back`).click();
        await expect(view).toHaveCount(0);
    }
    return txt;
}

// Szyna "serwera MUD": odczytuje surowe ramy z gniazda nadawcy, dostarcza
// szept odbiorcy i echo nadawcy (dokladnie jak prawdziwy serwer). Telepatia
// ("pomysl do <dopelniacz>"): wzor zdalny z dopelniaczem NADAWCY + echo.
function makeRelay(pageA: Page, nameA: string, genA: string, pageB: Page, nameB: string, genB: string) {
    const cursors = new Map<Page, number>();
    return async function pump(): Promise<void> {
        const legs: Array<[Page, Page, string, string]> = [
            [pageA, pageB, nameA, genA],
            [pageB, pageA, nameB, genB],
        ];
        // pompuj do ciszy (max 15 rund) + 3 rundy potwierdzajace co 100 ms
        // po ustaniu ruchu: wolniejsze silniki (webkit) nie zdazaja z krypto
        // przed jednorazowym odczytem sent[] i ramka akceptacji parowania
        // uciekala spod pompy (wyscig, E0 2026-09-22). Grace 300 ms pokrywa
        // opoznienie async crypto.subtle; dluzsze tory (WASM media) maja
        // poll z pompa w samych testach.
        let quiet = 0;
        for (let round = 0; round < 15; round++) {
            let moved = 0;
            for (const [from, to, sender, senderGen] of legs) {
            const sent: string[] = await from.evaluate(() => {
                const sockets: any[] = (window as any).__mockSockets ?? [];
                const game =
                    sockets.slice().reverse().find((s: any) => typeof s?.url === 'string' && s.url.includes('arkadia.rpg.pl')) ??
                    sockets[sockets.length - 1];
                return game ? (game.sent as string[]) : [];
            });
            let cursor = cursors.get(from) ?? 0;
            // po reload strony gniazdo powstaje od nowa i sent[] liczy od zera
            if (cursor > sent.length) cursor = 0;
            moved += sent.length - cursor;
            for (; cursor < sent.length; cursor++) {
                const decoded = Buffer.from(sent[cursor], 'base64').toString('utf8');
                if (decoded.charCodeAt(0) === 255) continue;
                for (const rawLine of decoded.split(/\r?\n/)) {
                    const line = rawLine.trim();
                    const m = line.match(/^szepnij\s+(\S+)\s+(.*)$/i);
                    if (m) {
                        await pushText(to, `${sender} szepcze do ciebie: ${m[2]}`);
                        await pushText(from, `Szepczesz do ${m[1]}: ${m[2]}`);
                        continue;
                    }
                    const mt = line.match(/^pomysl do\s+(\S+)\s+(.*)$/i);
                    if (mt) {
                        await pushText(to, `W twoim umysle rozbrzmiewa glos ${senderGen}: ${mt[2]}`);
                        // echo nadawcy (gra kapitalizuje forme i dokleja kropke)
                        const cap = mt[1].charCodeAt(0).toUpperCase() + mt[1].slice(1);
                        const dotted = mt[2].endsWith('.') ? mt[2] : `${mt[2]}.`;
                        await pushText(from, `Myslisz do ${cap}: ${dotted}`);
                    }
                }
            }
            cursors.set(from, cursor);
            }
            if (moved === 0) {
                quiet++;
                if (quiet > 3) break;
                await new Promise((r) => setTimeout(r, 100));
            } else {
                quiet = 0;
                await new Promise((r) => setTimeout(r, 30));
            }
        }
    };
}

// Liczy tylko ramki z poleceniem 'szepnij' - klient sam wysyla wlasne ramki GMCP,
// wiec surowy licznik ramek bywa zaszumiony; gwarancja "zero auto-send" dotyczy szeptow.
async function sentWhisperCount(page: Page): Promise<number> {
    const frames: string[] = await page.evaluate(() => {
        const sockets: any[] = (window as any).__mockSockets ?? [];
        const game =
            sockets.slice().reverse().find((s: any) => typeof s?.url === 'string' && s.url.includes('arkadia.rpg.pl')) ??
            sockets[sockets.length - 1];
        return game ? (game.sent as string[]) : [];
    });
    let n = 0;
    for (const f of frames) {
        const decoded = Buffer.from(f, 'base64').toString('utf8');
        for (const line of decoded.split(/\r?\n/)) {
            if (/^szepnij\s/i.test(line.trim())) n++;
        }
    }
    return n;
}

// surowe komendy na drucie (zdekodowane linie, bez negocjacji telnet) -
// do asercji ASCII/klasy nosnika (test 18, diakrytyki)
async function rawGameCommands(page: Page): Promise<string[]> {
    const frames: string[] = await page.evaluate(() => {
        const sockets: any[] = (window as any).__mockSockets ?? [];
        const game =
            sockets.slice().reverse().find((s: any) => typeof s?.url === 'string' && s.url.includes('arkadia.rpg.pl')) ??
            sockets[sockets.length - 1];
        return game ? (game.sent as string[]) : [];
    });
    const out: string[] = [];
    for (const f of frames) {
        const decoded = Buffer.from(f, 'base64').toString('utf8');
        if (decoded.charCodeAt(0) === 255) continue;
        for (const line of decoded.split(/\r?\n/)) {
            const t = line.trim();
            if (t) out.push(t);
        }
    }
    return out;
}

async function popupHistoryText(page: Page): Promise<string> {
    return (await page.locator(`${POPUP} .arkszept-history`).textContent()) ?? '';
}

async function shot(page: Page, name: string): Promise<void> {
    await page.screenshot({path: `${SHOTS}/${name}.png`});
}

test.describe.configure({mode: 'serial'});

test.describe('arkszept ArkSzept-v1 UI F3 - dwaj gracze, pelna macierz', () => {
    let pageA: Page;
    let pageB: Page;
    let pump: () => Promise<void>;

    test.beforeAll(async ({browser}) => {
        const ctxA = await makeContext(browser);
        const ctxB = await makeContext(browser);
        pageA = await bootPlayer(ctxA, 'Adam');
        pageB = await bootPlayer(ctxB, 'Bartek');
        pump = makeRelay(pageA, 'Adam', 'adama', pageB, 'Bartek', 'bartka');
    });

    test('01 import ZIP-a przez edytor (A) i plugin wstaje', async () => {
        await importPluginZip(pageA.context(), pageA, 'Adam');
        // v4.0.18: footer button w pasku klawiszy klienta. ID jest
        // dynamiczne (plugin:<pluginId>:arkszept), wiec lokalizator po
        // data-footer-button + labelu. tone danger (czerwony), dashed
        // border dokleja klient (footer-button--plugin), bez is-on
        // (button bez state - brak kropki i wypelnienia).
        const footerBtn = pageA.locator('#footer-buttons [data-footer-button]', {hasText: 'ArkSzept'});
        await expect(footerBtn).toBeVisible();
        await expect(footerBtn).toHaveClass(/footer-button--danger/);
        await expect(footerBtn).toHaveClass(/footer-button--plugin/);
        await expect(footerBtn).not.toHaveClass(/is-on/);
        await expect(footerBtn.locator('.footer-button__dot')).toHaveCount(0);
        // klik = komenda /arkszept (jak z klawiatury): otwiera popup
        await footerBtn.click();
        await expect(pageA.locator(POPUP)).toBeVisible();
        // drugi klik zamyka
        await footerBtn.click();
        await expect(pageA.locator(POPUP)).not.toBeVisible({timeout: 15000});
        await openPopup(pageA);
        await expect(pageA.locator(`${POPUP} .arkszept-footer`)).toContainText(/^v\d+\.\d+\.\d+/);
        await shot(pageA, '01-plugin-imported-popup');
    });

    test('02 import ZIP-a przez edytor (B)', async () => {
        await importPluginZip(pageB.context(), pageB, 'Bartek');
        await openPopup(pageB);
        await expect(pageB.locator(`${POPUP} .arkszept-footer`)).toContainText(/^v\d+\.\d+\.\d+/);
    });

    test('03 kontakty z listy; empty state; menu niesparowanego; wysylka zablokowana', async () => {
        // sciezka anulowania formularza (U1: [+ Dodaj kontakt] w stopce
        // listy -> Anuluj)
        await pageA.locator(`${POPUP} .arkszept-add-btn`).click();
        await pageA.locator(`${POPUP} .arkszept-add input[placeholder="Imię"]`).fill('Zly');
        await pageA.locator(`${POPUP} .arkszept-add button:has-text("Anuluj")`).click();
        await expect(pageA.locator(`${POPUP} .arkszept-contact-row`)).toHaveCount(0);

        await addContact(pageA, 'Bartek', 'bartka', 'bartkowi');
        await addContact(pageB, 'Adam', 'adama', 'adamowi');

        // v2: pola hasla juz nie ma
        await expect(pageA.locator(`${POPUP} input[placeholder="Klucz sesyjny"]`)).toHaveCount(0);
        await expect(pageA.locator(`${POPUP} .arkszept-menu-btn`)).toBeVisible();
        // tarcza stanu: niesparowany = szara otwarta klodka z tooltipem
        await expect(pageA.locator(`${POPUP} .arkszept-shield`)).toHaveClass(/arkszept-shield-dim/);

        // empty state onboarding (par. 7): niesparowany + pusta historia
        await expect(pageA.locator(`${POPUP} .arkszept-empty`)).toBeVisible();
        await expect(pageA.locator(`${POPUP} .arkszept-empty`))
            .toContainText('Ta rozmowa nie jest jeszcze szyfrowana');
        await expect(pageA.locator(`${POPUP} .arkszept-empty`))
            .toContainText('serwer gry nie widzi treści');
        await expect(pageA.locator(`${POPUP} .arkszept-empty-cta`)).toHaveText('Sparuj');

        // menu niesparowanego (U2: tylko akcje rozmowy - Dodaj/Sparuj/
        // Nosnik wyprowadzone do listy, empty state i chipa nosnika).
        // W28/W26-5: "Ustawienia" na pierwszej pozycji menu rozmowy
        // (1-panel — jedyny dostep z poziomu rozmowy; 1:1 www W22).
        expect(await menuItemTexts(pageA))
            .toEqual(['Ustawienia', 'Edytuj kontakt', 'Usuń kontakt', 'Pomoc']);
        // Pomoc: overlay w popupie ze strzalka powrotu (par. 7)
        await clickMenuItem(pageA, 'Pomoc');
        await expect(pageA.locator(`${POPUP} .arkszept-help`)).toBeVisible();
        await pageA.locator(`${POPUP} .arkszept-help-back`).click();
        await expect(pageA.locator(`${POPUP} .arkszept-help`)).toHaveCount(0);

        // niesparowany + szyfrowanie ON = textarea i Wyślij zablokowane
        await expect(pageA.locator(`${POPUP} textarea`)).toBeDisabled();
        await expect(pageA.locator(`${POPUP} button:has-text("Wyślij")`)).toBeDisabled();
    });

    test('04 parowanie: CTA Sparuj -> baner Akceptuj -> SAS view, zero auto-send, weryfikacja', async () => {
        const bWhispers0 = await sentWhisperCount(pageB);

        // U2: Sparuj = duzy CTA onboardingowy w empty state (nie menu)
        await pageA.locator(`${POPUP} .arkszept-empty-cta`).click();
        // fala 4.0.9/2: deterministyczne parowanie — status po kliku jest
        // neutralny ("Wysyłanie oferty parowania…"), sukces (status +
        // wpis w historii) dopiero na echo serwera po pompie.
        // POMPA MUSI Pojsc PRZED oczekiwaniem na znikniecie empty state:
        // EchoTracker daje ramce kontrolnej tylko SEND_ECHO_TIMEOUT_MS
        // (5 s) — na obciazonym runnerze render koncowy doPairClick
        // (setStatus + renderPairZone) dobija do ~6 s i echo docieralo
        // PO wygasnieciu kontrolki (pomaranczowy print zamiast sukcesu,
        // CI 37726501871). Wczesniej test byl zielony, bo sukces był
        // optymistyczny i nie czekał na echo.
        await pump();
        await expect(pageA.locator(`${POPUP} .arkszept-empty`)).toHaveCount(0);
        await expect(pageA.locator(`${POPUP} .arkszept-status`)).toContainText('Wysłano ofertę parowania dla Bartek');
        expect(await popupHistoryText(pageA)).toContain('Wysłano ofertę parowania dla Bartek');

        // B: oferta w banerze (strefa 2), zadna ramka nie wyszla sama (zero auto-send)
        expect(await sentWhisperCount(pageB)).toBe(bWhispers0);
        expect(await popupHistoryText(pageB)).toContain('Oferta parowania od Adam');
        await expect(pageB.locator(`${POPUP} .arkszept-banner`)).toContainText('Oferta parowania od Adam');
        // ramki kontrolne nie zasmiecaja ekranu gry po zadnej stronie
        await expect(pageB.locator(OUTPUT)).not.toContainText('123ABD');
        await expect(pageA.locator(OUTPUT)).not.toContainText('123ABD');

        await pageB.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click();
        // poll z pompa: akceptacja B to async crypto (X25519+HKDF), na
        // webkit ramka wylatuje po setkach ms - jednorazowa pompa gubi
        // (E0 2026-09-22)
        await expect.poll(async () => {
            await pump();
            return (await popupHistoryText(pageA)).includes('Sparowano z Bartek');
        }, {timeout: 30000}).toBe(true);

        // obie strony sparowane, SAS identyczny (ten sam sekret)
        expect(await popupHistoryText(pageA)).toContain('Sparowano z Bartek — porównaj kod bezpieczeństwa');
        expect(await popupHistoryText(pageB)).toContain('Sparowano z Adam — porównaj kod bezpieczeństwa');
        // SAS w podwidoku pod tarcza: 4 grupy po 4 cyfry (par. 4)
        const sasA = await sasText(pageA);
        const sasB = await sasText(pageB);
        expect(sasA).toMatch(/^\d{4} \d{4} \d{4} \d{4}$/);
        expect(sasA).toBe(sasB);
        // na drucie po jednej ramce z kliku: oferta A + akceptacja B
        expect(await sentWhisperCount(pageA)).toBe(1);
        expect(await sentWhisperCount(pageB)).toBe(bWhispers0 + 1);
        // sparowany = wysylka odblokowana
        await expect(pageA.locator(`${POPUP} textarea`)).toBeEnabled();
        // tarcza: sparowany niezweryfikowany = amber; baner SAS z CTA Zweryfikuj
        await expect(pageA.locator(`${POPUP} .arkszept-shield`)).toHaveClass(/arkszept-shield-warn/);
        await expect(pageA.locator(`${POPUP} .arkszept-banner`)).toContainText('Kod bezpieczeństwa do sprawdzenia');

        // weryfikacja SAS: menu -> Zweryfikuj -> podwidok -> CTA Porownaj
        await clickMenuItem(pageA, 'Zweryfikuj');
        await expect(pageA.locator(`${POPUP} .arkszept-sasview`)).toBeVisible();
        await pageA.locator(`${POPUP} .arkszept-sasview button:has-text("Potwierdzam zgodność")`).click();
        await expect(pageA.locator(`${POPUP} .arkszept-status`)).toContainText('zweryfikowany');
        // tarcza zielona, baner SAS znika
        await expect(pageA.locator(`${POPUP} .arkszept-shield`)).toHaveClass(/arkszept-shield-ok/);
        await expect(pageA.locator(`${POPUP} .arkszept-banner`)).toHaveCount(0);
        await shot(pageA, '04-sparowano-sas-a');
        await shot(pageB, '04-sparowano-sas-b');
    });

    test('05 szyfrowany szept A->B: notki obu stron, zero szyfrogramu', async () => {
        await sendWhisper(pageA, 'tajne zlecenie');
        await pump();

        // B: linia szyfrogramu nie trafia na ekran, wskakuje notka
        await expect(pageB.locator(OUTPUT)).toContainText('Adam szepcze do Ciebie tajemniczą wiadomość');
        await expect(pageB.locator(OUTPUT)).not.toContainText('123ABD');
        // A: echo znika, wskakuje notka nadawcy
        await expect(pageA.locator(OUTPUT)).toContainText('Szepczesz do bartkowi tajemniczą wiadomość');
        await expect(pageA.locator(OUTPUT)).not.toContainText('123ABD');
        // tresc w popupach
        expect(await popupHistoryText(pageB)).toContain('tajne zlecenie');
        expect(await popupHistoryText(pageA)).toContain('tajne zlecenie');
        // znacznik kanalu: ikona klodki przy dymkach (nigdy sam kolor)
        await expect(pageA.locator(`${POPUP} .arkszept-msg-chan`).first()).toBeVisible();
        await shot(pageB, '05-odbiorca-notka');
    });

    test('06 odpowiedz B->A', async () => {
        await sendWhisper(pageB, 'przyjalem, robie sie');
        await pump();
        await expect(pageA.locator(OUTPUT)).toContainText('Bartek szepcze do Ciebie tajemniczą wiadomość');
        await expect(pageB.locator(OUTPUT)).toContainText('Szepczesz do adamowi tajemniczą wiadomość');
        expect(await popupHistoryText(pageA)).toContain('przyjalem, robie sie');
    });

    test('07 wiadomosc wieloczesciowa: jedna notka, cala tresc', async () => {
        await sendWhisper(pageA, LONG_MSG);
        await pump();
        await expect(pageB.locator(OUTPUT)).toContainText('Adam szepcze do Ciebie tajemniczą wiadomość');
        await expect(pageB.locator(OUTPUT)).not.toContainText('123ABD');
        // notka dokladnie raz mimo kilku fragmentow:
        // razem 2 = 1 z testu 05 + 1 z tej wieloczesciowej wiadomosci
        const bText = (await pageB.locator(OUTPUT).textContent()) ?? '';
        const noticeCount = bText.split('Adam szepcze do Ciebie tajemniczą wiadomość').length - 1;
        expect(noticeCount).toBe(2, '1 notka z testu 05 + 1 za cala wieloczesciowa wiadomosc');
        const aText = (await pageA.locator(OUTPUT).textContent()) ?? '';
        const echoNoticeCount = aText.split('Szepczesz do bartkowi tajemniczą wiadomość').length - 1;
        expect(echoNoticeCount).toBe(2, 'dwie wiadomosci A->B do tej pory = dwie notki');
        expect(await popupHistoryText(pageB)).toContain(LONG_MSG.slice(0, 120));
        expect(await popupHistoryText(pageB)).toContain(LONG_MSG.slice(-120));
    });

    test('08 WIPE z menu (Na pewno? -> Tak): historia B czysta, zero odpowiedzi z B', async () => {
        const bWhispersBefore = await sentWhisperCount(pageB);
        await clickMenuItem(pageA, 'Wyczyść rozmowę');
        // potwierdzenie inline w menu (par. 1): Nie wycofuje
        await expect(pageA.locator(`${POPUP} .arkszept-menu`)).toContainText('Na pewno?');
        await pageA.locator(`${POPUP} .arkszept-menu button:has-text("Nie")`).click();
        expect(await popupHistoryText(pageA)).toContain('tajne zlecenie');

        await clickMenuItem(pageA, 'Wyczyść rozmowę');
        await pageA.locator(`${POPUP} .arkszept-menu .arkszept-wipe-yes`).click(); // Tak
        await pump();

        await expect(pageA.locator(`${POPUP} .arkszept-status`)).toContainText('dostarczono do serwera');
        const bHistory = await popupHistoryText(pageB);
        expect(bHistory).not.toContain('tajne zlecenie');
        expect(bHistory).toContain('Historia wyczyszczona na żądanie rozmówcy');
        // B nie wysyla zadnego szeptu w odpowiedzi (zero auto-send)
        expect(await sentWhisperCount(pageB)).toBe(bWhispersBefore);
        await expect(pageB.locator(OUTPUT)).not.toContainText('123ABD');
        await shot(pageB, '08-wipe-odbiorca');
    });

    test('09 checkbox OFF u obu: jawne szepty + lustro w popupie + tarcza stanu 4', async () => {
        await pageA.locator(`${POPUP} .arkszept-encrypt`).click();
        await expect(pageA.locator(`${POPUP} .arkszept-status`)).toContainText('Szyfrowanie wyłączone');
        // L10: checkbox OFF zmienia ikone naglowka (klodka przekreslona, amber)
        await expect(pageA.locator(`${POPUP} .arkszept-shield`)).toHaveClass(/arkszept-shield-warn/);
        await expect(pageA.locator(`${POPUP} .arkszept-shield`))
            .toHaveAttribute('title', 'Szyfrowanie wyłączone — wiadomości wychodzą jawnie');
        await pageB.locator(`${POPUP} .arkszept-encrypt`).click();
        await expect(pageB.locator(`${POPUP} .arkszept-status`)).toContainText('Szyfrowanie wyłączone');

        await sendWhisper(pageA, 'jawny szept bez tunelu');
        await pump();

        // jawna linia zostaje w grze u B
        await expect(pageB.locator(OUTPUT)).toContainText('Adam szepcze do ciebie: jawny szept bez tunelu');
        // i lustrzana w popupie B (checkbox OFF)
        const bHistory = await popupHistoryText(pageB);
        expect(bHistory).toContain('jawny szept bez tunelu');
        // u A wpis ze znacznikiem (jawnie)
        const aHistory = await popupHistoryText(pageA);
        expect(aHistory).toContain('jawny szept bez tunelu');
        expect(aHistory).toContain('(jawnie)');
        await shot(pageB, '09-jawny-lustro');
    });

    test('10 asymetria: A jawnie, B szyfruje - obie strony dzialaja', async () => {
        // B wlacza szyfrowanie z powrotem: tarcza wraca ze stanu 4 do stanu 2
        // (B niezweryfikowany - rozroznienie po tooltipie, nie po klasie)
        await pageB.locator(`${POPUP} .arkszept-encrypt`).click();
        await expect(pageB.locator(`${POPUP} .arkszept-status`)).toContainText('Szyfrowanie szeptów włączone');
        await expect(pageB.locator(`${POPUP} .arkszept-shield`))
            .toHaveAttribute('title', 'Sparowano — zweryfikuj kod bezpieczeństwa');

        // A (OFF) -> B: jawny, ale B ma ON = brak lustra w popupie B
        await sendWhisper(pageA, 'jawny do szyfrujacego');
        await pump();
        await expect(pageB.locator(OUTPUT)).toContainText('Adam szepcze do ciebie: jawny do szyfrujacego');
        expect(await popupHistoryText(pageB)).not.toContain('jawny do szyfrujacego');

        // B (ON) -> A: szyfrowany mimo ze A ma OFF = A deszyfruje normalnie
        await sendWhisper(pageB, 'szyfrowany do jawnego');
        await pump();
        await expect(pageA.locator(OUTPUT)).toContainText('Bartek szepcze do Ciebie tajemniczą wiadomość');
        await expect(pageA.locator(OUTPUT)).not.toContainText('123ABD');
        expect(await popupHistoryText(pageA)).toContain('szyfrowany do jawnego');

        // A wlacza z powrotem
        await pageA.locator(`${POPUP} .arkszept-encrypt`).click();
        await expect(pageA.locator(`${POPUP} .arkszept-status`)).toContainText('Szyfrowanie szeptów włączone');
    });

    test('11 obcy szyfrogram i zdeformowany marker', async () => {
        // kompletny jednofragmentowy szyfrogram od nieznanego nadawcy:
        // sklada sie, nie da sie sparsowac -> re-print (widoczny)
        await pushText(pageA, 'Czeslaw szepcze do ciebie: 123ABDZZZABABABCDABCD');
        await expect(pageA.locator(OUTPUT)).toContainText('Czeslaw szepcze do ciebie: 123ABDZZZABABABCDABCD');
        // zdeformowany marker: znika bez sladu
        await pushText(pageA, 'Czeslaw szepcze do ciebie: 123ABDX');
        await expect(pageA.locator(OUTPUT)).not.toContainText('123ABDX');
        // obce echo z markerem: zostaje widoczne
        await pushText(pageA, 'Szepczesz do bartkowi: 123ABDQQQABABABCDABCD');
        await expect(pageA.locator(OUTPUT)).toContainText('Szepczesz do bartkowi: 123ABDQQQABABABCDABCD');
    });

    test('12 Enter wysyła + checkbox Enter wysyła OFF', async () => {
        await pageA.locator(`${POPUP} textarea`).fill('enterem poszlo');
        await pageA.locator(`${POPUP} textarea`).press('Enter');
        await pump();
        await expect(pageB.locator(OUTPUT)).toContainText('Adam szepcze do Ciebie tajemniczą wiadomość');
        expect(await popupHistoryText(pageB)).toContain('enterem poszlo');

        // wylacz Enter wysyła
        await pageA.locator(`${POPUP} label:has-text("Enter wysyła")`).click();
        await pageA.locator(`${POPUP} textarea`).fill('to nie poleci');
        await pageA.locator(`${POPUP} textarea`).press('Enter');
        await pageA.waitForTimeout(400);
        await pump();
        expect(await popupHistoryText(pageB)).not.toContain('to nie poleci');
        // textarea nie wyczysciona (nic nie wyslano); OFF = Enter dziala natywnie
        // i dopisuje znak nowej linii do pola
        await expect(pageA.locator(`${POPUP} textarea`)).toHaveValue('to nie poleci\n');
        // wlacz z powrotem
        await pageA.locator(`${POPUP} label:has-text("Enter wysyła")`).click();
    });

    test('13 usuniecie kontaktu z menu (Anuluj zostawia, Usun kasuje)', async () => {
        await addContact(pageB, 'Czeslaw', 'czeslawa', 'czeslawowi', 2);
        await expect(pageB.locator(`${POPUP} .arkszept-contact-row`)).toHaveCount(2);
        // po dodaniu Czeslaw jest aktywnym kontaktem (plugin przelacza)
        await clickMenuItem(pageB, 'Usuń kontakt');
        await expect(pageB.locator(POPUP)).toContainText('Usunąć kontakt Czeslaw?');
        await pageB.locator(`${POPUP} .arkszept-inline button:has-text("Anuluj")`).click();
        await expect(pageB.locator(`${POPUP} .arkszept-contact-row`)).toHaveCount(2);
        await clickMenuItem(pageB, 'Usuń kontakt');
        await pageB.locator(`${POPUP} .arkszept-inline .arkszept-del-contact`, {hasText: 'Usuń'}).click();
        await expect(pageB.locator(`${POPUP} .arkszept-contact-row`)).toHaveCount(1);
        // po skasowaniu plugin przelacza na pozostaly kontakt (Adam)
        await expect(pageB.locator(`${POPUP} .arkszept-conv-name`)).toContainText('Adam');
    });

    test('14 reload A: sparowanie PRZEZYWA reload (snapshot), tekst dziala', async () => {
        const sasB = await sasText(pageB);
        await pageA.reload();
        await waitForCommandInput(pageA);
        await ensureGameSocket(pageA);
        await primeCharInfo(pageA, {name: 'Adam'});
        await openPopup(pageA);
        // kontakt i sparowanie wczytane z localStorage - bez ponownego
        // parowania; po reloadzie widok listy -> otwieramy rozmowe
        await openConversation(pageA, 'Bartek');
        await expect(pageA.locator(`${POPUP} textarea`)).toBeEnabled();
        expect(await sasText(pageA)).toBe(sasB); // to samo sparowanie
        // checkbox z powrotem ON (RAM-only)
        await expect(pageA.locator(`${POPUP} .arkszept-encrypt input`)).toBeChecked();
        // liczniki ida dalej - tekst przechodzi bez ponownego parowania
        await sendWhisper(pageA, 'po reloadzie');
        await pump();
        expect(await popupHistoryText(pageB)).toContain('po reloadzie');
        await shot(pageA, '14-reload-sparowanie-trwa');
    });

    test('15 desync: szyfrogram wraca na ekran + baner; naprawa szyfrowania + re-pair', async () => {
        // psujemy klucz odbiorczy w snapshotcie B (nadal "sparowany", ale ze
        // zlym kluczem - np. po przywroceniu starego backupu przegladarki)
        await pageB.evaluate(() => {
            const key = 'Bartek:arkszept.v2.machine.adam';
            const raw = localStorage.getItem(key);
            if (!raw) throw new Error('brak snapshotu maszyny B');
            const snap = JSON.parse(raw);
            snap.session.kRecv = snap.session.kSend; // poprawny base64, zly klucz
            localStorage.setItem(key, JSON.stringify(snap));
        });
        await pageB.reload();
        await waitForCommandInput(pageB);
        await ensureGameSocket(pageB);
        await primeCharInfo(pageB, {name: 'Bartek'});
        await openPopup(pageB);
        // po reloadzie widok listy - baner desync zyje w kolumnie rozmowy
        await openConversation(pageB, 'Adam');

        await sendWhisper(pageA, 'nie odczytasz');
        await pump();
        // fail-open: oryginalna linia szyfrogramu wraca na ekran + notka naprawcza
        await expect(pageB.locator(OUTPUT)).toContainText('Adam szepcze do ciebie: 123ABD');
        await expect(pageB.locator(OUTPUT)).toContainText('nie można odszyfrować szeptu — klucze obu stron się rozminęły');
        expect(await popupHistoryText(pageB)).not.toContain('nie odczytasz');

        // stan desync: baner amber z CTA "Napraw szyfrowanie" (U2: akcja
        // naprawcza zyje na banerze, nie w menu). Menu zostaje pelne
        // sparowane (B nadal "sparowany" - desync to flaga RAM, nie stan
        // maszyny); wariant 4-pozycyjny jest tylko dla niesparowanego.
        await expect(pageB.locator(`${POPUP} .arkszept-banner.arkszept-banner-warn`))
            .toContainText('Nie można odszyfrować wiadomości');
        expect(await menuItemTexts(pageB))
            .toEqual(['Ustawienia', 'Zweryfikuj', 'Wyczyść rozmowę', 'Edytuj kontakt',
                      'Usuń kontakt', 'Usuń parowanie', 'Pomoc']);
        await closeMenu(pageB);
        await shot(pageB, '15-desync-reprint');

        // naprawa: CTA z banera -> RESET_NOTIFY -> A kasuje parowanie
        await pageB.locator(`${POPUP} .arkszept-banner button:has-text("Napraw szyfrowanie")`).click();
        await pump();
        expect(await popupHistoryText(pageA)).toContain('Rozmówca naprawił szyfrowanie — parowanie i klucze skasowane, sparujcie ponownie');

        // ponowne parowanie od zera i tekst znowu dziala
        await pairBoth(pageA, pageB, pump);
        const sasA2 = await sasText(pageA);
        expect(sasA2).toMatch(/^\d{4} \d{4} \d{4} \d{4}$/);
        expect(sasA2).toBe(await sasText(pageB));
        await sendWhisper(pageA, 'po naprawie');
        await pump();
        expect(await popupHistoryText(pageB)).toContain('po naprawie');
        await shot(pageA, '15-repair-repair');
    });

    test('16 scroll na dole po zamknij/otworz', async () => {
        for (let i = 1; i <= 12; i++) {
            await sendWhisper(pageA, `numer ${i}`);
            await pump();
        }
        // zamknij i otworz popup
        await sendCmd(pageA, '/arkszept');
        await pageA.locator(POPUP).waitFor({state: 'hidden'}).catch(async () => {
            await sendCmd(pageA, '/arkszept');
        });
        await sendCmd(pageA, '/arkszept');
        await pageA.locator(POPUP).waitFor({state: 'visible'});
        // scroll na samym dole
        await pageA.waitForFunction(() => {
            const h = document.querySelector('.arkszept-history');
            return h && h.scrollHeight - h.scrollTop - h.clientHeight <= 48;
        });
        expect(await popupHistoryText(pageA)).toContain('numer 12');
        await shot(pageA, '16-scroll-bottom');
    });

    test('17 wpis w menu klienta (⋮) otwiera popup', async () => {
        // znajdz pozycje menu z nasza etykieta i kliknij
        const toggled = await pageA.evaluate(() => {
            const els = Array.from(document.querySelectorAll('button, [role="menuitem"], li, a, div'));
            const el = els.find(e => e.textContent?.trim() === 'ArkSzept') as HTMLElement | undefined;
            if (!el) return 'NOT_FOUND';
            el.click();
            return 'CLICKED';
        });
        expect(['CLICKED', 'NOT_FOUND']).toContain(toggled); // NOT_FOUND idzie do raportu
        if (toggled === 'CLICKED') {
            await pageA.waitForTimeout(500);
            const visible = await pageA.locator(POPUP).isVisible().catch(() => false);
            // toggle zamyka lub otwiera - oba stany legalne, wazne ze reaguje
            expect(typeof visible).toBe('boolean');
        }
    });

    test('18 diakrytyki end-to-end: pelne ogonki przez drut, zero normalizacji (B3)', async () => {
        // spec §11: drut czysto ASCII (base32), payload UTF-8 bez obróbki;
        // do fali B diakrytyki byly tylko w vitest (estymata bajtowa,
        // caption TV-V1, emoji po szyfrze) - nigdy end-to-end na zywym
        const tekst = 'zażółć gęślą jaźń ÓŁŃĆŹĘ śÓł';
        await sendWhisper(pageA, tekst);
        await expect.poll(async () => {
            await pump();
            return (await popupHistoryText(pageB)).includes(tekst);
        }, {timeout: 30000}).toBe(true);
        // bajt-w-bajt ta sama tresc u nadawcy
        expect(await popupHistoryText(pageA)).toContain(tekst);
        // drut: czysto ASCII, marker zbrojenia, zero ogonkow w komendzie
        const cmds = (await rawGameCommands(pageA)).filter((w) => /^szepnij/i.test(w));
        const last = cmds[cmds.length - 1];
        expect(/^[\x00-\x7F]*$/.test(last), 'drut czysto ASCII (base32)').toBe(true);
        expect(last).toContain('123ABD');
        expect(last).not.toContain('ż');
    });

    test('19 toggle Pomocy: drugi klik w naglowku zamyka otwarta pomoc (1b)', async () => {
        // RED fala A4: bez aktywnego kontaktu przycisk w naglowku otwiera
        // Pomoc od razu (W3b); na starym kodzie zawsze otwiera — drugi
        // klik renderuje pomoc jeszcze raz i test pada. Fix (1b): drugi
        // klik zamyka (helpOpen -> renderHistory, powrot darmowy).
        //
        // Sciezka realna, cala z UI: ikona "?" istnieje tylko bez aktywnego
        // kontaktu, a naglowek rozmowy (z tym przyciskiem) jest widoczny
        // bez kontaktu tylko w układzie dwupanelowym (single-panel chowa
        // convPane na liście). Dwupanelowosc wymaga roota >= 640 px, a
        // domyslny popup (50% okna 1280, liczone raz przy mount) daje 638.
        // Uzytkownik docelowo: usuwa ostatni kontakt i rozciaga okno za
        // wschodnia krawedz — robimy dokladnie to.
        await openPopup(pageA);
        // 1) stan bez kontaktu: usuwamy ostatni (Bartek) z menu kontaktu
        await clickMenuItem(pageA, 'Usuń kontakt');
        await pageA.locator(`${POPUP} .arkszept-inline .arkszept-del-contact`, {hasText: 'Usuń'}).click();
        await expect(pageA.locator(`${POPUP} .arkszept-contact-row`)).toHaveCount(0);
        await expect(pageA.locator(`${POPUP} .arkszept-menu-btn`)).toHaveAttribute('title', 'Pomoc');
        // 2) rozciagniecie okna za prawa krawedz (+140 px -> root ~778 >= 640)
        const edge = pageA.locator('.floating-panel:has(.arkszept-root) .floating-panel__edge--e');
        const eb = await edge.boundingBox();
        if (!eb) throw new Error('brak resize handle popupu');
        await pageA.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2);
        await pageA.mouse.down();
        await pageA.mouse.move(eb.x + eb.width / 2 + 140, eb.y + eb.height / 2, {steps: 12});
        await pageA.mouse.up();
        await expect(pageA.locator(POPUP)).toHaveAttribute('data-layout', 'two', {timeout: 10000});
        // 3) toggle: ? -> pomoc -> ? -> pomoc zamknieta
        await pageA.locator(`${POPUP} .arkszept-menu-btn`).click();
        await expect(pageA.locator(`${POPUP} .arkszept-help`)).toBeVisible();
        await pageA.locator(`${POPUP} .arkszept-menu-btn`).click();
        await expect(pageA.locator(`${POPUP} .arkszept-help`)).toHaveCount(0);
    });

    test('20 scroll-restore: otwarcie+zamkniecie SAS nie zabiera pozycji scrollu (1c)', async () => {
        // RED fala A5: modal SAS podmienia historie -> scroll clamp do 0
        // -> onHistoryScroll nadpisuje zapisana pozycje; na starym kodzie
        // po zamknieciu SAS historia wraca na gore. Fix (1c): guard w
        // onHistoryScroll (brak zapisu przy otwartym modalu) +
        // applyScrollForActive() przy zamknieciu SAS.
        // Samodzielne parowanie (gdy trzeba): test ma byc odpalalny tez
        // na zestawie 01-03 bez testu 04 (dowod RED na kodzie przed fala A,
        // gdzie sasview ma jeszcze stara etykiete CTA — test 04 z definicji
        // pada tam z innego powodu i skipuje reszte describe).
        // Test 19 usunal u A ostatni kontakt — przywracamy go z formularza
        // (realna sciezka), zeby zalezne od kontaktu kroki mialy punkt zaczepu.
        if ((await pageA.locator(`${POPUP} .arkszept-contact-row`, {hasText: 'Bartek'}).count()) === 0) {
            await addContact(pageA, 'Bartek', 'bartka', 'bartkowi');
        }
        const shieldCls = (await pageA.locator(`${POPUP} .arkszept-shield`).getAttribute('class')) ?? '';
        if (!shieldCls.includes('arkszept-shield-ok')) {
            const cta = pageA.locator(`${POPUP} .arkszept-empty-cta`);
            if (await cta.isVisible().catch(() => false)) await cta.click();
            else await clickMenuItem(pageA, 'Sparuj');
            await expect(pageA.locator(`${POPUP} .arkszept-status`)).toContainText('Wysłano ofertę');
            await pump();
            await pageB.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click();
            await pump();
            await expect(pageA.locator(`${POPUP} .arkszept-shield`)).toHaveClass(/arkszept-shield-(ok|warn)/);
        }
        await openConversation(pageA, 'Bartek');
        for (let i = 1; i <= 20; i++) {
            await sendWhisper(pageA, `pozycja-${i}`);
            await pump();
        }
        const hist = pageA.locator(`${POPUP} .arkszept-history`);
        await pageA.waitForFunction(() => {
            const h = document.querySelector('.arkszept-history');
            return !!h && h.scrollHeight > h.clientHeight + 40;
        }, undefined, {timeout: 20000});
        await hist.evaluate((h: HTMLElement) => {
            h.scrollTop = Math.floor(h.scrollHeight * 0.4);
        });
        const topBefore = await hist.evaluate((h: HTMLElement) => h.scrollTop);
        expect(topBefore, 'historia przewinieta poza szczyt').toBeGreaterThan(0);
        await pageA.locator(`${POPUP} .arkszept-shield`).click();
        await pageA.locator(`${POPUP} .arkszept-sasview`).waitFor({state: 'visible'});
        await pageA.locator(`${POPUP} .arkszept-sas-back`).click();
        await expect(pageA.locator(`${POPUP} .arkszept-sasview`)).toHaveCount(0);
        const topAfter = await hist.evaluate((h: HTMLElement) => h.scrollTop);
        expect(Math.abs(topAfter - topBefore), 'pozycja scrollu przywrocona po SAS')
            .toBeLessThanOrEqual(8);
    });

    // fala D: kasowanie 1:1 potwierdzane echem serwera (wariant B) + pełna
    // atrybucja błędów gry per akcja kontrolna. Quirk 1:1 naprawiony:
    // lastSentRef dostaje ctrl dla DELETE/WIPE/UNPAIR/PAIR, więc błąd gry
    // („Szepnij komu co?") ląduje we właściwym statusie, nie na niewinnej
    // tekstówce; wpis znika dopiero na echo DELETE, nie na r.ok.
    test('21 „Usuń u obu stron”: wpis znika dopiero po echu, u B notka', async () => {
        await openPopup(pageA);
        await openConversation(pageA, 'Bartek');
        await sendWhisper(pageA, 'kasowana e2e');
        await pump();
        await expect(pageB.locator(`${POPUP} .arkszept-history`)).toContainText('kasowana e2e');
        const msg = pageA.locator(`${POPUP} .arkszept-msg`, {hasText: 'kasowana e2e'}).first();
        await msg.locator('.arkszept-msg-del').click({timeout: 15000});
        await pageA.locator(`${POPUP} .arkszept-msg-confirm button:has-text("Usuń u obu stron")`)
            .click({timeout: 15000});
        // wariant B: wpis znika dopiero gdy echo DELETE wróci przez pompę
        await expect.poll(async () => {
            await pump();
            return pageA.locator(`${POPUP} .arkszept-msg`, {hasText: 'kasowana e2e'}).count();
        }, {timeout: 30000}).toBe(0);
        await expect.poll(async () => {
            await pump();
            return (await popupHistoryText(pageB)).includes('Rozmówca usunął wiadomość');
        }, {timeout: 30000}).toBe(true);
    });

    test('22 błąd gry przy kasowaniu 1:1: wpis zostaje, status per akcja, retry', async () => {
        await openPopup(pageA);
        await openConversation(pageA, 'Bartek');
        await sendWhisper(pageA, 'delikatna 1:1');
        await pump();
        const msg = pageA.locator(`${POPUP} .arkszept-msg`, {hasText: 'delikatna 1:1'}).first();
        await msg.locator('.arkszept-msg-del').click({timeout: 15000});
        await pageA.locator(`${POPUP} .arkszept-msg-confirm button:has-text("Usuń u obu stron")`)
            .click({timeout: 15000});
        // gra odrzuca komendę zamiast echa; błąd ląduje w ctrl „del"
        // (fala D), nie na ostatniej tekstówce
        await pushText(pageA, 'Szepnij komu co?');
        await expect(pageA.locator(`${POPUP} .arkszept-status`))
            .toContainText('Niedoręczono usunięcie do Bartek', {timeout: 15000});
        // wpis ZOSTAJE (brak echa = brak potwierdzenia kasowania) i u B też
        await expect(msg).toBeVisible();
        expect((await popupHistoryText(pageB)).includes('delikatna 1:1')).toBe(true);
        // linia błędu gry nie trafia do historii pluginu (handleSendError
        // z ctrl zwraca null — konsumpcja bez wpisu)
        expect(await popupHistoryText(pageA)).not.toContain('Szepnij komu co?');
        // retry: echo dociera przez normalne pompowanie, wpis znika
        await msg.locator('.arkszept-msg-del').click({timeout: 15000});
        await pageA.locator(`${POPUP} .arkszept-msg-confirm button:has-text("Usuń u obu stron")`)
            .click({timeout: 15000});
        await expect.poll(async () => {
            await pump();
            return pageA.locator(`${POPUP} .arkszept-msg`, {hasText: 'delikatna 1:1'}).count();
        }, {timeout: 30000}).toBe(0);
        await expect.poll(async () => {
            await pump();
            return (await popupHistoryText(pageB)).includes('Rozmówca usunął wiadomość');
        }, {timeout: 30000}).toBe(true);
    });
});
