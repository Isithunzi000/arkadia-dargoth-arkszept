/**
 * arkszept E2E: VoS-6linie (fala W, spec v1.8) na PRAWDZIWYM kliencie.
 *
 * - guard V5: 20 s przy wielu odbiorcach = odmowa deterministyczna,
 *   zero ramek na drucie, bramki aktywne
 * - głosówka 20 s do JEDNEGO odbiorcy: wielofragmentowa (tier L=6),
 *   złożona na stronie B i odtworzona (probe AudioContext)
 * - cooldown V6: 120 s po wysyłce z pliku — mic i file zablokowane,
 *   odliczanie w title, reboot nie czyści (persist LS)
 *
 * Ścieżka plikowa (vosProcessAudioFile z fixture 20-s WAV) — bez czekania
 * realtime. Gracz A: Adam (Bartek + Czeslaw), B: Bartek.
 */
import {expect, test, type Browser, type Page} from '@playwright/test';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
    addContact,
    installPlaybackProbe,
    launchGameBrowser,
    openConversation,
    openPopup,
    playedAudio,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rebootPlayer,
    sentWhisperCount,
    startPlayers,
} from './audit-helpers';

const VOS_COOLDOWN_KEY = 'arkszept.v3.vos.cooldown';

// ---------------- WAV fixture (RIFF PCM16 mono) ----------------
function makeWav(seconds: number, amp = 0.8, freq = 220, rate = 44100): Buffer {
    const n = Math.floor(seconds * rate);
    const data = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) {
        data.writeInt16LE(Math.round(amp * Math.sin((2 * Math.PI * freq * i) / rate) * 32767), i * 2);
    }
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
    h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20);
    h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28);
    h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
    h.write('data', 36); h.writeUInt32LE(data.length, 40);
    return Buffer.concat([h, data]);
}

async function tmpFile(name: string, buf: Buffer): Promise<string> {
    const d = await mkdtemp(join(tmpdir(), 'vos6-'));
    const p = join(d, name);
    await writeFile(p, buf);
    return p;
}

