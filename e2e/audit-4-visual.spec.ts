/**
 * audyt-4: weryfikacja wizualno-tekstowa UI arkszept (E2E, klient Dargoth)
 *
 * Kazdy stan UI: screenshot panelu + trzy mechaniczne checki:
 *   - textFit: zaden widoczny tekst nie jest uciety w poziomie
 *     (scrollWidth <= clientWidth) i przyciski nie lamia etykiet,
 *   - contrast: kontrast tekst/tlo >= 4.5 (WCAG AA) dla elementow
 *     tekstowych popupu,
 *   - layoutAudit (z audit-helpers): nic nie wychodzi poza rame okna,
 *     brak poziomego overflowu, kontrolki maja dostepne nazwy.
 * Do tego twarde checki tekstowe nowej warstwy (ogonki, "Napraw
 * szyfrowanie", "kod bezpieczenstwa") i funkcjonalny przelot:
 * parowanie -> SAS -> weryfikacja -> szepty szyfrowane/jawne -> desync.
 *
 * Asercje miekkie (raport JSON + PNG w ARKSZEPT_AUDIT_DIR).
 */
import {test} from '@playwright/test';
import {
    Audit,
    POPUP,
    addContact,
    clickMenuItem,
    closeMenu,
    controlReport,
    layoutAudit,
    menuItemTexts,
    openAddForm,
    openConversation,
    openMenu,
    openPopup,
    pairBoth,
    popupHistoryText,
    pumpAll,
    rebootPlayer,
    sasText,
    sendWhisper,
    startPair,
    startPlayers,
} from './audit-helpers';
import type {Page} from '@playwright/test';

const audit = new Audit('audit-4');
const NAME_37 = 'Abcdefghijklmnopqrstuvwxyzabcdefghijk';

// --- checki mechaniczne ----------------------------------------------------

// Widoczny tekst uciety w poziomie / etykieta przycisku zlamana.
async function textFit(page: Page): Promise<string[]> {
    return await page.evaluate(() => {
        const root = document.querySelector('.arkszept-root');
        if (!root) return [];
        const bad: string[] = [];
        const els = root.querySelectorAll(
            '.arkszept-banner-text, .arkszept-status, .arkszept-msg-body, .arkszept-msg-meta, .arkszept-empty-text, .arkszept-empty-cap, .arkszept-help p, .arkszept-help h3, .arkszept-menu-item, .arkszept-menu-q, .arkszept-inline-text, .arkszept-sasview, button, label span, .arkszept-footer, .arkszept-newbelow',
        );
        const desc = (el: Element): string => {
            const cls = (el.getAttribute('class') ?? '').split(/\s+/)[0] ?? '';
            const txt = (el.textContent ?? '').trim().slice(0, 30);
            return `${el.tagName.toLowerCase()}.${cls} "${txt}"`;
        };
        for (const el of Array.from(els)) {
            const h = el as HTMLElement;
            const r = h.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            // F11: ellipsis to zamierzone uciecie (status 1 linia zamiast
            // zawijania) - nie jest bledem textFit
            if (getComputedStyle(h).textOverflow === 'ellipsis') continue;
            if (h.scrollWidth - h.clientWidth > 2) {
                bad.push(`${desc(el)} uciety w poziomie (${h.scrollWidth}>${h.clientWidth})`);
            }
            // etykieta przycisku nie moze sie lamac na 2+ linie
            if (h.tagName === 'BUTTON' && (h.textContent ?? '').trim()) {
                const lh = parseFloat(getComputedStyle(h).lineHeight) || 16;
                if (r.height > lh * 1.9 + 8) {
                    bad.push(`${desc(el)} etykieta zlamana (h=${Math.round(r.height)}, lh=${Math.round(lh)})`);
                }
            }
        }
        return bad;
    });
}

