/**
 * arkszept E2E: media zaawansowane na PRAWDZIWYM kliencie - fala E7.
 * Do tej pory tylko vitest (arkszept-vos-file, arkszept-ios-prod-adapter,
 * arkszept-vos, arkszept-ios).
 *
 * - glos z pliku WAV: realny decodeAudioData przegladarki; na webkit
 *   (brak MediaRecorder w buildzie PW) to PRAWDZIWA sciezka Safari z
 *   decyzji 23 (libopus-WASM + mux webm.js)
 * - szczeble codec2 2400 (i cap nagrania telepatii) na zywym torze
 *   (wymuszenie braku webm)
 * - drabinka AVIF na zywym WASM (zaszumiony PNG -> zjazd po szczeblach)
 *   i twardy odrzut obrazu za ciezkiego na wszystkie szczeble
 * - caption (glos+obraz), limit 100 B
 * - TTL obrazu (placeholder -> klik odslania)
 * - cooldown IoS (120 s, persist, clampy), wipe wpisow obrazow,
 *   IoS zawsze 1:1 (notka przy aktywnym multicast pickerze)
 *
 * Gracz A: Adam (Bartek + Czeslaw), B: Bartek, C: Czeslaw.
 */
import {Browser, expect, test} from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
    addContact,
    arkszeptEngine,
    clearVosCooldown,
    clickMenuItem,
    installPlaybackProbe,
    launchGameBrowser,
    openConversation,
    openPopup,
    Player,
    POPUP,
    popupHistoryText,
    pumpAll,
    rebootPlayer,
    sentWhisperCount,
    startPlayers,
} from './audit-helpers';

const COOLDOWN_KEY = 'arkszept.v3.ios.cooldown';

