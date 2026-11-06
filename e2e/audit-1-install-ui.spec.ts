/**
 * Audyt 1/3 - instalacja i UI (12 scenariuszy, asercje miekkie).
 *
 * Import paczki przez edytor (A i B), aktywacja /arkszept, pusta lista,
 * formularz dodawania (w tym pusty submit), menu niesparowane/sparowane,
 * baner oferty, widok SAS, dymki, potwierdzenie "Na pewno?", pomoc,
 * bardzo dlugie imie, bardzo dlugie wiadomosci, widok mobilny 480x760,
 * baner desync. Przy kazdym widoku audyt layoutu + inwentaryzacja
 * kontrolek. Wynik: raport-audit-1.json w ARKSZEPT_AUDIT_DIR.
 *
 * Gracz A: Adam (kontakt: Bartek/bartkowi)
 * Gracz B: Bartek (kontakt: Adam/adamowi)
 */
import {Browser, expect, test} from '@playwright/test';
import {
    Audit,
    addContact,
    clickMenuItem,
    closeMenu,
    controlReport,
    gotoList,
    importPluginZip,
    layoutAudit,
    menuItemTexts,
    openConversation,
    openPopup,
    pairBoth,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rebootPlayer,
    sasText,
    sendCmd,
    sendWhisper,
    shot,
    startPlayers,
} from './audit-helpers';

test.describe.configure({mode: 'serial'});

const LONG_2F = 'Dluga tajna wiadomosc testowa. '.repeat(50).trim(); // ~1500 znakow
const LONG_3F = 'Dluga wiadomosc segmentowa numer jeden. '.repeat(90).trim(); // ~3600 znakow
// 37 liter; plugin normalizuje imiona (normalizeName: pierwsza wielka,
// reszta mala), wiec testowe imie jest juz w formie znormalizowanej.
const NAME_37 = 'Abcdefghijklmnopqrstuvwxyzabcdefghijk'; // 37 liter

