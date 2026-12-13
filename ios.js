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

// Limity dotycza jednej swiadomie wybranej operacji. RGBA 16 Mpx zajmuje 64 MiB;
// rung docelowy ma najwyzej 1024x1024 piksele i jest liczony przed alokacja.
export const IMAGE_INPUT_MAX_BYTES = 32 * 1024 * 1024;
export const IMAGE_SOURCE_MAX_DIM = 16384;
export const IMAGE_SOURCE_MAX_PIXELS = 16 * 1024 * 1024;
export const IMAGE_SOURCE_MAX_RGBA_BYTES = IMAGE_SOURCE_MAX_PIXELS * 4;
export const IOS_RUNG_TIMEOUT_MS = 30000;
export const IOS_DECODE_TIMEOUT_MS = 15000;

// Ramka MSG i tag GCM sa liczone dokladnie raz przez estimateInnerLines.
// inner IMAGE zawiera 8 B stalego naglowka, opcjonalne 4 B TTL, podpis i obraz.
const IMAGE_MSG_OVERHEAD = 25;
const IMAGE_INNER_HEADER = 8;
const IMAGE_TTL_BYTES = 4;

function iosLimitError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
}

export function validateImageInputBytes(byteLength) {
    if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
        throw iosLimitError("IOS_INPUT_LENGTH", "Nieprawidlowa dlugosc pliku obrazu");
    }
    if (byteLength === 0) throw iosLimitError("IOS_INPUT_EMPTY", "Plik obrazu jest pusty");
    if (byteLength > IMAGE_INPUT_MAX_BYTES) {
        throw iosLimitError("IOS_INPUT_TOO_LARGE", "Plik obrazu przekracza limit 32 MiB");
    }
    return byteLength;
}

/**
 * Odczyt wymiarow z naglowka bez dekodowania pikseli. Nieznany lub
 * niekompletny naglowek zwraca null i pozostawia decyzje dekoderowi.
 * JPEG z EXIF pomija resize, aby zachowac orientacje wejsciowego obrazu.
 */
export function readImageMetadata(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 10) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const length = bytes.byteLength;
    const has = (offset, size) => offset >= 0 && size >= 0 && offset + size <= length;
    const u16 = (offset, little = false) => view.getUint16(offset, little);
    const u32 = (offset, little = false) => view.getUint32(offset, little);
    const text = (offset, value) => {
        if (!has(offset, value.length)) return false;
        for (let i = 0; i < value.length; i += 1) {
            if (bytes[offset + i] !== value.charCodeAt(i)) return false;
        }
        return true;
    };
    const result = (width, height, allowResize = true) => ({ width, height, allowResize });

    if (text(0, "\x89PNG\r\n\x1a\n")) {
        if (!has(0, 24) || u32(8) !== 13 || !text(12, "IHDR")) return null;
        return result(u32(16), u32(20));
    }
    if (text(0, "GIF87a") || text(0, "GIF89a")) {
        return result(u16(6, true), u16(8, true));
    }
    if (has(0, 2) && bytes[0] === 0xff && bytes[1] === 0xd8) {
        let offset = 2;
        let exif = false;
        while (offset < length) {
            if (bytes[offset] !== 0xff) return null;
            while (offset < length && bytes[offset] === 0xff) offset += 1;
            if (offset >= length) return null;
            const marker = bytes[offset++];
            if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
            if (marker === 0xd9 || marker === 0xda || !has(offset, 2)) return null;
            const segmentSize = u16(offset);
            if (segmentSize < 2 || !has(offset, segmentSize)) return null;
            if (marker === 0xe1 && segmentSize >= 8 && text(offset + 2, "Exif\0\0")) exif = true;
            const sof = (marker >= 0xc0 && marker <= 0xc3) ||
                (marker >= 0xc5 && marker <= 0xc7) ||
                (marker >= 0xc9 && marker <= 0xcb) ||
                (marker >= 0xcd && marker <= 0xcf);
            if (sof) {
                if (segmentSize < 8) return null;
                return result(u16(offset + 5), u16(offset + 3), !exif);
            }
            offset += segmentSize;
        }
        return null;
    }
    if (text(0, "RIFF") && text(8, "WEBP") && has(0, 20)) {
        if (u32(4, true) > length - 8) return null;
        let offset = 12;
        while (has(offset, 8)) {
            const chunkSize = u32(offset + 4, true);
            const data = offset + 8;
            if (!has(data, chunkSize)) return null;
            if (text(offset, "VP8X") && chunkSize >= 10) {
                const width = 1 + bytes[data + 4] + bytes[data + 5] * 256 + bytes[data + 6] * 65536;
                const height = 1 + bytes[data + 7] + bytes[data + 8] * 256 + bytes[data + 9] * 65536;
                return result(width, height);
            }
            if (text(offset, "VP8 ") && chunkSize >= 10 &&
                bytes[data + 3] === 0x9d && bytes[data + 4] === 0x01 && bytes[data + 5] === 0x2a) {
                return result(u16(data + 6, true) & 0x3fff, u16(data + 8, true) & 0x3fff);
            }
            if (text(offset, "VP8L") && chunkSize >= 5 && bytes[data] === 0x2f) {
                const bits = bytes[data + 1] + bytes[data + 2] * 256 +
                    bytes[data + 3] * 65536 + bytes[data + 4] * 16777216;
                return result(1 + bits % 16384, 1 + Math.floor(bits / 16384) % 16384);
            }
            offset = data + chunkSize + (chunkSize % 2);
        }
    }
    return null;
}

