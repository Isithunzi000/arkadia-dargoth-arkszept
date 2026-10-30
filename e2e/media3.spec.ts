/**
 * E2E głosówki z PLIKU (fala W10, 2026-09-27): domyka webkitową lukę toru
 * głosowego. PW-webkit nie ma fake mic ani MediaRecorder (sonda E0), więc
 * media.spec.ts skipuje nagrywanie na webkicie. Plugin ma jednak
 * PRODUKCYJNĄ ścieżkę U4c (głosówka z pliku: ukryty input
 * .arkszept-audio-input -> decodeAudioFile -> trim -> cap tieru diety
 * (fala 4.0.19; przed fala sztywno 10 s) -> drabinka -> podglad -> drut
 * -> B odtwarza). Ten spec jedzie tą ścieżką na KAZDYM
 * silniku macierzy, więc pipeline PO capture (enkodowanie WASM -> drut ->
 * dekodowanie -> odtwarzanie) jest weryfikowany na zywym WebKicie.
 * Capture zostaje pokryty tam, gdzie da sie go odpalac (chromium/firefox,
 * fake mic - media.spec.ts); to jedyna czesc toru, ktorej e2e nie domyka
 * nigdzie (fake mic jest artefaktem testowym, nie produkcja).
 *
 * Wejscie: deterministyczny WAV (PCM 16-bit mono, sinus 440 Hz, fade
 * 20 ms) generowany w tescie - zero zewnetrznych plikow.
 */
import {Browser, expect, test} from '@playwright/test';
import {
    addContact,
    installPlaybackProbe,
    launchGameBrowser,
    openConversation,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    startPlayers,
} from './audit-helpers';

// ---------------- deterministyczny WAV (PCM 16-bit mono) ----------------

function makeWav(sampleRate: number, seconds: number): Buffer {
    const n = Math.round(sampleRate * seconds);
    const data = Buffer.alloc(n * 2);
    const fade = Math.round(sampleRate * 0.02); // 20 ms fade in/out - bez klikow
    for (let i = 0; i < n; i++) {
        let amp = 0.5;
        if (i < fade) amp *= i / fade;
        if (i > n - fade) amp *= (n - i) / fade;
        const s = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * amp * 32767);
        data.writeInt16LE(s, i * 2);
    }
    const head = Buffer.alloc(44);
    head.write('RIFF', 0);
    head.writeUInt32LE(36 + data.length, 4);
    head.write('WAVE', 8);
    head.write('fmt ', 12);
    head.writeUInt32LE(16, 16); // PCM chunk size
    head.writeUInt16LE(1, 20); // PCM
    head.writeUInt16LE(1, 22); // mono
    head.writeUInt32LE(sampleRate, 24);
    head.writeUInt32LE(sampleRate * 2, 28); // byte rate
    head.writeUInt16LE(2, 32); // block align
    head.writeUInt16LE(16, 34); // bits
    head.write('data', 36);
    head.writeUInt32LE(data.length, 40);
    return Buffer.concat([head, data]);
}

