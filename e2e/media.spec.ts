/**
 * E2E mediów arkszept na PRAWDZIWYM kliencie Dargoth/Delwing (luka: do tej
 * pory media byly testowane tylko w vitest na syntetycznym sprzecie).
 *
 * Glos: Chromium z --use-fake-device-for-media-stream (faktyczny tor
 * getUserMedia -> ScriptProcessor -> PCM; kodek wybiera drabinka
 * nosnika/budzetu: dieta-Opus (WASM) na Szept, Codec2 na Telepatia ->
 * drut -> u B natywne decodeAudioData lub WASM decode -> AudioContext).
 * Odtwarzanie u B weryfikuje sonda na AudioContext.prototype (buffer
 * wrzucony do createBufferSource.start z energia i dlugoscia nagrania).
 *
 * Obraz: prawdziwy PNG generowany w tescie -> input pliku -> decodeImage
 * (natywny createImageBitmap) -> AVIF z WASM -> drut -> u B <img> z blob:
 * URL dekodowany przez NATYWNY pipeline przegladarki (naturalWidth).
 *
 * Spec sam uruchamia OSOBNA przegladarke z flagami fake-media (wspoldzielona
 * z konfiga nie ma tych flag). Wymaga ARKSZEPT_ZIP_PATH jak reszta zestawu.
 */
import {Browser, expect, test} from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
    AUDIT_DIR,
    addContact,
    arkszeptEngine,
    clearVosCooldown,
    installPlaybackProbe,
    launchGameBrowser,
    openConversation,
    openPopup,
    Player,
    POPUP,
    sendCmd,
    popupHistoryText,
    pumpAll,
    rebootPlayer,
    startPlayers,
} from './audit-helpers';

// Launcher macierzy przegladarek (fala E0) jest wspolny:
// audit-helpers.launchGameBrowser (silnik wg projektu, fake media na
// chromium/firefox; webkit bez fake mic - test glosu skipuje sie nizej).

// przelacz nosnik kontaktu chipem w naglowku rozmowy (wzorzec telepatia.spec)
async function setBearerMedia(page: Player['page'], bearer: 'Szept' | 'Telepatia'): Promise<void> {
    await page.locator(`${POPUP} .arkszept-bearer-chip`).click({timeout: 15000});
    await page.locator(`${POPUP} .arkszept-bearer-menu .arkszept-menu-item:has-text("${bearer}")`).click({timeout: 15000});
    await expect(page.locator(`${POPUP} .arkszept-bearer-chip`)).toContainText(bearer, {timeout: 15000});
}

// animowany GIF 48x36, 2 klatki (Pillow, seed wzorzec gradient+prostokat)
const ANIMATED_GIF_B64 = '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';

// ---------------- minimalny PNG (RGBA, filter 0) ----------------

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

