/**
 * audyt-6: usuwanie wiadomosci (fala F10, release v2.2.0) — E2E na Dargoth
 *
 * Scenariusze:
 *   01 przycisk x tylko na WLASNYCH szyfrowanych dymkach (u B go nie ma);
 *      klik podmienia tresc na inline potwierdzenie z 3 przyciskami
 *      (Usun u siebie / Usun u obu stron / Anuluj); Anuluj przywraca tresc;
 *   02 "Usun u siebie": wpis znika tylko u A, u B zostaje;
 *   03 "Usun u obu stron": wpis znika u A, u B nagrobek
 *      "Rozmowca usunal wiadomosc" (dokladnie jeden);
 *   04 straznik epoki: po re-pair liczniki startuja od zera, wiec DELETE
 *      z nowej epoki koliduje licznikiem ze STARA wiadomoscia u B — stary
 *      wpis musi przezyc (straznik fp8), nagrobek dostaje tylko wpis
 *      z biezacej epoki; na starym wlasnym dymku brak "Usun u obu stron";
 *   05 wyscig DEL x TTL: zdalne skasowanie NIEODSLONIETEGO placeholdera —
 *      u B nagrobek zamiast placeholdera, tresc nigdy nie trafia do DOM;
 *      replay ramki DELETE (deliverRaw) po cichu polkniety — nadal
 *      dokladnie jeden nagrobek, zero duplikatow.
 *
 * U8d (2026-09-21): migracja na UI-v3 - TTL z menu do ikony toolbaru
 * (.arkszept-tool-ttl); reszta scenariuszy bez zmian (menu "Usun
 * parowanie" + inline "Na pewno?" zyja w UI-v3 bez zmian).
 */
import {expect, test} from '@playwright/test';
import {
    POPUP,
    addContact,
    clickMenuItem,
    deliverRaw,
    pairBoth,
    popupHistoryText,
    pumpAll,
    rawWhispers,
    sendWhisper,
    shot,
    startPlayers,
} from './audit-helpers';

test.describe.configure({mode: 'serial'});