test.describe('arkszept e2e: glosowka z pliku (W10, domkniecie webkita)', () => {
    test.setTimeout(1_500_000);
    let browser: Browser;
    let P: Record<'A' | 'B', Player>;

    test.beforeAll(async () => {
        // bez fakeMedia: tor plikowy nie tyka mikrofonu; na webkicie i tak
        // nie ma fake mic, a na chromium/firefox niech jedzie zwykly launch
        browser = await launchGameBrowser({fakeMedia: false});
        P = (await startPlayers(browser, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ], {importZip: true})) as Record<'A' | 'B', Player>;
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta`).click({timeout: 15000});
        await pumpAll(P.A, P.B);
        await openConversation(P.B.page, 'Adam');
        await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 15000});
        await pumpAll(P.A, P.B);
        await installPlaybackProbe(P.B.page);
    });

    test.afterAll(async () => {
        if (browser) await browser.close();
    });

    test('glosowka z pliku 2.4 s: WAV -> podglad -> diet-Opus (codec 6) -> B odtwarza z energia', async () => {
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-audio-input`, {
            name: 'w10-opus.wav',
            mimeType: 'audio/wav',
            buffer: makeWav(16000, 2.4),
        });
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 30000});
        await expect(prev).toContainText('Wiadomość głosowa — podgląd');
        await expect(prev).toContainText('z pliku'); // sourceName w podgladzie
        await prev.locator('button:has-text("Wyślij")').click();
        // solo 2,4 s: drabinka wybiera diet-Opus (codec_id 6), atrybut na
        // replay w historii A dowodzi wyboru (jak w media.spec.ts)
        await expect(
            P.A.page.locator(`${POPUP} .arkszept-vos-replay`).first()
        ).toHaveAttribute('data-vos-codec', '6', {timeout: 15000});
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('wiadomość głosowa');
        }, {timeout: 30000}).toBe(true);
        // B gra - probe na createBufferSource: dlugosc ~2.4 s @48k po upsamplu
        // WASM, energia z sinusa 440 Hz (na webkicie playWebm spada na
        // demux+dekoder WASM po bledzie decodeAudioData - tor Safari)
        await expect.poll(async () => {
            const played: Array<{sampleRate: number; length: number; rms: number}> =
                await P.B.page.evaluate(() => (window as any).__playedAudio);
            return played.some((p) => p.length > 10000 && p.rms > 0.001);
        }, {timeout: 20000}).toBe(true);
    });

    test('glosowka z pliku 8 s: fala 4.0.19 znosci prog 2,6 s — diet-Opus (codec 6), B gra w pelnym pasmie', async () => {
        const playedBefore = await P.B.page.evaluate(() => (window as any).__playedAudio.length);
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-audio-input`, {
            name: 'w10-dluga.wav',
            mimeType: 'audio/wav',
            buffer: makeWav(16000, 8),
        });
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 60000});
        // fala 4.0.19: encodeOpusWebm liczy sie ZAWSZE (przed fala próg
        // ~2,6 s odcinal Opusa i pchal plik w Codec2 8 kHz); 8 s solo
        // (12 802 B diety) miesci sie w budzecie 6 linii (13 980 B) ->
        // diet-Opus z pełnym pasmem z 16 kHz, odtwarzanie w 48 kHz
        await expect(prev).toContainText('komunikatorowa', {timeout: 15000});
        await expect(prev).toContainText('8,0 s');
        await expect(prev).toContainText('z pliku');
        await prev.locator('button:has-text("Wyślij")').click();
        // .last() zamiast .first(): historia ma juz glosowke z testu 1
        // (tez codec 6) — .first() dalby falszywy green, gdyby ta wysylka
        // spadla z powrotem na Codec2
        await expect(
            P.A.page.locator(`${POPUP} .arkszept-vos-replay`).last()
        ).toHaveAttribute('data-vos-codec', '6', {timeout: 15000});
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('wiadomość głosowa (8,0 s)');
        }, {timeout: 30000}).toBe(true);
        // B gra - probe na createBufferSource: decodeAudioData w Chromium/
        // Firefox wypluwa PCM w probkowaniu AudioContexta (zaleznie od
        // urzadzenia 44,1 albo 48 kHz — CI daje 44,1k, stad > 8000 zamiast
        // === 48000 z pierwszej wersji testu); istotna asercja: pelne
        // pasmo (nie 8 kHz Codec2) + dlugosc ~8 s + energia sinusa
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            const all: Array<{sampleRate: number; length: number; rms: number}> =
                await P.B.page.evaluate(() => (window as any).__playedAudio);
            return all.slice(playedBefore).some((p) => p.sampleRate > 8000 && p.length > 200000 && p.rms > 0.001);
        }, {timeout: 30000}).toBe(true);
    });
});
