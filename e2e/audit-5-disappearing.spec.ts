/**
 * audyt-5: znikajace wiadomosci (fala F9, release v2.1.0) — E2E na Dargoth
 *
 * Scenariusze:
 *   01 toolbar: ikona zegara (U2: pozycja wyprowadzona z menu), podwidok
 *      z 5 presetami, domyslnie "Wylaczone" zaznaczone (swiadomy opt-in);
 *   02 wlaczenie "2 minuty" u A: status, wlasna kopia z trescia
 *      i odliczaniem od wyslania; u B placeholder BEZ tresci w DOM
 *      (bezpieczne przy AFK), notka w grze bez tresci; nieretroaktywnosc
 *      (wiadomosc sprzed wlaczenia zostaje zwykla); klik w placeholder
 *      odslania tresc i startuje odliczanie u B;
 *   03 preset "30 sekund": po ~35 s wiadomosc znika u OBU stron po cichu
 *      (wlasna kopia od wyslania, odslonieta u B od klikniecia).
 */
import {expect, test} from '@playwright/test';
import {
    OUTPUT,
    POPUP,
    addContact,
    pairBoth,
    popupHistoryText,
    pumpAll,
    sendWhisper,
    shot,
    startPlayers,
} from './audit-helpers';

test.describe.configure({mode: 'serial'});

