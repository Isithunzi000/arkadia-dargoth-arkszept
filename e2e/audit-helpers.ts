/**
 * Wspolny harness zestawu audytowego arkszept (E2E, klient Dargoth).
 *
 * Rozszerza konwencje arkszept.spec.ts o:
 *   - relay z kursorem wiazanym TOZSAMOSCIA socketu w realm strony
 *     (przezywa reload - patrz sekcja "Znane pulapki" w README),
 *   - klase Audit: miekkie checki (nic nie przerywa przebiegu), zbieranie
 *     bledow strony i dialogow, raport JSON na koniec pliku,
 *   - audyt layoutu (przyciecie przez okno, overflow poziomy, kontrolki
 *     bez dostepnych nazw) i inwentaryzacje kontrolek,
 *   - straaznika scenariuszy T(): wyjatek laduje w raporcie, nie zabija
 *     reszty zestawu,
 *   - zrzuty PNG i raporty JSON w katalogu ARKSZEPT_AUDIT_DIR.
 *
 * Parametryzacja envami (jak w run.sh):
 *   ARKSZEPT_ZIP_PATH  - ZIP pluginu pod test (wymagany w praktyce)
 *   ARKSZEPT_AUDIT_DIR - katalog na PNG + raporty JSON (domyslnie ./audit-results)
 */
import {Browser, BrowserContext, BrowserType, chromium, expect, firefox, Locator, Page, test, webkit} from '@playwright/test';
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

export const ZIP_PATH = process.env.ARKSZEPT_ZIP_PATH ?? 'arkszept.zip';
export const AUDIT_DIR = process.env.ARKSZEPT_AUDIT_DIR ?? 'audit-results';
export const OUTPUT = '#main_text_output_msg_wrapper';
export const POPUP = '.arkszept-root';
fs.mkdirSync(AUDIT_DIR, {recursive: true});

export type Sender = 'A' | 'B' | 'C';

// ---------------- macierz przegladarek (fala E0) ----------------
// Wspolny launcher dla specow, ktore same uruchamiaja przegladarke
// (fake media itp.); silnik wg nazwy projektu playwrighta. Sonda
// empiryczna 2026-09-22 (binarki PW 1.56):
//   - chromium: fake mic flagami, pelne mozliwosci,
//   - firefox: fake mic prefs (streams.fake + permission.disabled),
//     nagrywanie wymaga pulseaudio z dummy sinkiem w OS,
//   - webkit: brak fake mic i MediaRecorder w buildzie PW - testy
//     mikrofonowe skipuja sie w specach; AVIF/webp/AudioContext 8k OK.
const ENGINES: Record<string, BrowserType> = {chromium, firefox, webkit};

export function arkszeptEngine(): 'chromium' | 'firefox' | 'webkit' {
    const p = test.info().project.name;
    // projekty macierzy: chromium | firefox | webkit-a | webkit-b (shard CI)
    if (p.startsWith('webkit')) return 'webkit';
    return p === 'firefox' ? p : 'chromium';
}

export async function launchGameBrowser(opts?: {fakeMedia?: boolean}): Promise<Browser> {
    const engine = arkszeptEngine();
    let browser: Browser;
    if (engine === 'firefox') {
        const firefoxUserPrefs: Record<string, unknown> = opts?.fakeMedia
            ? {
                'media.navigator.streams.fake': true,
                'media.navigator.permission.disabled': true,
                'media.autoplay.default': 0,
                'media.autoplay.blocking_policy': 0,
            }
            : {};
        browser = await firefox.launch({firefoxUserPrefs});
    } else if (engine === 'webkit') {
        browser = await webkit.launch({});
    } else {
        browser = await chromium.launch({
            executablePath: process.env.ARKSZEPT_CHROMIUM ?? '/usr/bin/chromium',
            args: opts?.fakeMedia
                ? [
                    '--use-fake-device-for-media-stream',
                    '--use-fake-ui-for-media-stream',
                    '--autoplay-policy=no-user-gesture-required',
                ]
                : [],
        });
    }
    // W4: marker dla makeContext - fake-mic idzie stubem stalej amplitudy
    (browser as any).__arkszeptFakeMedia = !!opts?.fakeMedia;
    return browser;
}

export interface Player {
    page: Page;
    name: string;
    // liczba swiezych ramek przeczytanych z gniazda (do pompy do ciszy)
    pump: () => Promise<number>;
}