test('fala F10: usuwanie wiadomosci', async ({browser}) => {
    test.setTimeout(180000);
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
    const tombstones = async () =>
        ((await popupHistoryText(pageB)).split('Rozmówca usunął wiadomość').length - 1);

    await addContact(pageA, 'Bartek', 'bartka', 'bartkowi');
    await addContact(pageB, 'Adam', 'adama', 'adamowi');
    await pairBoth(pageA, pageB, pumpA, pumpB);

    // --- 01: x tylko u siebie; inline potwierdzenie; Anuluj ----------------
    await sendWhisper(pageA, 'pierwsza do kasowania');
    await pump();
    expect(await popupHistoryText(pageB)).toContain('pierwsza do kasowania');

    const ownBubble = pageA.locator(`${POPUP} .arkszept-msg-own`, {hasText: 'pierwsza do kasowania'});
    await expect(ownBubble.locator('.arkszept-msg-del')).toBeVisible();
    // u B (dymek przychodzacy) przycisku x NIE ma
    await expect(pageB.locator(`${POPUP} .arkszept-msg-in .arkszept-msg-del`)).toHaveCount(0);

    await ownBubble.locator('.arkszept-msg-del').click();
    // po kliku tresc dymka schodzi z DOM (podmiana na wiersz potwierdzenia),
    // wiec dalej lokatory GLOBALNE na .arkszept-msg-confirm (nie przez hasText dymka)
    const confirm = pageA.locator(`${POPUP} .arkszept-msg-confirm`);
    await expect(confirm).toBeVisible();
    await expect(confirm.locator('.arkszept-btn', {hasText: 'Usuń u siebie'})).toBeVisible();
    await expect(confirm.locator('.arkszept-btn', {hasText: 'Usuń u obu stron'})).toBeVisible();
    await expect(confirm.locator('button', {hasText: 'Anuluj'})).toBeVisible();
    expect(await popupHistoryText(pageA)).not.toContain('pierwsza do kasowania');
    await shot(pageA, 'f10-01-potwierdzenie');

    await confirm.locator('button', {hasText: 'Anuluj'}).click();
    await expect(pageA.locator(`${POPUP} .arkszept-msg-confirm`)).toHaveCount(0);
    expect(await popupHistoryText(pageA)).toContain('pierwsza do kasowania');

    // --- 02: Usun u siebie — tylko historia A ------------------------------
    await ownBubble.locator('.arkszept-msg-del').click();
    await pageA.locator(`${POPUP} .arkszept-msg-confirm .arkszept-btn`, {hasText: 'Usuń u siebie'}).click();
    await expect(pageA.locator(`${POPUP} .arkszept-msg-confirm`)).toHaveCount(0);
    expect(await popupHistoryText(pageA)).not.toContain('pierwsza do kasowania');
    expect(await popupHistoryText(pageB)).toContain('pierwsza do kasowania');

    // --- 03: Usun u obu stron — nagrobek u B -------------------------------
    await sendWhisper(pageA, 'zdalna do skasowania');
    await pump();
    expect(await popupHistoryText(pageB)).toContain('zdalna do skasowania');

    await pageA
        .locator(`${POPUP} .arkszept-msg-own`, {hasText: 'zdalna do skasowania'})
        .locator('.arkszept-msg-del')
        .click();
    await pageA
        .locator(`${POPUP} .arkszept-msg-confirm .arkszept-btn`, {hasText: 'Usuń u obu stron'})
        .click();
    // Fala D, wariant B: żądanie czeka na echo; dopiero onDelivered zdejmuje
    // inline potwierdzenie i usuwa wpis, nigdy optymistycznie po samym kliku.
    await expect(confirm).toBeVisible();
    await pump();
    await expect(pageA.locator(`${POPUP} .arkszept-status`)).toContainText('Usunięto u rozmówcy — dostarczono do serwera');
    await expect(confirm).toHaveCount(0);
    expect(await popupHistoryText(pageA)).not.toContain('zdalna do skasowania');
    expect(await popupHistoryText(pageB)).not.toContain('zdalna do skasowania');
    expect(await tombstones()).toBe(1);
    await shot(pageB, 'f10-03-nagrobek-u-b');

    // --- 04: straznik epoki (re-pair, kolizja licznikow) -------------------
    await sendWhisper(pageA, 'wiadomosc starej epoki');
    await pump();
    expect(await popupHistoryText(pageB)).toContain('wiadomosc starej epoki');

    // re-pair: nowa epoka sesji, liczniki od zera
    await clickMenuItem(pageA, 'Usuń parowanie');
    await pageA.locator(`${POPUP} .arkszept-menu .arkszept-btn-danger`).click();
    await pump();
    await pairBoth(pageA, pageB, pumpA, pumpB);

    await sendWhisper(pageA, 'wiadomosc nowej epoki');
    await pump();
    expect(await popupHistoryText(pageB)).toContain('wiadomosc nowej epoki');

    // na wlasnym dymku ze STAREJ epoki zdalne kasowanie jest niedostepne
    await pageA
        .locator(`${POPUP} .arkszept-msg-own`, {hasText: 'wiadomosc starej epoki'})
        .locator('.arkszept-msg-del')
        .click();
    const confirmOld = pageA.locator(`${POPUP} .arkszept-msg-confirm`);
    await expect(confirmOld.locator('.arkszept-btn', {hasText: 'Usuń u siebie'})).toBeVisible();
    await expect(confirmOld.locator('.arkszept-btn', {hasText: 'Usuń u obu stron'})).toHaveCount(0);
    await confirmOld.locator('button', {hasText: 'Anuluj'}).click();

    // zdalne skasowanie wiadomosci z NOWEJ epoki: licznik koliduje ze stara
    // wiadomoscia u B — straznik fp8 musi ja oslonic
    await pageA
        .locator(`${POPUP} .arkszept-msg-own`, {hasText: 'wiadomosc nowej epoki'})
        .locator('.arkszept-msg-del')
        .click();
    await pageA
        .locator(`${POPUP} .arkszept-msg-confirm .arkszept-btn`, {hasText: 'Usuń u obu stron'})
        .click();
    await pump();
    const histB4 = await popupHistoryText(pageB);
    expect(histB4).not.toContain('wiadomosc nowej epoki');
    expect(histB4).toContain('wiadomosc starej epoki');
    expect(histB4).toContain('pierwsza do kasowania'); // licznik 0 starej epoki przezyl
    expect(await tombstones()).toBe(2);

    // --- 05: DEL x TTL na placeholderze + replay ramki DELETE --------------
    // U2 (UI-v3 pkt 7): TTL wyprowadzone z menu do ikony w toolbarze kompozera
    const ttlBtn = pageA.locator(`${POPUP} .arkszept-tool-ttl`);
    await expect(ttlBtn).toHaveAttribute('aria-label', 'Znikające wiadomości');
    await ttlBtn.click();
    await pageA.locator(`${POPUP} .arkszept-ttl-item`, {hasText: '2 minuty'}).click();
    await pageA.locator(`${POPUP} .arkszept-help-back`).click();

    await sendWhisper(pageA, 'tajne do zdalnego skasowania');
    await pump();
    // u B placeholder, tresc NIE ma w DOM
    await expect(pageB.locator(`${POPUP} .arkszept-msg-timed`)).toHaveCount(1);
    expect(await popupHistoryText(pageB)).not.toContain('tajne do zdalnego skasowania');

    await pageA
        .locator(`${POPUP} .arkszept-msg-own`, {hasText: 'tajne do zdalnego skasowania'})
        .locator('.arkszept-msg-del')
        .click();
    await pageA
        .locator(`${POPUP} .arkszept-msg-confirm .arkszept-btn`, {hasText: 'Usuń u obu stron'})
        .click();
    // ramka DELETE = ostatni szept wyslany przez A (do replayu)
    const framesA = await rawWhispers(pageA);
    const delPayload = framesA[framesA.length - 1];
    await pump();
    // placeholder zastapiony nagrobkiem; tresc nigdy sie nie pojawila
    await expect(pageB.locator(`${POPUP} .arkszept-msg-timed`)).toHaveCount(0);
    expect(await popupHistoryText(pageB)).not.toContain('tajne do zdalnego skasowania');
    expect(await tombstones()).toBe(3);
    await shot(pageB, 'f10-05-del-placeholdera');

    // replay tej samej ramki DELETE: cicho polkniety, zero duplikatow
    await deliverRaw(pageB, 'Adam', delPayload);
    await pageB.waitForTimeout(400);
    expect(await tombstones()).toBe(3);
    expect(await popupHistoryText(pageB)).not.toContain('tajne do zdalnego skasowania');

    await pageA.context().close();
    await pageB.context().close();
});