export function validateImageDimensions(width, height) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
        throw iosLimitError("IOS_DIMENSIONS_INVALID", "Nieprawidlowe wymiary obrazu");
    }
    if (width > IMAGE_SOURCE_MAX_DIM || height > IMAGE_SOURCE_MAX_DIM) {
        throw iosLimitError("IOS_DIMENSIONS_TOO_LARGE", "Wymiary obrazu przekraczaja limit");
    }
    if (width * height > IMAGE_SOURCE_MAX_PIXELS) {
        throw iosLimitError("IOS_PIXELS_TOO_LARGE", "Obraz przekracza limit 16 Mpx");
    }
    return width * height;
}

export function validateDecodedImage(d) {
    if (!d) throw iosLimitError("IOS_DIMENSIONS_INVALID", "Nieprawidlowe wymiary obrazu");
    const pixels = validateImageDimensions(d.width, d.height);
    if (!(d.rgba instanceof Uint8Array) || d.rgba.length !== pixels * 4) {
        throw iosLimitError("IOS_RGBA_LENGTH", "Nieprawidlowa dlugosc danych RGBA");
    }
    return true;
}

export function validateImageRungGeometry(d, maxDim) {
    validateDecodedImage(d);
    if (!Number.isSafeInteger(maxDim) || maxDim < 1 || maxDim > IMAGE_MAX_DIM) {
        throw iosLimitError("IOS_RUNG_DIMENSION", "Nieprawidlowy wymiar rungu obrazu");
    }
    const scale = Math.min(1, maxDim / Math.max(d.width, d.height));
    const width = Math.max(1, Math.round(d.width * scale));
    const height = Math.max(1, Math.round(d.height * scale));
    return { width, height, rgbaBytes: width * height * 4 };
}

export function withIosTimeout(value, timeoutMs) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
        throw iosLimitError("IOS_TIMEOUT_INVALID", "Nieprawidlowy limit czasu obrazu");
    }
    let timer = null;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(iosLimitError(
            "IOS_RUNG_TIMEOUT", "Przekroczono limit czasu przetwarzania obrazu")), timeoutMs);
    });
    return Promise.race([Promise.resolve(value), timeout]).finally(() => {
        if (timer !== null) clearTimeout(timer);
    });
}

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

export function assertImageWireFit(encoded, captionBytes, timed, lineCap = IMAGE_MAX_LINES) {
    if (!(encoded instanceof Uint8Array) || encoded.length === 0) {
        throw iosLimitError("IOS_ENCODED_EMPTY", "Koder obrazu zwrocil pusty wynik");
    }
    if (!Number.isSafeInteger(lineCap) || lineCap < 1 || lineCap > IMAGE_MAX_LINES) {
        throw iosLimitError("IOS_LINE_CAP", "Nieprawidlowy limit linii obrazu");
    }
    if (imageWireLines(encoded.length, captionBytes, timed) > lineCap) {
        throw iosLimitError("IOS_WIRE_BUDGET", "Obraz przekracza limit linii nosnika");
    }
    return true;
}

/**
 * Jedna drabinka dla pierwszego podgladu i przeliczenia skali szarosci.
 * Kazdy rung ma timeout; pierwszy wynik mieszczacy sie w nosniku konczy prace.
 */
export async function runIosLadder({
    presets, encodeRung, captionBytes, timed,
    lineCap = IMAGE_MAX_LINES, timeoutMs = IOS_RUNG_TIMEOUT_MS,
}) {
    for (const [maxDim, quality] of presets) {
        const encoded = await withIosTimeout(
            Promise.resolve().then(() => encodeRung(maxDim, quality)), timeoutMs);
        if (!(encoded instanceof Uint8Array)) {
            throw iosLimitError("IOS_ENCODED_TYPE", "Koder obrazu zwrocil nieprawidlowy wynik");
        }
        if (encoded.length > 0 && imageWireLines(encoded.length, captionBytes, timed) <= lineCap) {
            assertImageWireFit(encoded, captionBytes, timed, lineCap);
            return { encoded, maxDim, quality };
        }
    }
    return null;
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
 * Tabele gray przemierzone 2026-12-14 tym samym harness (te same fixture
 * i sciezki enkodowania co runtime: downscale drawImage, AVIF subsample 0,
 * WebP grayscale + toBlob). Regula doboru rungu i: gray musi zmiescic sie
 * w rozmiarze color rungu i na KAZDYM fixture — drabinka gray nigdy nie
 * odmawia tam, gdzie kolor miescil. AVIF: luma szumu niesie entropie
 * koloru, wiec budzet nie zostawia luzu i gray = parzystosc rung color.
 * WebP: chroma po grayscale(1) jest stala, dwa ostatnie rungi gray
 * dostaja +10 jakosci w budzecie color (400/q40 -> q50, 320/q40 -> q50).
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
        // pozostaje w mocy; gray przemierzone 2026-12-14 (patrz wyzej)
        color: [[640, 30], [640, 20], [480, 40], [480, 30], [400, 40], [320, 40]],
        gray: [[640, 30], [640, 20], [480, 40], [480, 30], [400, 50], [320, 50]],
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
