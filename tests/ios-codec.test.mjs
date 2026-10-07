// IoS: prawdziwy enkoder AVIF z bundle'a (stock @jsquash/avif@2.1.1,
// artefakt npm 3,49 MB, decyzja 24 - bez CDN). Zloty punkt odniesienia:
// staly obraz 64x48 RGBA -> dokladnie 341 B, ftypavif, sha256 staly
// (identyczny dla stocka i wczesniejszego builda pipeline'u ownera -
// weryfikacja bajt-w-bajt 2026-10-08, fala B).
// (Re-encode nie jest bitowo-deterministyczny miedzy WERSJAMI enkodera -
// spec 15.7; w obrebie builda musi byc deterministyczny.)
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import createAvifEnc from "../avif_enc.js";
import { AVIF_WASM_B64 } from "../avif_wasm.js";

const GOLDEN_SHA256 = "9c0486535d27a8e89854d38e2532a3986f0cb92d72592067b9d3843ca50608cd";

function testImage(w = 64, h = 48) {
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            data[i] = x * 4;
            data[i + 1] = y * 5;
            data[i + 2] = 128;
            data[i + 3] = 255;
        }
    }
    return { data, w, h };
}

const OPTS = {
    quality: 30, qualityAlpha: 30, denoiseLevel: 0, tileRowsLog2: 0,
    tileColsLog2: 0, speed: 8, subsample: 0, chromaDeltaQ: false,
    sharpness: 0, enableSharpYUV: false, tune: 0, bitDepth: 8,
};

describe("AVIF WASM (bundle plugina, @jsquash/avif, speed 8)", () => {
    test("encode stalego obrazu: 341 B, ftypavif, sha256 zloty", async () => {
        const M = await createAvifEnc({
            wasmBinary: new Uint8Array(Buffer.from(AVIF_WASM_B64, "base64")),
        });
        const { data, w, h } = testImage();
        const out = M.encode(data, w, h, OPTS);
        assert.ok(out, "encode zwrocilo bajty");
        assert.equal(out.length, 341);
        assert.equal(Buffer.from(out.subarray(4, 12)).toString(), "ftypavif");
        assert.equal(createHash("sha256").update(out).digest("hex"), GOLDEN_SHA256);
    });

    test("determinizm w obrebie builda: dwa przebiegi bajt w bajt", async () => {
        const M = await createAvifEnc({
            wasmBinary: new Uint8Array(Buffer.from(AVIF_WASM_B64, "base64")),
        });
        const { data, w, h } = testImage(32, 32);
        const a = M.encode(data, w, h, OPTS);
        const b = M.encode(data, w, h, OPTS);
        assert.deepEqual(a, b);
    });

    test("jakosc zmienia rozmiar (q20 < q40 przy tym samym obrazie)", async () => {
        const M = await createAvifEnc({
            wasmBinary: new Uint8Array(Buffer.from(AVIF_WASM_B64, "base64")),
        });
        // zaszumiony obraz, zeby jakosc miala znaczenie
        const { data, w, h } = testImage(96, 96);
        for (let i = 0; i < data.length; i += 4) {
            data[i] = (i * 7919) % 256;
            data[i + 1] = (i * 104729) % 256;
        }
        const q20 = M.encode(data, w, h, { ...OPTS, quality: 20, qualityAlpha: 20 });
        const q40 = M.encode(data, w, h, { ...OPTS, quality: 40, qualityAlpha: 40 });
        assert.ok(q20.length < q40.length, `q20=${q20.length} q40=${q40.length}`);
    });
});
