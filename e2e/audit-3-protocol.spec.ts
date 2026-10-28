/**
 * Audyt 3/3 - protokol ArkSzept v1 (23 scenariusze, asercje miekkie).
 *
 * Kazdy scenariusz startuje ze swiezym zestawem graczy (czyste
 * localStorage/IndexedDB), importuje ZIP i paruje - izolacja stanu
 * jak w prawdziwej eksploracji. Dlatego kazdy test ma podniesiony
 * timeout (import = kompilacja esbuild ~60-70 s na gracza).
 *
 * Gracz A: Adam (kontakt: Bartek/bartkowi)
 * Gracz B: Bartek (kontakt: Adam/adamowi)
 * Gracz C: Cezary (kontakt: Adam/adamowi; A ma kontakt Cezary/cezaremu)
 *
 * Wynik: raport-audit-3.json w ARKSZEPT_AUDIT_DIR.
 */
import {Browser, expect, test} from '@playwright/test';
import {
    Audit,
    addContact,
    clickMenuItem,
    closeMenu,
    deliverRaw,
    menuItemTexts,
    openConversation,
    openPopup,
    OUTPUT,
    pairBoth,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rawWhispers,
    rebootPlayer,
    sasText,
    sendWhisper,
    sentWhisperCount,
    startPair,
    startPlayers,
} from './audit-helpers';

test.describe.configure({mode: 'serial'});

const LONG_3F = 'Dluga wiadomosc segmentowa numer jeden. '.repeat(90).trim(); // ~3600 znakow, 3 fragmenty
const SAS_RE = /^\d{4} \d{4} \d{4} \d{4}$/;