export interface LayoutIssue {
    kind: 'clipped' | 'hscroll' | 'no-name';
    desc: string;
}

// ---------------------------------------------------------------------------
// konteksty i boot
// ---------------------------------------------------------------------------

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
    // W4 (2026-09-25): stub stalej amplitudy zamiast pikajacego
    // fake-urzadzenia - sinus 440 Hz o stalym gain 0.5 daje szczyt
    // ~16384 int16 (daleko nad progiem trimu 500) i ZERO ciszy, wiec
    // energy-gate nie ucina zmiennej liczby ms, a drabinka kodekow
    // (bajty z czasu po trimie) jest deterministyczna.
    if ((browser as any).__arkszeptFakeMedia) {
        await context.addInitScript(() => {
            const w = window as any;
            const md = navigator.mediaDevices;
            if (!md || !md.getUserMedia || w.__arkszeptFakeMic) return;
            const orig = md.getUserMedia.bind(md);
            md.getUserMedia = async (constraints: MediaStreamConstraints) => {
                // zadania wideo (kamery) przepuszczamy do prawdziwego gUM
                if (constraints && constraints.video) return orig(constraints);
                const Ctx = w.AudioContext || w.webkitAudioContext;
                const ctx = new Ctx();
                const osc = ctx.createOscillator();
                osc.frequency.value = 440;
                const gain = ctx.createGain();
                gain.gain.value = 0.5;
                const dest = ctx.createMediaStreamDestination();
                osc.connect(gain);
                gain.connect(dest);
                osc.start();
                w.__arkszeptFakeMic = {ctx, osc};
                return dest.stream;
            };
        });
    }
    await mockMapDownloads(context);
    await mockMapReleaseVersion(context);
    await mockMagicsDownload(context);
    await mockMagicKeysDownload(context);
    await mockNpcDownload(context);
    await mockPeopleDownload(context);
    await mockKnowledgeDownload(context);
    await mockWiedzaDownload(context);
    // klient HEAD (po 2026-09-23) wycofal mockGithubDeployments; bez mocka
    // preview serwuje wlasny version.json = zawsze zgodny ze strona
    // (dawny mock zwracal aktualny SHA, wiec zachowanie rownowazne)
    await installMockWebSocket(context);
    return context;
}

async function bootPlayer(context: BrowserContext, name: string): Promise<Page> {
  context.setDefaultTimeout(60000); // bundling duzego ZIP-a (5.8MB) trwa ~25 s
    const page = await context.newPage();
    await page.goto('/');
    await waitForCommandInput(page);
    await ensureGameSocket(page);
    await primeCharInfo(page, {name});
    return page;
}

export async function sendCmd(page: Page, cmd: string): Promise<void> {
    await page.locator('#message-input').fill(cmd);
    await page.keyboard.press('Enter');
}

// Reload strony gry z pelnym re-bootem (komenda, socket, imie postaci).
// Plugin laduje sie z IndexedDB, maszyna stanu z localStorage.
export async function rebootPlayer(page: Page, name: string): Promise<void> {
    await page.reload();
    await waitForCommandInput(page);
    await ensureGameSocket(page);
    await primeCharInfo(page, {name});
}