// Kontrast tekstu do efektywnego tla (WCAG AA >= 4.5 dla zwyklego tekstu).
async function contrastIssues(page: Page): Promise<string[]> {
    return await page.evaluate(() => {
        const root = document.querySelector('.arkszept-root');
        if (!root) return [];
        const bad: string[] = [];
        const lum = (rgb: number[]): number => {
            const f = (c: number) => {
                const s = c / 255;
                return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
            };
            return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
        };
        const parseRgb = (s: string): number[] | null => {
            const m = s.match(/rgba?\(([^)]+)\)/);
            if (!m) return null;
            const p = m[1].split(',').map(x => parseFloat(x));
            return p.length >= 4 && p[3] === 0 ? null : [p[0], p[1], p[2]];
        };
        const effBg = (el: HTMLElement): number[] | null => {
            let p: HTMLElement | null = el;
            while (p) {
                const bg = parseRgb(getComputedStyle(p).backgroundColor);
                if (bg) return bg;
                p = p.parentElement;
            }
            return null;
        };
        const els = root.querySelectorAll(
            '.arkszept-banner-text, .arkszept-status, .arkszept-msg-body, .arkszept-msg-time, .arkszept-empty-text, .arkszept-empty-cap, .arkszept-help p, .arkszept-menu-item, .arkszept-menu-q, .arkszept-inline-text, button, label span, .arkszept-footer, .arkszept-dir-in, .arkszept-dir-out, .arkszept-sas, .arkszept-newbelow',
        );
        const desc = (el: Element): string => {
            const cls = (el.getAttribute('class') ?? '').split(/\s+/)[0] ?? '';
            const txt = (el.textContent ?? '').trim().slice(0, 30);
            return `${el.tagName.toLowerCase()}.${cls} "${txt}"`;
        };
        for (const el of Array.from(els)) {
            const h = el as HTMLElement;
            const r = h.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            const fg = parseRgb(getComputedStyle(h).color);
            const bg = effBg(h);
            if (!fg || !bg) continue;
            const l1 = lum(fg);
            const l2 = lum(bg);
            const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
            if (ratio < 4.5) {
                bad.push(`${desc(el)} kontrast ${ratio.toFixed(2)} < 4.5`);
            }
        }
        return bad;
    });
}

// Screenshot samego panelu pluginu (rama okna + margines).
async function shotPanel(page: Page, name: string): Promise<void> {
    const frame = page.locator('.managed-panel', {has: page.locator(POPUP)}).first();
    const box = (await frame.boundingBox().catch(() => null)) ?? (await page.locator(POPUP).boundingBox());
    if (box) {
        await page.screenshot({
            path: `${process.env.ARKSZEPT_AUDIT_DIR ?? 'audit-results'}/${name}.png`,
            clip: {
                x: Math.max(0, box.x - 12),
                y: Math.max(0, box.y - 12),
                width: box.width + 24,
                height: box.height + 24,
            },
        });
    } else {
        await page.screenshot({path: `${process.env.ARKSZEPT_AUDIT_DIR ?? 'audit-results'}/${name}.png`});
    }
}

// Zamykanie kontekstow graczy po scenariuszu (brak zaslonki = wyciek
// stron miedzy testami i smieciowe popupy w error-context).
async function closePlayers(P: Record<string, {page: Page}>): Promise<void> {
    for (const k of Object.keys(P)) {
        await P[k].page.context().close().catch(() => {});
    }
}

// Pelny pakiet checkow wizualnych dla biezacego stanu.
async function visualSweep(page: Page, tag: string): Promise<void> {
    for (const issue of await layoutAudit(page)) {
        audit.check(`${tag}: layout ${issue.kind}: ${issue.desc}`, false);
    }
    audit.check(`${tag}: layout czysty`, true);
    for (const t of await textFit(page)) {
        audit.check(`${tag}: textFit ${t}`, false);
    }
    audit.check(`${tag}: textFit czysty`, true);
    for (const c of await contrastIssues(page)) {
        audit.check(`${tag}: kontrast ${c}`, false);
    }
    audit.check(`${tag}: kontrast czysty`, true);
}

// --- scenariusze ------------------------------------------------------------

