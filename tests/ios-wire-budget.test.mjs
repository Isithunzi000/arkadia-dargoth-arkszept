// Jeden budzet IoS dla podgladu, walidacji i drutu. Dlugosc wejsciowa
// imageLines to pelny inner IMAGE (typ, TTL, podpis i bajty obrazu), bez
// powtarzania naglowka MSG ani tagu GCM.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    armorPayload,
    buildImageInner,
    buildMsgFrame,
    CHUNK_SIZE,
} from "../wire.js";
import {
    imageBudgetBytes,
    imageFits,
    imageInnerBytes,
    imageLines,
    imageWireLines,
} from "../ios.js";

const wire = await import("../wire.js");
const caption = new TextEncoder().encode("patrol");

function actualLines(inner) {
    const frame = buildMsgFrame(0, new Uint8Array(inner.length + 16));
    return armorPayload(frame, "AAA");
}

function imageInner(imageLength, ttlSec) {
    return buildImageInner({
        format: imageLength % 2 === 0 ? 0 : 3,
        width: 320,
        height: 240,
        ttlSec,
        caption,
        bytes: new Uint8Array(imageLength).fill(0x5a),
    });
}

test("kalkulator pelnego inner jest eksportowany i zgodny z armorPayload", () => {
    assert.equal(typeof wire.estimateInnerLines, "function");
    for (const ttlSec of [null, 120]) {
        for (const imageLength of [1, 100, 2294, 2295, 4629, 4630, 9000]) {
            const inner = imageInner(imageLength, ttlSec);
            const actual = actualLines(inner).length;
            assert.equal(wire.estimateInnerLines(inner.length), actual,
                `ttl=${ttlSec} image=${imageLength} inner=${inner.length}`);
            assert.equal(imageLines(inner.length), actual,
                `IOS ttl=${ttlSec} image=${imageLength}`);
            assert.equal(imageWireLines(imageLength, caption.length, ttlSec !== null), actual,
                `plan ttl=${ttlSec} image=${imageLength}`);
        }
    }
});

test("budzet N/N+1: WebP i AVIF, szept i telepatia, podpis oraz multipart", () => {
    for (const ttlSec of [null, 120]) {
        const timed = ttlSec !== null;
        for (let lines = 1; lines <= 6; lines++) {
            const maxInner = imageBudgetBytes(lines);
            assert.equal(imageLines(maxInner), lines,
                `max ttl=${ttlSec} lines=${lines}`);
            assert.equal(imageLines(maxInner + 1), lines + 1,
                `max+1 ttl=${ttlSec} lines=${lines}`);
            assert.equal(imageFits(maxInner), lines <= 6);
            assert.equal(imageFits(maxInner + 1), lines < 6);

            const header = 8 + caption.length + (timed ? 4 : 0);
            const inner = imageInner(maxInner - header, ttlSec);
            assert.equal(inner.length, maxInner);
            const armored = actualLines(inner);
            assert.equal(armored.length, lines);
            assert.ok(armored.every((line) => line.length <= 13 + CHUNK_SIZE));
            assert.equal(wire.estimateInnerLines(inner.length), armored.length);
            for (const bearerCap of [2, 6]) {
                assert.equal(imageLines(maxInner) <= bearerCap, lines <= bearerCap,
                    `cap=${bearerCap} ttl=${ttlSec} lines=${lines}`);
            }
        }
    }
});

test("TTL zmniejsza pojemnosc na obraz, nie budzet calego inner", () => {
    assert.equal(imageInnerBytes(100, caption.length, true) -
        imageInnerBytes(100, caption.length, false), 4);
    for (let lines = 1; lines <= 6; lines++) {
        const maxInner = imageBudgetBytes(lines);
        assert.equal(Math.floor(lines * CHUNK_SIZE * 5 / 8) - 25, maxInner);
        assert.equal(imageWireLines(100, caption.length, false),
            imageLines(imageInnerBytes(100, caption.length, false)));
        assert.equal(imageWireLines(100, caption.length, true),
            imageLines(imageInnerBytes(100, caption.length, true)));
    }
});
