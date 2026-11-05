/**
 * arkszept E2E: multicast (Do: picker, nogi szeregowe, statusy per
 * odbiorca, pickery druzyna/lokacja przez GMCP) na PRAWDZIWYM kliencie -
 * do fali E3 pokryte tylko w vitest (arkszept-multicast.test.mjs).
 *
 * Trzej gracze: A=Adam (kontakty Bartek+Czeslaw), B=Bartek, C=Czeslaw.
 * Parowania: A<->B i A<->C. B i C sie nie paruja (niepotrzebne).
 *
 * GMCP druzyny/lokacji wstrzykiwane przez pushGmcp (harness klienta):
 * objects.data z team:true -> api.team.getMembers / getObjectsOnLocation.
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
    pickReaction,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rawGameCommands,
    rebootPlayer,
    sentWhisperCount,
    startPlayers,
} from './audit-helpers';
import {GMCP_PATHS, pushGmcp, pushText} from './support/mocks';

const SEND = `${POPUP} .arkszept-btn:has-text("Wyślij")`;
const PICKER = `${POPUP} .arkszept-picker`;

async function sendText(page: Player['page'], text: string): Promise<void> {
    await page.locator(`${POPUP} textarea`).fill(text);
    await page.locator(SEND).click();
}

// parowanie A <-> player X (kontakt po stronie A: name; X ma kontakt Adam)
async function pairWith(P: Record<'A' | 'B' | 'C', Player>, contactAtA: string, peerTag: 'B' | 'C'): Promise<void> {
    await openConversation(P.A.page, contactAtA);
    const cta = P.A.page.locator(`${POPUP} .arkszept-empty-cta, ${POPUP} .arkszept-banner button:has-text("Sparuj")`).first();
    await cta.click({timeout: 15000});
    await pumpAll(P.A, P[peerTag]);
    await openConversation(P[peerTag].page, 'Adam');
    await P[peerTag].page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 15000});
    await expect.poll(async () => {
        await pumpAll(P.A, P[peerTag]);
        return (await popupHistoryText(P.A.page)).includes('Sparowano z ' + contactAtA);
    }, {timeout: 30000}).toBe(true);
}

// otworz picker Do: i ustaw zaznaczenie (checkname -> true/false)
async function pickRecipients(page: Player['page'], on: string[], off: string[] = []): Promise<void> {
    await page.locator(`${POPUP} .arkszept-do-btn`).click({timeout: 15000});
    await page.locator(PICKER).waitFor({state: 'visible', timeout: 15000});
    for (const name of off) {
        const cb = page.locator(`${POPUP} .arkszept-pick-item:has-text("${name}") input[type=checkbox]`);
        if (await cb.isChecked()) await cb.uncheck();
    }
    for (const name of on) {
        const cb = page.locator(`${POPUP} .arkszept-pick-item:has-text("${name}") input[type=checkbox]`);
        if (!(await cb.isChecked())) await cb.check();
    }
    // Esc tylko gdy picker naprawde otwarty - golym Esc przy zamknietym
    // pickerze pada na okno i zamyka caly popup (warstwy Esc)
    const picker = page.locator(PICKER);
    if (await picker.isVisible().catch(() => false)) {
        await page.keyboard.press('Escape');
        await picker.waitFor({state: 'detached', timeout: 15000}).catch(() => undefined);
    }
}

test.describe.serial('arkszept e2e: multicast (trzej gracze)', () => {
    test.setTimeout(2_700_000); // 3 importy ZIP na webkit (bundling ~3x200-360s) + 2 parowania
    let browser2: Browser;
    let P: Record<'A' | 'B' | 'C', Player>;

    test.beforeAll(async () => {
        browser2 = await launchGameBrowser({fakeMedia: true});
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
        await openConversation(P.A.page, 'Bartek');
    });

    test.afterAll(async () => {
        if (browser2) await browser2.close();
    });

    test('01 picker Do:: checklista sparowanych, niesparowany disabled z tooltipem', async () => {
        await addContact(P.A.page, 'Darek', 'darka', 'darkowi'); // niesparowany
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-do-btn`).click();
        await expect(P.A.page.locator(`${PICKER} .arkszept-picker-head`)).toContainText('Odbiorcy');
        await expect(P.A.page.locator(`${PICKER} .arkszept-picker-radio`).first()).toContainText('Bieżący kontakt (Bartek)');
        // sparowani do zaznaczenia
        await expect(P.A.page.locator(`${PICKER} .arkszept-pick-item:has-text("Bartek") input`)).toBeEnabled();
        await expect(P.A.page.locator(`${PICKER} .arkszept-pick-item:has-text("Czeslaw") input`)).toBeEnabled();
        // niesparowany disabled z tooltipem
        const darek = P.A.page.locator(`${PICKER} .arkszept-pick-item:has-text("Darek")`);
        await expect(darek.locator('input')).toBeDisabled();
        await expect(darek).toHaveAttribute('title', 'Sparuj najpierw');
        if (await P.A.page.locator(PICKER).isVisible().catch(() => false)) {
            await P.A.page.keyboard.press('Escape');
        }
        // sprzatanie Darka
        await openConversation(P.A.page, 'Darek');
        await clickMenuItem(P.A.page, 'Usuń kontakt');
        await P.A.page.locator(`${POPUP} .arkszept-inline .arkszept-icon-btn`, {hasText: 'Usuń'}).click();
        await openConversation(P.A.page, 'Bartek');
    });

    test('02 multicast 2 odbiorcow: jeden dymek u A, obaj dostaja, 2 ramki, status dostarczono', async () => {
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await expect(P.A.page.locator(`${POPUP} .arkszept-do-btn`)).toContainText('Odbiorcy: Bartek, Czeslaw');
        const sent0 = await sentWhisperCount(P.A.page);
        await sendText(P.A.page, 'spotkanie o zmierzchu');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            const b = (await popupHistoryText(P.B.page)).includes('spotkanie o zmierzchu');
            const c = (await popupHistoryText(P.C.page)).includes('spotkanie o zmierzchu');
            return b && c;
        }, {timeout: 30000}).toBe(true);
        // jeden dymek u A ze statusem zbiorczym
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'spotkanie o zmierzchu'}).first();
        await expect(msg, 'jeden dymek u nadawcy').toHaveCount(1);
        await expect(msg.locator('.arkszept-mc-status')).toContainText('✓ dostarczono: Bartek, Czeslaw', {timeout: 15000});
        // B2 (1e): strzalki OUT — multicast: wlasny dymek = "Ty" (bez "-> ja")
        await expect(msg.locator('.arkszept-msg-meta')).toContainText('Ty');
        await expect(msg.locator('.arkszept-msg-meta')).not.toContainText('-> ja');
        // u odbiorcy dymek ze statusem: samo imie nadawcy (bez "<- Imie")
        const msgB = P.B.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'spotkanie o zmierzchu'}).first();
        await expect(msgB.locator('.arkszept-msg-meta')).toContainText('Adam');
        await expect(msgB.locator('.arkszept-msg-meta')).not.toContainText('<-');
        // dwie ramki na drucie (jedna per odbiorca)
        const cmds = await rawGameCommands(P.A.page);
        const szepy = cmds.filter((w) => /^szepnij (bartkowi|czeslawowi)/i.test(w) && w.includes('123ABD'));
        expect(szepy.length, 'ramki per odbiorca').toBeGreaterThanOrEqual(2);
        expect(await sentWhisperCount(P.A.page)).toBe(sent0 + 2);
        // rozwiniecie statusu: wiersze per odbiorca
        await msg.locator('.arkszept-mc-toggle').click();
        await expect(msg.locator('.arkszept-mc-row')).toHaveCount(2);
        await expect(msg.locator('.arkszept-mc-row').first()).toContainText('✓');
    });

    test('03 serializacja: noga 2 wylatuje dopiero po echcie nogi 1', async () => {
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        const szepnijCount = async () =>
            (await rawGameCommands(P.A.page)).filter((w) => /^szepnij/i.test(w)).length;
        const n0 = await szepnijCount();
        await sendText(P.A.page, 'kolejka szeregowa');
        // bez pompy echo nie dochodzi: na drucie tylko noga 1
        await expect.poll(szepnijCount, {timeout: 15000}).toBe(n0 + 1);
        await P.A.page.waitForTimeout(500);
        expect(await szepnijCount(), 'noga 2 czeka na echo - bez pompy nie wylatuje').toBe(n0 + 1);
        // pompa: echo nogi 1 -> noga 2 wylatuje
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return szepnijCount();
        }, {timeout: 30000}).toBe(n0 + 2);
    });

    test('04 blad gry przy nodze 2: fail z powodem u wlasciwego odbiorcy, noga 1 nietknieta', async () => {
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        const szepnijCount = async () =>
            (await rawGameCommands(P.A.page)).filter((w) => /^szepnij/i.test(w)).length;
        const n0 = await szepnijCount();
        await sendText(P.A.page, 'nocna zmiana posterunku');
        // noga 1 (Bartek): dostawa + echo. Pompujemy DO odczytu ramki nogi 1:
        // jednorazowy pump() wysciga sie z async seal() (krypto webkita) i
        // potrafi nie zobaczyc ramki w sent[] -> echo nigdy nie leci ->
        // noga 1 "brak echa" po 5 s (flake, polowanie 2026-11-04).
        // UWAGA: warunek > n0, NIE == n0+1 — na szybkich silnikach noga 2
        // zdaza wyleciec przed odczytem i dalsze pompowanie dostarczaloby
        // ja faktycznie (CI chromium 5/6, 2026-11-04). > n0 konczy pompe
        // po pierwszym odczycie, zanim echo pusci noge 2.
        await expect.poll(async () => {
            await P.A.pump();
            return szepnijCount();
        }, {timeout: 15000, message: 'noga 1 na drucie (pompa do odczytu)'}).toBeGreaterThan(n0);
        // noga 2 wylatuje po echcie - czekamy na ramke BEZ pompy (evaluate only)
        await expect.poll(szepnijCount, {timeout: 15000}).toBe(n0 + 2);
        // gra odpowiada bledem w oknie nogi 2
        await pushText(P.A.page, 'Szepnij komu co?');
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'nocna zmiana posterunku'}).first();
        await expect(msg.locator('.arkszept-mc-status'))
            .toContainText('✗ Czeslaw', {timeout: 15000});
        await expect(msg.locator('.arkszept-mc-status')).toContainText('✓ dostarczono: Bartek');
        await msg.locator('.arkszept-mc-toggle').click();
        await expect(msg.locator('.arkszept-mc-row', {hasText: 'Czeslaw'}))
            .toContainText('zła forma albo offline');
        // kolejka odblokowana: kolejna wysylka normalna
        await sendText(P.A.page, 'kontrola po bledzie');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return (await popupHistoryText(P.B.page)).includes('kontrola po bledzie');
        }, {timeout: 30000}).toBe(true);
    });

    test('05 timeout echa nogi: obie nogi failed, kolejka odblokowana', async () => {
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await sendText(P.A.page, 'cisza w eterze');
        // zero pompy: echo nie przychodzi; noga 1 po ~5 s failed, potem noga 2
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'cisza w eterze'}).first();
        // lista failed jest joinowana ("✗ Bartek, Czeslaw") - rozwijamy
        // i asertujemy wiersze per odbiorca
        await expect(msg.locator('.arkszept-mc-status'))
            .toContainText('✗ Bartek', {timeout: 30000});
        await msg.locator('.arkszept-mc-toggle').click();
        await expect(msg.locator('.arkszept-mc-row', {hasText: 'Bartek'}))
            .toContainText('✗ Bartek', {timeout: 30000});
        await expect(msg.locator('.arkszept-mc-row', {hasText: 'Czeslaw'}))
            .toContainText('✗ Czeslaw');
        // i dalej da sie wysylac
        await sendText(P.A.page, 'kontrola po timeout');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return (await popupHistoryText(P.B.page)).includes('kontrola po timeout');
        }, {timeout: 30000}).toBe(true);
    });

    test('06 puste Wybrani: status z powodem, zero ramek', async () => {
        await pickRecipients(P.A.page, [], ['Bartek', 'Czeslaw']);
        const sent0 = await sentWhisperCount(P.A.page);
        await P.A.page.locator(`${POPUP} textarea`).fill('nikt nie wybrany');
        await P.A.page.locator(SEND).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Zaznacz co najmniej jednego odbiorcę', {timeout: 15000});
        await pumpAll(P.A, P.B, P.C);
        expect(await sentWhisperCount(P.A.page), 'zero ramek przy pustych Wybranych').toBe(sent0);
        await P.A.page.locator(`${POPUP} textarea`).fill('');
    });

    test('07 niesparowany w locie: pominiety z powodem w statusie, reszta dostarczona', async () => {
        // zaznacz B+C w rozmowie z Bartkiem; Czeslaw traci parowanie Z JEGO
        // strony (menu -> Usun parowanie) - bez przelaczania rozmowy u A
        // (switch resetuje zaznaczenie, pkt 7.2), wiec selekcja zostaje
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await openConversation(P.C.page, 'Adam');
        await clickMenuItem(P.C.page, 'Usuń parowanie');
        await expect(P.C.page.locator(`${POPUP} .arkszept-menu`)).toContainText('Na pewno?');
        await P.C.page.locator(`${POPUP} .arkszept-menu .arkszept-btn-danger`).click();
        await pumpAll(P.A, P.C); // ramka UNPAIR leci do A
        await sendText(P.A.page, 'tylko dla sparowanych');
        // NAJPIERW pompa (echo nogi ma 5 s realnego czasu - observacja bez
        // pompy zablokowalaby dostawe); status zbiorczy 'Pominięto:'
        // pojawia sie po rozliczeniu nog i ZOSTAJE
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return (await popupHistoryText(P.B.page)).includes('tylko dla sparowanych');
        }, {timeout: 30000}).toBe(true);
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Pominięto: Czeslaw (niesparowany)', {timeout: 15000});
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'tylko dla sparowanych'}).first();
        await expect(msg.locator('.arkszept-mc-status'))
            .toContainText('✓ dostarczono: Bartek', {timeout: 15000});
        expect(await popupHistoryText(P.C.page)).not.toContain('tylko dla sparowanych');
        // re-pair A<->C na potrzeby kolejnych testow
        await pairWith(P, 'Czeslaw', 'C');
        await openConversation(P.A.page, 'Bartek');
    });

    test('08 Cała drużyna (GMCP team): zaznacza sparowanych po imieniu w opisie', async () => {
        // RED fala B1: mocki realistyczne — w Arkadii desc GMCP to PEŁNY
        // OPIS postaci, nigdy czyste imię (MUD anonimowy). Stary kod
        // porównywał równością desc==imię → 0 dopasowań. Fix: normalizacja
        // (lowercase + strip diakrytyków) + imię jako SŁOWO w opisie.
        await pushGmcp(P.A.page, GMCP_PATHS.CHAR_INFO, {name: 'Adam', object_num: 100});
        await pushGmcp(P.A.page, GMCP_PATHS.OBJECTS_DATA, {
            100: {desc: 'Przystojny dlugowlosy adam w zbroi', team: true, team_leader: true},
            101: {desc: 'Rosly miecznik bartek z blizna', team: true},
            102: {desc: 'Powazny kaplan czeslaw w sutannie', team: true},
        });
        await pushGmcp(P.A.page, GMCP_PATHS.OBJECTS_NUMS, [100, 101, 102]);
        // odznacz wszystkich, potem auto-zaznaczenie z druzyny
        await pickRecipients(P.A.page, [], ['Bartek', 'Czeslaw']);
        await P.A.page.locator(`${POPUP} .arkszept-do-btn`).click();
        await P.A.page.locator(`${PICKER} .arkszept-pick-team`).click();
        await expect(P.A.page.locator(PICKER)).toContainText('wybrano: 2', {timeout: 15000});
        if (await P.A.page.locator(PICKER).isVisible().catch(() => false)) {
            await P.A.page.keyboard.press('Escape');
        }
        await expect(P.A.page.locator(`${POPUP} .arkszept-do-btn`)).toContainText('Odbiorcy: Bartek, Czeslaw');
    });

    test('09 Wszyscy na lokacji (GMCP objects): tylko obecni gracze', async () => {
        // Czeslaw znika z lokacji; zostaja Adam (self, pomijany) i Bartek.
        // Opisy pełne, imiona w środku (realia gry).
        await pushGmcp(P.A.page, GMCP_PATHS.OBJECTS_DATA, {
            100: {desc: 'Przystojny dlugowlosy adam w zbroi', team: true, team_leader: true},
            101: {desc: 'Rosly miecznik bartek z blizna', team: true},
        });
        await pushGmcp(P.A.page, GMCP_PATHS.OBJECTS_NUMS, [100, 101]);
        await pickRecipients(P.A.page, [], ['Bartek', 'Czeslaw']);
        await P.A.page.locator(`${POPUP} .arkszept-do-btn`).click();
        await P.A.page.locator(`${PICKER} .arkszept-pick-location`).click();
        await expect(P.A.page.locator(PICKER)).toContainText('wybrano: 1', {timeout: 15000});
        if (await P.A.page.locator(PICKER).isVisible().catch(() => false)) {
            await P.A.page.keyboard.press('Escape');
        }
        await expect(P.A.page.locator(`${POPUP} .arkszept-do-btn`)).toContainText('Odbiorcy: Bartek');
    });

    test('09a auto-zaznaczenie z 0 dopasowaniami: trwala notka, bez cichego picked', async () => {
        // RED fala B1: opisy BEZ imion sparowanych kontaktów (brak oficjalnego
        // poznania = 0 dopasowań jest POPRAWNE). Stary kod: ciche puste
        // picked + przelotny status. Fix: trwała notka w pickerze + powrót
        // do Bieżący kontakt (NIE picked).
        await pushGmcp(P.A.page, GMCP_PATHS.OBJECTS_DATA, {
            100: {desc: 'Wysoka szczupka ala z ciemnymi wlosami', team: true},
            101: {desc: 'Starzec z kosturem wytatuowany w weze', team: true},
            // 102 z testu 08 wypada z druzyny (realia: gra wysyla team:false,
            // bez tego TeamManager trzyma czeslawa jako STALE member i
            // auto-zaznaczenie znajduje 1 dopasowanie zamiast 0)
            102: {desc: 'Powazny kaplan czeslaw w sutannie', team: false},
        });
        await pushGmcp(P.A.page, GMCP_PATHS.OBJECTS_NUMS, [100, 101]);
        await pickRecipients(P.A.page, [], ['Bartek', 'Czeslaw']);
        await P.A.page.locator(`${POPUP} .arkszept-do-btn`).click();
        await P.A.page.locator(`${PICKER} .arkszept-pick-team`).click();
        // trwała notka w pickerze (nie przelotny status)
        await expect(P.A.page.locator(`${PICKER} .arkszept-picker-note`))
            .toContainText('wybrano: 0', {timeout: 15000});
        // powrót do Bieżący kontakt — radio zaznaczone, nie "Wybrani:"
        await expect(P.A.page.locator(`${PICKER} .arkszept-picker-radio`).first())
            .toContainText('● Bieżący kontakt');
        await expect(P.A.page.locator(`${POPUP} .arkszept-do-btn`))
            .toContainText('Odbiorcy: Bartek ▾');
        await expect(P.A.page.locator(PICKER)).toContainText('wybrano: 0');
        if (await P.A.page.locator(PICKER).isVisible().catch(() => false)) {
            await P.A.page.keyboard.press('Escape');
        }
    });

    test('10 reset zaznaczenia przy przelaczeniu rozmowy', async () => {
        await pickRecipients(P.A.page, ['Czeslaw'], ['Bartek']);
        await expect(P.A.page.locator(`${POPUP} .arkszept-do-btn`)).toContainText('Odbiorcy: Czeslaw');
        await openConversation(P.A.page, 'Czeslaw');
        // powrot do Biezacy kontakt
        await expect(P.A.page.locator(`${POPUP} .arkszept-do-btn`)).toContainText('Odbiorcy: Czeslaw ▾');
        await openConversation(P.A.page, 'Bartek');
        await expect(P.A.page.locator(`${POPUP} .arkszept-do-btn`)).toContainText('Odbiorcy: Bartek ▾');
    });

    test('11 multicast szanuje TTL aktywnej rozmowy (ramki czasowe per odbiorca)', async () => {
        await P.A.page.locator(`${POPUP} .arkszept-tool-ttl`).click({timeout: 15000});
        await P.A.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: '30 sekund'}).click();
        await P.A.page.locator(`${POPUP} .arkszept-help-back`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-ttl-chip`)).toContainText('30 sekund');
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await sendText(P.A.page, 'znikajaca wiadomosc taktyczna');
        // u odbiorcow placeholder (tresc ukryta do klikniecia - AFK-safe)
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            const b = (await popupHistoryText(P.B.page)).includes('Znikająca wiadomość');
            const c = (await popupHistoryText(P.C.page)).includes('Znikająca wiadomość');
            return b && c;
        }, {timeout: 30000}).toBe(true);
        // klik odsłania tresc u obu
        await P.B.page.locator(`${POPUP} .arkszept-msg-timed`).first().click();
        await expect(P.B.page.locator(POPUP)).toContainText('znikajaca wiadomosc taktyczna', {timeout: 15000});
        await P.C.page.locator(`${POPUP} .arkszept-msg-timed`).first().click();
        await expect(P.C.page.locator(POPUP)).toContainText('znikajaca wiadomosc taktyczna', {timeout: 15000});
        // wylacz TTL
        await P.A.page.locator(`${POPUP} .arkszept-ttl-chip`).click();
        await P.A.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: 'Wyłączone'}).click();
        await P.A.page.locator(`${POPUP} .arkszept-help-back`).click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-ttl-chip`)).toHaveClass(/arkszept-hidden/);
    });

    test('12 multicast glosu: miks kodekow (C bez caps bit3), obaj dostaja', async () => {
        test.skip(arkszeptEngine() === 'webkit',
            'PW-webkit: brak fake mic i MediaRecorder (sonda E0 2026-09-22)');
        // C bez Opus (bit3=8): snapshot maszyny A dla czeslawa
        await P.A.page.evaluate(() => {
            const key = 'Adam:arkszept.v2.machine.czeslaw';
            const snap = JSON.parse(localStorage.getItem(key) ?? '{}');
            snap.peerCaps = (snap.peerCaps ?? 0x1f) & ~0x20; // W7: bez dieta (bit5) -> gracz C dostaje Codec2 (bit3 legacy wyciety)
            localStorage.setItem(key, JSON.stringify(snap));
        });
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 15000});
        await P.A.page.waitForTimeout(3000);
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click();
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 30000});
        // v4.0.1: etykieta kodeka per odbiorca — wiersz Do: grupuje wg
        // wariantu ("Do: Bartek: komunikatorowa (3 linie) · Czeslaw: ..."),
        // stare "Bartek, Czeslaw" (join po wariantach) juz nie wystepuje.
        await expect(prev).toContainText('Do: Bartek: komunikatorowa (3 linie)');
        await expect(prev).toContainText('Czeslaw: dobra radiowa (3 linie)');
        await prev.locator('button:has-text("Wyślij")').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            const b = (await popupHistoryText(P.B.page)).includes('wiadomość głosowa');
            const c = (await popupHistoryText(P.C.page)).includes('wiadomość głosowa');
            return b && c;
        }, {timeout: 45000}).toBe(true);
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'wiadomość głosowa'}).first();
        await expect(msg.locator('.arkszept-mc-status'))
            .toContainText('✓ dostarczono: Bartek, Czeslaw', {timeout: 20000});
    });

    // fala C3: reakcje per noga multicastu — agregat u nadawcy
    test('13 reakcja odbiorcy na multicast: agregat „👍 Bartek” u nadawcy', async () => {
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await sendText(P.A.page, 'zwiad na polnocy');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return (await popupHistoryText(P.B.page)).includes('zwiad na polnocy');
        }, {timeout: 30000}).toBe(true);
        // B reaguje 👍 u siebie
        await openConversation(P.B.page, 'Adam');
        const msgB = P.B.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'zwiad na polnocy'}).first();
        await pickReaction(msgB, '👍');
        // agregat u nadawcy pod dymkiem grupowym
        await openConversation(P.A.page, 'Bartek');
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'zwiad na polnocy'}).first();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await msg.locator('.arkszept-reactions').textContent()) ?? '';
        }, {timeout: 30000}).toContain('👍 Bartek');
        // toggle zdejmuje z agregatu
        await pickReaction(msgB, '👍');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await msg.locator('.arkszept-reactions').count());
        }, {timeout: 30000}).toBe(0);
    });

    // fala C2: zdalne kasowanie per noga
    test('14 × na wierszu nogi kasuje u wybranego odbiorcy', async () => {
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await sendText(P.A.page, 'melodia ciszy');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return (await popupHistoryText(P.B.page)).includes('melodia ciszy');
        }, {timeout: 30000}).toBe(true);
        const sent0 = await sentWhisperCount(P.A.page);
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'melodia ciszy'}).first();
        await msg.locator('.arkszept-mc-toggle').click();
        const rowB = msg.locator('.arkszept-mc-row', {hasText: 'Bartek'});
        await rowB.locator('.arkszept-mc-del').click({timeout: 15000});
        // DELETE tylko do bartkowi
        await expect.poll(async () => sentWhisperCount(P.A.page), {timeout: 15000}).toBe(sent0 + 1);
        const cmds = await rawGameCommands(P.A.page);
        const last = cmds.filter((w) => /^szepnij/i.test(w)).pop() ?? '';
        expect(last.toLowerCase()).toContain('szepnij bartkowi');
        // wiersz nogi oznaczony, bez drugiego × (echo DELETE wraca przez pompowanie)
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return (await rowB.textContent()) ?? '';
        }, {timeout: 30000}).toContain('usunięto u odbiorcy');
        await expect(rowB.locator('.arkszept-mc-del')).toHaveCount(0);
        // u Bartka kopia zastąpiona notką; Czeslaw nietknięty
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return (await popupHistoryText(P.B.page)).includes('Rozmówca usunął wiadomość');
        }, {timeout: 30000}).toBe(true);
        expect((await popupHistoryText(P.C.page)).includes('melodia ciszy')).toBe(true);
    });

    test('15 „Usuń u wszystkich odbiorców”: wpis znika lokalnie i u obu', async () => {
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await sendText(P.A.page, 'ostatni wiersz');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return (await popupHistoryText(P.C.page)).includes('ostatni wiersz');
        }, {timeout: 30000}).toBe(true);
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'ostatni wiersz'}).first();
        await msg.locator('.arkszept-msg-del').click({timeout: 15000});
        await P.A.page.locator(`${POPUP} .arkszept-msg-confirm button:has-text("Usuń u wszystkich odbiorców")`)
            .click({timeout: 15000});
        // DELETE do obu nóg + wpis znika lokalnie
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'ostatni wiersz'}).count();
        }, {timeout: 30000}).toBe(0);
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            const b = (await popupHistoryText(P.B.page)).includes('Rozmówca usunął wiadomość');
            const c = (await popupHistoryText(P.C.page)).includes('Rozmówca usunął wiadomość');
            return b && c;
        }, {timeout: 30000}).toBe(true);
    });

    test('16 błąd transportu usunięcia: dymek zostaje, status, retry', async () => {
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await sendText(P.A.page, 'delikatna sprawa');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            return (await popupHistoryText(P.B.page)).includes('delikatna sprawa');
        }, {timeout: 30000}).toBe(true);
        const msg = P.A.page.locator(`${POPUP} .arkszept-msg`, {hasText: 'delikatna sprawa'}).first();
        await msg.locator('.arkszept-mc-toggle').click();
        const rowB = msg.locator('.arkszept-mc-row', {hasText: 'Bartek'});
        await rowB.locator('.arkszept-mc-del').click({timeout: 15000});
        // gra odrzuca komendę usunięcia
        await pushText(P.A.page, 'Szepnij komu co?');
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Niedoręczono usunięcie do Bartek', {timeout: 15000});
        // dymek zostaje, × zostaje
        await expect(msg).toBeVisible();
        await expect(rowB.locator('.arkszept-mc-del')).toHaveCount(1);
        expect((await popupHistoryText(P.B.page)).includes('delikatna sprawa')).toBe(true);
        // retry: echo dociera (pompujemy), noga oznaczona
        await rowB.locator('.arkszept-mc-del').click({timeout: 15000});
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await rowB.textContent()) ?? '';
        }, {timeout: 30000}).toContain('usunięto u odbiorcy');
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('Rozmówca usunął wiadomość');
        }, {timeout: 30000}).toBe(true);
        // siatka na regresje retry: wpis grupowy zostaje (noga C nietknieta),
        // tylko wiersz B oznaczony, × znika wylacznie na B
        await expect(msg).toBeVisible();
        const rowC = msg.locator('.arkszept-mc-row', {hasText: 'Czeslaw'});
        await expect(rowB).toContainText('usunięto u odbiorcy');
        await expect(rowB.locator('.arkszept-mc-del')).toHaveCount(0);
        await expect(rowC).not.toContainText('usunięto u odbiorcy');
        await expect(rowC.locator('.arkszept-mc-del')).toHaveCount(1);
    });
});
