/**
 * arkszept E2E: wizualny fit (pytanie uzytkownika 2026-09-23: "czy teksty
 * dobrze widac, nic sie nie lamie, nie ucina, np. odliczanie cooldownu
 * miesci sie w 100% wizualnie").
 *
 * Twarde asercje (macierz glowna, nie audyt):
 *   - kontrolki FIT: zadna nie przelewa tekstu poza swoja ramke
 *     (scrollWidth <= clientWidth; tolerancja 1 px na zaokraglenia),
 *   - elementy ELLIPSIS-by-design (status, baner, nazwa kontaktu,
 *     podglad wiersza): wolno im ucinac, ale WTEDY obowiazkowo
 *     text-overflow:ellipsis + pelny tekst w title (konwencja F11:
 *     "ellipsis ucina tekst - pelna tresc musi byc w title"),
 *   - layoutAudit: nic nie wystaje poza plywajace okno, brak hscrolla
 *     na roocie, kazda kontrolka ma dostepna nazwe,
 *   - odliczanie cooldownu (.arkszept-img-cd) miesci sie w przycisku,
 *   - galeria screenshotow per stan (ARKSZEPT_SHOTS, artefakt CI).
 *
 * Gracz A: Adam (kontakt: Bartek/bartka/bartkowi)
 * Gracz B: Bartek (kontakt: Adam/adama/adamowi)
 */
import {Browser, expect, Locator, Page, test} from '@playwright/test';
import fs from 'node:fs';
import {
    addContact,
    arkszeptEngine,
    gotoList,
    launchGameBrowser,
    layoutAudit,
    openConversation,
    openPopup,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rebootPlayer,
    startPlayers,
} from './audit-helpers';

const SHOTS = process.env.ARKSZEPT_SHOTS ?? 'screenshots';
fs.mkdirSync(SHOTS, {recursive: true});
const COOLDOWN_KEY = 'arkszept.v3.ios.cooldown';

async function shot(page: Page, name: string): Promise<void> {
    await page.screenshot({path: `${SHOTS}/wizualny-${arkszeptEngine()}-${name}.png`});
}

// FIT: tekst nie moze przelewac sie poza ramke elementu (zaokraglenie 1 px)
async function expectFits(loc: Locator, label: string): Promise<void> {
    const count = await loc.count();
    expect(count, `${label}: element istnieje`).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
        const m = await loc.nth(i).evaluate((el) => ({
            sw: el.scrollWidth,
            cw: el.clientWidth,
            sh: el.scrollHeight,
            ch: el.clientHeight,
            text: (el.textContent ?? '').trim().slice(0, 40),
        }));
        expect(m.sw, `${label}[${i}] "${m.text}": przelew poziomy ${m.sw}>${m.cw}`).toBeLessThanOrEqual(m.cw + 1);
        expect(m.sh, `${label}[${i}] "${m.text}": przelew pionowy ${m.sh}>${m.ch}`).toBeLessThanOrEqual(m.ch + 1);
    }
}

// ELLIPSIS-by-design: ucinanie dozwolone tylko z ellipsis + pelny tekst
// w title (tooltip); bez ucinania asercja przechodzi z automatu
async function expectEllipsisOrFits(loc: Locator, label: string): Promise<void> {
    const count = await loc.count();
    for (let i = 0; i < count; i++) {
        const m = await loc.nth(i).evaluate((el) => {
            const cs = getComputedStyle(el);
            return {
                sw: el.scrollWidth,
                cw: el.clientWidth,
                to: cs.textOverflow,
                ovx: cs.overflowX,
                title: (el as HTMLElement).title ?? '',
                text: (el.textContent ?? '').trim(),
            };
        });
        if (m.sw > m.cw + 1) {
            expect(m.to, `${label}[${i}] "${m.text.slice(0, 30)}": ucina bez text-overflow:ellipsis`).toBe('ellipsis');
            expect(m.ovx, `${label}[${i}]: ucina bez overflow:hidden`).toBe('hidden');
            expect(m.title, `${label}[${i}] "${m.text.slice(0, 30)}": uciete bez pelnego tekstu w title`).toBe(m.text);
        }
    }
}

// nic nie wystaje poza plywajace okno, brak hscrolla, kontrolki nazwane
async function expectLayoutClean(page: Page, label: string): Promise<void> {
    const issues = await layoutAudit(page);
    expect(issues, `${label}: ${issues.map((i) => `${i.kind}:${i.desc}`).join(' | ')}`).toEqual([]);
}

async function sendText(page: Page, text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(`${POPUP} .arkszept-btn:has-text("Wyślij")`).click();
}

