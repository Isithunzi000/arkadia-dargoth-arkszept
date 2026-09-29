// IoS (ArkSzept v1 pkt. 15): ramka wewnetrzna IMAGE 0x04 (z rozszerzeniem
// TTL: ttl_flag + ttl_sec 4B BE - korekta specu z fali U5), budzety linii
// (I1: cap 6 linii = 13 978 B), drabinka presetow (15.4), cooldown I2
// (persist + clampy), whitelist formatow (I4), wymiary <=1024 (I3).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
    INNER2_IMAGE,
    buildImageInner, parseImageInner,
} from "../wire.js";
import {
    IMAGE_MAX_DIM, IMAGE_CAPTION_MAX_BYTES, IMAGE_MAX_LINES,
    IOS_COOLDOWN_MS, IOS_PRESETS,
    imageLines, imageFits, cooldownRemaining,
} from "../ios.js";

const enc = (s) => new TextEncoder().encode(s);

// staly obraz testowy (fake bajty - parser nie dekoduje)
const IMG = new Uint8Array(1000).fill(0x5a);

describe("ramka IMAGE (pkt. 15.2 + rozszerzenie TTL z U5)", () => {
    test("budowa: 0x04 || format || w LE || h LE || ttl_flag || [ttl] || cap_len || caption || bytes", () => {
        const inner = buildImageInner({ format: 3, width: 640, height: 480, ttlSec: null, caption: enc("patrol"), bytes: IMG });
        assert.equal(inner[0], INNER2_IMAGE);
        assert.equal(inner[0], 0x04);
        assert.equal(inner[1], 3); // avif
        assert.equal(inner[2] | (inner[3] << 8), 640);
        assert.equal(inner[4] | (inner[5] << 8), 480);
        assert.equal(inner[6], 0); // ttl_flag = 0
        assert.equal(inner[7], 6); // caption_len
        assert.deepEqual(inner.slice(8, 14), enc("patrol"));
        assert.deepEqual(inner.slice(14), IMG);
    });

    test("rozszerzenie TTL: flag=1 dodaje ttl_sec 4B BE", () => {
        const inner = buildImageInner({ format: 0, width: 320, height: 200, ttlSec: 120, caption: new Uint8Array(0), bytes: IMG });
        assert.equal(inner[6], 1);
        assert.equal(((inner[7] << 24) | (inner[8] << 16) | (inner[9] << 8) | inner[10]) >>> 0, 120);
        assert.equal(inner[11], 0); // caption_len po polu ttl
        const rec = parseImageInner(inner);
        assert.equal(rec.ttlSec, 120);
        assert.equal(rec.format, 0);
        assert.equal(rec.width, 320);
    });

    test("parser roundtrip: caption z ogonkami, bajty obrazu dokladnie", () => {
        const inner = buildImageInner({ format: 3, width: 800, height: 600, ttlSec: null, caption: enc("atak o świcie"), bytes: IMG });
        const rec = parseImageInner(inner);
        assert.equal(rec.format, 3);
        assert.equal(rec.width, 800);
        assert.equal(rec.height, 600);
        assert.equal(rec.ttlSec, null);
        assert.equal(new TextDecoder().decode(rec.caption), "atak o świcie");
        assert.deepEqual(rec.bytes, IMG);
    });

    test("walidacje nadawcze (I3/I4/caption): dims, format, caption, ttl", () => {
        assert.throws(() => buildImageInner({ format: 3, width: 1025, height: 10, ttlSec: null, caption: new Uint8Array(0), bytes: IMG }));
        assert.throws(() => buildImageInner({ format: 3, width: 0, height: 10, ttlSec: null, caption: new Uint8Array(0), bytes: IMG }));
        assert.throws(() => buildImageInner({ format: 4, width: 10, height: 10, ttlSec: null, caption: new Uint8Array(0), bytes: IMG }));
        assert.throws(() => buildImageInner({ format: 3, width: 10, height: 10, ttlSec: null, caption: new Uint8Array(101), bytes: IMG }));
        assert.throws(() => buildImageInner({ format: 3, width: 10, height: 10, ttlSec: 0, caption: new Uint8Array(0), bytes: IMG }));
        assert.throws(() => buildImageInner({ format: 3, width: 10, height: 10, ttlSec: null, caption: new Uint8Array(0), bytes: new Uint8Array(0) }));
    });

    test("parser odrzuca: uszkodzony naglowek, format reserved, dims >1024, caption_len niespojny", () => {
        assert.equal(parseImageInner(new Uint8Array([0x04, 3])), null);
        const bad = buildImageInner({ format: 3, width: 100, height: 100, ttlSec: null, caption: new Uint8Array(0), bytes: IMG });
        const badFmt = bad.slice(); badFmt[1] = 129;
        assert.equal(parseImageInner(badFmt), null);
        const badDim = bad.slice(); badDim[2] = 0x01; badDim[3] = 0x05; // 1281
        assert.equal(parseImageInner(badDim), null);
        const badCap = bad.slice(); badCap[7] = 200; // caption_len > reszta
        assert.equal(parseImageInner(badCap), null);
        const badFlag = bad.slice(); badFlag[6] = 3; // ttl_flag != 0/1
        assert.equal(parseImageInner(badFlag), null);
    });
});