export async function openPopup(page: Page): Promise<void> {
    const root = page.locator(POPUP);
    // DOM popupu powstaje LENIWIE (createContent przy pierwszym otwarciu),
    // wiec nie mozna czekac na attach przed aliasem - deadlock. Strategia:
    // alias -> attach -> (jak nie widac) alias -> visible.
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

// Import ZIP-a przez prawdziwy edytor klienta (jak w macierzy glownej).
// Retry na swiezej karcie edytora: na obciazonych runnerach bundling
// esbuild-wasm potrafi przekroczyc nawet 360 s (flake E3 firefox,
// 2026-09-22) - druga proba zamiast czerwonego joba.
export async function importPluginZip(context: BrowserContext, gamePage: Page, name: string): Promise<void> {
    for (let attempt = 1; attempt <= 2; attempt++) {
        const editor = await context.newPage();
        const editorDiagnostics: string[] = [];
        editor.on('console', msg => editorDiagnostics.push(`console:${msg.type()}:${msg.text()}`));
        editor.on('pageerror', err => editorDiagnostics.push(`pageerror:${err.message}`));
        editor.on('requestfailed', req => editorDiagnostics.push(`requestfailed:${req.url()}:${req.failure()?.errorText ?? 'unknown'}`));
        try {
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
            await editor.waitForFunction(
                () => document.getElementById('status-text')?.textContent === 'Ready',
                null, {timeout: 240000}, // obciazony runner: init esbuild-wasm > 60 s (E7 firefox, 2026-09-23)
            );
            await editor.locator('#welcome-import-btn').waitFor({state: 'visible'});
            await editor.locator('#welcome-import-btn').click();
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
            await editor.waitForFunction(
                () => {
                    const s = document.getElementById('status-text')?.textContent ?? '';
                    return s.startsWith('Loaded:') || s.startsWith('Imported:');
                },
                null, {timeout: 900000}, // bundling esbuild-wasm na CI webkit: zmierzone >600 s (run 35894729836) // CI webkit: bundling > 180 s (E0 run 35764088033)
            );
            // poczekaj az IndexedDB z importera sie domknie, inaczej reload goni
            // zapis i plugin "znika" po restarcie (flake bootu po imporcie)
            await editor.waitForTimeout(2500);
            await editor.close();
            break; // import OK
        } catch (e) {
            const diagnosticState = await editor.evaluate(() => ({
                url: location.href,
                status: document.getElementById('status-text')?.textContent ?? null,
                title: document.title,
            })).catch(err => ({evaluationError: String(err)}));
            console.error(`EDITOR-IMPORT-DIAGNOSTIC name=${name} attempt=${attempt}`, JSON.stringify(diagnosticState));
            for (const line of editorDiagnostics) console.error(`EDITOR-IMPORT-DIAGNOSTIC ${line}`);
            await editor.close().catch(() => undefined);
            if (attempt === 2) throw e;
        }
    }
    // webkit: boot po imporcie ZIP-a (5,8 MB, WASM w blobach) potrafi
    // przekroczyc domyslne 30 s nawigacji (E0 2026-09-22)
    await gamePage.reload({timeout: 120000});
    await waitForCommandInput(gamePage);
    await ensureGameSocket(gamePage);
    await primeCharInfo(gamePage, {name});
    // boot pluginu: DOM jest leniwy, wiec otwieramy popup aliasem (idempotentnie)
    await openPopup(gamePage);
}

// ---------------------------------------------------------------------------
// relay szeptow (szyna "serwera MUD")
// ---------------------------------------------------------------------------

// N graczy: kazdy zestaw startuje z pusta maszyna stanu (brak kontaktow).
// spec = [tag, imie, dopelniacz, celownik] - celownik sluzy relay-owi do
// routingu szeptow ("szepnij bartkowi ..." -> strona Bartka), dopelniacz
// do routingu telepatii ("pomysl do bartka ..." -> strona Bartka).
export async function startPlayers(
    browser: Browser,
    specs: Array<[Sender, string, string, string]>,
    opts?: {viewport?: {width: number; height: number}; importZip?: boolean;
        // init script per gracz (przed jakimkolwiek kodem strony; B4: stub CSPRNG)
        initScripts?: Partial<Record<Sender, () => void>>},
): Promise<Record<Sender, Player>> {
    const out = {} as Record<Sender, Player>;
    const pages: Partial<Record<Sender, Page>> = {};
    const routes: Array<[string, Page, string]> = []; // [celownikLC, page, senderName]
    const routesTele: Array<[string, Page]> = []; // [dopelniaczLC, page]
    const names: Partial<Record<Sender, string>> = {};
    const gens: Partial<Record<Sender, string>> = {};
    for (const [tag, name, genitive, dative] of specs) {
        const ctx = await makeContext(browser);
        if (opts?.initScripts?.[tag]) await ctx.addInitScript(opts.initScripts[tag]!);
        const page = await bootPlayer(ctx, name);
        if (opts?.viewport) await page.setViewportSize(opts.viewport);
        pages[tag] = page;
        names[tag] = name;
        gens[tag] = genitive;
        routes.push([dative.toLowerCase(), page, name]);
        routesTele.push([genitive.toLowerCase(), page]);
        out[tag] = {page, name, pump: async () => 0};
    }
    for (const [tag] of specs) {
        const page = pages[tag]!;
        out[tag].pump = async () => {
            const fresh: string[] = await page.evaluate(() => {
                const w = window as any;
                const sockets: any[] = w.__mockSockets ?? [];
                const game =
                    sockets.slice().reverse().find((s: any) => typeof s?.url === 'string' && s.url.includes('arkadia.rpg.pl')) ??
                    sockets[sockets.length - 1];
                if (!game) return [];
                const state = (w.__relayState ??= {socket: null, cursor: 0});
                if (state.socket !== game) {
                    state.socket = game;
                    state.cursor = 0;
                }
                const outFrames = (game.sent as string[]).slice(state.cursor);
                state.cursor = (game.sent as string[]).length;
                return outFrames;
            });
            for (const frame of fresh) {
                const decoded = Buffer.from(frame, 'base64').toString('utf8');
                if (decoded.charCodeAt(0) === 255) continue; // negocjacja telnet
                for (const rawLine of decoded.split(/\r?\n/)) {
                    const line = rawLine.trim();
                    const m = line.match(/^szepnij\s+(\S+)\s+(.*)$/i);
                    if (m) {
                        const route = routes.find(([dat]) => dat === m[1].toLowerCase());
                        if (route) {
                            await pushText(route[1], `${names[tag]} szepcze do ciebie: ${m[2]}`);
                        }
                        // echo nadawcy zawsze (jak prawdziwy serwer)
                        await pushText(page, `Szepczesz do ${m[1]}: ${m[2]}`);
                        continue;
                    }
                    const mt = line.match(/^pomysl do\s+(\S+)\s+(.*)$/i);
                    if (!mt) continue;
                    const routeT = routesTele.find(([gen]) => gen === mt[1].toLowerCase());
                    if (routeT) {
                        // wzor zdalny: glos <dopelniacz NADAWCY>
                        await pushText(routeT[1], `W twoim umysle rozbrzmiewa glos ${gens[tag]}: ${mt[2]}`);
                        // echo nadawcy (jak prawdziwy serwer: kapitalizacja
                        // formy + doklejona kropka)
                        const cap = mt[1].charAt(0).toUpperCase() + mt[1].slice(1);
                        const dotted = mt[2].endsWith('.') ? mt[2] : `${mt[2]}.`;
                        await pushText(page, `Myslisz do ${cap}: ${dotted}`);
                    } else {
                        // cel offline/nieznany (zweryfikowane na zywej grze)
                        await pushText(page, 'Wydaje sie, ze nikt cie nie uslyszal.');
                    }
                }
            }
            return fresh.length;
        };
    }
    if (opts?.importZip) {
        for (const [tag, name] of specs) {
            await importPluginZip(pages[tag]!.context(), pages[tag]!, name);
            await openPopup(pages[tag]!);
        }
    }
    return out;
}

// Pompuje wszystkich graczy po kolei (po reloadach, klikach banerow itp.).
// Petla do ciszy (max 15 rund) + 3 rundy potwierdzajace co 100 ms po
// ustaniu ruchu: wolniejsze silniki (webkit) nie zdazaja z krypto przed
// jednorazowym odczytem sent[] (wyscig, E0 2026-09-22). Grace 300 ms
// pokrywa async crypto.subtle; dluzsze tory (WASM) - poll z pompa w testach.
export async function pumpAll(...players: Player[]): Promise<void> {
    let quiet = 0;
    for (let round = 0; round < 15; round++) {
        let moved = 0;
        for (const p of players) moved += await p.pump();
        if (moved === 0) {
            quiet++;
            if (quiet > 3) break;
            await new Promise((r) => setTimeout(r, 100));
        } else {
            quiet = 0;
            await new Promise((r) => setTimeout(r, 30));
        }
    }
}

// wrzucana na stronie odbiorcy PRZED jakimkolwiek audio: rejestruje kazdy
// bufor grany przez AudioContext (createBufferSource().start) z RMS kanalu 0
export async function installPlaybackProbe(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as any;
        w.__playedAudio = [];
        const origCreate = AudioContext.prototype.createBufferSource;
        AudioContext.prototype.createBufferSource = function (this: AudioContext) {
            const node = origCreate.call(this);
            const origStart = node.start.bind(node);
            node.start = (...args: any[]) => {
                const buf = node.buffer;
                if (buf) {
                    const ch = buf.getChannelData(0);
                    let s = 0;
                    for (let i = 0; i < ch.length; i++) s += ch[i] * ch[i];
                    w.__playedAudio.push({
                        sampleRate: buf.sampleRate,
                        length: buf.length,
                        rms: Math.sqrt(s / Math.max(1, ch.length)),
                    });
                }
                return origStart(...args);
            };
            return node;
        };
    });
}