test.describe('audyt 1: instalacja i UI', () => {
    const audit = new Audit('audit-1');
    let P: Record<'A' | 'B', Player>;

    async function auditView(player: Player, viewName: string): Promise<void> {
        const issues = await layoutAudit(player.page);
        audit.check(`${viewName}: layout bez usterek`, issues.length === 0);
        if (issues.length > 0) audit.note(`layout:${viewName}`, issues);
        audit.note(`kontrolki:${viewName}`, await controlReport(player.page));
        await shot(player.page, `audit1-${viewName}`);
    }

    test.beforeAll(async ({browser}: {browser: Browser}) => {
        P = (await startPlayers(browser, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ])) as Record<'A' | 'B', Player>;
        audit.watch(P.A.page);
        audit.watch(P.B.page);
    });

    test.afterAll(async () => {
        const c = audit.counts();
        console.log(`AUDIT-1 razem: ${c.checks} checkow, ${c.fails} FAIL, ${c.pageErrors} bledow JS, ${c.dialogs} dialogow`);
        await audit.write();
    });

    test('01 import ZIP-a (A): plugin wstaje, stopka z wersja', async () => {
        await audit.T('import A', async () => {
            await importPluginZip(P.A.page.context(), P.A.page, 'Adam');
            await openPopup(P.A.page);
            await expect(P.A.page.locator(`${POPUP} .arkszept-footer`)).toContainText(/^v\d+\.\d+\.\d+/);
        });
        await auditView(P.A, '01-import-a-popup');
        // stopka zyje w kolumnie rozmowy - w trybie 1-panelowym bez
        // kontaktow (widok listy) jest schowana, wiec sprawdzamy DOM+tekst
        const footTxt = (await P.A.page.locator(`${POPUP} .arkszept-footer`).textContent()) ?? '';
        audit.check('01: stopka pokazuje wersje', /^v\d+\.\d+\.\d+/.test(footTxt));
    });

    test('02 import ZIP-a (B): plugin wstaje', async () => {
        await audit.T('import B', async () => {
            await importPluginZip(P.B.page.context(), P.B.page, 'Bartek');
            await openPopup(P.B.page);
            await expect(P.B.page.locator(`${POPUP} .arkszept-footer`)).toContainText(/^v\d+\.\d+\.\d+/);
        });
        await auditView(P.B, '02-import-b-popup');
    });

    test('03 aktywacja /arkszept: toggle zamyka i otwiera popup', async () => {
        await sendCmd(P.A.page, '/arkszept');
        await P.A.page.locator(POPUP).waitFor({state: 'hidden'}).catch(async () => {
            await sendCmd(P.A.page, '/arkszept');
        });
        audit.check('03: /arkszept zamyka popup', (await P.A.page.locator(POPUP).count()) === 0 ||
            !(await P.A.page.locator(POPUP).isVisible().catch(() => false)));
        await sendCmd(P.A.page, '/arkszept');
        await P.A.page.locator(POPUP).waitFor({state: 'visible'});
        audit.check('03: /arkszept otwiera popup ponownie', await P.A.page.locator(POPUP).isVisible());
        await auditView(P.A, '03-toggle');
    });

    test('04 pusta lista kontaktow i formularz: Anuluj, pusty submit', async () => {
        audit.check('04: lista kontaktow pusta na starcie',
            (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 0);
        // sciezka Anuluj (U1: formularz otwiera staly przycisk w stopce
        // listy, nie pozycja menu)
        await P.A.page.locator(`${POPUP} .arkszept-add-btn`).click();
        await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Imię"]`).fill('Zly');
        await auditView(P.A, '04-formularz-dodawania');
        await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Anuluj")`).click();
        audit.check('04: Anuluj zamyka formularz bez kontaktu',
            (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 0 &&
            (await P.A.page.locator(`${POPUP} .arkszept-add`).count()) === 0);
        // pusty submit = komunikat zbiorczy, formularz zostaje (v2.4.0:
        // wszystkie trzy formy imienia wymagane); Anuluj nie nawiguje,
        // wiec najpierw powrot na liste (tryb 1-panelowy)
        await gotoList(P.A.page);
        await P.A.page.locator(`${POPUP} .arkszept-add-btn`).click();
        await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Dodaj")`).click();
        const errTxt04 = (await P.A.page.locator(`${POPUP} .arkszept-c-error`).textContent().catch(() => '')) ?? '';
        audit.check('04: pusty submit bez kontaktu, formularz zostaje z komunikatem',
            (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 0 &&
            (await P.A.page.locator(`${POPUP} .arkszept-add`).count()) === 1 &&
            errTxt04.includes('Uzupełnij: Imię, Dopełniacz, Celownik'));
        await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Anuluj")`).click();
        audit.check('04: Anuluj po bledzie zamyka formularz',
            (await P.A.page.locator(`${POPUP} .arkszept-add`).count()) === 0);
    });

    test('05 kontakty dodane; menu niesparowanego; composer zablokowany', async () => {
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        audit.check('05: wiersz kontaktu u A', (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 1);
        audit.check('05: wiersz kontaktu u B', (await P.B.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 1);
        audit.check('05: brak pola hasla (v2)', (await P.A.page.locator(`${POPUP} input[placeholder="Klucz sesyjny"]`).count()) === 0);
        // tarcza stanu: niesparowany (widok rozmowy - addContact zostawia
        // nas na nowym kontakcie)
        audit.check('05: tarcza niesparowanego (dim)',
            (await P.A.page.locator(`${POPUP} .arkszept-shield`).getAttribute('class'))?.includes('arkszept-shield-dim') ?? false);
        // empty state z CTA Sparuj
        audit.check('05: empty state widoczny', await P.A.page.locator(`${POPUP} .arkszept-empty`).isVisible());
        // menu niesparowanego (U2: tylko akcje rozmowy - Dodaj/Sparuj/
        // Nosnik wyprowadzone z menu do listy, empty state i chipa)
        const items = await menuItemTexts(P.A.page);
        audit.check('05: menu niesparowanego = Ustawienia/Edytuj/Usun/Pomoc',
            JSON.stringify(items) === JSON.stringify(['Ustawienia', 'Edytuj kontakt', 'Usuń kontakt', 'Pomoc']));
        await closeMenu(P.A.page);
        // composer zablokowany (szyfrowanie ON, brak parowania)
        audit.check('05: textarea zablokowana', await P.A.page.locator(`${POPUP} textarea`).isDisabled());
        audit.check('05: Wyslij zablokowany', await P.A.page.locator(`${POPUP} button:has-text("Wyślij")`).isDisabled());
        await auditView(P.A, '05-menu-niesparowany');
    });

    test('06 baner oferty, parowanie, widok SAS', async () => {
        // U2: Sparuj = duzy CTA onboardingowy w empty state (nie menu)
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta`).click();
        await P.A.pump();
        // B: baner oferty (pewniak: widok rozmowy z Adamem)
        await openConversation(P.B.page, 'Adam');
        // B: baner oferty
        audit.check('06: baner oferty u B',
            await P.B.page.locator(`${POPUP} .arkszept-banner`).isVisible());
        const bannerTxt = (await P.B.page.locator(`${POPUP} .arkszept-banner`).textContent()) ?? '';
        audit.check('06: baner wskazuje nadawce', bannerTxt.includes('Oferta parowania od Adam'));
        await auditView(P.B, '06-baner-oferty');
        await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 10000});
        await P.B.pump();
        // obie strony sparowane, SAS identyczny
        const sasA = await sasText(P.A.page);
        const sasB = await sasText(P.B.page);
        audit.check('06: SAS format 4x4 cyfry', /^\d{4} \d{4} \d{4} \d{4}$/.test(sasA));
        audit.check('06: SAS identyczny u obu', sasA === sasB);
        audit.check('06: historia A potwierdza parowanie',
            (await popupHistoryText(P.A.page)).includes('Sparowano z Bartek'));
        await auditView(P.A, '06-po-parowaniu');
        // composer odblokowany
        audit.check('06: textarea odblokowana', await P.A.page.locator(`${POPUP} textarea`).isEnabled());
    });

    test('07 dymki rozmowy + potwierdzenie "Na pewno?" (WIPE Nie/Tak)', async () => {
        await sendWhisper(P.A.page, 'wiadomosc do dymkow');
        await P.A.pump();
        audit.check('07: tresc u B', (await popupHistoryText(P.B.page)).includes('wiadomosc do dymkow'));
        audit.check('07: tresc u A (echo)', (await popupHistoryText(P.A.page)).includes('wiadomosc do dymkow'));
        await auditView(P.B, '07-dymki-rozmowy');
        // potwierdzenie destrukcyjne: Nie wycofuje
        await clickMenuItem(P.A.page, 'Wyczyść rozmowę');
        const menuTxt = (await P.A.page.locator(`${POPUP} .arkszept-menu`).textContent()) ?? '';
        audit.check('07: potwierdzenie Na pewno?', menuTxt.includes('Na pewno?'));
        await auditView(P.A, '07-potwierdzenie');
        await P.A.page.locator(`${POPUP} .arkszept-menu button:has-text("Nie")`).click();
        audit.check('07: Nie zostawia historie', (await popupHistoryText(P.A.page)).includes('wiadomosc do dymkow'));
        // Tak czysci
        await clickMenuItem(P.A.page, 'Wyczyść rozmowę');
        await P.A.page.locator(`${POPUP} .arkszept-menu .arkszept-wipe-yes`).click();
        await P.A.pump();
        audit.check('07: WIPE czysci historie B', !(await popupHistoryText(P.B.page)).includes('wiadomosc do dymkow'));
        audit.check('07: notka WIPE u B', (await popupHistoryText(P.B.page)).includes('Historia wyczyszczona'));
    });

    test('08 pomoc: overlay ze strzalka powrotu', async () => {
        await clickMenuItem(P.A.page, 'Pomoc');
        audit.check('08: overlay pomocy widoczny', await P.A.page.locator(`${POPUP} .arkszept-help`).isVisible());
        await auditView(P.A, '08-pomoc');
        await P.A.page.locator(`${POPUP} .arkszept-help-back`).click();
        audit.check('08: strzalka zamyka pomoc', (await P.A.page.locator(`${POPUP} .arkszept-help`).count()) === 0);
    });

    test('09 bardzo dlugie imie (37 znakow): lista i naglowek rozmowy', async () => {
        await audit.T('3.09 scenariusz', async () => {
            await addContact(P.B.page, NAME_37, NAME_37.toLowerCase(), 'dlugiemu');
            const names = await P.B.page.locator(`${POPUP} .arkszept-contact-row .arkszept-contact-name`).allTextContents();
            audit.check('09: dlugie imie na liscie', names.some(n => n.includes(NAME_37)));
            await openConversation(P.B.page, NAME_37);
            audit.check('09: naglowek rozmowy z dlugim imieniem',
                await P.B.page.locator(`${POPUP} .arkszept-conv-name`, {hasText: NAME_37}).isVisible());
            await auditView(P.B, '09-dlugie-imie');
            // sprzatanie: usun dodany kontakt (menu -> potwierdzenie
            // inline), plugin przelacza na pozostaly kontakt (Adam)
            await clickMenuItem(P.B.page, 'Usuń kontakt');
            await P.B.page.locator(`${POPUP} .arkszept-inline .arkszept-del-contact`, {hasText: 'Usuń'}).click();
            audit.check('09: po sprzataniu 1 kontakt', (await P.B.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 1);
            await openConversation(P.B.page, 'Adam');
        });
    });

    test('10 bardzo dlugie wiadomosci: fragmenty skladaja sie, scroll na dole', async () => {
        await sendWhisper(P.A.page, LONG_2F);
        await P.A.pump();
        const hist1 = await popupHistoryText(P.B.page);
        audit.check('10: 1500 znakow - poczatek', hist1.includes(LONG_2F.slice(0, 100)));
        audit.check('10: 1500 znakow - koniec', hist1.includes(LONG_2F.slice(-100)));
        await sendWhisper(P.A.page, LONG_3F);
        await P.A.pump();
        const hist2 = await popupHistoryText(P.B.page);
        audit.check('10: 3600 znakow - poczatek', hist2.includes(LONG_3F.slice(0, 100)));
        audit.check('10: 3600 znakow - koniec', hist2.includes(LONG_3F.slice(-100)));
        audit.check('10: 3600 znakow dokladnie raz', hist2.split(LONG_3F).length - 1 === 1);
        await auditView(P.B, '10-dlugie-wiadomosci');
        // scroll na samym dole po dlugiej wiadomosci
        const atBottom = await P.B.page.evaluate(() => {
            const h = document.querySelector('.arkszept-history');
            return !!h && h.scrollHeight - h.scrollTop - h.clientHeight <= 48;
        });
        audit.check('10: scroll przy dnie', atBottom);
    });

    test('11 widok mobilny 480x760: menu, SAS, parowanie', async () => {
        test.setTimeout(600000); // dwa importy (esbuild) w jednym tescie
        const M = (await startPlayers(P.A.page.context().browser()!, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ], {viewport: {width: 480, height: 760}})) as Record<'A' | 'B', Player>;
        audit.watch(M.A.page);
        audit.watch(M.B.page);
        await importPluginZip(M.A.page.context(), M.A.page, 'Adam');
        await openPopup(M.A.page);
        await importPluginZip(M.B.page.context(), M.B.page, 'Bartek');
        await openPopup(M.B.page);
        await addContact(M.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(M.B.page, 'Adam', 'adama', 'adamowi');
        // menu na mobilnym (U2: menu = akcje rozmowy; Sparuj zyje w
        // empty state / banerze, nie w menu)
        const items = await menuItemTexts(M.A.page);
        audit.check('11: menu na mobilnym',
            items.includes('Edytuj kontakt') && items.includes('Usuń kontakt') && items.includes('Pomoc'));
        await closeMenu(M.A.page);
        await auditView(M.A, '11-mobile-menu');
        // parowanie na mobilnym
        await pairBoth(M.A.page, M.B.page, M.A.pump, M.B.pump);
        const sasA = await sasText(M.A.page);
        await auditView(M.A, '11-mobile-sas');
        const sasB = await sasText(M.B.page);
        audit.check('11: SAS zgodny na mobilnym', sasA === sasB && /^\d{4}/.test(sasA));
        await sendWhisper(M.A.page, 'mobilny szept');
        await M.A.pump();
        audit.check('11: tekst dziala na mobilnym', (await popupHistoryText(M.B.page)).includes('mobilny szept'));
        await auditView(M.B, '11-mobile-popup');
        await M.A.page.context().close();
        await M.B.page.context().close();
    });

    test('12 baner desync: komunikat, CTA, naprawa', async () => {
        // psujemy klucz odbiorczy w snapshocie B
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
        // po reboocie lądujemy na liscie - baner zyje w kolumnie rozmowy
        await openConversation(P.B.page, 'Adam');
        await sendWhisper(P.A.page, 'nie odczytasz tego');
        await P.A.pump();
        // baner desync
        audit.check('12: baner desync widoczny', await P.B.page.locator(`${POPUP} .arkszept-banner`).isVisible());
        const bannerTxt = (await P.B.page.locator(`${POPUP} .arkszept-banner`).textContent()) ?? '';
        audit.check('12: baner mowi o rozjsciu kluczy', bannerTxt.includes('klucze obu stron się rozminęły'));
        await auditView(P.B, '12-baner-desync');
        // naprawa CTA
        await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Napraw szyfrowanie")`).click({timeout: 10000});
        await P.B.pump();
        audit.check('12: A dostal RESET', (await popupHistoryText(P.A.page)).includes('naprawił szyfrowanie'));
        // re-pair i tekst znowu dziala
        await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
        await sendWhisper(P.A.page, 'po naprawie desync');
        await P.A.pump();
        audit.check('12: tekst po naprawie', (await popupHistoryText(P.B.page)).includes('po naprawie desync'));
        await pumpAll(P.A, P.B);
    });
});