function makePng(size: number): Buffer {
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    const raw = Buffer.alloc(size * (size * 4 + 1));
    for (let y = 0; y < size; y++) {
        const row = y * (size * 4 + 1);
        for (let x = 0; x < size; x++) {
            const i = row + 1 + x * 4;
            raw[i] = Math.round((x * 255) / size);
            raw[i + 1] = Math.round((y * 255) / size);
            raw[i + 2] = 128;
            raw[i + 3] = 255;
        }
    }
    return Buffer.concat([
        sig,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', zlib.deflateSync(raw)),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

function makeSolidPng(width: number, height: number): Buffer {
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const raw = Buffer.alloc(height * (width * 4 + 1));
    for (let y = 0; y < height; y++) {
        const row = y * (width * 4 + 1);
        for (let x = 0; x < width; x++) raw[row + 4 + x * 4] = 255;
    }
    return Buffer.concat([
        sig,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', zlib.deflateSync(raw)),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

function makeHeaderOnlyPng(width: number, height: number): Buffer {
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IEND', Buffer.alloc(0))]);
}

// pseudo-fotka: gradient z domieszka blokowego szumu (mulberry32) — ten
// sam charakter materiału co fixture vitest (amp 0.6, block 6, seed 42):
// kompresuje sie na tyle dobrze, ze na starej 7-rungowej drabince
// (do 400q30) wchodzi w budzet 6 linii, a na nowej kolor schodzi nizej
// niz szarosc (kolor > szarosc w entropii).
function makeNoisePng(w: number, h: number, seed: number): Buffer {
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    let a = seed | 0;
    const rnd = () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const amp = 0.6;
    const block = 6;
    const bw = Math.ceil(w / block), bh = Math.ceil(h / block);
    const noise: number[][] = [];
    for (let i = 0; i < bw * bh; i++) noise.push([rnd(), rnd(), rnd()]);
    const raw = Buffer.alloc(h * (w * 4 + 1));
    for (let y = 0; y < h; y++) {
        const row = y * (w * 4 + 1);
        for (let x = 0; x < w; x++) {
            const i = row + 1 + x * 4;
            const n = noise[Math.floor(y / block) * bw + Math.floor(x / block)];
            raw[i] = Math.round((1 - amp) * ((x * 255) / w) + amp * n[0] * 255);
            raw[i + 1] = Math.round((1 - amp) * ((y * 255) / h) + amp * n[1] * 255);
            raw[i + 2] = Math.round((1 - amp) * (((x + y) * 255) / (w + h)) + amp * n[2] * 255);
            raw[i + 3] = 255;
        }
    }
    return Buffer.concat([
        sig,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', zlib.deflateSync(raw)),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

// ---------------- sonda odtwarzania ----------------

// sonda odtwarzania (installPlaybackProbe) przeniesiona do audit-helpers
// (fala E6: wspoldzielona z mute.spec.ts)

test.describe('arkszept e2e: glos i obraz na zywym kliencie (fake mic)', () => {
    test.setTimeout(1_500_000);
    let browser2: Browser;
    let P: Record<'A' | 'B', Player>;

    test.beforeAll(async () => {
        browser2 = await launchGameBrowser({fakeMedia: true});
        P = (await startPlayers(browser2, [
            ['A', 'Adam', 'adama', 'adamowi'],
            ['B', 'Bartek', 'bartka', 'bartkowi'],
        ], {importZip: true})) as Record<'A' | 'B', Player>;
        await addContact(P.A.page, 'Bartek', 'bartka', 'bartkowi');
        await addContact(P.B.page, 'Adam', 'adama', 'adamowi');
        // parowanie: CTA Sparuj -> pompa -> Akceptuj w banerze u B -> pompa
        await P.A.page.locator(`${POPUP} .arkszept-empty-cta`).click({timeout: 15000});
        await pumpAll(P.A, P.B);
        await openConversation(P.B.page, 'Adam');
        await P.B.page.locator(`${POPUP} .arkszept-banner button:has-text("Akceptuj")`).click({timeout: 15000});
        await pumpAll(P.A, P.B);
        await installPlaybackProbe(P.B.page);
    });

    test.afterAll(async () => {
        if (browser2) await browser2.close();
    });

    test('glos: fake mikrofon -> nagranie -> podglad -> drut -> B odtwarza z energia', async () => {
        test.skip(arkszeptEngine() === 'webkit',
            'PW-webkit: brak fake mic i MediaRecorder (sonda E0 2026-09-22); tor Safari pokrywa vitest prod-adapter');
        // start nagrywania (fake-ui auto-akceptuje permission prompt)
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click({timeout: 15000});
        // status "Nagrywanie…" potwierdza, ze getUserMedia przeszlo
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 15000});
        await P.A.page.waitForTimeout(2500); // ~2,5 s tonu z fake urzadzenia
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click();
        // podglad glosowki (trim+drabinka przeszly - ton fake-mic ma energie)
        const prev = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev.waitFor({state: 'visible', timeout: 20000});
        await expect(prev).toContainText('Wiadomość głosowa — podgląd');
        await prev.locator('button:has-text("Wyślij")').click();
        // W6: nagranie ~2,5 s jedzie diet-Opusem (codec_id 6) - atrybut
        // na przycisku replay w historii A udowadnia wybor drabinki
        await expect(
            P.A.page.locator(`${POPUP} .arkszept-vos-replay`).first()
        ).toHaveAttribute('data-vos-codec', '6', {timeout: 15000});
        // pump w petli polla (wyscig: encode WASM po kliku moze nie zdazyc
        // przed jednorazowym pumpAll - firefox E0 2026-09-22: wpis u B nigdy
        // nie docieral, bo relay nie byl pompowany podczas oczekiwania)
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            return (await popupHistoryText(P.B.page)).includes('wiadomość głosowa');
        }, {timeout: 30000}).toBe(true);
        await expect.poll(async () => {
            const played: Array<{sampleRate: number; length: number; rms: number}> =
                await P.B.page.evaluate(() => (window as any).__playedAudio);
            return played.some((p) => p.length > 10000 && p.rms > 0.001);
        }, {timeout: 20000}).toBe(true);
        const played = await P.B.page.evaluate(() => (window as any).__playedAudio);
        fs.writeFileSync(
            path.join(AUDIT_DIR, 'media-voice-playback.json'),
            JSON.stringify(played, null, 2),
        );

        // V6: pierwsza wysylka odpalila cooldown 120 s - test wysyla druga
        // glosowke, wiec cooldown zdejmujemy recznie (wzorzec jak w unitach)
        await clearVosCooldown(P.A.page);
        // drugi szczebel: mic-diet liczy diete deterministycznie z PCM przez
        // WASM — wylacznik przegladarkowy (isTypeSupported) jest martwy.
        // Kontrolowany spadek na Codec2: nośnik telepatia — budzet 2 linie
        // (4640 B) odrzuca diete > 4,64 s; w przegladarce oznacza to
        // inicjalizacje WASM codec2 u A (encode) i u B (decode) - przed
        // fixem locateFile ten tor rzucal Invalid URL (blob: base).
        await setBearerMedia(P.A.page, 'Telepatia');
        const playedBefore = await P.B.page.evaluate(() => (window as any).__playedAudio.length);
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click({timeout: 15000});
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`)).toContainText('Nagrywanie', {timeout: 15000});
        // 6 s: start audio na obciazonym runnerze CI zjada czesc okna
        // (flak w run 35721445070: 2.5 s okno -> nagranie < 2 s -> prog
        // 16000 probek nie osiagniety). 6 s: dieta odpada (budzet tele
        // 4640 B), 3200 wchodzi (300 ramek x 8 B = 2400 <= 4640).
        await P.A.page.waitForTimeout(6000);
        await P.A.page.locator(`${POPUP} .arkszept-tool-mic`).click();
        const prev2 = P.A.page.locator(`${POPUP} .arkszept-vos-preview`);
        await prev2.waitFor({state: 'visible', timeout: 20000});
        // etykieta jakosci dla Codec2 3200 (CODEC_LABELS z vos.js)
        await expect(prev2).toContainText('dobra radiowa', {timeout: 15000});
        await prev2.locator('button:has-text("Wyślij")').click();
        // B: codec2 gra przez playPcm w 8 kHz (Opus gral w ~48 kHz);
        // pump w pollu - jak wyzej (wyscig encode vs jednorazowy pumpAll)
        await expect.poll(async () => {
            await pumpAll(P.A, P.B);
            const all: Array<{sampleRate: number; length: number; rms: number}> =
                await P.B.page.evaluate(() => (window as any).__playedAudio);
            return all.slice(playedBefore).some((p) => p.sampleRate === 8000 && p.length > 16000 && p.rms > 0.001);
        }, {timeout: 30000}).toBe(true);
        // powrot na Szept: kolejne testy ('obraz') wspoldziela graczy P
        await setBearerMedia(P.A.page, 'Szept');
    });

    test('obraz: PNG -> decodeImage -> AVIF WASM -> drut -> <img> dekodowany natywnie u B', async () => {
        const png = makePng(64);
        const pngPath = path.join(os.tmpdir(), 'arkszept-e2e-test.png');
        fs.writeFileSync(pngPath, png);
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 15000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, pngPath);
        // podglad z realnym enkodem AVIF (WASM w przegladarce)
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 60000});
        await expect(prev).toContainText('AVIF');
        await prev.locator('.arkszept-ios-send').click();
        await pumpAll(P.A, P.B);
        // B: miniatura z blob: URL, NATYWNIE zdekodowana (naturalWidth = 64)
        const thumb = P.B.page.locator(`${POPUP} .arkszept-img-thumb`).first();
        await thumb.waitFor({state: 'visible', timeout: 30000});
        await expect.poll(async () =>
            thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0 ? img.naturalWidth : 0),
        {timeout: 30000}).toBe(64);
        const src = await thumb.getAttribute('src');
        expect(src?.startsWith('blob:'), 'miniatura z blob: URL (createObjectURL)').toBe(true);
        await P.B.page.screenshot({path: path.join(AUDIT_DIR, 'media-image-received.png')});
    });

    test('obraz: resize dekodera ogranicza RGBA, a limit naglowka poprzedza dekoder', async () => {
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.evaluate(() => localStorage.removeItem('arkszept.v3.ios.cooldown'));
        await P.A.page.evaluate(() => {
            const w = window as any;
            w.__iosDecode515 = {bitmapCalls: [], reads: []};
            w.createImageBitmap = new Proxy(w.createImageBitmap, {
                apply(target: typeof createImageBitmap, thisArg: unknown, args: unknown[]) {
                    w.__iosDecode515.bitmapCalls.push({options: args[1] ?? null});
                    return Reflect.apply(target, thisArg, args);
                },
            });
            const proto = CanvasRenderingContext2D.prototype;
            proto.getImageData = new Proxy(proto.getImageData, {
                apply(target: typeof proto.getImageData, thisArg: unknown, args: unknown[]) {
                    w.__iosDecode515.reads.push({width: args[2], height: args[3]});
                    return Reflect.apply(target, thisArg, args);
                },
            });
        });
        const widePath = path.join(os.tmpdir(), 'arkszept-e2e-decode-wide.png');
        fs.writeFileSync(widePath, makeSolidPng(2048, 64));
        await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 15000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, widePath);
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 60000});
        await expect(prev).toContainText('AVIF', {timeout: 60000});
        await expect(prev.locator('.arkszept-ios-meta')).toContainText('1024×32');
        const measured = await P.A.page.evaluate(() => (window as any).__iosDecode515);
        expect(measured.bitmapCalls[0].options).toEqual({
            resizeWidth: 1024,
            resizeHeight: 32,
            resizeQuality: 'high',
        });
        expect(measured.reads).toContainEqual({width: 1024, height: 32});
        expect(measured.reads).not.toContainEqual({width: 2048, height: 64});

        const oversizedPath = path.join(os.tmpdir(), 'arkszept-e2e-decode-oversized.png');
        fs.writeFileSync(oversizedPath, makeHeaderOnlyPng(16385, 1));
        await P.A.page.evaluate(() => {
            const audit = (window as any).__iosDecode515;
            audit.bitmapCalls.length = 0;
            audit.reads.length = 0;
            localStorage.removeItem('arkszept.v3.ios.cooldown');
        });
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, oversizedPath);
        await expect(P.A.page.locator(`${POPUP} .arkszept-status`))
            .toContainText('Obraz ma zbyt duże wymiary', {timeout: 15000});
        const rejected = await P.A.page.evaluate(() => (window as any).__iosDecode515);
        expect(rejected.bitmapCalls, 'limit naglowka przed natywnym dekoderem').toEqual([]);
        expect(rejected.reads, 'brak alokacji RGBA po odrzuceniu naglowka').toEqual([]);
    });

    test('obraz: checkbox skali szarosci — wyzszy rung niz kolor + persist (A3/1a)', async () => {
        // RED fala A3: na starym kodzie checkboxa .arkszept-ios-gray nie ma
        // w ogole — test pada na locie elementu. Plan A3: zdjecie-like
        // fixture, checkbox ON = etykieta z wyzszym maxDim niz w kolorze,
        // stan przezywa zamkniecie/otwarcie popupu (persist
        // arkszept.v3.ios.gray, klucz per postac).
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.evaluate(() => localStorage.removeItem('Adam:arkszept.v3.ios.gray'));
        // test koloru wysyla obraz -> cooldown 120 s blokuje kolejny pick
        await P.A.page.evaluate(() => localStorage.removeItem('arkszept.v3.ios.cooldown'));
        const pngPath = path.join(os.tmpdir(), 'arkszept-e2e-gray.png');
        // 900x675 (rozmiar zielony w calej erze 4.0.20): separacja rungow
        // gray > color zalezy od zawartosci — przy 1600x1200 czystego szumu
        // oba schodza na 480 (run 41336095781: expected > 480, received 480).
        // Obserwacja stanu "Enkodowanie" jest po mutacji (nie zalezy od
        // dlugosci enkodu), wiec nie ma powodu do wiekszego fixture.
        fs.writeFileSync(pngPath, makeNoisePng(900, 675, 42));
        const grayBox = P.A.page.locator(`${POPUP} .arkszept-ios-preview .arkszept-ios-gray`);
        const meta = P.A.page.locator(`${POPUP} .arkszept-ios-preview .arkszept-ios-meta`);
        const maxDimOf = async () => {
            const t = (await meta.textContent()) ?? '';
            // fala B4: meta finalna po kontrakcie "AVIF · 900×675 · jakość 40"
            // (szerokosc = rung dla krajobrazu; stary "px q" zostaje tylko
            // w etykiecie prowizorki WebP)
            const m = t.match(/AVIF · (\d+)×\d+ · jakość \d+/);
            if (!m) throw new Error('brak rungu w metapodgladzie: ' + t);
            return parseInt(m[1], 10);
        };

        await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 15000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, pngPath);
        await P.A.page.locator(`${POPUP} .arkszept-ios-preview`)
            .waitFor({state: 'visible', timeout: 60000});
        // 4.0.21 progressive preview: kontener widoczny od razu ze stanem
        // "Enkodowanie", checkbox .arkszept-ios-gray renderuje sie dopiero
        // PO enkodzie (early-return w renderIosPreview). Na webkicie enkod
        // 900x675 szumu przekracza 15 s — RED run 41349261037 (webkit-a,
        // oba attempty: element not found w 15 s). Asercja musi czekac na
        // pojawienie sie checkboxa tak dlugo jak na sam enkod.
        await expect(grayBox, 'default = kolor (checkbox odznaczony)').not.toBeChecked({timeout: 60000});
        // B4: checkbox renderuje sie juz przy prowizorce WebP (7K-B1), wiec
        // widocznosc elementu NIE oznacza finalnego enkodu — czekamy na
        // finalna etykiete zanim odczytamy rung (meta prowizorki nie ma
        // wzorca "AVIF · WxH · jakosc", maxDimOf rzucilby; RED dg E2E
        // run 41490147631 shard 4/6 + E2E Dargoth run 41494881316).
        await expect(meta, 'final przed odczytem rungu koloru')
            .toContainText('jakość', {timeout: 60000});
        const colorDim = await maxDimOf();

        // deterministyczna obserwacja stanu posredniego: na szybkim workerze
        // re-enkod konczy sie przed pierwszym pollem Playwrighta (false-
        // negative run 41330043644: 7/7 polli trafilo na gotowy podglad).
        // Flaga iosEncoding + renderHistory sa synchroniczne w handlerze —
        // mutacja wstawienia notki MUSI zostac zarejestrowana.
        await P.A.page.evaluate(() => {
            (window as any).__iosEncodingSeen = [] as string[];
            new MutationObserver(() => {
                document.querySelectorAll('.arkszept-ios-encoding-note').forEach((el) => {
                    ((window as any).__iosEncodingSeen as string[]).push(el.textContent || '');
                });
            }).observe(document.body, {childList: true, subtree: true});
        });
        await grayBox.click();
        // fala B5: klik = cel przeliczania — checkbox ma od razu pokazywać
        // cel. Odczyt POJEDYNCZY (isChecked), bez pollu: re-render po kliku
        // jest synchroniczny, więc asercja nie zależy od szybkości
        // enkodera. Stary kod renderował ze starego finalu (gray=false) —
        // na szybkiej maszynie bug był niewidoczny (poll zdążył za
        // finalnym enkodem), a na wolnym silniku pętla restartów drabinki
        // nigdy nie kończyła się w budżecie (RED dg-e2e webkit-a
        // run 41523902589, timeout check() 60 s)
        const checkedPoKliku = await grayBox.isChecked();
        expect(checkedPoKliku, 'checkbox = cel od razu po kliku (bez pollu)').toBe(true);
        await expect(meta, 're-enkod do szarosci').toContainText('skala szarości', {timeout: 60000});
        const encNotes = await P.A.page.evaluate(() => (window as any).__iosEncodingSeen as string[]);
        // fala B4: re-enkod szarosci pokazuje notke kontraktowa pod
        // podgladem (stary final zostaje widoczny) — 4.0.22 regresja:
        // warunek iosEncoding && !iosPreview thumil notke (run 41439426331)
        expect(encNotes.some((t) => t.includes('Przeliczam na wersję szarą')),
            'notka przeliczania od razu po togglu szarosci (mutacja wstawienia)').toBe(true);
        const grayDim = await maxDimOf();
        expect(grayDim, 'szarosc wybiera wyzszy rung niz kolor').toBeGreaterThan(colorDim);
        expect(await P.A.page.evaluate(() => localStorage.getItem('Adam:arkszept.v3.ios.gray')))
            .toBe('1');

        // persist po reopen: zamknij popup, otworz ponownie, ten sam kontakt
        await sendCmd(P.A.page, '/arkszept');
        await P.A.page.locator(POPUP).waitFor({state: 'hidden'});
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.evaluate(() => localStorage.removeItem('arkszept.v3.ios.cooldown'));
        await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 15000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, pngPath);
        await P.A.page.locator(`${POPUP} .arkszept-ios-preview`)
            .waitFor({state: 'visible', timeout: 60000});
        // ten sam hazard co wyzej: po reopen pick ponownie koduje obraz,
        // checkbox pojawia sie dopiero po enkodzie
        await expect(grayBox, 'stan szarosci przywrocony po reopen').toBeChecked({timeout: 60000});
        await expect(meta).toContainText('skala szarości');
    });

    test('obraz: podglad progresywny — stan enkodowania widoczny od razu po wyborze pliku', async () => {
        // fala 4.0.21: drabinka AVIF (do 10 rungow) na zaszumionej fotce trwa
        // na firefoxie nawet minuty, a UI milczalo od picku do konca enkodu
        // (RED: dg-e2e firefox run 41279500125, gray > 60 s). Kontrakt:
        // kontener .arkszept-ios-preview renderuje sie natychmiast ze stanem
        // "Enkodowanie", meta dokleja sie po zakonczeniu drabinki.
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.evaluate(() => localStorage.removeItem('arkszept.v3.ios.cooldown'));
        const pngPath = path.join(os.tmpdir(), 'arkszept-e2e-progressive.png');
        fs.writeFileSync(pngPath, makeNoisePng(900, 675, 7));
        await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 15000});
        // deterministyczna obserwacja (jak w tescie szarosci): mutacja
        // wstawienia notki "Enkodowanie", nie poll na gotowym DOM — na
        // szybkim workerze drabinka moze skonczyc sie przed pierwszym pollem
        await P.A.page.evaluate(() => {
            (window as any).__iosEncodingSeen = [] as string[];
            new MutationObserver(() => {
                document.querySelectorAll('.arkszept-ios-encoding-note').forEach((el) => {
                    ((window as any).__iosEncodingSeen as string[]).push(el.textContent || '');
                });
            }).observe(document.body, {childList: true, subtree: true});
        });
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, pngPath);
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        // RED na starym kodzie: podglad powstaje dopiero po calej drabince
        await prev.waitFor({state: 'visible', timeout: 5_000});
        const encNotes = await P.A.page.evaluate(() => (window as any).__iosEncodingSeen as string[]);
        // fala B4: notka kontraktowa "Szybki podglad — obraz pelnej jakosci
        // jeszcze sie przetwarza…" (placeholder i pod prowizorka)
        expect(encNotes.some((t) => t.includes('przetwarza')),
            'stan przetwarzania od razu po picku (mutacja wstawienia)').toBe(true);
        // po enkodzie meta zastepuje stan (firefox: drabinka szumu do 4 min)
        await expect(prev.locator('.arkszept-ios-meta'), 'meta po enkodzie')
            .toContainText('jakość', {timeout: 240_000});
        await expect(prev, 'notka znika po enkodzie').not.toContainText('przetwarza');
    });

    test('obraz: AVIF zachowuje kolor (regresja subsample — brak degradacji do szarosci)', async () => {
        // RED fala A1: ravif subsample:0 = GRAYSCALE (konwersja do lumy
        // Rec.601) — obraz kolorowy schodzil na drut w szarosci. Fix:
        // subsample:1 (yuv420p). Sonda: kolorowy gradient (makePng: R rosnie
        // w X, G rosnie w Y, B stale) -> po drodze AVIF/WASM -> <img> u B
        // rysowany na canvas -> sredni rozrzut kanalow musi byc duzy.
        await openConversation(P.A.page, 'Bartek');
        await P.A.page.evaluate(() => localStorage.removeItem('arkszept.v3.ios.cooldown'));
        // Test szarosci wyzej (A3) pozostawia persystentna flage; kolor
        // musi byc hermetyczny - kasujemy flage zanim picknie.
        await P.A.page.evaluate(() => localStorage.removeItem('Adam:arkszept.v3.ios.gray'));
        const pngPath = path.join(os.tmpdir(), 'arkszept-e2e-color.png');
        fs.writeFileSync(pngPath, makePng(96));
        await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 15000});
        // fala B4: izolacja sceny — test progresywny wyzej zostawia zywy
        // podglad (sierota drabinki mogla wczesniej milczaco zjesc pick,
        // run 41439426331: B dostal 480x360 szumu zamiast 96x96). Nowy
        // pick w B4 i tak wygrywa, ale test ma byc hermetyczny: scena
        // czyszczona do stanu PUSTY
        const prevStale = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        if (await prevStale.isVisible().catch(() => false)) {
            await prevStale.locator('.arkszept-ios-cancel').click();
            await prevStale.waitFor({state: 'hidden', timeout: 15000});
        }
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, pngPath);
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 60000});
        await expect(prev).toContainText('AVIF');
        const thumbsBefore = await P.B.page.locator(`${POPUP} .arkszept-img-thumb`).count();
        await prev.locator('.arkszept-ios-send').click();
        await pumpAll(P.A, P.B);
        const thumb = P.B.page.locator(`${POPUP} .arkszept-img-thumb`).nth(thumbsBefore);
        await thumb.waitFor({state: 'visible', timeout: 30000});
        await expect.poll(async () =>
            thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0 ? img.naturalWidth : 0),
        {timeout: 30000}).toBe(96);
        const sat = await thumb.evaluate((img: HTMLImageElement) => {
            const c = document.createElement('canvas');
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
            const g = c.getContext('2d')!;
            g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, c.width, c.height).data;
            let sum = 0;
            for (let i = 0; i < d.length; i += 4) {
                sum += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
            }
            return sum / (d.length / 4);
        });
        fs.writeFileSync(
            path.join(AUDIT_DIR, 'media-image-color-saturation.json'),
            JSON.stringify({meanChannelSpread: sat, threshold: 60}, null, 2),
        );
        // grayscale daje rozrzut ~0; kolorowy gradient po 420 musi trzymac
        // srednio duzy rozrzut (bezpieczny prog 60 na 0-255)
        expect(sat, 'sredni rozrzut kanalow AVIF (>60 = kolor zachowany)').toBeGreaterThan(60);
        await P.B.page.screenshot({path: path.join(AUDIT_DIR, 'media-image-color-received.png')});
    });

    test('obraz: JPEG i animowany GIF jako wejscie decodeImage (realny decode przegladarki)', async () => {
        // Do tej pory wejscie IoS bylo testowane tylko z PNG. Tu JPEG
        // (generowany natywnie przez canvas w stronie A) i animowany GIF
        // (2 klatki) - createImageBitmap bierze pierwsza klatke GIF-a.
        // Cooldown IoS (120 s, persist) czyscimy jako przygotowanie testu.
        await openConversation(P.A.page, 'Bartek');
        const clearCooldown = () =>
            P.A.page.evaluate(() => localStorage.removeItem('arkszept.v3.ios.cooldown'));

        // ---- JPEG 96x72 ----
        const jpegB64 = await P.A.page.evaluate(() => {
            const c = document.createElement('canvas');
            c.width = 96; c.height = 72;
            const g = c.getContext('2d')!;
            const grad = g.createLinearGradient(0, 0, 96, 72);
            grad.addColorStop(0, '#c03030');
            grad.addColorStop(1, '#3040c0');
            g.fillStyle = grad;
            g.fillRect(0, 0, 96, 72);
            g.fillStyle = '#202020';
            g.fillRect(20, 20, 30, 30);
            return c.toDataURL('image/jpeg', 0.92).split(',')[1];
        });
        const jpegPath = path.join(os.tmpdir(), 'arkszept-e2e-test.jpg');
        fs.writeFileSync(jpegPath, Buffer.from(jpegB64, 'base64'));
        const thumbsBeforeJpeg = await P.B.page.locator(`${POPUP} .arkszept-img-thumb`).count();
        await clearCooldown();
        await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 15000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, jpegPath);
        const prevJ = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prevJ.waitFor({state: 'visible', timeout: 60000});
        await expect(prevJ).toContainText('AVIF');
        await expect(prevJ).toContainText('96×72'); // JPEG zdekodowany z wymiarami
        await prevJ.locator('.arkszept-ios-send').click();
        await pumpAll(P.A, P.B);
        const thumbJ = P.B.page.locator(`${POPUP} .arkszept-img-thumb`).nth(thumbsBeforeJpeg);
        await thumbJ.waitFor({state: 'visible', timeout: 30000});
        await expect.poll(async () =>
            thumbJ.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0 ? img.naturalWidth : 0),
        {timeout: 30000}).toBe(96);

        // ---- animowany GIF 48x36 (2 klatki) ----
        const gifPath = path.join(os.tmpdir(), 'arkszept-e2e-test.gif');
        fs.writeFileSync(gifPath, Buffer.from(ANIMATED_GIF_B64, 'base64'));
        const thumbsBeforeGif = await P.B.page.locator(`${POPUP} .arkszept-img-thumb`).count();
        await clearCooldown();
        await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 15000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, gifPath);
        const prevG = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prevG.waitFor({state: 'visible', timeout: 60000});
        await expect(prevG).toContainText('48×36'); // pierwsza klatka GIF-a
        await prevG.locator('.arkszept-ios-send').click();
        await pumpAll(P.A, P.B);
        const thumbG = P.B.page.locator(`${POPUP} .arkszept-img-thumb`).nth(thumbsBeforeGif);
        await thumbG.waitFor({state: 'visible', timeout: 30000});
        await expect.poll(async () =>
            thumbG.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0 ? img.naturalWidth : 0),
        {timeout: 30000}).toBe(48);
    });

    test('obraz: peer bez caps bit2 -> zjazd formatu na WebP, B dekoduje natywnie', async () => {
        // Zjazd AVIF->WebP wg caps peera byl dotad tylko w vitest. Tu:
        // edytujemy snapshot maszyny u A (bit2 = 0) i restartujemy plugin
        // (reload strony - plugin wstaje z IndexedDB, maszyna z localStorage),
        // wiec A naprawde wierzy, ze Bartek nie umie AVIF.
        await P.A.page.evaluate(() => {
            const key = 'Adam:arkszept.v2.machine.bartek';
            const raw = localStorage.getItem(key);
            if (!raw) throw new Error('brak snapshotu maszyny dla bartek: ' + key);
            const snap = JSON.parse(raw);
            if ((snap.peerCaps & 4) === 0) throw new Error('bit2 juz skasowany?');
            snap.peerCaps &= ~4;
            localStorage.setItem(key, JSON.stringify(snap));
        });
        await rebootPlayer(P.A.page, 'Adam');
        await openPopup(P.A.page);
        await openConversation(P.A.page, 'Bartek');

        const pngPath = path.join(os.tmpdir(), 'arkszept-e2e-webp.png');
        fs.writeFileSync(pngPath, makePng(64));
        await P.A.page.evaluate(() => localStorage.removeItem('arkszept.v3.ios.cooldown'));
        await P.A.page.locator(`${POPUP} .arkszept-tool-img`).click({timeout: 15000});
        await P.A.page.setInputFiles(`${POPUP} input.arkszept-img-input`, pngPath);
        const prev = P.A.page.locator(`${POPUP} .arkszept-ios-preview`);
        await prev.waitFor({state: 'visible', timeout: 60000});
        await expect(prev).toContainText('WebP'); // zjazd formatu zamiast AVIF
        const thumbsBefore = await P.B.page.locator(`${POPUP} .arkszept-img-thumb`).count();
        await prev.locator('.arkszept-ios-send').click();
        await pumpAll(P.A, P.B);
        const thumb = P.B.page.locator(`${POPUP} .arkszept-img-thumb`).nth(thumbsBefore);
        await thumb.waitFor({state: 'visible', timeout: 30000});
        await expect.poll(async () =>
            thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0 ? img.naturalWidth : 0),
        {timeout: 30000}).toBe(64);
    });
});
