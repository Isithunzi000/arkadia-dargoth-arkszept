// Wspolne limity wejscia, zasobow i czasu dla drabinki IoS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { imageBudgetBytes } from "../ios.js";

const ios = await import("../ios.js");

function decoded(width = 16, height = 8) {
    return { width, height, rgba: new Uint8Array(width * height * 4).fill(127) };
}

test("wejscie ma twardy limit bajtow, takze dokladnie na granicy", () => {
    assert.equal(typeof ios.validateImageInputBytes, "function");
    assert.equal(ios.validateImageInputBytes(ios.IMAGE_INPUT_MAX_BYTES), ios.IMAGE_INPUT_MAX_BYTES);
    assert.throws(() => ios.validateImageInputBytes(ios.IMAGE_INPUT_MAX_BYTES + 1),
        (err) => err && err.code === "IOS_INPUT_TOO_LARGE");
    assert.throws(() => ios.validateImageInputBytes(0),
        (err) => err && err.code === "IOS_INPUT_EMPTY");
});

test("dekompresyjna bomba wymiarow jest odrzucana przed drabinka", () => {
    assert.equal(typeof ios.validateDecodedImage, "function");
    assert.equal(ios.validateDecodedImage(decoded()), true);
    assert.throws(() => ios.validateDecodedImage(decoded(ios.IMAGE_SOURCE_MAX_DIM + 1, 1)),
        (err) => err && err.code === "IOS_DIMENSIONS_TOO_LARGE");
    assert.throws(() => ios.validateDecodedImage({ width: 4097, height: 4097, rgba: new Uint8Array(0) }),
        (err) => err && err.code === "IOS_PIXELS_TOO_LARGE");
    const bad = decoded();
    bad.rgba = bad.rgba.slice(1);
    assert.throws(() => ios.validateDecodedImage(bad),
        (err) => err && err.code === "IOS_RGBA_LENGTH");
});

test("rung ma limit wymiarow i dokladny rozmiar RGBA", () => {
    assert.equal(typeof ios.validateImageRungGeometry, "function");
    const exact = ios.validateImageRungGeometry(decoded(2048, 1024), 1024);
    assert.deepEqual(exact, { width: 1024, height: 512, rgbaBytes: 1024 * 512 * 4 });
    assert.throws(() => ios.validateImageRungGeometry(decoded(), ios.IMAGE_MAX_DIM + 1),
        (err) => err && err.code === "IOS_RUNG_DIMENSION");
});

test("timeout rungu konczy oczekiwanie, a pozne odrzucenie jest obsluzone", async () => {
    assert.equal(typeof ios.runIosLadder, "function");
    let rejectLate;
    const late = new Promise((_, reject) => { rejectLate = reject; });
    const operation = ios.runIosLadder({
        presets: [[1024, 40]],
        encodeRung: () => late,
        captionBytes: 0,
        timed: false,
        timeoutMs: 5,
    });
    await assert.rejects(operation, (err) => err && err.code === "IOS_RUNG_TIMEOUT");
    rejectLate(new Error("pozny blad enkodera"));
    await new Promise((resolve) => setTimeout(resolve, 0));
});

test("dokladna granica wygrywa, N+1 przechodzi nizej, pierwszy dobry stopuje", async () => {
    const maxEncoded = imageBudgetBytes(1) - 8;
    const calls = [];
    const chosen = await ios.runIosLadder({
        presets: [[1024, 40], [640, 30], [480, 20]],
        encodeRung: async (maxDim, quality) => {
            calls.push([maxDim, quality]);
            return new Uint8Array(maxDim === 1024 ? maxEncoded + 1 : maxDim === 640 ? maxEncoded : 1);
        },
        captionBytes: 0,
        timed: false,
        lineCap: 1,
        timeoutMs: 1000,
    });
    assert.equal(chosen.encoded.length, maxEncoded);
    assert.deepEqual(chosen, { encoded: chosen.encoded, maxDim: 640, quality: 30 });
    assert.deepEqual(calls, [[1024, 40], [640, 30]]);
});

test("wszystkie rungi poza budzetem daja null i nie ma wyniku do wysylki", async () => {
    let calls = 0;
    const chosen = await ios.runIosLadder({
        presets: [[1024, 40], [640, 30]],
        encodeRung: () => { calls += 1; return new Uint8Array(imageBudgetBytes(6)); },
        captionBytes: 0,
        timed: false,
        timeoutMs: 1000,
    });
    assert.equal(chosen, null);
    assert.equal(calls, 2);
});

test("koncowa walidacja bajtow respektuje TTL, podpis i limit nosnika", () => {
    assert.equal(typeof ios.assertImageWireFit, "function");
    const maxEncoded = imageBudgetBytes(2) - 8 - 4 - 6;
    const bytes = new Uint8Array(maxEncoded);
    assert.equal(ios.assertImageWireFit(bytes, 6, true, 2), true);
    assert.throws(() => ios.assertImageWireFit(new Uint8Array(maxEncoded + 1), 6, true, 2),
        (err) => err && err.code === "IOS_WIRE_BUDGET");
    assert.throws(() => ios.assertImageWireFit(new Uint8Array(0), 0, false, 6),
        (err) => err && err.code === "IOS_ENCODED_EMPTY");
});