async function pickRecipients(page: Page, on: string[], off: string[] = []): Promise<void> {
    await page.locator(`${POPUP} .arkszept-do-btn`).click({timeout: 15000});
    await page.locator(`${POPUP} .arkszept-picker`).waitFor({state: 'visible', timeout: 15000});
    for (const n of off) {
        const cb = page.locator(`${POPUP} .arkszept-pick-item:has-text("${n}") input[type=checkbox]`);
        if (await cb.isChecked()) await cb.uncheck();
    }
    for (const n of on) {
        const cb = page.locator(`${POPUP} .arkszept-pick-item:has-text("${n}") input[type=checkbox]`);
        if (!(await cb.isChecked())) await cb.check();
    }
    const picker = page.locator(`${POPUP} .arkszept-picker`);
    if (await picker.isVisible().catch(() => false)) {
        await page.keyboard.press('Escape');
    }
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

test.describe.serial('arkszept e2e: VoS-6linie (fala W, spec v1.8)', () => {
    test.setTimeout(600000);
    let browser: Browser;
    let P: Record<'A' | 'B' | 'C', Player>;

    test.beforeAll(async () => {
        browser = await launchGameBrowser({fakeMedia: true});
        P = await startPlayers(browser, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
            ['C', 'Czeslaw', 'czeslawa', 'czeslawowi'],
        ], {importZip: true});
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.A.page, 'Czeslaw', 'czeslawa', 'czeslawowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        await addContact(P.C.page, 'Adam', 'adama', 'adamowi');
        await pairWith(P, 'Bartek', 'B');
        await pairWith(P, 'Czeslaw', 'C');
        await openConversation(P.A.page, 'Bartek');
        await installPlaybackProbe(P.B.page);
    }, {timeout: 600000});

    test('01 cap per tier (4.6.0): 20 s przy dwoch odbiorcach = przyciecie do 8,7 s, wysylka schodzi na Codec2', async () => {
        // v1.8: guard V5 odmawial > 10 s do wielu odbiorcow. 4.6.0:
        // cap pliku = podloga plikowa 12k (pkt 16.6): plik 20 s laduje
        // w tierze solo przyciety do 8 720 ms (rung 12k = 13 954 B
        // <= 13 980 B — rung na styk), a po dobraniu 2 odbiorcow
        // zaden rung Opus nie miesci 8,68 s w budzecie duoa (nawet 6k
        // = 7 380 B > 6 975 B) — plan wysylki schodzi na Codec2 3200
        // tego samego PCM; odbiorca slyszy te same 8,7 s w 8 kHz.
        // Guard V5 zostaje ZYLY wylacznie na sciezce bez zadnego rungu
        // (solo-tele: cap 30 s przy > 2 odbiorcach — vos6 nie rusza).
        await P.A.page.evaluate((k) => localStorage.removeItem(k), VOS_COOLDOWN_KEY);
        await P.A.page.locator('.arkszept-tool-file').click();
        await pumpAll(P.A, P.B);
        await P.A.page.locator('input.arkszept-audio-input').setInputFiles(
            await tmpFile('arkszept-w-v5.wav', makeWav(20)));
        await pumpAll(P.A, P.B);
        const pv = P.A.page.locator('.arkszept-vos-preview');
        // tier solo w momencie obrobki pliku: twardy cap 8,72 s z notka
        await expect(pv).toContainText('przycięte do 9 s');
        await expect(pv).toContainText('8,7 s');
        const before = await sentWhisperCount(P.A.page);
        // snapshot PRZED wysylka: autoplay u B odpala w ~sekunde po
        // pumpAll za kliknieciem — odebrany wczesniej wpis zniknalby
        // przy slice(played0) i dawal falszywy timeout (wzorzec z
        // vos6 02 i media3: played0 zawsze przed klikiem Wyślij)
        const played0 = (await P.B.page.evaluate(() => (window as any).__playedAudio.length)) as number;
        await pickRecipients(P.A.page, ['Bartek', 'Czeslaw']);
        await pumpAll(P.A, P.B);
        await pv.locator('.arkszept-vos-send').click();
        await pumpAll(P.A, P.B);
        // zero odmowy — wysylka przechodzi lancuchem na Codec2 3200
        await expect(P.A.page.locator('.arkszept-status')).not.toContainText(
            'może iść tylko do jednego odbiorcy');
        expect(await sentWhisperCount(P.A.page)).toBeGreaterThan(before);
        // B dostaje te same 8,7 s PCM w torze Codec2 8 kHz (~69k probek)
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            const played: Array<{sampleRate: number; length: number}> =
                await P.B.page.evaluate(() => (window as any).__playedAudio);
            return played.slice(played0).some((p) => p.sampleRate === 8000 && p.length > 60000);
        }, {timeout: 45000}).toBe(true);
    });

    test('02 glosowka 20 s do jednego odbiorcy: przycieta do 8,7 s (podloga 12k), zlozona i odtworzona', async () => {
        await P.A.page.evaluate((k) => localStorage.removeItem(k), VOS_COOLDOWN_KEY);
        // zaznaczenie z testu 01 (Bartek + Czeslaw) przezywa — zostaje
        // sam Bartek: tier solo w momencie obrobki pliku, cap pliku
        // 8 720 ms z notka (4.6.0: cap = podloga plikowa 12k; 4.5.0:
        // cap rungu 6k 16 440 ms; przed 4.0.19 cap diety 8,72 s; w v1.8
        // cap 30 s)
        await pickRecipients(P.A.page, ['Bartek'], ['Czeslaw']);
        await pumpAll(P.A, P.B);
        await P.A.page.locator('.arkszept-tool-file').click();
        await pumpAll(P.A, P.B);
        await P.A.page.locator('input.arkszept-audio-input').setInputFiles(
            await tmpFile('arkszept-w-long.wav', makeWav(20)));
        await pumpAll(P.A, P.B);
        const pv = P.A.page.locator('.arkszept-vos-preview');
        await expect(pv).toContainText('przycięte do 9 s');
        await expect(pv).toContainText('8,7 s');
        const before = await sentWhisperCount(P.A.page);
        await pv.locator('.arkszept-vos-send').click();
        await pumpAll(P.A, P.B);
        expect(await sentWhisperCount(P.A.page)).toBeGreaterThan(before);
        const hist = await popupHistoryText(P.B.page);
        await expect(hist).not.toContain('wiadomość nie dotarła poprawnie');
        expect(hist).toMatch(/wiadomość głosowa \(8,7 s\)/);
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            const played = await playedAudio(P.B.page);
            return played.reduce((a, x) => a + x.length, 0);
        }, {timeout: 60000}).toBeGreaterThan(100000);
    });

    test('03 cooldown V6: 120 s po wysylce z pliku — mic i file zablokowane, reboot nie czysci', async () => {
        await P.A.page.evaluate((k) => localStorage.removeItem(k), VOS_COOLDOWN_KEY);
        await P.A.page.locator('.arkszept-tool-file').click();
        await pumpAll(P.A, P.B);
        await P.A.page.locator('input.arkszept-audio-input').setInputFiles(
            await tmpFile('arkszept-w-cd.wav', makeWav(2)));
        await pumpAll(P.A, P.B);
        const pv = P.A.page.locator('.arkszept-vos-preview');
        await pickRecipients(P.A.page, ['Bartek']);
        await pv.locator('.arkszept-vos-send').click();
        await pumpAll(P.A, P.B);
        await expect(P.A.page.locator('.arkszept-tool-file')).toBeDisabled();
        await expect(P.A.page.locator('.arkszept-tool-mic')).toBeDisabled();
        const title = await P.A.page.locator('.arkszept-tool-mic').getAttribute('title');
        expect(title).toMatch(/Kolejna wiadomość głosowa za/);
        await rebootPlayer(P.A.page, 'Adam'); // reload = pelny boot
        await openPopup(P.A.page); // popup nie otwiera sie sam po reloadzie
        await openConversation(P.A.page, 'Bartek');
        await pumpAll(P.A, P.B);
        await expect(P.A.page.locator('.arkszept-tool-file')).toBeDisabled();
        await expect(P.A.page.locator('.arkszept-tool-mic')).toBeDisabled();
    });
});
