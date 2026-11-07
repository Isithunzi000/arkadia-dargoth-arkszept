// ---------------------------------------------------------------------------
// ArkSzept IoS — czysta logika modulu obrazow (spec ARKSZEPT-v1 pkt. 15).
// Bez DOM/canvas: budzety linii, presety drabinki (15.4), cooldown I2
// (persist + clampy). Testy: ios.test.mjs.
// ---------------------------------------------------------------------------

import { CHUNK_SIZE, estimateInnerLines } from "./wire.js";

export const IMAGE_MAX_DIM = 1024; // I3
export const IMAGE_CAPTION_MAX_BYTES = 100; // pkt. 15.2
export const IMAGE_MAX_LINES = 6; // I1: twardy cap linii na obraz
export const IOS_COOLDOWN_MS = 120000; // I2: 120 s miedzy obrazami (globalnie)
export const IOS_COOLDOWN_LS_KEY = "arkszept.v3.ios.cooldown"; // pkt. 12

// format na drucie (I5): caps bit2 = 1 -> AVIF, 0 -> WebP
export const IMAGE_FORMAT_WEBP = 0;
export const IMAGE_FORMAT_AVIF = 3;

// Ramka MSG i tag GCM sa liczone dokladnie raz przez estimateInnerLines.
// inner IMAGE zawiera 8 B stalego naglowka, opcjonalne 4 B TTL, podpis i obraz.
const IMAGE_MSG_OVERHEAD = 25;
const IMAGE_INNER_HEADER = 8;
const IMAGE_TTL_BYTES = 4;

/** Dlugosc inner IMAGE przed szyfrowaniem. */
export function imageInnerBytes(imageBytes, captionBytes, timed) {
    return IMAGE_INNER_HEADER + imageBytes + captionBytes + (timed ? IMAGE_TTL_BYTES : 0);
}

/** Liczba linii dla parametrow podgladu i drabinki, bez budowania tymczasowej ramki. */
export function imageWireLines(imageBytes, captionBytes, timed) {
    return imageLines(imageInnerBytes(imageBytes, captionBytes, timed));
}

/** Liczba linii dla pelnego, juz zserializowanego inner IMAGE. */
export function imageLines(innerBytesLen) {
    return estimateInnerLines(innerBytesLen);
}

/** I1: obraz miesci sie w capie 6 linii. */
export function imageFits(innerBytesLen) {
    return imageLines(innerBytesLen) <= IMAGE_MAX_LINES;
}

/** Maksymalna dlugosc inner IMAGE dla N linii, z dokladna granica base32. */
export function imageBudgetBytes(lines) {
    if (!Number.isSafeInteger(lines) || lines < 1) {
        throw new Error("imageBudgetBytes: nieprawidlowa liczba linii");
    }
    return Math.floor(lines * CHUNK_SIZE * 5 / 8) - IMAGE_MSG_OVERHEAD;
}

/**
 * Drabinka auto-doboru (15.4): pary [maxDim, quality] od najlepszej;
 * iteracja po kolei, pierwszy wariant mieszczacy sie w budzecie wygrywa.
 *
 * Tabele koloru (color) przemierzone 2026-09-29 prawdziwym enkoderem
 * ravif-WASM z repozytorium (subsample 1 = yuv420p — wczesniejszy pomiar
 * z 2026-09-19 byl subsample 0 = GRAYSCALE i dlatego obraz kolorowy
 * schodzil w szarosci; A1 wyrzucilo szarosc, A2 przemierzylo drabine).
 * Fixture: foto 1080x2408 (gradient + bloby + szum), screenshot 1080x2408
 * (plaskie bloki + paski 1px), noise 1080x2408 (gorny limit entropii).
 * Rozmiary rung (noise, najgorszy przypadek) sa scisle malejace, ostatni
 * rung miesci sie w 6 liniach nawet dla szumu (11275 <= 13944 B).
 *
 * Tabele gray startuja z tych samych rung — enkod szary (AVIF subsample 0,
 * WebP z filtru grayscale) jest zawsze <= kolorowi przy tych parametrach
 * (pomiar: foto -24..-37%, screenshot -2..-13%), wiec ta sama drabinka
 * daje gray co najmniej taki sam dobor; struktura .color/.gray zostaje
 * rozdzielona, zeby przyszle strojenie moglo je rozjechac.
 */
export const IOS_PRESETS = {
    avif: {
        color: [
            [1024, 40], [1024, 30], [960, 30], [900, 30], [840, 30],
            [800, 30], [720, 20], [640, 20], [560, 20], [480, 20],
        ],
        gray: [
            [1024, 40], [1024, 30], [960, 30], [900, 30], [840, 30],
            [800, 30], [720, 20], [640, 20], [560, 20], [480, 20],
        ],
    },
    webp: {
        // kolor: pomiar natywny canvas.toBlob 2026-09-19 (screenshot
        // 1080x2408) — toBlob zawsze enkodowal kolor, wiec tabela
        // pozostaje w mocy; gray startuje z tych samych rung (patrz wyzej)
        color: [[640, 30], [640, 20], [480, 40], [480, 30], [400, 40], [320, 40]],
        gray: [[640, 30], [640, 20], [480, 40], [480, 30], [400, 40], [320, 40]],
    },
};

/**
 * Cooldown I2 z persistu (decyzja 28). Clampy przy odczycie:
 * - brak wpisu / nieparsowalny -> 0 (fail-open: wieczna blokada gorsza),
 * - timestamp z przyszlosci (zegar klienta niegodny) -> pelne 120 s,
 * - normalnie: 120 s - uplyw (>= 0).
 * @param {number} now ms epoch
 * @param {string|null} stored surowy wpis z localStorage
 * @returns {number} pozostale ms
 */
export function cooldownRemaining(now, stored) {
    if (stored === null || stored === undefined) return 0;
    const ts = Number(stored);
    if (!Number.isFinite(ts)) return 0; // fail-open
    if (ts > now) return IOS_COOLDOWN_MS; // zegar cofniety
    return Math.max(0, IOS_COOLDOWN_MS - (now - ts));
}