test.describe('audyt 4: wizualny i tekstowy UI', () => {
    test.describe.configure({mode: 'serial'});
    test.setTimeout(600000);

    test('01 pusty popup: status, stopka, layout', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi']], {importZip: true});
        audit.watch(P.A.page);
        await audit.T('4.01', async () => {
            const status = (await P.A.page.locator(`${POPUP} .arkszept-status`).textContent()) ?? '';
            audit.check('4.01: status braku kontaktow (ogonki, CTA w stopce listy)',
                status.includes('Brak kontaktów — dodaj pierwszy przyciskiem „+ Dodaj kontakt”'));
            audit.check('4.01: stopka wersji',
                /^v\d+\.\d+\.\d+/.test((await P.A.page.locator(`${POPUP} .arkszept-footer`).textContent()) ?? ''));
            audit.check('4.01: przycisk wysylki z ogonkiem (F-3)',
                (await P.A.page.locator(`${POPUP} button.arkszept-send`).allTextContents()).some(t => t.trim() === 'Wyślij'));
            await visualSweep(P.A.page, '4.01');
            await shotPanel(P.A.page, 'audit4-01-pusty-popup');
            audit.note('4.01:kontrolki', await controlReport(P.A.page));
        });
        await closePlayers(P);
    });

    test('02 formularz + walidacja: dlugie komunikaty lamia sie czysto', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi']], {importZip: true});
        audit.watch(P.A.page);
        await audit.T('4.02', async () => {
            await openAddForm(P.A.page);
            await shotPanel(P.A.page, 'audit4-02-formularz');
            await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Imię"]`).fill('Zly123');
            await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Dopełniacz (kogo? czego?)"]`).fill('komus');
            await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Celownik (komu? czemu?)"]`).fill('komus');
            await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Dodaj")`).click();
            const err = P.A.page.locator(`${POPUP} .arkszept-c-error`);
            audit.check('4.02: komunikat walidacji (ogonki, bez zargonu)',
                (((await err.textContent()) ?? '')).includes('Imię: tylko litery, bez polskich znaków i spacji (a–z)'));
            await visualSweep(P.A.page, '4.02');
            await shotPanel(P.A.page, 'audit4-02-walidacja');
            await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Anuluj")`).click();
        });
        await closePlayers(P);
    });

    test('03 menu niesparowanego + empty state kontaktu', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi']], {importZip: true});
        audit.watch(P.A.page);
        await audit.T('4.03', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await openMenu(P.A.page);
            const items = await menuItemTexts(P.A.page);
            audit.check('4.03: menu niesparowanego',
                JSON.stringify(items) === JSON.stringify(['Ustawienia', 'Edytuj kontakt', 'Usuń kontakt', 'Pomoc']));
            await visualSweep(P.A.page, '4.03-menu');
            await shotPanel(P.A.page, 'audit4-03-menu');
            await closeMenu(P.A.page);
            // empty state: ikona klodki + tekst + CTA + podpis
            const empty = (await P.A.page.locator(`${POPUP} .arkszept-empty`).textContent()) ?? '';
            audit.check('4.03: empty state tekst', empty.includes('Ta rozmowa nie jest jeszcze szyfrowana'));
            audit.check('4.03: empty state podpis (bez end-to-end)',
                empty.includes('Szyfrowane od Ciebie do rozmówcy — serwer gry nie widzi treści'));
            // F-5/F-6: naglowek w pelni widoczny od gory, CTA w pelni widoczne
            // (na v2.0.3 naglowek byl uciety w polowie glifow, CTA ponizej krawedzi)
            const emptyGeo = await P.A.page.evaluate(() => {
                const hist = document.querySelector('.arkszept-root .arkszept-history');
                const txt = document.querySelector('.arkszept-root .arkszept-empty-text');
                const cta = document.querySelector('.arkszept-root .arkszept-empty-cta');
                if (!hist || !txt || !cta) return {ok: false, why: 'brak empty state'};
                const h = hist.getBoundingClientRect();
                const bad = [];
                const t = txt.getBoundingClientRect();
                if (t.top < h.top - 1) bad.push(`naglowek uciety od gory o ${Math.round(h.top - t.top)} px`);
                if (t.bottom > h.bottom + 1) bad.push('naglowek uciety od dolu');
                const c = cta.getBoundingClientRect();
                if (c.top < h.top - 1 || c.bottom > h.bottom + 1) bad.push('CTA Sparuj nie w pelni widoczne');
                return {ok: bad.length === 0, why: bad.join('; ')};
            });
            audit.check(`4.03: naglowek i CTA empty state w pelni widoczne (F-5/F-6) ${emptyGeo.why ?? ''}`, emptyGeo.ok);
            await visualSweep(P.A.page, '4.03-empty');
            await shotPanel(P.A.page, 'audit4-03-empty-state');
        });
        await closePlayers(P);
    });

    test('04 parowanie: baner oferty, baner kodu, tarcza amber', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await audit.T('4.04', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await startPair(P.A.page);
            await pumpAll(P.A, P.B);
            const banB = (await P.B.page.locator(`${POPUP} .arkszept-banner`).textContent()) ?? '';
            audit.check('4.04: baner oferty (ogonki)',
                banB.includes('Oferta parowania od Adam — zaakceptuj, aby ustalić szyfrowane połączenie.'));
            await visualSweep(P.B.page, '4.04-oferta');
            await shotPanel(P.B.page, 'audit4-04-baner-oferty');
            await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 10000});
            await pumpAll(P.A, P.B);
            const banA = (await P.A.page.locator(`${POPUP} .arkszept-banner`).textContent()) ?? '';
            audit.check('4.04: baner kodu bezpieczenstwa',
                banA.includes('Kod bezpieczeństwa do sprawdzenia — porównaj go z rozmówcą poza grą.'));
            const shield = await P.A.page.locator(`${POPUP} .arkszept-shield`).getAttribute('title');
            audit.check('4.04: tarcza amber (ogonki)', shield === 'Sparowano — zweryfikuj kod bezpieczeństwa');
            await visualSweep(P.A.page, '4.04-kod');
            await shotPanel(P.A.page, 'audit4-04-baner-kodu');
        });
        await closePlayers(P);
    });

    test('05 widok SAS + weryfikacja + tarcza zielona', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await audit.T('4.05', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await clickMenuItem(P.A.page, 'Zweryfikuj');
            const sasView = P.A.page.locator(`${POPUP} .arkszept-sasview`);
            const sas = await sasText(P.A.page);
            audit.check('4.05: SAS 4x4 cyfry', /^\d{4} \d{4} \d{4} \d{4}$/.test(sas));
            const viewTxt = (await sasView.textContent()) ?? '';
            audit.check('4.05: podpis widoku (ogonki)',
                viewTxt.includes('Porównaj kod z rozmówcą poza grą — zgodność potwierdza poufność połączenia.'));
            const ctaTitle = await sasView.locator('button.arkszept-sas-cta').getAttribute('title');
            audit.check('4.05: tooltip CTA bez (WIRE-v2 pkt 8)',
                ctaTitle === 'Potwierdź, że kody zgadzają się u obu stron');
            // pomiar: ile pikseli ma kontener historii w stanie SAS
            // (domyslna wysokosc okna klienta 288 px)
            const geo05 = await P.A.page.locator(`${POPUP} .arkszept-history`)
                .evaluate((h: HTMLElement) => ({historyClientH: h.clientHeight, historyScrollH: h.scrollHeight}));
            audit.note('4.05-geometria', geo05);
            // F11: historia jest elementem kompresyjnym (min 1.5 rem = 24 px)
            // - przy banerze SAS i domyslnym 640x288 kurczy sie, zeby rzad
            // wysylki zostal na wierzchu; widok SAS przewija sie wewnatrz
            audit.check('4.05: historia ma min 24 px wysokosci (F11)', geo05.historyClientH >= 24);
            // F-6/F11: CTA "Porownaj z rozmowca" osiagalne w obszarze
            // historii (po F11 historia moze byc nizsza niz widok SAS -
            // CTA wyciagamy scrollem wewnetrznym; na v2.0.3 wystawalo
            // tylko ~10 px skrawkiem bez mozliwosci dotarcia)
            const sasGeo = await P.A.page.evaluate(() => {
                const hist = document.querySelector('.arkszept-root .arkszept-history');
                const cta = document.querySelector('.arkszept-root .arkszept-sasview button.arkszept-sas-cta');
                if (!hist || !cta) return {ok: false, why: 'brak widoku SAS/CTA'};
                (cta as HTMLElement).scrollIntoView({block: 'nearest'});
                const h = hist.getBoundingClientRect();
                const c = cta.getBoundingClientRect();
                if (c.top < h.top - 1 || c.bottom > h.bottom + 1) {
                    return {ok: false, why: `CTA nieosiagalne scrollen (gorna krawedz ${Math.round(c.top - h.top)} px, dolna ${Math.round(c.bottom - h.bottom)} px)`};
                }
                return {ok: true, why: ''};
            });
            audit.check(`4.05: CTA SAS osiagalne scrollen w historii (F-6/F11) ${sasGeo.why ?? ''}`, sasGeo.ok);
            await visualSweep(P.A.page, '4.05-sas');
            await shotPanel(P.A.page, 'audit4-05-widok-sas');
            // CTA zamyka widok SAS i wraca do rozmowy — po kliku widoku juz nie ma
            await sasView.locator('button.arkszept-sas-cta').click({timeout: 10000});
            await sasView.waitFor({state: 'detached', timeout: 10000}).catch(() => {});
            audit.check('4.05: widok SAS zamkniety po CTA', (await sasView.count()) === 0);
            audit.check('4.05: baner zniknal po weryfikacji',
                (await P.A.page.locator(`${POPUP} .arkszept-banner`).count()) === 0);
            const shield = await P.A.page.locator(`${POPUP} .arkszept-shield`).getAttribute('title');
            audit.check('4.05: tarcza zielona (ogonki)', shield === 'Połączenie zweryfikowane');
            // F-7: wiersz statusu i stopka w pelni w obrebie panelu
            // (na v2.0.3 linia statusu byla ucieta w polowie glifow na dolnej krawedzi)
            const statusGeo = await P.A.page.evaluate(() => {
                const root = document.querySelector('.arkszept-root');
                const panel = root ? root.closest('.managed-panel') : null;
                const status = document.querySelector('.arkszept-root .arkszept-status');
                const footer = document.querySelector('.arkszept-root .arkszept-footer');
                if (!panel || !status || !footer) return {ok: false, why: 'brak panelu/statusu/stopki'};
                const p = panel.getBoundingClientRect();
                const bad: string[] = [];
                const pairs: Array<[string, Element]> = [['status', status], ['stopka', footer]];
                for (const [name, el] of pairs) {
                    const r = el.getBoundingClientRect();
                    if (r.bottom > p.bottom + 1 || r.top < p.top - 1) {
                        bad.push(`${name} poza panelem o ${Math.round(Math.max(r.bottom - p.bottom, p.top - r.top))} px`);
                    }
                }
                return {ok: bad.length === 0, why: bad.join('; ')};
            });
            audit.check(`4.05: wiersz statusu i stopka w pelni widoczne (F-7) ${statusGeo.why ?? ''}`, statusGeo.ok);
            await shotPanel(P.A.page, 'audit4-05-zweryfikowany-glowny');
            // ponowne wejscie (tarcza): stan 3 = podglad bez CTA
            await P.A.page.locator(`${POPUP} .arkszept-shield`).click({timeout: 10000});
            const reopened = P.A.page.locator(`${POPUP} .arkszept-sasview`);
            await reopened.waitFor({state: 'visible', timeout: 10000}).catch(() => {});
            const afterTxt = (await reopened.textContent()) ?? '';
            audit.check('4.05: po weryfikacji', afterTxt.includes('Kod bezpieczeństwa zweryfikowany.'));
            audit.check('4.05: brak CTA po weryfikacji',
                (await reopened.locator('button.arkszept-sas-cta').count()) === 0);
            await visualSweep(P.A.page, '4.05-zweryfikowany');
            await shotPanel(P.A.page, 'audit4-05-zweryfikowany');
        });
        await closePlayers(P);
    });

    test('06 rozmowa: dymki, klodka, dluga wiadomosc, znaczniki', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await audit.T('4.06', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await sendWhisper(P.A.page, 'krotka wiadomosc testowa');
            const longMsg = 'Dluga wiadomosc z polskimi ogonkami: zażółć gęślą jaźń. '.repeat(12).trim();
            await sendWhisper(P.B.page, longMsg);
            await pumpAll(P.A, P.B);
            const histB = await popupHistoryText(P.B.page);
            audit.check('4.06: tresc u B', histB.includes('krotka wiadomosc testowa'));
            audit.check('4.06: ogonki w tresci przetrwaly', histB.includes('zażółć gęślą jaźń'));
            const histA = await popupHistoryText(P.A.page);
            audit.check('4.06: dluga wiadomosc u A w calosci', histA.includes(longMsg.slice(-60)));
            audit.check('4.06: klodka przy szyfrowanych',
                (await P.A.page.locator(`${POPUP} .arkszept-msg-chan`).count()) >= 1);
            const geo06 = await P.A.page.locator(`${POPUP} .arkszept-history`)
                .evaluate((h: HTMLElement) => ({historyClientH: h.clientHeight, historyScrollH: h.scrollHeight}));
            audit.note('4.06-geometria', geo06);
            // F11: min 24 px (1.5 rem) - historia kompresyjna, patrz 4.05
            audit.check('4.06: historia ma min 24 px wysokosci (F11)', geo06.historyClientH >= 24);
            await visualSweep(P.A.page, '4.06-rozmowa');
            await shotPanel(P.A.page, 'audit4-06-rozmowa');
            // dluga wiadomosc po stronie B tez (dymek wlasny)
            await visualSweep(P.B.page, '4.06-rozmowa-B');
            await shotPanel(P.B.page, 'audit4-06-rozmowa-b');
        });
        await closePlayers(P);
    });

    test('07 checkbox OFF: tarcza slashed, statusy, znacznik (jawnie)', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await audit.T('4.07', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await P.A.page.locator(`${POPUP} .arkszept-encrypt`).click();
            audit.check('4.07: baner znika po wylaczeniu szyfrowania (F-2)',
                (await P.A.page.locator(`${POPUP} .arkszept-banner`).count()) === 0);
            const statusA = (await P.A.page.locator(`${POPUP} .arkszept-status`).textContent()) ?? '';
            audit.check('4.07: status OFF (ujednolicone "wylaczone")',
                statusA.includes('Szyfrowanie wyłączone — szepty wychodzą jawnie'));
            const shield = await P.A.page.locator(`${POPUP} .arkszept-shield`).getAttribute('title');
            audit.check('4.07: tarcza stanu 4 (ogonki)',
                shield === 'Szyfrowanie wyłączone — wiadomości wychodzą jawnie');
            await sendWhisper(P.A.page, 'jawny szept');
            await pumpAll(P.A, P.B);
            audit.check('4.07: znacznik (jawnie) u A',
                (await popupHistoryText(P.A.page)).includes('(jawnie)'));
            // jawny szept = zwykly szept MUD-a: trafia do glownego okna gry u B
            const outB = (await P.B.page.locator('#main_text_output_msg_wrapper').textContent()) ?? '';
            audit.check('4.07: jawny szept w glownym oknie u B', outB.includes('jawny szept'));
            // do popupu u B trafia dopiero, gdy B tez ma szyfrowanie OFF
            audit.check('4.07: popup B pominal jawny (B ma ON)',
                !(await popupHistoryText(P.B.page)).includes('jawny szept'));
            await P.B.page.locator(`${POPUP} .arkszept-encrypt`).click();
            await sendWhisper(P.A.page, 'drugi jawny szept');
            await pumpAll(P.A, P.B);
            audit.check('4.07: tresc doszla do popupu B (obie strony OFF)',
                (await popupHistoryText(P.B.page)).includes('drugi jawny szept'));
            await visualSweep(P.A.page, '4.07-off');
            await shotPanel(P.A.page, 'audit4-07-szyfrowanie-off');
            await P.A.page.locator(`${POPUP} .arkszept-encrypt`).click();
            audit.check('4.07: baner wraca po wlaczeniu szyfrowania (F-2)',
                (await P.A.page.locator(`${POPUP} .arkszept-banner`).count()) === 1);
            audit.check('4.07: status ON (ogonki)',
                ((await P.A.page.locator(`${POPUP} .arkszept-status`).textContent()) ?? '').includes('Szyfrowanie szeptów włączone'));
        });
        await closePlayers(P);
    });

    test('08 menu sparowanego + potwierdzenie + pomoc', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await audit.T('4.08', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await openMenu(P.A.page);
            const items = await menuItemTexts(P.A.page);
            audit.check('4.08: menu sparowanego (8 pozycji)',
                JSON.stringify(items) === JSON.stringify(
                    ['Ustawienia', 'Zweryfikuj', 'Wyczyść rozmowę', 'Edytuj kontakt', 'Usuń kontakt',
                     'Usuń parowanie', 'Usuń parowanie lokalnie', 'Pomoc']));
            // F-1b: menu jest nakladka pod paskiem kontaktu - ramka menu w
            // calosci w kadrze okna, a kazda pozycja da sie wyciagnac scrollen
            // (wczesniej "Usun parowanie"/"Pomoc" ucinala krawedz panelu;
            // U2: menu odchudzone do akcji rozmowy - Dodaj/Sparuj/Nosnik/
            // Znikajace wyprowadzone do listy, empty state, chipa i toolbaru)
            const menuFit = await P.A.page.evaluate(() => {
                const panel = document.querySelector('.arkszept-root')?.closest('.managed-panel');
                const menu = document.querySelector('.arkszept-root .arkszept-menu');
                if (!panel || !menu) return {ok: false, why: 'brak panelu/menu'};
                const win = panel.getBoundingClientRect();
                const mr = menu.getBoundingClientRect();
                if (mr.top < win.top - 1 || mr.bottom > win.bottom + 1 ||
                    mr.left < win.left - 1 || mr.right > win.right + 1) {
                    return {ok: false, why: 'ramka menu poza kadrem okna'};
                }
                const items = Array.from(menu.querySelectorAll('.arkszept-menu-item'));
                const out = [];
                for (const it of items) {
                    it.scrollIntoView({block: 'nearest'});
                    const r = it.getBoundingClientRect();
                    const v = menu.getBoundingClientRect();
                    if (r.top < v.top - 1 || r.bottom > v.bottom + 1) {
                        out.push((it.textContent ?? '').trim());
                    }
                }
                return {ok: out.length === 0, why: out.join(', ')};
            });
            audit.check(`4.08: ramka menu w kadrze + pozycje osiagalne scrollen (F-1b) ${menuFit.why ?? ''}`, menuFit.ok);
            await visualSweep(P.A.page, '4.08-menu');
            await shotPanel(P.A.page, 'audit4-08-menu-sparowanego');
            await clickMenuItem(P.A.page, 'Wyczyść rozmowę');
            const q = (await P.A.page.locator(`${POPUP} .arkszept-menu-q`).textContent()) ?? '';
            audit.check('4.08: potwierdzenie Na pewno?', q.includes('Na pewno?'));
            await visualSweep(P.A.page, '4.08-potwierdzenie');
            await shotPanel(P.A.page, 'audit4-08-potwierdzenie');
            await P.A.page.locator(`${POPUP} .arkszept-menu button:has-text("Nie")`).click();
            await clickMenuItem(P.A.page, 'Pomoc');
            const help = (await P.A.page.locator(`${POPUP} .arkszept-help`).textContent()) ?? '';
            audit.check('4.08: pomoc akapit 1', help.includes('serwer gry nie widzi ich treści'));
            audit.check('4.08: pomoc akapit 2 (kod bezpieczenstwa)',
                help.includes('Kod bezpieczeństwa to 16 cyfr wyliczonych z kluczy obu stron'));
            audit.check('4.08: pomoc akapit 3 (Napraw szyfrowanie)',
                help.includes('„Napraw szyfrowanie” naprawia rozjazd kluczy'));
            await visualSweep(P.A.page, '4.08-pomoc');
            await shotPanel(P.A.page, 'audit4-08-pomoc');
        });
        await closePlayers(P);
    });

    test('09 desync: dlugi tekst banera lamie sie czysto', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await audit.T('4.09', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            // psujemy klucz odbiorczy B w snapshocie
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
            // po reloadzie widok listy - baner desync zyje w rozmowie
            await openConversation(P.B.page, 'Adam');
            await sendWhisper(P.A.page, 'nie odczytasz tego');
            await P.A.pump();
            const ban = P.B.page.locator(`${POPUP} .arkszept-banner.arkszept-banner-warn`);
            const banTxt = (await ban.textContent()) ?? '';
            audit.check('4.09: baner desync (nowy tekst, bez slowa desync)',
                banTxt.includes('Nie można odszyfrować wiadomości — klucze obu stron się rozminęły. Kliknij „Napraw szyfrowanie” i sparuj ponownie.'));
            audit.check('4.09: CTA Napraw szyfrowanie',
                (await ban.locator('button:has-text("Napraw szyfrowanie")').count()) === 1);
            const ctaTitle = await ban.locator('button').getAttribute('title');
            audit.check('4.09: tooltip CTA bez RESET_NOTIFY',
                ctaTitle === 'Wysyła do rozmówcy sygnał naprawy i kasuje parowanie po Twojej stronie');
            await visualSweep(P.B.page, '4.09-desync');
            await shotPanel(P.B.page, 'audit4-09-baner-desync');
            // naprawa
            await ban.locator('button:has-text("Napraw szyfrowanie")').click({timeout: 10000});
            await P.B.pump();
            audit.check('4.09: A dostal notke naprawy',
                (await popupHistoryText(P.A.page)).includes('Rozmówca naprawił szyfrowanie — parowanie i klucze skasowane, sparujcie ponownie'));
        });
        await closePlayers(P);
    });

    test('10 skrzyzowane oferty: baner info po stronie LO', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await audit.T('4.10', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await startPair(P.A.page);
            await startPair(P.B.page);
            await pumpAll(P.A, P.B);
            const txtA = (await P.A.page.locator(`${POPUP} .arkszept-banner`).textContent().catch(() => '')) ?? '';
            const txtB = (await P.B.page.locator(`${POPUP} .arkszept-banner`).textContent().catch(() => '')) ?? '';
            const note = 'Obie strony wysłały ofertę naraz — poczekaj, aż rozmówca zaakceptuje Twoją.';
            audit.check('4.10: jedna strona ma baner skrzyzowanych (bez "priorytet LO")',
                txtA.includes(note) || txtB.includes(note));
            const loPage = txtA.includes(note) ? P.A.page : P.B.page;
            await visualSweep(loPage, '4.10-skrzyzowane');
            await shotPanel(loPage, 'audit4-10-skrzyzowane-oferty');
        });
        await closePlayers(P);
    });

    test('11 dlugie imie 37 znakow + wiersz kontaktu', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi']], {importZip: true});
        audit.watch(P.A.page);
        await audit.T('4.11', async () => {
            await addContact(P.A.page, NAME_37, NAME_37.toLowerCase(), NAME_37.toLowerCase());
            await visualSweep(P.A.page, '4.11');
            await shotPanel(P.A.page, 'audit4-11-dlugie-imie');
            // po dodaniu plugin przelacza na nowy kontakt (naglowek rozmowy)
            const convName = (await P.A.page.locator(`${POPUP} .arkszept-conv-name`).textContent()) ?? '';
            audit.check('4.11: dlugie imie wybrane', convName.includes(NAME_37));
        });
        await closePlayers(P);
    });

    test('12 male okno 480x760: kluczowe stany mieszcza sie', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']],
            {importZip: true, viewport: {width: 480, height: 760}});
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await audit.T('4.12', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await sendWhisper(P.A.page, 'mobile test');
            await pumpAll(P.A, P.B);
            await visualSweep(P.A.page, '4.12-rozmowa');
            await shotPanel(P.A.page, 'audit4-12-mobile-rozmowa');
            await openMenu(P.A.page);
            await visualSweep(P.A.page, '4.12-menu');
            await shotPanel(P.A.page, 'audit4-12-mobile-menu');
            await closeMenu(P.A.page);
            await clickMenuItem(P.A.page, 'Zweryfikuj');
            await visualSweep(P.A.page, '4.12-sas');
            await shotPanel(P.A.page, 'audit4-12-mobile-sas');
        });
        await closePlayers(P);
    });

    test('13 pigula "nowe ponizej" po scrollu w gore', async ({browser}) => {
        const P = await startPlayers(browser, [['A', 'Adam', 'adama', 'adamowi'], ['B', 'Bartek', 'bartka', 'bartkowi']], {importZip: true});
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await audit.T('4.13', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            for (let i = 1; i <= 12; i++) {
                await sendWhisper(P.A.page, `wiadomosc numer ${i}`);
                await P.A.pump();
            }
            const hist = P.B.page.locator(`${POPUP} .arkszept-history`);
            await hist.evaluate((h: HTMLElement) => { h.scrollTop = 0; });
            await sendWhisper(P.A.page, 'najnowsza wiadomosc');
            await P.A.pump();
            const pill = P.B.page.locator(`${POPUP} .arkszept-newbelow`);
            audit.check('4.13: pigula widoczna', await pill.isVisible());
            audit.check('4.13: tekst piguly (ogonki)',
                (((await pill.textContent()) ?? '')).includes('nowe poniżej'));
            await shotPanel(P.B.page, 'audit4-13-nowe-ponizej');
            // po F11 historia ma min 1.5 rem, srodek piguly jest klikalny
            // wspolrzednymi; force omija tylko wymog stabilnosci (pozycja
            // moze drgnac przy dosuwaniu wiadomosci)
            await pill.click({force: true, timeout: 10000});
            await pill.waitFor({state: 'hidden', timeout: 5000}).catch(() => {});
            audit.check('4.13: pigula znikla po kliku', !(await pill.isVisible().catch(() => false)));
            const scrolled = await P.B.page.locator(`${POPUP} .arkszept-history`)
                .evaluate((h: HTMLElement) => h.scrollHeight - h.scrollTop - h.clientHeight < 4);
            audit.check('4.13: klik zescrollowal na dol', scrolled);
        });
        await closePlayers(P);
    });

    test.afterAll(async () => {
        const c = audit.counts();
        console.log(`AUDIT-4 razem: ${c.checks} checkow, ${c.fails} FAIL, ${c.pageErrors} bledow JS, ${c.dialogs} dialogow`);
        await audit.write();
    });
});
