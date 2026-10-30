/**
 * arkszept E2E: lista kontaktow i layout (UI-v3 pkt 2-3, 9) na PRAWDZIWYM
 * kliencie - do fali E5 pokryte tylko w vitest (arkszept-lista-layout).
 *
 * Popup klienta: 40% viewportu, clamp 250-500 px -> dokowany popup jest
 * zawsze JEDNOPANELOWY (root < 640 px); dwupanelowosc wymaga popoutu
 * (osobne okno, szerokie). Zmierzone w audycie F7 (audit-7-fit).
 *
 * Gracz A: Adam (kontakty Bartek, Czeslaw - oba sparowane)
 * Gracz B: Bartek, Gracz C: Czeslaw (kazdy sparowany z A)
 */
import {Browser, expect, test} from '@playwright/test';
import {
    addContact,
    arkszeptEngine,
    clickMenuItem,
    gotoList,
    launchGameBrowser,
    openConversation,
    openPopup,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    resizePanel,
    startPlayers,
} from './audit-helpers';

const LIST = `${POPUP} .arkszept-contact-row`;

async function sendText(page: Player['page'], text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(`${POPUP} .arkszept-btn:has-text("Wyślij")`).click();
}

async function pairWith(P: Record<'A' | 'B' | 'C', Player>, contactAtA: string, peerTag: 'B' | 'C'): Promise<void> {
    await openConversation(P.A.page, contactAtA);
    await P.A.page.locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`).first().click({timeout: 15000});
    await pumpAll(P.A, P[peerTag]);
    await openConversation(P[peerTag].page, 'Adam');
    await P[peerTag].page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 15000});
    await expect.poll(async () => {
        await pumpAll(P.A, P[peerTag]);
        return (await popupHistoryText(P.A.page)).includes('Sparowano z ' + contactAtA);
    }, {timeout: 30000}).toBe(true);
}

// wiadomosc od X do A (X ma kontakt Adam) + dostawa; asercja przez
// PODGLAD wiersza na liscie (historia aktywnej rozmowy nie pokazuje
// wiadomosci z nieaktywnej; lista nie oznacza jako przeczytane)
async function messageFrom(P: Record<'A' | 'B' | 'C', Player>, tag: 'B' | 'C', text: string): Promise<void> {
    const name = tag === 'B' ? 'Bartek' : 'Czeslaw';
    await sendText(P[tag].page, text);
    await expect.poll(async () => {
        await pumpAll(P.A, P[tag]);
        await gotoList(P.A.page);
        const prev = await P.A.page.locator(`${LIST}:has-text("${name}") .arkszept-preview`)
            .textContent().catch(() => '');
        return (prev ?? '').includes(text);
    }, {timeout: 30000}).toBe(true);
}

test.describe.serial('arkszept e2e: lista kontaktow i layout', () => {
    test.setTimeout(2_700_000);
    let browser2: Browser;
    let P: Record<'A' | 'B' | 'C', Player>;

    test.beforeAll(async () => {
        browser2 = await launchGameBrowser({});
        P = (await startPlayers(browser2, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
            ['C', 'Czeslaw', 'czeslawa', 'czeslawowi'],
        ], {importZip: true})) as Record<'A' | 'B' | 'C', Player>;
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.A.page, 'Czeslaw', 'czeslawa', 'czeslawowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        await addContact(P.C.page, 'Adam', 'adama', 'adamowi');
        await pairWith(P, 'Bartek', 'B');
        await pairWith(P, 'Czeslaw', 'C');
    });

    test.afterAll(async () => {
        if (browser2) await browser2.close();
    });

    test('01 lista jako listbox: role, opcje, awatar z inicjalem, klik przelacza rozmowe', async () => {
        await gotoList(P.A.page);
        await expect(P.A.page.locator(`${POPUP} [role=listbox]`)).toBeVisible();
        const rowB = P.A.page.locator(LIST, {hasText: 'Bartek'});
        await expect(rowB).toHaveAttribute('role', 'option');
        await expect(rowB.locator('.arkszept-avatar')).toHaveText('B');
        // klik w sama nazwe, nie centrum wiersza (pigulka "sparuj"
        // potrafi wejsc pod centrum bbox przy dluzszym podpisie)
        await rowB.locator('.arkszept-contact-name').click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-conv-name`)).toContainText('Bartek');
        await expect(rowB).toHaveAttribute('aria-selected', 'true');
    });

    test('02 badge liczbowy narasta na nieaktywnej rozmowie i znika po wejsciu', async () => {
        await openConversation(P.A.page, 'Bartek'); // aktywna: Bartek
        await messageFrom(P, 'C', 'pierwsza od czeslawa');
        await messageFrom(P, 'C', 'druga od czeslawa');
        const rowC = P.A.page.locator(LIST, {hasText: 'Czeslaw'});
        await expect(rowC.locator('.arkszept-badge')).toHaveText('2', {timeout: 15000});
        await openConversation(P.A.page, 'Czeslaw');
        await expect(P.A.page.locator(`${LIST} .arkszept-badge`), 'badge znika po wejsciu').toHaveCount(0);
    });

    test('03 sortowanie: ostatnia aktywnosc na gorze listy', async () => {
        await openConversation(P.A.page, 'Bartek');
        await messageFrom(P, 'B', 'swieza wiadomosc bartka');
        await gotoList(P.A.page);
        const first = P.A.page.locator(LIST).first();
        await expect(first, 'Bartek (ostatnia aktywnosc) na gorze').toContainText('Bartek');
    });

    test('04 wyszukiwarka filtruje live po imieniu, bez wielkosci liter', async () => {
        await gotoList(P.A.page);
        await P.A.page.locator(`${POPUP} .arkszept-search`).fill('bar');
        await expect(P.A.page.locator(LIST)).toHaveCount(1);
        await expect(P.A.page.locator(LIST).first()).toContainText('Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-search`).fill('CZES');
        await expect(P.A.page.locator(LIST)).toHaveCount(1);
        await expect(P.A.page.locator(LIST).first()).toContainText('Czeslaw');
        await P.A.page.locator(`${POPUP} .arkszept-search`).fill('');
        await expect(P.A.page.locator(LIST)).toHaveCount(2);
    });

    test('05 mini-ikony stanu i podglad ostatniej wiadomosci w wierszu', async () => {
        // TTL na Bartek + nosnik telepatia na Czeslaw
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-tool-ttl`).click();
        await P.A.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: '2 minuty'}).click();
        await P.A.page.locator(`${POPUP} .arkszept-help-back`).click();
        // W3a: bez master toggla - nosnik telepatia na Czeslawie od razu chipem
        await openConversation(P.A.page, 'Czeslaw');
        await P.A.page.locator(`${POPUP} .arkszept-bearer-chip`).click();
        await P.A.page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("Telepatia")`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-bearer-chip`), 'nosnik Czeslaw = telepatia').toContainText('Telepatia');
        // wiersze: mini-ikony + podglad ostatniej wiadomosci
        await gotoList(P.A.page);
        console.log('MINI CZESLAW:', await P.A.page.locator(`${LIST}:has-text("Czeslaw") .arkszept-mini`).first().evaluate((el) => el.innerHTML.replace(/<svg[^>]*>.*?<\/svg>/gs, '[svg]').slice(0, 800)));
        await expect(P.A.page.locator(`${LIST}:has-text("Bartek") .arkszept-mini .arkszept-ico-ttl`)).toHaveCount(1);
        await expect(P.A.page.locator(`${LIST}:has-text("Czeslaw") .arkszept-mini .arkszept-pill-tele`)).toHaveCount(1);
        await expect(P.A.page.locator(`${LIST}:has-text("Bartek") .arkszept-preview`)).toContainText('swieza wiadomosc bartka');
        // sprzatanie: TTL off u Bartka, nosnik szept u Czeslawa
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-ttl-chip`).click();
        await P.A.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: 'Wyłączone'}).click();
        await P.A.page.locator(`${POPUP} .arkszept-help-back`).click();
        await openConversation(P.A.page, 'Czeslaw');
        await P.A.page.locator(`${POPUP} .arkszept-bearer-chip`).click();
        await P.A.page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("Szept")`).click();
    });

    test('06 klawiatura: strzalki po liscie, Enter aktywuje rozmowe', async () => {
        await gotoList(P.A.page);
        const rows = P.A.page.locator(LIST);
        await rows.first().focus();
        await P.A.page.keyboard.press('ArrowDown');
        // fokus na drugim wierszu
        const focused = await P.A.page.evaluate(() =>
            (document.activeElement?.querySelector('.arkszept-contact-name')?.textContent) ??
            (document.activeElement?.textContent ?? ''));
        expect(focused).toContain('Czeslaw'); // alfabetycznie Bartek, Czeslaw -> drugi = Czeslaw
        await P.A.page.keyboard.press('Enter');
        await expect(P.A.page.locator(`${POPUP} .arkszept-conv-name`)).toContainText('Czeslaw');
    });

    test('07 layout: dokowany popup jednopanelowy (root < 640)', async () => {
        // Nowy start 4.0.18 to 1000x650 (dwa panele), wiec stara zasada
        // "domyslny popup jest zawsze waski" juz nie obowiazuje. Jednopanelowosc
        // wymuszamy jawna zmiana szerokosci panelu ponizej 640 - to jest
        // scenariusz "dokowany", ktory test oryginalnie opisywal.
        await gotoList(P.A.page);
        await resizePanel(P.A.page, 620, 450);
        await P.A.page.waitForTimeout(400); // ResizeObserver przeprojektowuje panele
        await expect(P.A.page.locator(POPUP)).not.toHaveClass(/arkszept-two-pane/);
        // single-pane: klik w wiersz -> rozmowa (lista znika), strzalka -> lista
        await P.A.page.locator(LIST, {hasText: 'Bartek'}).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-conv-name`)).toContainText('Bartek');
        await expect(P.A.page.locator(`${POPUP} .arkszept-back`), 'strzalka wstecz w trybie jednopanelowym').toBeVisible();
        await P.A.page.locator(`${POPUP} .arkszept-back`).click();
        await expect(P.A.page.locator(`${POPUP} [role=listbox]`), 'powrot do listy').toBeVisible();
    });

    test('08 strzalka wstecz: sumaryczny badge nieprzeczytanych z innych rozmow', async () => {
        // A w rozmowie z Bartkiem (strzalka wstecz widoczna w single-pane);
        // wiadomosc od C spada w tle - badge na strzalce, bez wchodzenia
        // na liste (wejscie na liste NIE oznacza jako przeczytane)
        await openConversation(P.A.page, 'Bartek');
        await sendText(P.C.page, 'nieodebrane od czeslawa');
        await expect.poll(async () => {
            await pumpAll(P.A, P.C);
            return await P.A.page.locator(`${POPUP} .arkszept-back .arkszept-back-badge`)
                .textContent().catch(() => '');
        }, {timeout: 30000}).toBe('1');
        await openConversation(P.A.page, 'Czeslaw'); // wchodzimy - badge chowa sie (klasa hidden)
        await expect(P.A.page.locator(`${POPUP} .arkszept-back-badge`)).toHaveClass(/arkszept-hidden/);
    });

    test('09 otwarcie popupu z nieprzeczytanymi laduje w rozmowie z nimi', async () => {
        await openConversation(P.A.page, 'Bartek');
        // zamknij popup, wiadomosc od C, otworz ponownie
        await P.A.page.keyboard.press('Escape'); // bez warstw: klient zamyka popup
        await expect(P.A.page.locator(POPUP)).not.toBeVisible({timeout: 15000});
        await sendText(P.C.page, 'przyszlo jak zamkniete');
        await pumpAll(P.A, P.C); // dostawa bez otwartego popupu
        await openPopup(P.A.page);
        await expect(P.A.page.locator(`${POPUP} .arkszept-conv-name`))
            .toContainText('Czeslaw', {timeout: 15000});
    });

    test('10 dirty guard: brudna edycja + klik innego wiersza -> pytanie, Wroc/Odrzuc', async () => {
        // Nawigacja strzalka wstecz istnieje tylko w trybie jednopanelowym;
        // od v4.0.18 start to 1000x650 (dwa panele), wiec waski panel
        // wymuszamy explicite PRZED wejsciem w formularz (resize po
        // zabrudzeniu moglby zrzucic formularz przy przejsciu na liste).
        await openPopup(P.A.page);
        await resizePanel(P.A.page, 620, 450);
        await openConversation(P.A.page, 'Czeslaw');
        await clickMenuItem(P.A.page, 'Edytuj kontakt');
        // brudnimy formularz (zmiana dopelniacza)
        const gen = P.A.page.locator(`${POPUP} input[placeholder="Dopełniacz (kogo? czego?)"]`);
        await gen.fill('czeslawaX');
        // nawigacja w single-pane = strzalka wstecz (tez objeta guardem)
        await P.A.page.locator(`${POPUP} .arkszept-back`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-inline-guard`))
            .toContainText('Masz niezapisane zmiany', {timeout: 15000});
        // Wroc: zostajemy w formularzu, zmiana nietknienta
        await P.A.page.locator(`${POPUP} .arkszept-inline-guard button:has-text("Wróć")`).click();
        await expect(P.A.page.locator(`${POPUP} input[placeholder="Dopełniacz (kogo? czego?)"]`)).toHaveValue('czeslawaX');
        // znowu nawigacja + Odrzuc: przechodzi na liste, zmiana odlozona
        await P.A.page.locator(`${POPUP} .arkszept-back`).click();
        await P.A.page.locator(`${POPUP} .arkszept-inline-guard button:has-text("Odrzuć")`).click();
        await expect(P.A.page.locator(`${POPUP} [role=listbox]`), 'po Odrzuc lista').toBeVisible({timeout: 15000});
        // po Odrzuc formularz nie jest brudny: wartosc w storage bez zmian
        await openConversation(P.A.page, 'Czeslaw');
        await clickMenuItem(P.A.page, 'Edytuj kontakt');
        await expect(P.A.page.locator(`${POPUP} input[placeholder="Dopełniacz (kogo? czego?)"]`)).toHaveValue('czeslawa');
        await P.A.page.keyboard.press('Escape'); // czysty formularz: Esc zamyka bez pytania
        await expect(P.A.page.locator(`${POPUP} .arkszept-inline-guard`)).toHaveCount(0);
    });

    test('11 layout: dwupanelowosc - prog 640 w obie strony', async () => {
        // Od v4.0.18 start to 1000x650, wiec domyslnie popup jest DWUpanelowy
        // (stare zalozenie "dokowany = zawsze jednopanelowy" z testu 07 nie
        // obowiazuje - test 07 wymusza waski panel explicite). Prog 640
        // sprawdzamy w obie strony przez resizePanel (wzorzec z audit-7-fit;
        // popout odpadal jako sciezka: geometria floating paneli zalezy od
        // layout managera; flake CI 35828993186).
        await openPopup(P.A.page);
        await expect(P.A.page.locator(POPUP)).toBeVisible({timeout: 30000});
        // Test 10 zostawia panel z inline 620x450 (resizePanel), wiec "default"
        // i tak jest zabrany - szeroki stan wymuszamy explicite. Sam kontrakt
        // "start 1000x650 = dwa panele" pilnuje audit-7-fit test 06.
        await resizePanel(P.A.page, 1000, 650);
        await expect(P.A.page.locator(POPUP), 'szeroki panel (>= 640)')
            .toHaveClass(/arkszept-two-pane/);
        // obie panely widoczne naraz
        await expect(P.A.page.locator(`${POPUP} [role=listbox]`)).toBeVisible();
        await expect(P.A.page.locator(`${POPUP} .arkszept-conv-name`)).toBeVisible();
        // waski panel -> jednopanelowy. UWAGA: ktory panel widac, zalezy od
        // singlePaneView (U1) - po testach 07-10 A moze ladowac w rozmowie,
        // wiec liczymy widoczne panele zamiast zakladac, ze to zawsze lista.
        await resizePanel(P.A.page, 620, 450);
        await expect(P.A.page.locator(POPUP)).not.toHaveClass(/arkszept-two-pane/, {timeout: 15000});
        const visiblePanes = await P.A.page.evaluate(() => {
            const root = document.querySelector('.arkszept-root');
            if (!root) return 0;
            return [...root.querySelectorAll('.arkszept-list-pane, .arkszept-conv-pane')]
                .filter(p => !p.classList.contains('arkszept-hidden')).length;
        });
        expect(visiblePanes, 'dokladnie jeden panel w trybie jednopanelowym').toBe(1);
        // z powrotem szeroki -> dwupanelowy
        await resizePanel(P.A.page, 900, 650);
        await expect(P.A.page.locator(POPUP)).toHaveClass(/arkszept-two-pane/, {timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} [role=listbox]`)).toBeVisible();
        await expect(P.A.page.locator(`${POPUP} .arkszept-conv-name`)).toBeVisible();
    });

    test('12 W32: podglad wiersza nie zdradza tresci wiadomosci znikajacych', async () => {
        // B wlacza TTL i wysyla znikajaca wiadomosc do A. Podglad wiersza
        // na liscie u A MUSI pokazywac neutralny placeholder, nie tresc -
        // luka W32 (4.0.13): contactPreview zwracal plaintext wpisu z ttlSec
        // (takze podpis obrazu i wlasna kopie nadawcy).
        await openConversation(P.B.page, 'Adam');
        await P.B.page.locator(`${POPUP} .arkszept-tool-ttl`).click();
        await P.B.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: '2 minuty'}).click();
        await P.B.page.locator(`${POPUP} .arkszept-help-back`).click();
        await sendText(P.B.page, 'sekretny plan oblezenia');
        // dostawa + placeholder w podgladzie u A (bez tresci)
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            await gotoList(P.A.page);
            return (await P.A.page.locator(`${LIST}:has-text("Bartek") .arkszept-preview`)
                .textContent().catch(() => '')) ?? '';
        }, {timeout: 30000}).toBe('znikająca wiadomość');
        const rowB = P.A.page.locator(LIST, {hasText: 'Bartek'});
        await expect(rowB.locator('.arkszept-preview')).not.toContainText('sekretny plan');
        // badge nieprzeczytanych dziala niezaleznie od placeholdera
        await expect(rowB.locator('.arkszept-badge')).toHaveText('1');
        // wlasna kopia TTL nadawcy tez nie laduje w podgladzie (lista u B)
        await gotoList(P.B.page);
        await expect(P.B.page.locator(`${LIST}:has-text("Adam") .arkszept-preview`))
            .toHaveText('znikająca wiadomość');
        // sprzatanie: TTL off u B; zwykla wiadomosc -> podglad znowu z trescia
        await openConversation(P.B.page, 'Adam');
        await P.B.page.locator(`${POPUP} .arkszept-ttl-chip`).click();
        await P.B.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: 'Wyłączone'}).click();
        await P.B.page.locator(`${POPUP} .arkszept-help-back`).click();
        await sendText(P.B.page, 'jawnie po wylaczeniu ttl');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            await gotoList(P.A.page);
            return (await P.A.page.locator(`${LIST}:has-text("Bartek") .arkszept-preview`)
                .textContent().catch(() => '')) ?? '';
        }, {timeout: 30000}).toContain('jawnie po wylaczeniu ttl');
    });
});