test('fala F9: znikajace wiadomosci', async ({browser}) => {
    test.setTimeout(360000); // dwa importy (esbuild) + 35 s wygasniecia
    const players = await startPlayers(
        browser,
        [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ],
        {importZip: true},
    );
    const {page: pageA, pump: pumpA} = players.A;
    const {page: pageB, pump: pumpB} = players.B;
    const pump = async () => pumpAll(players.A, players.B);

    await addContact(pageA, 'Bartek', 'bartka', 'bartkowi');
    await addContact(pageB, 'Adam', 'adama', 'adamowi');
    await pairBoth(pageA, pageB, pumpA, pumpB);

    // --- 01: przycisk TTL w toolbarze + podwidok presetow, domyslnie off ---
    // U2: "Znikajace wiadomosci" wyprowadzone z menu do ikony zegara
    // w toolbarze kompozera (UI-v3 pkt 7)
    const ttlBtn = pageA.locator(`${POPUP} .arkszept-tool-ttl`);
    await expect(ttlBtn).toBeVisible();
    await expect(ttlBtn).toHaveAttribute('aria-label', 'Znikające wiadomości');

    // wiadomosc ZWYGLA przed wlaczeniem (baza do checka nieretroaktywnosci)
    await sendWhisper(pageA, 'zwykla wiadomosc przed zmiana');
    await pump();
    expect(await popupHistoryText(pageB)).toContain('zwykla wiadomosc przed zmiana');

    await ttlBtn.click();
    // podwidok czytany od gory: naglowek i strzalka powrotu widoczne od razu
    await expect(pageA.locator(`${POPUP} .arkszept-ttl h3`)).toBeVisible();
    await expect(pageA.locator(`${POPUP} .arkszept-ttl h3`)).toHaveText('Znikające wiadomości');
    await expect(pageA.locator(`${POPUP} .arkszept-ttl .arkszept-help-back`)).toBeVisible();
    await expect(pageA.locator(`${POPUP} .arkszept-ttl-item`).first()).toBeVisible();
    const ttlItems = await pageA.locator(`${POPUP} .arkszept-ttl .arkszept-ttl-item`).allTextContents();
    expect(ttlItems.map(t => t.trim())).toEqual([
        'Wyłączone',
        '30 sekund',
        '2 minuty',
        '10 minut',
        '1 godzina',
    ]);
    // domyslnie wylaczone: zaznaczony preset "Wylaczone"
    await expect(pageA.locator(`${POPUP} .arkszept-ttl-item.arkszept-ttl-current`)).toHaveText('Wyłączone');
    await shot(pageA, 'f9-01-podwidok-presetow');

    // --- 02: wlaczenie 2 minut; placeholder u B; klik odslania -------------
    await pageA.locator(`${POPUP} .arkszept-ttl-item`, {hasText: '2 minuty'}).click();
    await expect(pageA.locator(`${POPUP} .arkszept-status`)).toContainText(
        'Znikające wiadomości: 2 minuty',
    );
    await expect(pageA.locator(`${POPUP} .arkszept-ttl-item.arkszept-ttl-current`)).toHaveText('2 minuty');

    await pageA.locator(`${POPUP} .arkszept-help-back`).click(); // powrot do rozmowy
    await sendWhisper(pageA, 'tajne haslo bramy');
    await pump();

    // B: placeholder zamiast tresci; tresc NIE ma w DOM przed kliknieciem
    await expect(pageB.locator(`${POPUP} .arkszept-msg-timed`).last()).toBeVisible();
    await expect(pageB.locator(`${POPUP} .arkszept-msg-timed .arkszept-msg-timed-body`)).toContainText(
        'Znikająca wiadomość — kliknij, aby odczytać',
    );
    expect(await popupHistoryText(pageB)).not.toContain('tajne haslo bramy');
    // ikona zegara w placeholderze (body, nie klodka kanalu w meta)
    await expect(pageB.locator(`${POPUP} .arkszept-msg-timed .arkszept-msg-timed-body .arkszept-ic`)).toBeVisible();
    // notka w grze jak dotad: bez tresci, tajemnicza
    await expect(pageB.locator(OUTPUT)).toContainText('Adam szepcze do Ciebie tajemniczą wiadomość');
    await expect(pageB.locator(OUTPUT)).not.toContainText('tajne haslo bramy');
    await shot(pageB, 'f9-02-placeholder-u-b');

    // A: wlasna kopia z trescia + odliczanie od wyslania (M:SS)
    expect(await popupHistoryText(pageA)).toContain('tajne haslo bramy');
    await expect(pageA.locator(`${POPUP} .arkszept-msg-countdown`).last()).toContainText(
        /zniknie za [12]:\d\d/,
    );

    // nieretroaktywnosc: wiadomosc sprzed wlaczenia zostala zwykla —
    // dokladnie jeden licznik odliczania (tylko przy nowej, czasowej)
    await expect(pageA.locator(`${POPUP} .arkszept-msg-countdown`)).toHaveCount(1);
    // u B tez tylko jedna wiadomosc czasowa (placeholder), druga zwykla
    await expect(pageB.locator(`${POPUP} .arkszept-msg-timed`)).toHaveCount(1);

    // klik w placeholder u B: tresc odslonieta, odliczanie startuje teraz
    await pageB.locator(`${POPUP} .arkszept-msg-timed`).click();
    expect(await popupHistoryText(pageB)).toContain('tajne haslo bramy');
    await expect(pageB.locator(`${POPUP} .arkszept-msg-countdown`)).toContainText(/zniknie za [12]:\d\d/);
    await shot(pageB, 'f9-02-po-odslonieciu');

    // wylaczenie: status + preset "Wylaczone" znowu zaznaczony
    await ttlBtn.click();
    await pageA.locator(`${POPUP} .arkszept-ttl-item`, {hasText: 'Wyłączone'}).click();
    await expect(pageA.locator(`${POPUP} .arkszept-status`)).toContainText(
        'Znikające wiadomości wyłączone',
    );

    // --- 03: preset 30 s — wygasniecie po cichu u obu stron ----------------
    await pageA.locator(`${POPUP} .arkszept-help-back`).click();
    await ttlBtn.click();
    await pageA.locator(`${POPUP} .arkszept-ttl-item`, {hasText: '30 sekund'}).click();
    await pageA.locator(`${POPUP} .arkszept-help-back`).click();

    await sendWhisper(pageA, 'wiadomosc do znieciesie');
    await pump();
    // B odslania od razu (obie kopie licza mniej wiecej rownolegle)
    await pageB.locator(`${POPUP} .arkszept-msg-timed`).click();
    expect(await popupHistoryText(pageB)).toContain('wiadomosc do znieciesie');
    // na B tyka jeszcze licznik wiadomosci z czesci 02 (2 min) - najnowszy
    // licznik to nasza 30-sekundowa
    await expect(pageB.locator(`${POPUP} .arkszept-msg-countdown`).last()).toContainText(/zniknie za 0:\d\d/);

    // placeholder NIE wygasa sam: wyslij jeszcze jedna i NIE klikaj
    await sendWhisper(pageA, 'nieklikana zostaje');
    await pump();
    await expect(pageB.locator(`${POPUP} .arkszept-msg-timed`)).toHaveCount(1);

    // po 35 s: kliknieta zniknela u obu stron, niekliknieta placeholder zyje
    await pageA.waitForTimeout(35000);
    expect(await popupHistoryText(pageA)).not.toContain('wiadomosc do znieciesie');
    expect(await popupHistoryText(pageB)).not.toContain('wiadomosc do znieciesie');
    expect(await popupHistoryText(pageB)).toContain('Znikająca wiadomość — kliknij, aby odczytać');
    // licznik naszej 30-sekundowej zniknal razem z wpisem (liczniki starszych
    // wiadomosci czasowych z czesci 02 moga jeszcze tykac - nie sa przedmiotem
    // tego checka; wygasniecie udowadnia znikniecie tresci powyzej)
    const countA = await pageA.locator(`${POPUP} .arkszept-msg-countdown`).allTextContents();
    expect(countA.every(t => !/zniknie za 0:[0-5]\d/.test(t))).toBe(true);
    // starsze wiadomosci nietkniete (zwykla + poprzednia czasowa z 02
    // mogla juz wygasnac - sprawdzamy tylko zwykla)
    expect(await popupHistoryText(pageB)).toContain('zwykla wiadomosc przed zmiana');
    await shot(pageA, 'f9-03-po-wygasnieciu-a');
    await shot(pageB, 'f9-03-po-wygasnieciu-b');

    await pageA.context().close();
    await pageB.context().close();
});