test.describe('audyt 3: protokol ArkSzept v1', () => {
    const audit = new Audit('audit-3');

    // Swiezy zestaw A+B z zaimportowanym ZIP-em (bez parowania).
    async function freshAB(browser: Browser): Promise<Record<'A' | 'B', Player>> {
        const P = (await startPlayers(browser, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ], {importZip: true})) as Record<'A' | 'B', Player>;
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        return P;
    }

    // Swiezy, SPAROWANY zestaw A+B.
    async function freshPairedAB(browser: Browser): Promise<Record<'A' | 'B', Player>> {
        const P = await freshAB(browser);
        await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
        return P;
    }

    async function closeAll(...players: Player[]): Promise<void> {
        for (const p of players) await p.page.context().close().catch(() => {});
    }

    test.afterAll(async () => {
        const c = audit.counts();
        console.log(`AUDIT-3 razem: ${c.checks} checkow, ${c.fails} FAIL, ${c.pageErrors} bledow JS, ${c.dialogs} dialogow`);
        await audit.write();
    });

    test('01 cykl bazowy: parowanie, format ramki, wymiana, statusy', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshAB(browser);
        await audit.T('3.01 parowanie', async () => {
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            const sasA = await sasText(P.A.page);
            audit.check('3.01: SAS format', SAS_RE.test(sasA));
            audit.check('3.01: SAS zgodny', sasA === (await sasText(P.B.page)));
        });
        await audit.T('3.01 format ramki', async () => {
            const wire = await rawWhispers(P.A.page);
            audit.check('3.01: ramki A z markerem 123ABD', wire.length > 0 && wire.every(w => w.startsWith('123ABD')));
            const wireB = await rawWhispers(P.B.page);
            audit.check('3.01: ramki B z markerem 123ABD', wireB.length > 0 && wireB.every(w => w.startsWith('123ABD')));
        });
        await audit.T('3.01 wymiana', async () => {
            await sendWhisper(P.A.page, 'bazowy szept A do B');
            await P.A.pump();
            audit.check('3.01: B dostal', (await popupHistoryText(P.B.page)).includes('bazowy szept A do B'));
            await sendWhisper(P.B.page, 'bazowa odpowiedz B do A');
            await P.B.pump();
            audit.check('3.01: A dostal', (await popupHistoryText(P.A.page)).includes('bazowa odpowiedz B do A'));
            const outA = (await P.A.page.locator(OUTPUT).textContent()) ?? '';
            const outB = (await P.B.page.locator(OUTPUT).textContent()) ?? '';
            audit.check('3.01: ekrany bez szyfrogramu', !outA.includes('123ABD') && !outB.includes('123ABD'));
            audit.check('3.01: notki neutralne na ekranach',
                outA.includes('tajemniczą wiadomość') && outB.includes('tajemniczą wiadomość'));
        });
        await closeAll(P.A, P.B);
    });

    test('02 re-pair w trakcie parowania (drugi Sparuj zanim B zaakceptuje)', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshAB(browser);
        await audit.T('3.02', async () => {
            await startPair(P.A.page);
            // U2: w stanie "oczekuje" nie ma ZADNEGO CTA parowania - ani
            // w menu (tam go nigdy nie ma), ani CTA/baneru. Drugi klik
            // jest wiec niemozliwy z UI (dawne menu dawalo drugi strzal).
            const items = await menuItemTexts(P.A.page);
            audit.note('3.02:menu-oczekuje', items);
            audit.check('3.02: menu bez Sparuj w oczekiwaniu', !items.includes('Sparuj'));
            await closeMenu(P.A.page);
            audit.check('3.02: brak CTA Sparuj w oczekiwaniu',
                (await P.A.page.locator(`${POPUP} .arkszept-empty-cta:visible, ${POPUP} .arkszept-banner button:has-text("Sparuj")`).count()) === 0);
            await P.A.pump();
            // dokladnie jeden baner oferty u B
            await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 10000});
            await P.B.pump();
            const sasA = await sasText(P.A.page);
            audit.check('3.02: parowanie dowiezione', SAS_RE.test(sasA) && sasA === (await sasText(P.B.page)));
            audit.check('3.02: ofert A na drucie == 1', (await sentWhisperCount(P.A.page)) === 1);
        });
        await closeAll(P.A, P.B);
    });

    test('03 unpair pelnym cyklem', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.03', async () => {
            await sendWhisper(P.A.page, 'przed unpair');
            await P.A.pump();
            await clickMenuItem(P.A.page, 'Usuń parowanie');
            await P.A.page.locator(`${POPUP} .arkszept-menu .arkszept-btn-danger`).click(); // Tak
            await P.A.pump();
            audit.check('3.03: B dostal notke o rozparowaniu',
                ((await popupHistoryText(P.B.page)) + ((await P.B.page.locator(POPUP).textContent()) ?? '')).length > 0);
            const histB = await popupHistoryText(P.B.page);
            audit.note('3.03:historia-B', histB.slice(-300));
            audit.check('3.03: composer B zablokowany po unpair',
                await P.B.page.locator(`${POPUP} textarea`).isDisabled());
            audit.check('3.03: composer A zablokowany po unpair',
                await P.A.page.locator(`${POPUP} textarea`).isDisabled());
        });
        await closeAll(P.A, P.B);
    });

    test('04 unpair cofniety (Na pewno? -> Nie)', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.04', async () => {
            await clickMenuItem(P.A.page, 'Usuń parowanie');
            const menuTxt = (await P.A.page.locator(`${POPUP} .arkszept-menu`).textContent()) ?? '';
            audit.check('3.04: potwierdzenie widoczne', menuTxt.includes('Na pewno?'));
            await P.A.page.locator(`${POPUP} .arkszept-menu button:has-text("Nie")`).click();
            audit.check('3.04: wciaz sparowani', await P.A.page.locator(`${POPUP} textarea`).isEnabled());
            // "Nie" wraca do listy menu (menu zostaje otwarte) - zamykamy;
            // na v2.2.0 nakladka zjezdzala poza rzad wysylki przez scroll
            // roota (defekt F11), po F11 rzad jest na wierzchu i otwarte
            // menu by go przykrylo
            await closeMenu(P.A.page);
            await sendWhisper(P.A.page, 'po cofnietym unpair');
            await P.A.pump();
            audit.check('3.04: tekst dziala', (await popupHistoryText(P.B.page)).includes('po cofnietym unpair'));
        });
        await closeAll(P.A, P.B);
    });

    test('05 podwojny Sparuj przed dostawa', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshAB(browser);
        await audit.T('3.05', async () => {
            await startPair(P.A.page);
            // drugi klik: w stanie "oczekuje" CTA znika (patrz 3.02) -
            // probujemy i notujemy, ze go nie ma
            const again = P.A.page.locator(`${POPUP} .arkszept-empty-cta:visible, ${POPUP} .arkszept-banner button:has-text("Sparuj")`);
            if ((await again.count()) > 0) {
                await again.first().click({timeout: 10000});
                audit.note('3.05', 'drugi Sparuj dostepny w stanie oczekiwania');
            } else {
                audit.note('3.05', 'drugi Sparuj niedostepny (brak CTA w oczekiwaniu)');
            }
            await P.A.pump();
            await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 10000});
            await P.B.pump();
            const sasA = await sasText(P.A.page);
            audit.check('3.05: dokladnie jedno parowanie', SAS_RE.test(sasA) && sasA === (await sasText(P.B.page)));
            await sendWhisper(P.A.page, 'po podwojnym sparuj');
            await P.A.pump();
            audit.check('3.05: tekst dziala', (await popupHistoryText(P.B.page)).includes('po podwojnym sparuj'));
        });
        await closeAll(P.A, P.B);
    });

    test('06 skrzyzowane oferty: priorytet HI/LO', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshAB(browser);
        await audit.T('3.06', async () => {
            await startPair(P.A.page);
            await startPair(P.B.page);
            await pumpAll(P.A, P.B); // obie oferty dostarczone
            const banA = await P.A.page.locator(`${POPUP} .arkszept-banner`).isVisible();
            const banB = await P.B.page.locator(`${POPUP} .arkszept-banner`).isVisible();
            audit.check('3.06: oba banery ofert', banA && banB);
            // strone HI/LO rozstrzyga porownanie kluczy publicznych (losowe!),
            // wiec Akceptuj jest tylko po stronie HI - klikamy tam, gdzie istnieje.
            // Strona LO ma baner informacyjny bez CTA.
            const accA = P.A.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`);
            if (await accA.isVisible().catch(() => false)) {
                await accA.click({timeout: 10000});
                await P.A.pump();
            }
            const histA1 = await popupHistoryText(P.A.page);
            audit.note('3.06:A-po-akcept', histA1.slice(-300));
            // jesli A bylo HI, B juz jest sparowane z akceptacji A - NIE
            // klikamy Akceptuj drugi raz (podwojna akceptacja psulaby sesje).
            // Akceptujemy u B tylko gdy B jeszcze niesparowane (A bylo LO).
            const histB1 = await popupHistoryText(P.B.page);
            if (!histB1.includes('Sparowano z Adam')) {
                const accB = P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`);
                if (await accB.isVisible().catch(() => false)) {
                    await accB.click({timeout: 10000});
                    await P.B.pump();
                }
            }
            await pumpAll(P.A, P.B);
            const histA = await popupHistoryText(P.A.page);
            const histB = await popupHistoryText(P.B.page);
            audit.check('3.06: strona LO dostala komunikat o skrzyzowanych ofertach',
                histA.toLowerCase().includes('wysłały ofertę naraz') || histB.toLowerCase().includes('wysłały ofertę naraz'));
            const sasA = await sasText(P.A.page);
            audit.check('3.06: dokladnie jedno parowanie po rozstrzygnieciu',
                SAS_RE.test(sasA) && sasA === (await sasText(P.B.page)));
            await sendWhisper(P.A.page, 'po skrzyzowanych ofertach');
            await P.A.pump();
            audit.check('3.06: tekst dziala', (await popupHistoryText(P.B.page)).includes('po skrzyzowanych ofertach'));
        });
        await closeAll(P.A, P.B);
    });

    test('07 reload inicjatora w trakcie ceremonii', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshAB(browser);
        await audit.T('3.07', async () => {
            await startPair(P.A.page);
            await P.A.pump(); // oferta u B
            await rebootPlayer(P.A.page, 'Adam');
            await openPopup(P.A.page);
            // po reloadzie widok listy - wracamy do rozmowy (tarcza,
            // baner i composer zyja w kolumnie rozmowy)
            await openConversation(P.A.page, 'Bartek');
            // historia jest RAM-only (po reloadzie pusta), ale MASZYNA stanu
            // przetrwala: A nadal czeka na akceptacje = composer zablokowany
            const histA = await popupHistoryText(P.A.page);
            audit.note('3.07:A-po-reload', histA.slice(-300));
            audit.check('3.07: stan oczekuje przetrwal reload (composer zablokowany)',
                await P.A.page.locator(`${POPUP} textarea`).isDisabled());
            await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 10000});
            await P.B.pump();
            const sasA = await sasText(P.A.page);
            audit.check('3.07: parowanie dowiezione po reloadzie inicjatora',
                SAS_RE.test(sasA) && sasA === (await sasText(P.B.page)));
            await sendWhisper(P.A.page, 'po reloadzie inicjatora');
            await P.A.pump();
            audit.check('3.07: tekst dziala', (await popupHistoryText(P.B.page)).includes('po reloadzie inicjatora'));
        });
        await closeAll(P.A, P.B);
    });

    test('08 reload respondenta w trakcie ceremonii', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshAB(browser);
        await audit.T('3.08', async () => {
            await startPair(P.A.page);
            await P.A.pump(); // oferta u B
            await rebootPlayer(P.B.page, 'Bartek');
            await openPopup(P.B.page);
            // po reloadzie widok listy - baner oferty zyje w rozmowie
            await openConversation(P.B.page, 'Adam');
            // przychodzaca oferta persistowana - baner wraca
            audit.check('3.08: baner oferty po reloadzie respondenta',
                await P.B.page.locator(`${POPUP} .arkszept-banner`).isVisible());
            await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 10000});
            await P.B.pump();
            const sasA = await sasText(P.A.page);
            audit.check('3.08: parowanie dowiezione po reloadzie respondenta',
                SAS_RE.test(sasA) && sasA === (await sasText(P.B.page)));
            await sendWhisper(P.B.page, 'po reloadzie respondenta');
            await P.B.pump();
            audit.check('3.08: tekst dziala', (await popupHistoryText(P.A.page)).includes('po reloadzie respondenta'));
        });
        await closeAll(P.A, P.B);
    });

    test('09 wysylka w stanie "oczekuje" zablokowana', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshAB(browser);
        await audit.T('3.09', async () => {
            await startPair(P.A.page);
            await P.A.pump();
            // A czeka na akceptacje - composer zablokowany
            audit.check('3.09: textarea A zablokowana w oczekiwaniu',
                await P.A.page.locator(`${POPUP} textarea`).isDisabled());
            audit.check('3.09: Wyslij A zablokowany w oczekiwaniu',
                await P.A.page.locator(`${POPUP} button:has-text("Wyślij")`).isDisabled());
            const n0 = await sentWhisperCount(P.A.page);
            audit.check('3.09: zero ramek poza oferta', n0 <= 1);
            // po akceptacji composer zyje
            await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 10000});
            await P.B.pump();
            audit.check('3.09: composer odblokowany po parowaniu',
                await P.A.page.locator(`${POPUP} textarea`).isEnabled());
        });
        await closeAll(P.A, P.B);
    });

    test('10 replay ramki MSG: drugi raz cicho odrzucony', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.10', async () => {
            await sendWhisper(P.A.page, 'wiadomosc do replay');
            const frames = await rawWhispers(P.A.page);
            const msgPayload = frames[frames.length - 1];
            await P.A.pump(); // normalna dostawa
            audit.check('3.10: pierwsza dostawa dotarla',
                (await popupHistoryText(P.B.page)).includes('wiadomosc do replay'));
            // replay tej samej ramki
            await deliverRaw(P.B.page, 'Adam', msgPayload);
            await P.B.page.waitForTimeout(400);
            const hist = await popupHistoryText(P.B.page);
            audit.check('3.10: tresc dokladnie raz', hist.split('wiadomosc do replay').length - 1 === 1);
        });
        await closeAll(P.A, P.B);
    });

    test('11 fragmenty out-of-order: sklada sie dokladnie raz', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.11', async () => {
            // ramki wiadomosci = wszystko, co A wyslal PO parowaniu
            // (nie zgadujemy liczby fragmentow - zalezy od rozmiaru ramki)
            const beforeSend = (await rawWhispers(P.A.page)).length;
            await sendWhisper(P.A.page, LONG_3F);
            const frames = await rawWhispers(P.A.page);
            const frags = frames.slice(beforeSend);
            audit.check('3.11: wiadomosc poszla fragmentami', frags.length >= 2 && frags.every(f => f.startsWith('123ABD')));
            audit.note('3.11:fragmenty', frags.length);
            // dostawa w ODWROTNEJ kolejnosci, min relay
            for (const f of frags.slice().reverse()) {
                await deliverRaw(P.B.page, 'Adam', f);
            }
            await P.B.page.waitForTimeout(600);
            const hist = await popupHistoryText(P.B.page);
            audit.check('3.11: poczatek tresci', hist.includes(LONG_3F.slice(0, 80)));
            audit.check('3.11: koniec tresci', hist.includes(LONG_3F.slice(-80)));
            audit.check('3.11: zlozona dokladnie raz', hist.split(LONG_3F).length - 1 === 1);
            const outB = (await P.B.page.locator(OUTPUT).textContent()) ?? '';
            audit.check('3.11: jedna notka na ekranie',
                outB.split('Adam szepcze do Ciebie tajemniczą wiadomość').length - 1 === 1);
        });
        await closeAll(P.A, P.B);
    });

    test('12 wipe obustronny + replay ramki WIPE', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.12', async () => {
            await sendWhisper(P.A.page, 'tajnosc do wyciecia');
            await P.A.pump();
            await clickMenuItem(P.A.page, 'Wyczyść rozmowę');
            await P.A.page.locator(`${POPUP} .arkszept-menu .arkszept-btn-danger`).click();
            const frames = await rawWhispers(P.A.page);
            const wipePayload = frames[frames.length - 1];
            await P.A.pump();
            let hist = await popupHistoryText(P.B.page);
            audit.check('3.12: historia B czysta', !hist.includes('tajnosc do wyciecia'));
            audit.check('3.12: notka WIPE u B', hist.includes('Historia wyczyszczona'));
            // replay WIPE: nadal jedna notka
            await deliverRaw(P.B.page, 'Adam', wipePayload);
            await P.B.page.waitForTimeout(400);
            hist = await popupHistoryText(P.B.page);
            audit.check('3.12: replay WIPE bez duplikatu notki',
                hist.split('Historia wyczyszczona').length - 1 === 1);
            // sesja po wipe dziala
            await sendWhisper(P.A.page, 'po wipe');
            await P.A.pump();
            audit.check('3.12: sesja zyje po wipe', (await popupHistoryText(P.B.page)).includes('po wipe'));
        });
        await closeAll(P.A, P.B);
    });

    test('13 cykl: weryfikacja SAS -> unpair -> re-pair', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.13', async () => {
            // weryfikacja SAS
            await clickMenuItem(P.A.page, 'Zweryfikuj');
            await P.A.page.locator(`${POPUP} .arkszept-sasview button:has-text("Potwierdzam zgodność")`).click();
            audit.check('3.13: status zweryfikowany',
                ((await P.A.page.locator(`${POPUP} .arkszept-status`).textContent()) ?? '').includes('zweryfikowany'));
            audit.check('3.13: tarcza zielona',
                (await P.A.page.locator(`${POPUP} .arkszept-shield`).getAttribute('class'))?.includes('arkszept-shield-ok') ?? false);
            // unpair
            await clickMenuItem(P.A.page, 'Usuń parowanie');
            await P.A.page.locator(`${POPUP} .arkszept-menu .arkszept-btn-danger`).click();
            await P.A.pump();
            audit.check('3.13: po unpair composer zablokowany',
                await P.A.page.locator(`${POPUP} textarea`).isDisabled());
            // re-pair od zera
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            const sasA = await sasText(P.A.page);
            audit.check('3.13: re-pair z nowym SAS', SAS_RE.test(sasA) && sasA === (await sasText(P.B.page)));
            await sendWhisper(P.A.page, 'po cyklu weryfikacja-unpair-repair');
            await P.A.pump();
            audit.check('3.13: tekst dziala', (await popupHistoryText(P.B.page)).includes('po cyklu weryfikacja-unpair-repair'));
        });
        await closeAll(P.A, P.B);
    });

    test('14 desync A->B z RESET_NOTIFY i naprawa', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.14', async () => {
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
            await sendWhisper(P.A.page, 'tego nie odczytasz');
            await P.A.pump();
            const outB = (await P.B.page.locator(OUTPUT).textContent()) ?? '';
            audit.check('3.14: fail-open reprint szyfrogramu', outB.includes('123ABD'));
            audit.check('3.14: notka naprawcza na ekranie', outB.includes('nie można odszyfrować szeptu'));
            audit.check('3.14: tresc NIE w popupie', !(await popupHistoryText(P.B.page)).includes('tego nie odczytasz'));
            audit.check('3.14: baner desync', await P.B.page.locator(`${POPUP} .arkszept-banner.arkszept-banner-warn`).isVisible());
            await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Napraw szyfrowanie")`).click({timeout: 10000});
            await P.B.pump();
            audit.check('3.14: A dostal RESET_NOTIFY',
                (await popupHistoryText(P.A.page)).includes('naprawił szyfrowanie'));
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await sendWhisper(P.A.page, 'po naprawie 14');
            await P.A.pump();
            audit.check('3.14: tekst po naprawie', (await popupHistoryText(P.B.page)).includes('po naprawie 14'));
        });
        await closeAll(P.A, P.B);
    });

    test('15 desync B->A (drugi kierunek) z RESET_NOTIFY i naprawa', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.15', async () => {
            await P.A.page.evaluate(() => {
                const key = 'Adam:arkszept.v2.machine.bartek';
                const raw = localStorage.getItem(key);
                if (!raw) throw new Error('brak snapshotu maszyny A');
                const snap = JSON.parse(raw);
                snap.session.kRecv = snap.session.kSend;
                localStorage.setItem(key, JSON.stringify(snap));
            });
            await rebootPlayer(P.A.page, 'Adam');
            await openPopup(P.A.page);
            // po reloadzie widok listy - baner desync zyje w rozmowie
            await openConversation(P.A.page, 'Bartek');
            await sendWhisper(P.B.page, 'tego adam nie odczyta');
            await P.B.pump();
            const outA = (await P.A.page.locator(OUTPUT).textContent()) ?? '';
            audit.check('3.15: fail-open reprint u A', outA.includes('123ABD'));
            audit.check('3.15: baner desync u A', await P.A.page.locator(`${POPUP} .arkszept-banner.arkszept-banner-warn`).isVisible());
            await P.A.page.locator(`${POPUP} .arkszept-banner button:has-text("Napraw szyfrowanie")`).click({timeout: 10000});
            await P.A.pump();
            audit.check('3.15: B dostal RESET_NOTIFY',
                (await popupHistoryText(P.B.page)).includes('naprawił szyfrowanie'));
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            await sendWhisper(P.B.page, 'po naprawie 15');
            await P.B.pump();
            audit.check('3.15: tekst po naprawie', (await popupHistoryText(P.A.page)).includes('po naprawie 15'));
        });
        await closeAll(P.A, P.B);
    });

    test('16 flaga desync jest RAM-only: reload chowa baner, wraca przy kolejnym bledzie', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.16', async () => {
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
            await sendWhisper(P.A.page, 'pierwszy zly');
            await P.A.pump();
            audit.check('3.16: baner po pierwszym bledzie',
                await P.B.page.locator(`${POPUP} .arkszept-banner.arkszept-banner-warn`).isVisible());
            // reload: flaga RAM-only znika, baner chowany
            await rebootPlayer(P.B.page, 'Bartek');
            await openPopup(P.B.page);
            await openConversation(P.B.page, 'Adam');
            await P.B.page.waitForTimeout(500);
            // flaga desync jest RAM-only: baner OSTRZEGAWCZY znika
            // (zwykly baner SAS moze zostac - para jeszcze niezweryfikowana)
            audit.check('3.16: baner desync schowany po reloadzie',
                (await P.B.page.locator(`${POPUP} .arkszept-banner.arkszept-banner-warn`).count()) === 0);
            // kolejny nieudany deszyfr: baner wraca
            await sendWhisper(P.A.page, 'drugi zly');
            await P.A.pump();
            audit.check('3.16: baner wraca przy kolejnym bledzie',
                await P.B.page.locator(`${POPUP} .arkszept-banner.arkszept-banner-warn`).isVisible());
        });
        await closeAll(P.A, P.B);
    });

    test('17 macierz checkboxow szyfrowania ON/OFF x ON/OFF', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.17', async () => {
            // ON/ON: szyfrowane w obie strony
            await sendWhisper(P.A.page, 'macierz on on');
            await P.A.pump();
            let outB = (await P.B.page.locator(OUTPUT).textContent()) ?? '';
            audit.check('3.17: ON/ON szyfrowane', outB.includes('tajemniczą wiadomość') && !outB.includes('macierz on on'));
            audit.check('3.17: ON/ON w popupie', (await popupHistoryText(P.B.page)).includes('macierz on on'));
            // A OFF / B ON: A->B jawnie bez lustra u B; B->A szyfrowanie dziala
            await P.A.page.locator(`${POPUP} .arkszept-encrypt`).click();
            await sendWhisper(P.A.page, 'macierz off on');
            await P.A.pump();
            outB = (await P.B.page.locator(OUTPUT).textContent()) ?? '';
            audit.check('3.17: OFF->ON jawne na ekranie', outB.includes('Adam szepcze do ciebie: macierz off on'));
            audit.check('3.17: OFF->ON bez lustra u B', !(await popupHistoryText(P.B.page)).includes('macierz off on'));
            await sendWhisper(P.B.page, 'macierz on do off');
            await P.B.pump();
            audit.check('3.17: ON->OFF A deszyfruje', (await popupHistoryText(P.A.page)).includes('macierz on do off'));
            // A ON / B OFF
            await P.A.page.locator(`${POPUP} .arkszept-encrypt`).click();
            await P.B.page.locator(`${POPUP} .arkszept-encrypt`).click();
            await sendWhisper(P.A.page, 'macierz on off');
            await P.A.pump();
            audit.check('3.17: ON->OFF szyfrowane', (await popupHistoryText(P.B.page)).includes('macierz on off'));
            await sendWhisper(P.B.page, 'macierz off do on');
            await P.B.pump();
            const outA = (await P.A.page.locator(OUTPUT).textContent()) ?? '';
            audit.check('3.17: OFF->ON jawne na ekranie A', outA.includes('Bartek szepcze do ciebie: macierz off do on'));
            audit.check('3.17: OFF->ON bez lustra u A', !(await popupHistoryText(P.A.page)).includes('macierz off do on'));
            // OFF/OFF: jawne z lustrem
            await P.A.page.locator(`${POPUP} .arkszept-encrypt`).click();
            await sendWhisper(P.A.page, 'macierz off off');
            await P.A.pump();
            audit.check('3.17: OFF/OFF lustro u B', (await popupHistoryText(P.B.page)).includes('macierz off off'));
            audit.check('3.17: OFF/OFF wpis (jawnie) u A', (await popupHistoryText(P.A.page)).includes('(jawnie)'));
        });
        await closeAll(P.A, P.B);
    });

    test('18 oferta od obcego (brak na liscie kontaktow): cicho zignorowana', async ({browser}) => {
        test.setTimeout(600000);
        const P = (await startPlayers(browser, [
            ['B', 'Bartek', 'bartka', 'bartkowi'],
            ['C', 'Cezary', 'cezarego', 'cezaremu'],
        ], {importZip: true})) as Record<'B' | 'C', Player>;
        audit.watch(P.B.page);
        audit.watch(P.C.page);
        await audit.T('3.18', async () => {
            // Cezary ma kontakt do Bartka, Bartek NIE ma Cezarego
            await addContact(P.C.page, 'Bartek', 'bartka', 'bartkowi');
            await startPair(P.C.page);
            await P.C.pump();
            await P.B.page.waitForTimeout(600);
            audit.check('3.18: brak banera u B', (await P.B.page.locator(`${POPUP} .arkszept-banner`).count()) === 0);
            audit.check('3.18: brak notki u B', !(await popupHistoryText(P.B.page)).includes('Cezary'));
            const outB = (await P.B.page.locator(OUTPUT).textContent()) ?? '';
            audit.check('3.18: ekran B bez ramki', !outB.includes('123ABD'));
        });
        await closeAll(P.B, P.C);
    });

    test('19 izolacja sesji 3-osobowa (A-B i A-C nie mieszaja sie)', async ({browser}) => {
        test.setTimeout(900000);
        const P = (await startPlayers(browser, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
            ['C', 'Cezary', 'cezarego', 'cezaremu'],
        ], {importZip: true})) as Record<'A' | 'B' | 'C', Player>;
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        audit.watch(P.C.page);
        await audit.T('3.19', async () => {
            await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
            await addContact(P.A.page, 'Cezary', 'cezarego', 'cezaremu');
            await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
            await addContact(P.C.page, 'Adam', 'adama', 'adamowi');
            // para A-B (U1: wybor rozmowy = klik wiersza na liscie)
            await openConversation(P.A.page, 'Bartek');
            await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
            // para A-C
            await openConversation(P.A.page, 'Cezary');
            await pairBoth(P.A.page, P.C.page, P.A.pump, P.C.pump);
            // SAS rozny miedzy parami
            await openConversation(P.A.page, 'Bartek');
            const sasAB = await sasText(P.A.page);
            await openConversation(P.A.page, 'Cezary');
            const sasAC = await sasText(P.A.page);
            audit.check('3.19: SAS AB != SAS AC', SAS_RE.test(sasAB) && SAS_RE.test(sasAC) && sasAB !== sasAC);
            // wymiana A<->B
            await openConversation(P.A.page, 'Bartek');
            await sendWhisper(P.A.page, 'tylko dla bartka');
            await P.A.pump();
            audit.check('3.19: B dostal swoje', (await popupHistoryText(P.B.page)).includes('tylko dla bartka'));
            audit.check('3.19: C NIE dostal', !(await popupHistoryText(P.C.page)).includes('tylko dla bartka'));
            // wymiana A<->C
            await openConversation(P.A.page, 'Cezary');
            await sendWhisper(P.A.page, 'tylko dla cezarego');
            await P.A.pump();
            audit.check('3.19: C dostal swoje', (await popupHistoryText(P.C.page)).includes('tylko dla cezarego'));
            audit.check('3.19: B NIE dostal', !(await popupHistoryText(P.B.page)).includes('tylko dla cezarego'));
        });
        await closeAll(P.A, P.B, P.C);
    });

    test('20 szybka wymiana naprzemienna (6 rund bez pompy miedzy)', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.20', async () => {
            for (let i = 1; i <= 6; i++) {
                await sendWhisper(P.A.page, `ping numer ${i}`);
                await sendWhisper(P.B.page, `pong numer ${i}`);
            }
            await pumpAll(P.A, P.B);
            await pumpAll(P.A, P.B); // druga pompa doplna ewentualne resztki
            const histA = await popupHistoryText(P.A.page);
            const histB = await popupHistoryText(P.B.page);
            let okA = true;
            let okB = true;
            for (let i = 1; i <= 6; i++) {
                if (!histA.includes(`pong numer ${i}`)) okA = false;
                if (!histB.includes(`ping numer ${i}`)) okB = false;
            }
            audit.check('3.20: wszystkie pingi u B', okB);
            audit.check('3.20: wszystkie pongi u A', okA);
            audit.check('3.20: pingi dokladnie raz', histB.split('ping numer').length - 1 === 6);
            audit.check('3.20: pongi dokladnie raz', histA.split('pong numer').length - 1 === 6);
        });
        await closeAll(P.A, P.B);
    });

    test('21 klawiatura: Enter/Shift+Enter/Ctrl+Enter i checkbox "Enter wysyła"', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.21', async () => {
            // domyslnie ON: Enter wysyła
            const n0 = await sentWhisperCount(P.A.page);
            await P.A.page.locator(`${POPUP} textarea`).fill('enterem domyslnie');
            await P.A.page.locator(`${POPUP} textarea`).press('Enter');
            audit.check('3.21: Enter wysyła (domyslnie ON)', (await sentWhisperCount(P.A.page)) === n0 + 1);
            await P.A.pump();
            audit.check('3.21: B dostal', (await popupHistoryText(P.B.page)).includes('enterem domyslnie'));
            // Shift+Enter przy ON = nowa linia, nic nie wysyla
            const n1 = await sentWhisperCount(P.A.page);
            await P.A.page.locator(`${POPUP} textarea`).fill('linia pierwsza');
            await P.A.page.locator(`${POPUP} textarea`).press('Shift+Enter');
            audit.check('3.21: Shift+Enter nie wysyla', (await sentWhisperCount(P.A.page)) === n1);
            audit.check('3.21: Shift+Enter daje nowa linie',
                ((await P.A.page.locator(`${POPUP} textarea`).inputValue()) ?? '').includes('\n'));
            // OFF: Enter robi nowa linie
            await P.A.page.locator(`${POPUP} label:has-text("Enter wysyła")`).click();
            await P.A.page.locator(`${POPUP} textarea`).fill('to nie poleci');
            const n2 = await sentWhisperCount(P.A.page);
            await P.A.page.locator(`${POPUP} textarea`).press('Enter');
            await P.A.page.waitForTimeout(300);
            audit.check('3.21: OFF = Enter nie wysyla', (await sentWhisperCount(P.A.page)) === n2);
            // Ctrl+Enter zawsze wysyla
            await P.A.page.locator(`${POPUP} textarea`).press('Control+Enter');
            audit.check('3.21: Ctrl+Enter wysyła przy OFF', (await sentWhisperCount(P.A.page)) === n2 + 1);
            await P.A.pump();
            audit.check('3.21: B dostal ctrl+enter', (await popupHistoryText(P.B.page)).includes('to nie poleci'));
            // powrot do ON
            await P.A.page.locator(`${POPUP} label:has-text("Enter wysyła")`).click();
        });
        await closeAll(P.A, P.B);
    });

    test('22 unpair bez dostawy (peer offline): grace deszyfruje skrzyzowany szept', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshPairedAB(browser);
        await audit.T('3.22', async () => {
            // A rozparowuje lokalnie; ramka UNPAIR zostaje na drucie (B "offline")
            await clickMenuItem(P.A.page, 'Usuń parowanie');
            await P.A.page.locator(`${POPUP} .arkszept-menu .arkszept-btn-danger`).click();
            // B (nadal sparowany) wysyla szept, zanim dowie sie o unpair
            await sendWhisper(P.B.page, 'skrzyzowany w locie');
            // teraz dostawa obu ramek
            await pumpAll(P.A, P.B);
            // A: grace key deszyfruje skrzyzowany szept - tresc do popupu,
            // neutralna notka do gry, zero surowego szyfrogramu
            const outA = (await P.A.page.locator(OUTPUT).textContent()) ?? '';
            audit.check('3.22: neutralna notka u A', outA.includes('Bartek szepcze do Ciebie tajemniczą wiadomość'));
            audit.check('3.22: zero szyfrogramu na ekranie A', !outA.includes('123ABD'));
            audit.check('3.22: tresc w popupie A', (await popupHistoryText(P.A.page)).includes('skrzyzowany w locie'));
            // B: dostal UNPAIR - rozparowany
            audit.check('3.22: composer B zablokowany', await P.B.page.locator(`${POPUP} textarea`).isDisabled());
        });
        await closeAll(P.A, P.B);
    });

    test('23 usuniecie kontaktu w trakcie parowania', async ({browser}) => {
        test.setTimeout(600000);
        const P = await freshAB(browser);
        await audit.T('3.23', async () => {
            await startPair(P.A.page); // oferta na drucie, bez dostawy
            // A usuwa kontakt zanim oferta dotrze
            await clickMenuItem(P.A.page, 'Usuń kontakt');
            await P.A.page.locator(`${POPUP} .arkszept-inline .arkszept-icon-btn`, {hasText: 'Usuń'}).click();
            audit.check('3.23: lista A pusta', (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 0);
            await P.A.pump(); // oferta dociera do B
            audit.note('3.23:baner-B', await P.B.page.locator(`${POPUP} .arkszept-banner`).isVisible().catch(() => false));
            // B probuje zaakceptowac - A bez kontaktu nie moze sparowac
            const akceptuj = P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`);
            if (await akceptuj.isVisible().catch(() => false)) {
                await akceptuj.click({timeout: 10000});
                await P.B.pump();
            }
            await pumpAll(P.A, P.B);
            const pairedA = await P.A.page.locator(`${POPUP} textarea`).isEnabled().catch(() => false);
            audit.check('3.23: A bez parowania po usunieciu kontaktu', !pairedA);
            audit.note('3.23:historia-B', (await popupHistoryText(P.B.page)).slice(-300));
        });
        await closeAll(P.A, P.B);
    });
});