// nosnik telepatii (cap 2 linie = 4640 B) — jedyny tor, na ktorym solo
// schodek 2400 jest osiagalny (wzorzec z telepatia.spec). Od 4.5.0
// drabinka nadawcza konczy sie na 2400 — 1300 zostal odbiorem tylko.
async function setBearerMedia2(page: Player['page'], bearer: 'Szept' | 'Telepatia'): Promise<void> {
    await page.locator(`${POPUP} .arkszept-bearer-chip`).click({timeout: 15000});
    await page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("${bearer}")`).click({timeout: 15000});
    await expect(page.locator(`${POPUP} .arkszept-bearer-chip`)).toContainText(bearer, {timeout: 15000});
}

// ---------------- WAV fixture (RIFF PCM16 mono) ----------------
function makeWav(seconds: number, amp = 0.5, freq = 440, rate = 44100): Buffer {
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

// ---------------- zaszumiony PNG (mulberry32, jak vitest prod adapter) ----------------
function crc32(buf: Buffer): number {
    let table: Int32Array | undefined;
    return (function crc(b: Buffer): number {
        if (!table) {
            table = new Int32Array(256);
            for (let n = 0; n < 256; n++) {
                let c = n;
                for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
                table[n] = c;
            }
        }
        let c = -1;
        for (let i = 0; i < b.length; i++) c = (c >>> 8) ^ table[(c ^ b[i]) & 0xff];
        return (c ^ -1) >>> 0;
    })(buf);
}
function pngChunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}
function mulberry32(a: number): () => number {
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function makeNoisyPng(w: number, h: number, amp: number, block: number, seed: number): Buffer {
    const bw = Math.ceil(w / block), bh = Math.ceil(h / block);
    const rnd = mulberry32(seed);
    const noise: number[][] = [];
    for (let i = 0; i < bw * bh; i++) noise.push([rnd(), rnd(), rnd()]);
    const raw = Buffer.alloc(h * (w * 4 + 1));
    for (let y = 0; y < h; y++) {
        const row = y * (w * 4 + 1);
        for (let x = 0; x < w; x++) {
            const i = row + 1 + x * 4;
            const n2 = noise[Math.floor(y / block) * bw + Math.floor(x / block)];
            raw[i] = Math.round((1 - amp) * ((x * 255) / w) + amp * n2[0] * 255);
            raw[i + 1] = Math.round((1 - amp) * ((y * 255) / h) + amp * n2[1] * 255);
            raw[i + 2] = Math.round((1 - amp) * (((x + y) * 255) / (w + h)) + amp * n2[2] * 255);
            raw[i + 3] = 255;
        }
    }
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 6;
    return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

function tmpFile(name: string, data: Buffer): string {
    const p = path.join(os.tmpdir(), name);
    fs.writeFileSync(p, data);
    return p;
}

async function pickImage(P: Record<'A' | 'B' | 'C', Player>, pngPath: string): Promise<void> {
    await P.A.page.evaluate((k) => localStorage.removeItem(k), COOLDOWN_KEY); // izolacja testowa
    await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 20000});
    await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, pngPath);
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

test.describe.serial('arkszept e2e: media zaawansowane (E7)', () => {
    test.setTimeout(2_700_000); // AVIF WASM na webkit: kilka prob encode po 30-60 s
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
        await installPlaybackProbe(P.B.page);
    });

    test.afterAll(async () => {
        if (browser2) await browser2.close();
    });

    test('01 glos z pliku WAV: realny decode, podglad ze zrodlem, B gra (webkit = sciezka Safari WASM)', async () => {
        const wav = tmpFile('arkszept-nuta.wav', makeWav(1.5));
        await P.A.page.locator(`${POPUP} .arkszept-tool-file`).click({timeout: 20000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-audio-input`, wav);
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 60000});
        await expect(prev).toContainText('z pliku: arkszept-nuta.wav');
        const played0 = (await P.B.page.evaluate(() => (window as any).__playedAudio.length)) as number;
        await prev.locator('button:has-text("Wyślij")').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('wiadomość głosowa');
        }, {timeout: 45000}).toBe(true);
        await expect.poll(async () => {
            const played: Array<{rms: number; length: number}> =
                await P.B.page.evaluate(() => (window as any).__playedAudio);
            return played.slice(played0).some((p) => p.rms > 0.001 && p.length > 5000);
        }, {timeout: 20000}).toBe(true);
    });

    test('01b glos z pliku WAV: stan przetwarzania widoczny od razu po picku (dekod + Opus)', async () => {
        // fala 4.0.21: dekod + trim + enkod Opus trwaja sekundy, a UI milczalo
        // od picku do podgladu. Kontrakt: .arkszept-vos-processing z tekstem
        // widoczny natychmiast po picku, znika gdy podglad gotowy. 14 s WAV
        // daje mierzalny czas pracy enkodera.
        await clearVosCooldown(P.A.page); // V6: cooldown z testu 01 blokuje file
        const wav = tmpFile('arkszept-nuta-proc.wav', makeWav(14));
        await P.A.page.locator(`${POPUP} .arkszept-tool-file`).click({timeout: 20000});
        // deterministyczna obserwacja: na szybkim workerze caly tor
        // (arrayBuffer + decode + Opus) konczy sie przed pierwszym pollem
        // Playwrighta (false-negative run 41330043644: elementu nie bylo
        // w DOM przez cale 3 s okna poll). Flaga vosProcessingFile +
        // renderHistory sa synchroniczne w handlerze — mutacja wstawienia
        // notki MUSI zostac zarejestrowana.
        await P.A.page.evaluate(() => {
            (window as any).__vosProcessingSeen = [] as string[];
            new MutationObserver(() => {
                document.querySelectorAll('.arkszept-vos-processing').forEach((el) => {
                    ((window as any).__vosProcessingSeen as string[]).push(el.textContent || '');
                });
            }).observe(document.body, {childList: true, subtree: true});
        });
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-audio-input`, wav);
        const proc = P.A.page.locator(`${POPUP} .arkszept-vos-processing`);
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 90000});
        await expect(proc, 'stan znika po pojawieniu sie podgladu').toHaveCount(0);
        const procNotes = await P.A.page.evaluate(() => (window as any).__vosProcessingSeen as string[]);
        expect(procNotes.some((t) => /Przetwarzanie/.test(t)),
            'tekst stanu przetwarzania (mutacja wstawienia)').toBe(true);
    });

    test('01c wysylka glosowki: przycisk Wyślij pokazuje zajętość podczas enkodu', async () => {
        // fala 4.0.21: po kliku Wyślij enkod Codec2 per wariant trwa, a
        // przycisk wygladal na zywy. Kontrakt: .arkszept-busy + disabled na
        // czas enkodu. 14 s WAV = enkod Opus 6k pelnego klipu — busy widoczny.
        await clearVosCooldown(P.A.page); // V6: cooldown z testu 01
        const wav = tmpFile('arkszept-nuta-busy.wav', makeWav(14));
        await P.A.page.locator(`${POPUP} .arkszept-tool-file`).click({timeout: 20000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-audio-input`, wav);
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 90000});
        const sendBtn = prev.locator('button:has-text("Wyślij")');
        // deterministyczna obserwacja stanu zajętości (wzór 01b/szarości):
        // na szybkim workerze cały enkod zamyka się w jednym zadaniu — poll
        // 20 ms zostaje z przodu lub z tyłu busy (RED run 41349261037
        // webkit-b: sawBusy=false, 2 attempty). MutationObserver rejestruje
        // mutacje atrybutów nawet gdy stan zdążył się cofnąć.
        await P.A.page.evaluate(() => {
            (window as any).__vosBusySeen = false;
            new MutationObserver((muts) => {
                for (const m of muts) {
                    const el = m.target as HTMLButtonElement;
                    if (el.tagName === 'BUTTON' &&
                        (el.disabled || el.classList.contains('arkszept-busy')))
                        (window as any).__vosBusySeen = true;
                }
            }).observe(document.body, {
                attributes: true, attributeFilter: ['class', 'disabled'], subtree: true,
            });
        });
        await sendBtn.click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('wiadomość głosowa');
        }, {timeout: 45000}).toBe(true);
        expect(await P.A.page.evaluate(() => (window as any).__vosBusySeen as boolean),
            'przycisk Wyślij pokazuje stan zajętości podczas enkodu').toBe(true);
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('wiadomość głosowa');
        }, {timeout: 45000}).toBe(true);
    });

    test('01d odsłuch podglądu głosówki: przycisk Odtwórz pokazuje zajętość podczas przygotowania', async () => {
        // fala 4.0.21: odsłuch słyszysz-to-co-odbiorca = enkod + dekod Codec2
        // przed odtworzeniem — bez zadnego znaku w UI. Kontrakt: .arkszept-busy
        // na przycisku Odtwórz na czas przygotowania.
        await clearVosCooldown(P.A.page); // V6: cooldown z testu 01c
        const wav = tmpFile('arkszept-nuta-play.wav', makeWav(14));
        await P.A.page.locator(`${POPUP} .arkszept-tool-file`).click({timeout: 20000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-audio-input`, wav);
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 90000});
        const playBtn = prev.locator('button:has-text("Odtwórz")');
        // ten sam deterministyczny wzor co 01c (obserwacja, nie poll)
        await P.A.page.evaluate(() => {
            (window as any).__vosPlayBusySeen = false;
            new MutationObserver((muts) => {
                for (const m of muts) {
                    const el = m.target as HTMLButtonElement;
                    if (el.tagName === 'BUTTON' &&
                        (el.disabled || el.classList.contains('arkszept-busy')))
                        (window as any).__vosPlayBusySeen = true;
                }
            }).observe(document.body, {
                attributes: true, attributeFilter: ['class', 'disabled'], subtree: true,
            });
        });
        await playBtn.click();
        await expect(playBtn, 'przycisk zwalnia po przygotowaniu').not.toBeDisabled({timeout: 90000});
        expect(await P.A.page.evaluate(() => (window as any).__vosPlayBusySeen as boolean),
            'przycisk Odtwórz pokazuje zajętość podczas przygotowania').toBe(true);
        // sprzatanie: otwarty podglad zostawial vosPreview, a guard
        // vosProcessAudioFile (vosPreview || vosRecording) blokowal picki
        // w testach 02+ — status pusty, timeout (RED: run 41336095781,
        // media2 02 cicha WAV)
        await prev.locator('button:has-text("Anuluj")').click();
        await expect(P.A.page.locator(`${POPUP} .arkszept-vos-preview`)).toHaveCount(0);
    });

    test('02 cicha WAV: "Za cicho - plik nie zawiera slyszalnego dzwieku", zero podgladu', async () => {
        // V6: test 01 wyslal glosowke i odpalil cooldown 120 s - zdejmujemy
        await clearVosCooldown(P.A.page);
        const wav = tmpFile('arkszept-cisza.wav', makeWav(1.0, 0.0));
        await P.A.page.locator(`${POPUP} .arkszept-tool-file`).click({timeout: 20000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-audio-input`, wav);
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Za cicho — plik nie zawiera słyszalnego dźwięku', {timeout: 30000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-vos-preview`)).toHaveCount(0);
    });

    test('03 smieci zamiast audio: format nieobslugiwany, zero podgladu i wysylki', async () => {
        await clearVosCooldown(P.A.page); // V6: cooldown z testu 01
        const junk = tmpFile('arkszept-smieci.mp3', Buffer.from('to nie jest audio w ogole, tylko tekst'.repeat(20)));
        const sent0 = await sentWhisperCount(P.A.page);
        await P.A.page.locator(`${POPUP} .arkszept-tool-file`).click({timeout: 20000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-audio-input`, junk);
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Format nieobsługiwany', {timeout: 30000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-vos-preview`)).toHaveCount(0);
        await pumpAll(P.A, P.B);
        expect(await sentWhisperCount(P.A.page), 'zero wysylek').toBe(sent0);
    });

    test('04 plik 20 s: solo przyciety do 8,7 s (podloga 12k), notka + jakosc komunikatorowa', async () => {
        // 4.6.0: cap pliku solo = cap podlogi plikowej (rung 12k) z budzetu
        // 6 linii = 8 720 ms — plik 20 s przycinany z notka, jakosc
        // "komunikatorowa" (12k, profil AUDIO); asercja przeciw regresji
        // do v1.8 (cap 30 s bez ciecia) i do capu 16,4 s (rung 6k, 4.5.0)
        await clearVosCooldown(P.A.page); // V6: cooldown z testu 01
        const wav = tmpFile('arkszept-dlugie.wav', makeWav(20));
        await P.A.page.locator(`${POPUP} .arkszept-tool-file`).click({timeout: 20000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-audio-input`, wav);
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 90000});
        await expect(prev).toContainText('8,7 s');
        await expect(prev).toContainText('przycięte do 9 s');
        await expect(prev).toContainText('komunikatorowa');
        await prev.locator('button:has-text("Anuluj")').click();
    });

    test('05 codec2 2400 na solo-tele (cap 2 linii v1.8): nagranie ~13 s, B gra w 8 kHz', async () => {
        test.skip(arkszeptEngine() === 'webkit',
            'PW-webkit: brak fake mic (sonda E0); tor plikowy pokrywa sciezke Safari');
        // v1.8: solo-szept ma budzet 6 linii (13980 B) - schodek 2400 jest
        // solo nieosiagalny (30 s x 400 B/s = 12000 B <= 13980 B). Schodek
        // wraca na telepatii (cap 2 linie = 4640 B): 3200 odpada przy
        // t > 11.6 s, 2400 (300 B/s) wchodzi dla t <= 15.5 s -> okno 13 s.
        await setBearerMedia2(P.A.page, 'Telepatia');
        await clearVosCooldown(P.A.page); // V6
        // wymuszenie toru codec2: MediaRecorder.isTypeSupported -> false
        await P.A.page.evaluate(() => {
            const w = window as any;
            if (w.MediaRecorder) w.MediaRecorder.isTypeSupported = () => false;
        });
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 15000});
        await P.A.page.waitForTimeout(13000);
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click();
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 60000});
        await expect(prev).toContainText('radiowa'); // 2400 = "radiowa"
        await expect(prev).not.toContainText('dobra radiowa'); // 3200 byloby "dobra radiowa"
        const played0 = (await P.B.page.evaluate(() => (window as any).__playedAudio.length)) as number;
        await prev.locator('button:has-text("Wyślij")').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            const played: Array<{sampleRate: number; length: number}> =
                await P.B.page.evaluate(() => (window as any).__playedAudio);
            return played.slice(played0).some((p) => p.sampleRate === 8000 && p.length > 100000);
        }, {timeout: 45000}).toBe(true);
        await setBearerMedia2(P.A.page, 'Szept');
    });

    test('06 cap nagrania telepatii (15,5 s) tnie ~17 s: "radiowa" (2400), B dekoduje', async () => {
        test.skip(arkszeptEngine() === 'webkit', 'PW-webkit: brak fake mic (sonda E0)');
        // 4.5.0: drabinka nadawcza konczy sie na 2400 (1300 wypadl — odbior
        // tylko). Cap nagrania tele = cap najgorszego rungu budzetu 4640 B
        // = 15 460 ms. Nagranie ~17 s: twardy stop przycina do 15,5 s;
        // 2400 = 773 x 6 = 4638 B <= 4640 wchodzi na styk.
        await setBearerMedia2(P.A.page, 'Telepatia');
        await clearVosCooldown(P.A.page); // V6
        // wymuszenie toru codec2: MediaRecorder.isTypeSupported -> false
        await P.A.page.evaluate(() => {
            const w = window as any;
            if (w.MediaRecorder) w.MediaRecorder.isTypeSupported = () => false;
        });
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 15000});
        // twardy stop 15 460 ms zamyka nagranie sam — drugi klik mic
        // zaczalby NOWE nagranie, wiec tylko czekamy na podglad
        await P.A.page.waitForTimeout(17000);
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 60000});
        await expect(prev).toContainText('radiowa'); // 2400 = "radiowa"
        await expect(prev).not.toContainText('dobra radiowa'); // 3200 byloby "dobra radiowa"
        await expect(prev).not.toContainText('radiowa taktyczna'); // 1300 poza drabinka
        const played0 = (await P.B.page.evaluate(() => (window as any).__playedAudio.length)) as number;
        await prev.locator('button:has-text("Wyślij")').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            const played: Array<{sampleRate: number; length: number}> =
                await P.B.page.evaluate(() => (window as any).__playedAudio);
            // 15 460 ms @8k = 123 680 probek po przycieciu
            return played.slice(played0).some((p) => p.sampleRate === 8000 && p.length > 120000);
        }, {timeout: 45000}).toBe(true);
        await setBearerMedia2(P.A.page, 'Szept');
    });

    test('06b odtworzenie odebranej glosowki: przycisk Odtwórz ponownie pokazuje zajętość', async () => {
        // fala 4.0.21: replay dekoduje bitstream (codec2 ~16 s audio z testu
        // 06) przed odtworzeniem — bez znaku w UI. Kontrakt: .arkszept-busy
        // na czas dekodu. MUSI isc przed testem 12 (wipe 'Wyczyść rozmowę'
        // kasuje historie B wraz z wpisem glosowym — RED run 41340855939:
        // .arkszept-vos-replay nie istnial, timeout 30 s.
        await openPopup(P.B.page);
        const replay = P.B.page.locator(`${POPUP} .arkszept-vos-replay`).first();
        await replay.waitFor({state: 'visible', timeout: 30000});
        await replay.click();
        let sawBusy = false;
        for (let i = 0; i < 150 && !sawBusy; i++) {
            if (await replay.evaluate(
                (el) => (el as HTMLButtonElement).disabled || el.classList.contains('arkszept-busy'),
            ).catch(() => false)) sawBusy = true;
            else await P.B.page.waitForTimeout(20);
        }
        expect(sawBusy, 'replay pokazuje stan zajętości podczas dekodu').toBe(true);
    });


    test('07 drabinka AVIF na zywym WASM: zaszumiony PNG zjezdza ponizej 800 px', async () => {
        // 900x675, amp 0.6, block 6, seed 42 - jak w vitest prod adapterze;
        // na zywym canvasie downscale jest GLADKI (mniej entropii), wiec
        // asertujemy SAM ZJAZD (dims < 800), nie sztywny szczebel
        const png = tmpFile('arkszept-szum.png', makeNoisyPng(900, 675, 0.6, 6, 42));
        await pickImage(P, png);
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 180000}); // kilka prob encode WASM
        // progressive preview 4.0.21: kontener widoczny od razu ze stanem
        // "Enkodowanie" — "AVIF" pojawia sie dopiero po calej drabince;
        // na firefoksie szum 900x675 koduje sie nawet minuty (RED run
        // 41359628208 firefox: timeout 15 s w stanie "Enkodowanie obrazu…",
        // 5/5 polli). Timeout jak w tescie progressive (240 s).
        await expect(prev).toContainText('AVIF', {timeout: 240_000});
        const meta = (await prev.textContent()) ?? '';
        const m = meta.match(/(\d+)×(\d+)/);
        expect(m, 'meta z wymiarami').toBeTruthy();
        expect(parseInt(m![1]), 'zjazd ponizej 800 px po szerokosci').toBeLessThan(800);
        await prev.locator('.arkszept-ios-send').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            const thumb = P.B.page.locator(`${POPUP} .arkszept-img-thumb`).last();
            if (!(await thumb.count())) return false;
            return thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);
        }, {timeout: 60000}).toBe(true);
    });

    test('08 obraz za ciezki na wszystkie szczeble: twardy odrzut, zero wysylki', async () => {
        // amp 1.0 block 3 seed 7: kalibracja prawdziwym WASM - nawet
        // 400q30 = 19846 B > budzet 13977 B (wszystkie szczeble odpadaja)
        const png = tmpFile('arkszept-ciezki.png', makeNoisyPng(1000, 750, 1.0, 3, 7));
        const sent0 = await sentWhisperCount(P.A.page);
        await pickImage(P, png);
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Obraz jest za duży', {timeout: 240000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-ios-preview`)).toHaveCount(0);
        await pumpAll(P.A, P.B);
        expect(await sentWhisperCount(P.A.page), 'zero ramek przy odrzucie').toBe(sent0);
    });

    test('09 caption na obrazie i glosowce; caption > 100 B blokuje Wyslij', async () => {
        const png = tmpFile('arkszept-caption.png', makeNoisyPng(64, 48, 0.2, 8, 1));
        await pickImage(P, png);
        let prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 120000});
        await prev.locator('.arkszept-ios-caption').fill('mapa dojscia');
        await prev.locator('.arkszept-ios-send').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('mapa dojscia');
        }, {timeout: 60000}).toBe(true);
        // caption > 100 B: przycisk disabled (fix E7 - licznik sie przelicza na zywo)
        await pickImage(P, png);
        prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 120000});
        await prev.locator('.arkszept-ios-caption').fill('z'.repeat(120));
        await expect(prev.locator('.arkszept-ios-send'), 'ponad 100 B blokuje wysylke').toBeDisabled({timeout: 15000});
        await prev.locator('button:has-text("Anuluj")').click();
    });

    test('10 TTL obrazu: u B placeholder, klik odslania miniature', async () => {
        await P.A.page.locator(`${POPUP} .arkszept-tool-ttl`).click({timeout: 15000});
        await P.A.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: '30 sekund'}).click();
        await P.A.page.locator(`${POPUP} .arkszept-help-back`).click();
        const png = tmpFile('arkszept-ttl.png', makeNoisyPng(64, 48, 0.2, 8, 2));
        await pickImage(P, png);
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 120000});
        await prev.locator('.arkszept-ios-send').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('Znikająca wiadomość');
        }, {timeout: 60000}).toBe(true);
        await P.B.page.locator(`${POPUP} .arkszept-msg-timed`).last().click();
        const thumb = P.B.page.locator(`${POPUP} .arkszept-img-thumb`).last();
        await expect.poll(async () =>
            thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
        {timeout: 30000}).toBe(true);
        await P.A.page.locator(`${POPUP} .arkszept-ttl-chip`).click();
        await P.A.page.locator(`${POPUP} .arkszept-ttl-item`, {hasText: 'Wyłączone'}).click();
        await P.A.page.locator(`${POPUP} .arkszept-help-back`).click();
    });

    test('11 cooldown IoS: drugi obraz disabled z odliczaniem; persist; clampy', async () => {
        const png = tmpFile('arkszept-cd.png', makeNoisyPng(64, 48, 0.2, 8, 3));
        await pickImage(P, png);
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 120000});
        await prev.locator('.arkszept-ios-send').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('obraz');
        }, {timeout: 60000}).toBe(true);
        // cooldown aktywny (decyzja 28: timestamp PRZED pierwszym fragmentem)
        const imgBtn = P.A.page.locator(`${POPUP} .arkszept-tool-img`);
        await expect(imgBtn, 'img disabled podczas cooldownu').toBeDisabled({timeout: 15000});
        const title = await imgBtn.getAttribute('title');
        expect(title, 'odliczanie w tooltipie').toMatch(/Kolejny obraz za \d+:\d{2}/);
        // clamp: timestamp z przyszlosci -> pelne 120 s (Date.now()+10 min)
        await P.A.page.evaluate((k) => localStorage.setItem(k, String(Date.now() + 600_000)), COOLDOWN_KEY);
        await rebootPlayer(P.A.page, 'Adam'); // persist po reboocie (pelny boot)
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-img`)).toBeDisabled({timeout: 20000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-img`))
            .toHaveAttribute('title', /Kolejny obraz za 2:00/, {timeout: 20000});
        // uszkodzona wartosc -> brak cooldownu
        await P.A.page.evaluate((k) => localStorage.setItem(k, 'nie-liczba'), COOLDOWN_KEY);
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        await expect(P.A.page.locator(`${POPUP} .arkszept-tool-img`),
            'uszkodzony timestamp = brak cooldownu').toBeEnabled({timeout: 20000});
        await P.A.page.evaluate((k) => localStorage.removeItem(k), COOLDOWN_KEY);
    });

    test('12 wipe kasuje wpisy obrazow z historii B', async () => {
        const png = tmpFile('arkszept-wipe.png', makeNoisyPng(64, 48, 0.2, 8, 4));
        const thumbs0 = await P.B.page.locator(`${POPUP} .arkszept-img-thumb`).count();
        await pickImage(P, png);
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 120000});
        await prev.locator('.arkszept-ios-send').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return await P.B.page.locator(`${POPUP} .arkszept-img-thumb`).count();
        }, {timeout: 120000}).toBe(thumbs0 + 1);
        await clickMenuItem(P.A.page, 'Wyczyść rozmowę');
        await P.A.page.locator(`${POPUP} .arkszept-menu .arkszept-wipe-yes`).click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('Historia wyczyszczona');
        }, {timeout: 30000}).toBe(true);
        await expect(P.B.page.locator(`${POPUP} .arkszept-img-thumb`)).toHaveCount(0);
    });

    test('13 IoS zawsze 1:1: aktywny picker multicastu ignorowany z notka', async () => {
        await P.A.page.locator(`${POPUP} .arkszept-do-btn`).click({timeout: 15000});
        for (const n of ['Bartek', 'Czeslaw']) {
            const cb = P.A.page.locator(`${POPUP} .arkszept-pick-item:has-text("${n}") input[type=checkbox]`);
            if (!(await cb.isChecked())) await cb.check();
        }
        if (await P.A.page.locator(`${POPUP} .arkszept-picker`).isVisible().catch(() => false)) {
            await P.A.page.keyboard.press('Escape');
        }
        const png = tmpFile('arkszept-11.png', makeNoisyPng(64, 48, 0.2, 8, 5));
        await pickImage(P, png);
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 120000});
        await expect(prev.locator('.arkszept-ios-note'))
            .toContainText('Obrazy wysyłasz zawsze do jednej osoby');
        await prev.locator('.arkszept-ios-send').click();
        await expect.poll(async () => {
            await pumpAll(P.A, P.B, P.C);
            const b = await P.B.page.locator(`${POPUP} .arkszept-img-thumb`).count();
            const c = (await popupHistoryText(P.C.page)).includes('obraz');
            return b > 0 && !c;
        }, {timeout: 60000}).toBe(true);
        expect(await popupHistoryText(P.C.page), 'C nic nie dostal').not.toContain('obraz');
        // reset pickera
        await P.A.page.locator(`${POPUP} .arkszept-do-btn`).click({timeout: 15000});
        for (const n of ['Bartek', 'Czeslaw']) {
            const cb = P.A.page.locator(`${POPUP} .arkszept-pick-item:has-text("${n}") input[type=checkbox]`);
            if (await cb.isChecked()) await cb.uncheck();
        }
        if (await P.A.page.locator(`${POPUP} .arkszept-picker`).isVisible().catch(() => false)) {
            await P.A.page.keyboard.press('Escape');
        }
    });

    test('14 uszkodzony plik obrazu: format nieobslugiwany, zero podgladu', async () => {
        const junk = tmpFile('arkszept-zepsuty.png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]));
        await pickImage(P, junk);
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Format nieobsługiwany — nie da się zdekodować obrazu', {timeout: 30000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-ios-preview`)).toHaveCount(0);
    });
});
