// ---------------------------------------------------------------------------
// ArkSzept IoS - pure image module logic (spec ARKSZEPT-v1 sec. 15).
// No DOM/canvas: line budgets, ladder presets (15.4), I2 cooldown
// (persist + clamps). Tests: ios.test.mjs.
// ---------------------------------------------------------------------------

import { CHUNK_SIZE, estimateInnerLines } from "./wire.js";

export const IMAGE_MAX_DIM = 1024; // I3
export const IMAGE_CAPTION_MAX_BYTES = 100; // sec. 15.2
export const IMAGE_MAX_LINES = 6; // I1: hard line cap per image
export const IOS_COOLDOWN_MS = 120000; // I2: 120 s between images (global)
export const IOS_COOLDOWN_LS_KEY = "arkszept.v3.ios.cooldown"; // sec. 12

// wire format (I5): caps bit2 = 1 -> AVIF, 0 -> WebP
export const IMAGE_FORMAT_WEBP = 0;
export const IMAGE_FORMAT_AVIF = 3;

// Limits apply to one deliberately chosen operation. RGBA 16 Mpx takes 64 MiB;
// the target rung is at most 1024x1024 pixels and is computed before allocation.
export const IMAGE_INPUT_MAX_BYTES = 32 * 1024 * 1024;
export const IMAGE_SOURCE_MAX_DIM = 16384;
export const IMAGE_SOURCE_MAX_PIXELS = 16 * 1024 * 1024;
export const IMAGE_SOURCE_MAX_RGBA_BYTES = IMAGE_SOURCE_MAX_PIXELS * 4;
export const IOS_RUNG_TIMEOUT_MS = 30000;
export const IOS_DECODE_TIMEOUT_MS = 15000;

// The MSG frame and GCM tag are counted exactly once by estimateInnerLines.
// The inner IMAGE holds an 8 B fixed header, optional 4 B TTL, signature and image.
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
 * Reads dimensions from the header without decoding pixels. An unknown or
 * incomplete header returns null and leaves the decision to the decoder.
 * JPEG with EXIF skips resize to preserve the input image orientation.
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

/** inner IMAGE length before encryption. */
export function imageInnerBytes(imageBytes, captionBytes, timed) {
    return IMAGE_INNER_HEADER + imageBytes + captionBytes + (timed ? IMAGE_TTL_BYTES : 0);
}

/** Line count for preview and ladder parameters, without building a temporary frame. */
export function imageWireLines(imageBytes, captionBytes, timed) {
    return imageLines(imageInnerBytes(imageBytes, captionBytes, timed));
}

/** Line count for a full, already serialized inner IMAGE. */
export function imageLines(innerBytesLen) {
    return estimateInnerLines(innerBytesLen);
}

/** I1: the image fits the 6-line cap. */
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
 * One ladder for the first preview and grayscale scale recomputation.
 * Every rung has a timeout; the first result fitting the carrier ends the work.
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

/** Maximum inner IMAGE length for N lines, with the exact base32 boundary. */
export function imageBudgetBytes(lines) {
    if (!Number.isSafeInteger(lines) || lines < 1) {
        throw new Error("ASK_IMAGE_BUDGET_LINES: invalid line count");
    }
    return Math.floor(lines * CHUNK_SIZE * 5 / 8) - IMAGE_MSG_OVERHEAD;
}

/**
 * Auto-selection ladder (15.4): [maxDim, quality] pairs from best;
 * iterated in order, the first variant fitting the budget wins.
 *
 * The color tables were measured on 2026-09-29 with a real
 * ravif-WASM encoder from the repository (subsample 1 = yuv420p - the earlier
 * measurement from 2026-09-19 used subsample 0 = GRAYSCALE, which is why a color
 * image came out grayscale; A1 dropped grayscale, A2 re-measured the ladder).
 * Fixture: photo 1080x2408 (gradient + blobs + noise), screenshot 1080x2408
 * (flat blocks + 1px bars), noise 1080x2408 (entropy upper bound).
 * The rung sizes (noise, worst case) are strictly decreasing, the last
 * rung fits in 6 lines even for noise (11275 <= 13944 B).
 *
 * The gray tables were measured on 2026-12-14 with the same harness (the same fixtures
 * and encoding paths as runtime: downscale drawImage, AVIF subsample 0,
 * WebP grayscale + toBlob). The rung selection rule i: gray must fit
 * in the color rung i size on EVERY fixture - the gray ladder never refuses
 * where color fit. AVIF: noise luma carries the color entropy,
 * so the budget leaves no slack and gray = color rung parity.
 * WebP: chroma after grayscale(1) is constant, the two last gray rungs
 * get +10 quality within the color budget (400/q40 -> q50, 320/q40 -> q50).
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
        // color: native canvas.toBlob measurement 2026-09-19 (screenshot
        // 1080x2408) - toBlob always encoded color, so the table
        // remains valid; gray measured 2026-12-14 (see above)
        color: [[640, 30], [640, 20], [480, 40], [480, 30], [400, 40], [320, 40]],
        gray: [[640, 30], [640, 20], [480, 40], [480, 30], [400, 50], [320, 50]],
    },
};

/**
 * I2 cooldown from persist (decision 28). Clamps on read:
 * - missing entry / unparsable -> 0 (fail-open: an eternal block is worse),
 * - timestamp from the future (untrustworthy client clock) -> full 120 s,
 * - normally: 120 s - elapsed (>= 0).
 * @param {number} now ms epoch
 * @param {string|null} stored raw entry from localStorage
 * @returns {number} remaining ms
 */
export function cooldownRemaining(now, stored) {
    if (stored === null || stored === undefined) return 0;
    const ts = Number(stored);
    if (!Number.isFinite(ts)) return 0; // fail-open
    if (ts > now) return IOS_COOLDOWN_MS; // clock turned back
    return Math.max(0, IOS_COOLDOWN_MS - (now - ts));
}