test.describe.serial('arkszept e2e: wizualny fit (UI teksty/ramki)', () => {
    test.setTimeout(2_700_000);
    let browser2: Browser;
    let P: Record<'A' | 'B', Player>;

    test.beforeAll(async () => {
        browser2 = await launchGameBrowser({});
        P = (await startPlayers(browser2, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ], {importZip: true})) as unknown as Record<'A' | 'B', Player>;
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        // parowanie A <-> B
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`).first().click({timeout: 15000});
        await pumpAll(P.A, P.B);
        await openConversation(P.B.page, 'Adam');
        await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 15000});
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.A.page)).includes('Sparowano z Bartek');
        }, {timeout: 30000}).toBe(true);
        await pumpAll(P.A, P.B);
    });

    test.afterAll(async () => {
        if (browser2) await browser2.close();
    });

    test('01 chrome po parowaniu: kontrolki FIT, status ellipsis, layout czysty', async () => {
        for (const [tag, label] of [['A', 'u A'], ['B', 'u B']] as const) {
            const page = P[tag].page;
            await openConversation(page, tag === 'A' ? 'Bartek' : 'Adam');
            await expectFits(page.locator(`${POPUP} .arkszept-bearer-chip`), `chip nosnika ${label}`);
            await expectFits(page.locator(`${POPUP} .arkszept-tool-btn`), `przyciski narzedzi ${label}`);
            await expectFits(page.locator(`${POPUP} .arkszept-footer`), `stopka ${label}`);
            await expectFits(page.locator(`${POPUP} .arkszept-btn:has-text("Wyślij")`), `przycisk Wyslij ${label}`);
            await expectEllipsisOrFits(page.locator(`${POPUP} .arkszept-status`), `status ${label}`);
            await expectLayoutClean(page, `rozmowa ${label}`);
        }
        await shot(P.A.page, '01-chrome-rozmowa');
        await gotoList(P.A.page);
        await expectLayoutClean(P.A.page, 'lista u A');
        await shot(P.A.page, '01-lista');
    });

    test('02 cooldown IoS: odliczanie na ikonie miesci sie w przycisku', async () => {
        await P.A.page.evaluate((k) => localStorage.setItem(k, String(Date.now())), COOLDOWN_KEY);
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        const imgBtn = P.A.page.locator(`${POPUP} .arkszept-tool-img`);
        await expect(imgBtn, 'img disabled podczas cooldownu').toBeDisabled({timeout: 20000});
        await expect(imgBtn).toHaveAttribute('title', /Kolejny obraz za \d+:\d{2}/, {timeout: 20000});
        const cd = imgBtn.locator('.arkszept-img-cd');
        await expect(cd, 'odliczanie widoczne').toHaveText(/\d+:\d{2}/, {timeout: 20000});
        // odliczanie NIE moze wystawac poza przycisk ani go rozpychac
        await expectFits(cd, 'odliczanie cooldownu');
        const boxes = await imgBtn.evaluate((btn) => {
            const b = btn.getBoundingClientRect();
            const c = btn.querySelector('.arkszept-img-cd')!.getBoundingClientRect();
            return {btn: {l: b.left, t: b.top, r: b.right, b: b.bottom}, cd: {l: c.left, t: c.top, r: c.right, b: c.bottom}};
        });
        expect(boxes.cd.r, 'odliczanie za prawa krawedzia przycisku').toBeLessThanOrEqual(boxes.btn.r + 1);
        expect(boxes.cd.b, 'odliczanie za dolna krawedzia przycisku').toBeLessThanOrEqual(boxes.btn.b + 1);
        await expectLayoutClean(P.A.page, 'cooldown');
        await shot(P.A.page, '02-cooldown');
        await P.A.page.evaluate((k) => localStorage.removeItem(k), COOLDOWN_KEY);
    });

    test('03 dluga nazwa kontaktu: ellipsis, wiersz sie nie rozlewa', async () => {
        // walidacja formularza: tylko litery a-z (bez ogonkow i spacji),
        // dlatego stres jest dlugim ASCII - max szerokosc wiersza
        const LONG = 'BartlomiejKonstantynopolitan';
        await addContact(P.A.page, LONG, 'bartlomieja', 'bartlomiejowi');
        await gotoList(P.A.page);
        const row = P.A.page.locator(`${POPUP} .arkszept-contact-row`, {hasText: LONG.slice(0, 12)});
        await expect(row).toHaveCount(1);
        await expectEllipsisOrFits(row.locator('.arkszept-contact-name'), 'dluga nazwa');
        await expectFits(row, 'wiersz dlugiej nazwy');
        await expectLayoutClean(P.A.page, 'lista z dluga nazwa');
        await shot(P.A.page, '03-dluga-nazwa');
    });

    test('04 dluga wiadomosc bez spacji: bubble zawija, brak hscrolla historii', async () => {
        await openConversation(P.A.page, 'Bartek');
        const UNBROKEN = 'SuperKaliFragileZaszyfrowaneWyrażenieBezJednejSpacji'.repeat(3); // 153 znaki
        await sendText(P.A.page, UNBROKEN);
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes(UNBROKEN.slice(0, 40));
        }, {timeout: 30000}).toBe(true);
        for (const [tag, label] of [['A', 'u A'], ['B', 'u B']] as const) {
            const page = P[tag].page;
            await openConversation(page, tag === 'A' ? 'Bartek' : 'Adam');
            await expectFits(page.locator(`${POPUP} .arkszept-msg-body`), `bubble ${label}`);
            const hist = page.locator(`${POPUP} .arkszept-history`);
            const h = await hist.evaluate((el) => ({sw: el.scrollWidth, cw: el.clientWidth}));
            expect(h.sw, `historia ${label}: hscroll ${h.sw}>${h.cw}`).toBeLessThanOrEqual(h.cw + 1);
            await expectLayoutClean(page, `po dlugiej wiadomosci ${label}`);
        }
        await shot(P.B.page, '04-dluga-wiadomosc');
    });

    test('05 overlay ustawien: miesci sie w oknie, wiersze nie przelewaja', async () => {
        await gotoList(P.A.page);
        await P.A.page.locator(`${POPUP} .arkszept-settings-btn`).click();
        const overlay = P.A.page.locator(`${POPUP} .arkszept-settings`);
        await expect(overlay).toBeVisible({timeout: 15000});
        await expectFits(overlay.locator('label'), 'wiersze ustawien');
        await expectFits(overlay.locator('button'), 'przyciski ustawien');
        await expectLayoutClean(P.A.page, 'overlay ustawien');
        await shot(P.A.page, '05-ustawienia');
        await overlay.locator('.arkszept-settings-back').click();
        await expect(overlay).toBeHidden({timeout: 15000});
    });

    test('06 kompozer: licznik linii i meta mieszcza sie przy dlugim tekscie', async () => {
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} textarea`).fill('linia jeden\nlinia dwa\nlinia trzy');
        const counter = P.A.page.locator(`${POPUP} .arkszept-line-counter`);
        if (await counter.isVisible().catch(() => false)) {
            await expectFits(counter, 'licznik linii');
        }
        await expectFits(P.A.page.locator(`${POPUP} .arkszept-composer-meta`), 'meta kompozera');
        await expectFits(P.A.page.locator(`${POPUP} .arkszept-composer`), 'kompozer');
        await expectLayoutClean(P.A.page, 'kompozer z tekstem');
        await P.A.page.locator(`${POPUP} textarea`).fill('');
    });

    test('07 baner desync: ellipsis + pelny tekst w title; naprawa domyka stan', async () => {
        // zepsuj klucz odbiorczy w snapshotcie B (jak arkszept 15: poprawny
        // base64, zly klucz - np. po przywroceniu starego backupu przegladarki)
        await P.B.page.evaluate(() => {
            const key = 'Bartek:arkszept.v2.machine.adam';
            const raw = localStorage.getItem(key);
            if (!raw) throw new Error('brak snapshotu maszyny B');
            const snap = JSON.parse(raw);
            snap.session.kRecv = snap.session.kSend;
            localStorage.setItem(key, JSON.stringify(snap));
        });
        await rebootPlayer(P.B.page, 'Bartek');
        await openPopup(P.B.page);
        await openConversation(P.B.page, 'Adam');
        await sendText(P.A.page, 'wiadomosc pod desync');
        const bannerText = P.B.page.locator(`${POPUP} .arkszept-banner .arkszept-banner-text`);
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return await bannerText.count();
        }, {timeout: 30000}).toBeGreaterThan(0);
        await expect(bannerText, 'tekst banera desync').toContainText(/odszyfrować|synchronizacj/i, {timeout: 15000});
        await expectEllipsisOrFits(bannerText, 'baner desync');
        await expectFits(P.B.page.locator(`${POPUP} .arkszept-banner button`), 'CTA banera');
        await expectLayoutClean(P.B.page, 'baner desync');
        await shot(P.B.page, '07-baner-desync');
        // naprawa: CTA z banera -> RESET_NOTIFY -> A kasuje parowanie
        await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Napraw szyfrowanie")`).click({timeout: 15000});
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.A.page)).includes('Rozmówca naprawił szyfrowanie');
        }, {timeout: 30000}).toBe(true);
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`).first().click({timeout: 15000});
        await pumpAll(P.A, P.B);
        await openConversation(P.B.page, 'Adam');
        await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 15000});
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.A.page)).includes('Sparowano z Bartek');
        }, {timeout: 30000}).toBe(true);
    });
});
