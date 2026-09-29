// ---------------------------------------------------------------------------
// ArkSzept IoS — czysta logika modulu obrazow (spec ARKSZEPT-v1 pkt. 15).
// Bez DOM/canvas: budzety linii, presety drabinki (15.4), cooldown I2
// (persist + clampy). Testy: ios.test.mjs.
// ---------------------------------------------------------------------------

export const IMAGE_MAX_DIM = 1024; // I3
export const IMAGE_CAPTION_MAX_BYTES = 100; // pkt. 15.2
export const IMAGE_MAX_LINES = 6; // I1: twardy cap linii na obraz
export const IOS_COOLDOWN_MS = 120000; // I2: 120 s miedzy obrazami (globalnie)
export const IOS_COOLDOWN_LS_KEY = "arkszept.v3.ios.cooldown"; // pkt. 12

// format na drucie (I5): caps bit2 = 1 -> AVIF, 0 -> WebP
export const IMAGE_FORMAT_WEBP = 0;
export const IMAGE_FORMAT_AVIF = 3;

// budzet linii 2335 B (CHUNK_SIZE 3736); narzut ramki raz na wiadomosc:
// MSG 9 B + tag GCM 16 B + naglowek IMAGE 8 B (z ttl_flag, U5) = 33 B
const IMAGE_FRAME_OVERHEAD = 33;
const LINE_BYTES = 2335;

/**
 * Liczba linii szeptu dla ramki o danej dlugosci (b32 = ceil(8n/5),
 * linia = 3736 zn.). Zgodne z armorPayload — liczone arytmetycznie,
 * NIGDY przez seal() (licznik sesji).
 */
export function imageLines(frameBytesLen) {
    const b32 = Math.ceil((frameBytesLen * 8) / 5);
    return Math.max(1, Math.ceil(b32 / 3736));
}

/** I1: obraz miesci sie w capie 6 linii. */
export function imageFits(frameBytesLen) {
    return imageLines(frameBytesLen) <= IMAGE_MAX_LINES;
}

/**
 * Maksymalna liczba bajtow obrazu (z caption) dla N linii
 * (spec 15.3: N * 2335 - narzut).
 */
export function imageBudgetBytes(lines) {
    return lines * LINE_BYTES - IMAGE_FRAME_OVERHEAD;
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