// odczyt zarejestrowanych odtworzen (po installPlaybackProbe)
export async function playedAudio(page: Page): Promise<Array<{sampleRate: number; length: number; rms: number}>> {
    return page.evaluate(() => (window as any).__playedAudio ?? []);
}

// Liczba ramek 'szepnij' na drucie danego gracza (liczy cale sent[],
// niezaleznie od kursora relay-a).
// Surowe komendy na drucie (szepnij / pomysl do / ...), zdekodowane linie
// bez negocjacji telnet. Do asercji "jaka komenda niesie ramke" (telepatia
// E2): rawWhispers zwraca tylko payloady szepnij, telepatie odfiltrowuje.
export async function rawGameCommands(page: Page): Promise<string[]> {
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

export async function sentWhisperCount(page: Page): Promise<number> {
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

// Surowe ramki 'szepnij' (payloady) - do testow replay/out-of-order.
export async function rawWhispers(page: Page): Promise<string[]> {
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
        for (const line of decoded.split(/\r?\n/)) {
            const m = line.trim().match(/^szepnij\s+(\S+)\s+(.*)$/i);
            if (m) out.push(m[2]);
        }
    }
    return out;
}

// Dostarcza pojedynczy surowy szept do strony (min relay - testy replay,
// spoof, out-of-order).
export async function deliverRaw(page: Page, fromName: string, payload: string): Promise<void> {
    await pushText(page, `${fromName} szepcze do ciebie: ${payload}`);
}

// ---------------------------------------------------------------------------
// UI: menu, kontakty, parowanie, SAS
// ---------------------------------------------------------------------------

export async function openMenu(page: Page): Promise<void> {
    const menu = page.locator(`${POPUP} .arkszept-menu`);
    if ((await menu.count()) === 0) {
        await page.locator(`${POPUP} .arkszept-menu-btn`).click();
    }
    await menu.waitFor({state: 'visible'});
}

export async function closeMenu(page: Page): Promise<void> {
    const menu = page.locator(`${POPUP} .arkszept-menu`);
    if ((await menu.count()) > 0) {
        await page.locator(`${POPUP} .arkszept-menu-btn`).click();
        await expect(menu).toHaveCount(0);
    }
}

export async function clickMenuItem(page: Page, name: string): Promise<void> {
    await openMenu(page);
    await page.locator(`${POPUP} .arkszept-menu-item`, {hasText: name}).first().click();
}

export async function menuItemTexts(page: Page): Promise<string[]> {
    await openMenu(page);
    const texts = await page.locator(`${POPUP} .arkszept-menu .arkszept-menu-item`).allTextContents();
    return texts.map(t => t.trim());
}

// U1: layout pluginu z data-layout na roocie ('two' | 'single'); prog
// two-pane to 640 px szerokosci roota, domyslny popup klienta ma ~360 px,
// wiec na desktopie testy chodza w trybie jednopanelowym.
export async function layoutOf(page: Page): Promise<string> {
    return (await page.locator(POPUP).getAttribute('data-layout')) ?? 'single';
}

// przejscie do listy kontaktow (tryb 1-panelowy); w 2-panelowym no-op
export async function gotoList(page: Page): Promise<void> {
    if ((await layoutOf(page)) === 'single') {
        const back = page.locator(`${POPUP} .arkszept-back`);
        if (await back.isVisible().catch(() => false)) {
            await back.click();
        }
        await page.locator(`${POPUP} .arkszept-list-pane`).waitFor({state: 'visible'});
    }
}

// otwarcie rozmowy z kontaktem (klik wiersza na liscie). Klik w sama
// nazwe kontaktu, nie w centrum wiersza/maina: przy wezszym panelu
// listy (v4.0.18: start 1000x650 = two-pane) i dluzszym podpisie
// (np. "Oferta parowania od X") centrum bbox przesuwa sie na klikalna
// pigulke "sparuj" (stopPropagation -> doPairClick zamiast otwarcia
// rozmowy — skrzyzowane oferty zabijaja parowanie, audit-1 06).
export async function openConversation(page: Page, name: string): Promise<void> {
    await gotoList(page);
    await page.locator(`${POPUP} .arkszept-contact-row`, {hasText: name})
        .locator('.arkszept-contact-name').first().click();
    await page.locator(`${POPUP} .arkszept-conv-name`, {hasText: name}).waitFor({state: 'visible'});
}

// samo otwarcie formularza dodawania (do scenariuszy walidacji, ktore
// same wypelniaja pola i klikaja Dodaj/Anuluj)
export async function openAddForm(page: Page): Promise<void> {
    await gotoList(page);
    await page.locator(`${POPUP} .arkszept-add-btn`).click();
    await page.locator(`${POPUP} .arkszept-add`).waitFor({state: 'visible'});
}

// U1: formularz dodawania otwiera staly przycisk [+ Dodaj kontakt] w stopce
// listy (nie menu); po dodaniu plugin przelacza na nowy kontakt, a w trybie
// 1-panelowym zostajemy w widoku rozmowy.
export async function addContact(page: Page, name: string, genitive: string, dative: string): Promise<void> {
    await openAddForm(page);
    await page.locator(`${POPUP} .arkszept-add input[placeholder="Imię"]`).fill(name);
    await page.locator(`${POPUP} .arkszept-add input[placeholder="Dopełniacz (kogo? czego?)"]`).fill(genitive);
    await page.locator(`${POPUP} .arkszept-add input[placeholder="Celownik (komu? czemu?)"]`).fill(dative);
    await page.locator(`${POPUP} .arkszept-add button:has-text("Dodaj")`).click();
}

export async function sendWhisper(page: Page, text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(`${POPUP} button:has-text("Wyślij")`).click();
}

// Wybor reakcji pod dymkiem, odporny na gubienie zdarzenia click na
// swiezo wyrenderowanej palecie (flake webkit z polowania 2026-11-04:
// paleta otwarta po kliku, brak chipa, ramka nigdy nie wylatuje).
// Chip optymistyczny "ja" plugin dokleja lokalnie PRZED wysylka, wiec
// jego obecnosc dowodzi, ze klik zadzialal; gdy go nie ma — retry
// przez deterministyczny dispatchEvent na tym samym elemencie.
// beforePick: opcjonalny hak (np. screenshot otwartej palety w u8).
export async function pickReaction(msg: Locator, emoji: string, beforePick?: () => Promise<void>): Promise<void> {
    await msg.locator('.arkszept-react-btn').click({timeout: 15000});
    const pick = msg.locator('.arkszept-react-pick', {hasText: emoji}).first();
    await pick.waitFor({state: 'visible', timeout: 15000});
    if (beforePick) await beforePick();
    await pick.click({timeout: 15000});
    // Potwierdzeniem obsluzonego kliku jest ZAMKNIECIE palety: sendReaction
    // renderuje historie na kazdej sciezce (chip nowy, zamiana, toggle-off),
    // a row pickera znika wraz z re-renderem. Sam chip nie nadaje sie na
    // sygnal - przy toggle-off znika celowo (U6c), wiec wait na pojawienie
    // chipa zawodzil dla drugiego kliku w parze (reakcje 02 padal w CI).
    const row = msg.locator('.arkszept-react-row').first();
    try {
        await row.waitFor({state: 'detached', timeout: 3000});
        return;
    } catch {
        await pick.dispatchEvent('click');
        await row.waitFor({state: 'detached', timeout: 15000});
    }
}

// Inicjacja parowania (U2): "Sparuj" nie zyje w menu - duzy CTA
// onboardingowy w empty state (pusta historia) albo przycisk na amber
// banerze "Rozmowa niesparowana". W stanie "oczekuje" zadnego CTA nie ma.
export async function startPair(page: Page): Promise<void> {
    await page
        .locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`)
        .first()
        .click({timeout: 10000});
}

// Pelne parowanie z JAWNYMI timeoutami na klikach banera (pulapka:
// awaria dostawy + click bez timeoutu = 120 s zawieszenia testu).
export async function pairBoth(pageA: Page, pageB: Page, pumpA: () => Promise<void>, pumpB: () => Promise<void>): Promise<void> {
    const sentA0 = await sentWhisperCount(pageA);
    const sentB0 = await sentWhisperCount(pageB);
    await startPair(pageA);
    // Klik nie awaituje asynchronicznego handlera. Czekamy na rzeczywista
    // ramke zamiast pompowac pusty sent[] i wracac przed parowaniem.
    await expect.poll(() => sentWhisperCount(pageA), {timeout: 60000}).toBeGreaterThan(sentA0);
    await pumpA();
    await pageB.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 10000});
    await expect.poll(() => sentWhisperCount(pageB), {timeout: 60000}).toBeGreaterThan(sentB0);
    await pumpB();
    // Ramka accept jest juz dostarczona, ale rxAccept konczy sie async.
    // Obie strony musza miec realny stan sparowany przed scenariuszem.
    for (const page of [pageA, pageB]) {
        await expect(page.locator(`${POPUP} .arkszept-shield`)).not.toHaveClass(/arkszept-shield-dim/);
    }
}

export async function sasText(page: Page): Promise<string> {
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

export async function popupHistoryText(page: Page): Promise<string> {
    return (await page.locator(`${POPUP} .arkszept-history`).textContent()) ?? '';
}

export async function shot(page: Page, name: string): Promise<void> {
    await page.screenshot({path: `${AUDIT_DIR}/${name}.png`});
}

// Deterministyczna zmiana rozmiaru panelu popupu (jak w macierzy wizualnej
// U8 i w audit-7-fit) - ResizeObserver pluginu sam przestawi compact/two-pane.
// Wspolne dla specow, ktore wymuszaja waski/stan dokowany; od v4.0.18 start
// to 1000x650, wiec zadna z nich nie moze polegac na domyslnej szerokosci.
export async function resizePanel(page: Page, w: number, h: number): Promise<void> {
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

// V6 (v1.8): cooldown glosowy 120 s po kazdej wysylce. Testy e2e wysylajace
// wiecej niz jedna glosowke w sesji musza zdjac cooldown recznie (wzorzec
// jak w unitach rt: removeItem + sztuczny input -> updateControlsEnabled
// -> renderMicGate odblokowuje przycisk).
export async function clearVosCooldown(page: Page): Promise<void> {
    await page.evaluate(() => {
        localStorage.removeItem('arkszept.v3.vos.cooldown');
        localStorage.removeItem('arkszept.v3.vos.cooldown.src');
    });
    await page.locator(`${POPUP} .arkszept-textarea`).dispatchEvent('input');
}

// ---------------------------------------------------------------------------
// audyt layoutu i inwentaryzacja kontrolek
// ---------------------------------------------------------------------------

// Przyciecie liczone WZGLEDEM RAMY PLYWAJACEGO OKNA klienta
// (.managed-panel), nie viewportu. Elementy schowane overflowem w
// przewijalnym pojemniku (np. historia) NIE sa "przyciete" - ich
// scroll-parent ma overflow, wiec sa osiagalne scrollem. Przyciete sa
// te, ktorych zaden przodek nie ma overflow != visible, a box wystaje
// poza rame okna.
export async function layoutAudit(page: Page): Promise<LayoutIssue[]> {
    return await page.evaluate(() => {
        const issues: Array<{kind: 'clipped' | 'hscroll' | 'no-name'; desc: string}> = [];
        const root = document.querySelector('.arkszept-root') as HTMLElement | null;
        if (!root) return issues;
        const panel = root.closest('.managed-panel') as HTMLElement | null;
        const win = (panel ?? root).getBoundingClientRect();
        const desc = (el: Element): string => {
            const tag = el.tagName.toLowerCase();
            const cls = (el.getAttribute('class') ?? '').split(/\s+/).slice(0, 2).join('.');
            const txt = (el.textContent ?? '').trim().slice(0, 24);
            return `${tag}${cls ? '.' + cls : ''}${txt ? ' "' + txt + '"' : ''}`;
        };
        const controls = root.querySelectorAll(
            'button, input, select, textarea, .arkszept-shield, .arkszept-menu-btn, .arkszept-contact-row, .arkszept-send-row, .arkszept-footer, .arkszept-banner, .arkszept-status',
        );
        for (const el of Array.from(controls)) {
            const r = (el as HTMLElement).getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            // czy jest scrollowalny przodek miedzy elementem a rama okna?
            let p = (el as HTMLElement).parentElement;
            let scrollable = false;
            while (p && p !== panel) {
                const ov = getComputedStyle(p).overflowY;
                if (ov === 'auto' || ov === 'scroll') {
                    scrollable = true;
                    break;
                }
                p = p.parentElement;
            }
            if (!scrollable) {
                const overBottom = r.bottom - win.bottom;
                const overRight = r.right - win.right;
                if (overBottom > 2 || overRight > 2 || win.top - r.top > 2 || win.left - r.left > 2) {
                    issues.push({
                        kind: 'clipped',
                        desc: `${desc(el)} box ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} wystaje poza okno (dół +${Math.round(overBottom)}, prawo +${Math.round(overRight)})`,
                    });
                }
            }
        }
        // overflow poziomy na roocie
        if (root.scrollWidth - root.clientWidth > 2) {
            issues.push({kind: 'hscroll', desc: `root scrollWidth ${root.scrollWidth} > clientWidth ${root.clientWidth}`});
        }
        // kontrolki bez dostepnej nazwy; niewidoczne (display:none, np.
        // ukryte inputy pliku obslugiwane przez nazwane przyciski) sa
        // niewidacze tez dla czytnikow - nie wymagaja nazwy
        const named = root.querySelectorAll('button, input, select, textarea, [role="button"]');
        for (const el of Array.from(named)) {
            const h = el as HTMLElement;
            const rr = h.getBoundingClientRect();
            if (rr.width === 0 && rr.height === 0) continue;
            const hasName =
                (h.textContent ?? '').trim().length > 0 ||
                h.getAttribute('aria-label') ||
                h.getAttribute('title') ||
                h.getAttribute('placeholder') ||
                (h.tagName === 'INPUT' && (h as HTMLInputElement).type === 'checkbox');
            if (!hasName) {
                issues.push({kind: 'no-name', desc: `${desc(el)} bez tekstu/aria/title/placeholder`});
            }
        }
        return issues;
    });
}

export interface ControlInfo {
    sel: string;
    text: string;
    title: string;
    aria: string;
    placeholder: string;
}

// Inwentaryzacja kontrolek popupu (tekst, tooltip, aria, placeholder).
export async function controlReport(page: Page): Promise<ControlInfo[]> {
    return await page.evaluate(() => {
        const root = document.querySelector('.arkszept-root');
        if (!root) return [];
        const out: Array<{sel: string; text: string; title: string; aria: string; placeholder: string}> = [];
        const els = root.querySelectorAll('button, input, select, textarea, .arkszept-shield, .arkszept-encrypt, label');
        for (const el of Array.from(els)) {
            const h = el as HTMLElement;
            const cls = (h.getAttribute('class') ?? '').split(/\s+/)[0] ?? '';
            out.push({
                sel: `${h.tagName.toLowerCase()}${cls ? '.' + cls : ''}`,
                text: (h.textContent ?? '').trim().slice(0, 60),
                title: h.getAttribute('title') ?? '',
                aria: h.getAttribute('aria-label') ?? '',
                placeholder: h.getAttribute('placeholder') ?? '',
            });
        }
        return out;
    });
}

// ---------------------------------------------------------------------------
// Audit: miekkie checki + bledy strony + dialogi + raport
// ---------------------------------------------------------------------------

export class Audit {
    private checks = 0;
    private fails: string[] = [];
    private pageErrors: string[] = [];
    private dialogs: string[] = [];
    private pages: Page[] = [];
    private sections: Record<string, unknown> = {};

    constructor(public readonly name: string) {}

    // Podpina zbieranie bledow pod strone. Dialogi AKCEPTUJEMY
    // (pulapka: dialog beforeunload klienta anuluje reload pod testem).
    watch(page: Page): void {
        this.pages.push(page);
        page.on('pageerror', err => this.pageErrors.push(`${this.name}: ${String(err).slice(0, 200)}`));
        page.on('dialog', d => {
            this.dialogs.push(`${d.type()}: ${d.message().slice(0, 120)}`);
            void d.accept().catch(() => {});
        });
    }

    check(label: string, cond: boolean): void {
        this.checks++;
        if (!cond) this.fails.push(label);
    }

    note(section: string, data: unknown): void {
        this.sections[section] = data;
    }

    // Straaznik scenariusza: wyjatek = FAIL w raporcie, przebieg zyje dalej.
    async T(label: string, fn: () => Promise<void>): Promise<void> {
        this.checks++;
        try {
            await fn();
        } catch (e) {
            this.fails.push(`${label}: ${String(e).slice(0, 300)}`);
        }
    }

    counts(): {checks: number; fails: number; pageErrors: number; dialogs: number} {
        return {
            checks: this.checks,
            fails: this.fails.length,
            pageErrors: this.pageErrors.length,
            dialogs: this.dialogs.length,
        };
    }

    async write(): Promise<void> {
        const report = {
            suite: this.name,
            date: new Date().toISOString(),
            ...this.counts(),
            fails: this.fails,
            pageErrors: this.pageErrors,
            dialogs: this.dialogs,
            sections: this.sections,
        };
        fs.writeFileSync(`${AUDIT_DIR}/raport-${this.name}.json`, JSON.stringify(report, null, 2));
    }
}
