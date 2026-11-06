/**
 * Audyt 2/3 - zly input i przypadki brzegowe (6 scenariuszy).
 *
 * Puste i same-spacje w polach; cyfry i znaki specjalne; HTML/XSS w
 * imieniu i w tresci szyfrowanego szeptu; emoji, polskie znaki,
 * wiadomosc 5000 znakow; duplikat kontaktu; kontakt na samego siebie;
 * spoof markera 123ABD jawnym tekstem. Wynik: raport-audit-2.json.
 *
 * Gracz A: Adam (kontakt: Bartek/bartkowi)
 * Gracz B: Bartek (kontakt: Adam/adamowi)
 */
import {Browser, expect, test} from '@playwright/test';
import {
    Audit,
    addContact,
    clickMenuItem,
    deliverRaw,
    openAddForm,
    openConversation,
    openPopup,
    OUTPUT,
    pairBoth,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    sendWhisper,
    startPlayers,
} from './audit-helpers';

test.describe.configure({mode: 'serial'});

const XSS = '<img src=x onerror=window.__xss=1>';
const MSG_5000 = 'Piecdziesiat znakow tajnej wiadomosci testowej ABC. '.repeat(100).trim(); // 5000 znakow

test.describe('audyt 2: zly input i edge cases', () => {
    const audit = new Audit('audit-2');
    let P: Record<'A' | 'B', Player>;

    test.beforeAll(async ({browser}: {browser: Browser}) => {
        test.setTimeout(600000); // dwa importy (esbuild ~60-70 s kazdy)
        P = (await startPlayers(browser, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ], {importZip: true})) as Record<'A' | 'B', Player>;
        audit.watch(P.A.page);
        audit.watch(P.B.page);
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        await pairBoth(P.A.page, P.B.page, P.A.pump, P.B.pump);
    });

    test.afterAll(async () => {
        const c = audit.counts();
        console.log(`AUDIT-2 razem: ${c.checks} checkow, ${c.fails} FAIL, ${c.pageErrors} bledow JS, ${c.dialogs} dialogow`);
        await audit.write();
    });

    test('01 puste i same-spacje w polach kontaktu', async () => {
        const before = await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count();
        // pusty submit (U1: formularz z przycisku [+ Dodaj kontakt] na liscie)
        await openAddForm(P.A.page);
        await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Dodaj")`).click();
        audit.check('2.01: pusty submit bez nowego kontaktu',
            (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === before);
        // same spacje (formularz zostal otwarty po bledzie - zamykamy i otwieramy czysty)
        await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Anuluj")`).click();
        await openAddForm(P.A.page);
        await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Imię"]`).fill('   ');
        await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Dopełniacz (kogo? czego?)"]`).fill('   ');
        await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Celownik (komu? czemu?)"]`).fill('   ');
        await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Dodaj")`).click();
        audit.check('2.01: same spacje bez nowego kontaktu',
            (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === before);
        // formularz nie moze zostac otwarty w stanie bledu
        if ((await P.A.page.locator(`${POPUP} .arkszept-add`).count()) > 0) {
            await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Anuluj")`).click();
        }
    });

    test('02 cyfry, znaki specjalne i HTML w polach: walidacja odrzuca', async () => {
        const before = await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count();
        let sawAsciiMsg = false;
        for (const bad of ['Bartek123', 'Bar tek!', XSS]) {
            await openAddForm(P.A.page);
            await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Imię"]`).fill(bad);
            await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Dopełniacz (kogo? czego?)"]`).fill('komus');
            await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Celownik (komu? czemu?)"]`).fill('komus');
            await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Dodaj")`).click();
            audit.check(`2.02: odrzucone "${bad.slice(0, 20)}"`,
                (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === before);
            // komunikat walidacji (.arkszept-c-error, rodzenstwo formularza) -
            // czytamy zanim formularz zamkniemy
            const errTxt = (await P.A.page.locator(`${POPUP} .arkszept-c-error`).textContent().catch(() => '')) ?? '';
            if (errTxt.includes('tylko litery')) sawAsciiMsg = true;
            if ((await P.A.page.locator(`${POPUP} .arkszept-add`).count()) > 0) {
                await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Anuluj")`).click();
            }
        }
        audit.check('2.02: komunikat "tylko litery"', sawAsciiMsg);
        // zly dopelniacz tez odrzucany (celownik poprawny, zeby blad dotyczyl dopelniacza)
        await openAddForm(P.A.page);
        await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Imię"]`).fill('Zbyszek');
        await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Dopełniacz (kogo? czego?)"]`).fill('zby123!');
        await P.A.page.locator(`${POPUP} .arkszept-add input[placeholder="Celownik (komu? czemu?)"]`).fill('zbyszkowi');
        await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Dodaj")`).click();
        audit.check('2.02: zly dopelniacz odrzucony',
            (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === before);
        const errTxt2 = (await P.A.page.locator(`${POPUP} .arkszept-c-error`).textContent().catch(() => '')) ?? '';
        audit.check('2.02: komunikat przy dopelniaczu', errTxt2.includes('tylko litery'));
        if ((await P.A.page.locator(`${POPUP} .arkszept-add`).count()) > 0) {
            await P.A.page.locator(`${POPUP} .arkszept-add button:has-text("Anuluj")`).click();
        }
    });

    test('03 XSS w tresci szyfrowanego szeptu: literalny tekst, zero wykonania', async () => {
        await sendWhisper(P.A.page, XSS);
        await P.A.pump();
        // payload widoczny jako literalny tekst u obu stron
        audit.check('2.03: payload literalny u B', (await popupHistoryText(P.B.page)).includes(XSS));
        audit.check('2.03: payload literalny u A', (await popupHistoryText(P.A.page)).includes(XSS));
        // nie wykonal sie nigdzie
        const xssB = await P.B.page.evaluate(() => (window as any).__xss ?? 0);
        const xssA = await P.A.page.evaluate(() => (window as any).__xss ?? 0);
        audit.check('2.03: zero wykonania XSS', xssB === 0 && xssA === 0);
        // szyfrogram nie trafil na ekran gry
        const outB = (await P.B.page.locator(OUTPUT).textContent()) ?? '';
        audit.check('2.03: ekran gry bez markera', !outB.includes('123ABD'));
        audit.check('2.03: ekran gry bez payloadu', !outB.includes('onerror'));
    });

    test('04 emoji, polskie znaki, wiadomosc 5000 znakow', async () => {
        const emoji = 'Szept z emoji \u{1F510}\u{1F600} i ogonkami: zazolc gesla jazn';
        await sendWhisper(P.A.page, emoji);
        await P.A.pump();
        audit.check('2.04: emoji+ogonki u B', (await popupHistoryText(P.B.page)).includes(emoji));
        await sendWhisper(P.A.page, MSG_5000);
        await P.A.pump();
        const hist = await popupHistoryText(P.B.page);
        audit.check('2.04: 5000 znakow - poczatek', hist.includes(MSG_5000.slice(0, 100)));
        audit.check('2.04: 5000 znakow - koniec', hist.includes(MSG_5000.slice(-100)));
        const occurrences = hist.split(MSG_5000).length - 1;
        audit.note('2.04:wystapienia-5000', occurrences);
        audit.check('2.04: 5000 znakow dokladnie raz', occurrences === 1);
        const outB = (await P.B.page.locator(OUTPUT).textContent()) ?? '';
        audit.check('2.04: ekran gry czysty', !outB.includes('123ABD'));
    });

    test('05 duplikat kontaktu i kontakt na samego siebie', async () => {
        // duplikat: ponowne dodanie Bartka = przelaczenie na istniejacy
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        audit.check('2.05: duplikat nie dodaje wiersza',
            (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 1);
        const popupTxt = (await P.A.page.locator(POPUP).textContent()) ?? '';
        audit.note('2.05:notka-duplikat', popupTxt.slice(0, 400));
        // kontakt na samego siebie: dozwolony (swiadome); po dodaniu Adam
        // jest aktywny (plugin przelacza na nowy kontakt)
        await addContact(P.A.page, 'Adam', 'adama', 'adamowi');
        audit.check('2.05: self-kontakt dozwolony',
            (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 2);
        // sprzatanie: usun self-kontakt (menu -> potwierdzenie inline),
        // plugin przelacza na pozostaly kontakt (Bartek)
        await clickMenuItem(P.A.page, 'Usuń kontakt');
        await P.A.page.locator(`${POPUP} .arkszept-inline .arkszept-del-contact`, {hasText: 'Usuń'}).click();
        audit.check('2.05: po sprzataniu 1 kontakt',
            (await P.A.page.locator(`${POPUP} .arkszept-contact-row`).count()) === 1);
        await openConversation(P.A.page, 'Bartek');
    });

    test('06 spoof markera 123ABD jawnym tekstem: cicho polkniety', async () => {
        // jawny tekst zaczynajacy sie od markera NIE jest szyfrogramem -
        // odbiorca traktuje go jako uszkodzona ramke i pomija (udokumentowana
        // kolizja markera, README "Znane ograniczenia")
        const spoof = '123ABD to nie jest szyfrogram tylko zlosliwy tekst';
        await deliverRaw(P.B.page, 'Adam', spoof);
        await P.B.page.waitForTimeout(500);
        const outB = (await P.B.page.locator(OUTPUT).textContent()) ?? '';
        audit.check('2.06: spoof nie na ekranie', !outB.includes(spoof));
        audit.check('2.06: spoof nie w popupie', !(await popupHistoryText(P.B.page)).includes('zlosliwy tekst'));
        // normalna wymiana po spoofie nadal dziala (bufor nie zatrzasnial sesji)
        await sendWhisper(P.A.page, 'normalny szept po spoofie');
        await P.A.pump();
        audit.check('2.06: sesja zyje po spoofie',
            (await popupHistoryText(P.B.page)).includes('normalny szept po spoofie'));
        await pumpAll(P.A, P.B);
    });
});