describe("budzet linii IoS (15.3): cap 6 linii, narzut raz na wiadomosc", () => {
    test("stale z pomiaru", () => {
        assert.equal(IMAGE_MAX_DIM, 1024);
        assert.equal(IMAGE_CAPTION_MAX_BYTES, 100);
        assert.equal(IMAGE_MAX_LINES, 6);
        assert.equal(IOS_COOLDOWN_MS, 120000);
    });

    test("imageLines liczy jak drut (frame = 9 + inner + 16, b32, 3736/linia)", () => {
        // 6 linii = 14010 B ramki (6*2335); narzut 33 B (MSG 9 + tag 16 +
        // naglowek IMAGE 8 z ttl_flag z U5) -> budzet na caption+bytes =
        // 13977 B (tabela specu 13978 B liczyla naglowek 7 B sprzed
        // rozszerzenia TTL). granica: 13977 -> 6 linii; +1 -> 7 (odrzut)
        assert.equal(imageLines(33 + 13977), 6);
        assert.equal(imageLines(33 + 13978), 7);
        assert.ok(imageFits(33 + 13977));
        assert.ok(!imageFits(33 + 13978));
    });
});

describe("drabinka presetow (15.4)", () => {
    test("tabele z pomiarow 2026-09-29 (kolor, subsample 1): AVIF 10 szczebli, WebP 6", () => {
        // A2: struktura .color/.gray; kolor przemierzony po fixie A1
        // (subsample 0 = GRAYSCALE w ravif — stary pomiar dotyczyl szarosci)
        assert.equal(IOS_PRESETS.avif.color.length, 10);
        assert.equal(IOS_PRESETS.avif.gray.length, 10);
        assert.equal(IOS_PRESETS.webp.color.length, 6);
        assert.equal(IOS_PRESETS.webp.gray.length, 6);
        assert.deepEqual(IOS_PRESETS.avif.color[0], [1024, 40]);
        assert.deepEqual(IOS_PRESETS.avif.gray[0], [1024, 40]);
        assert.deepEqual(IOS_PRESETS.webp.color[0], [640, 30]);
    });
});

describe("cooldown I2: persist + clampy", () => {
    test("brak wpisu i wpis uszkodzony -> brak cooldownu (fail-open)", () => {
        assert.equal(cooldownRemaining(100000, null), 0);
        assert.equal(cooldownRemaining(100000, "zepsute"), 0);
        assert.equal(cooldownRemaining(100000, "abc"), 0);
    });

    test("aktywny: 120 s minus uplyw", () => {
        assert.equal(cooldownRemaining(60000, "10000"), 70000);
    });

    test("timestamp z przyszlosci (zegar niegodny) -> pelne 120 s od odczytu", () => {
        assert.equal(cooldownRemaining(10000, "999999999"), 120000);
    });

    test("uplynal -> 0", () => {
        assert.equal(cooldownRemaining(200000, "10000"), 0);
    });
});
