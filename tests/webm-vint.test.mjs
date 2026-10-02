// A3+A4: vint EBML powyzej 32 bitow (2**) + twardy cap SimpleBlock int16.
// RED na kodzie sprzed fixu: 1 << (7*w) zawija sie dla w >= 5,
// muxOpusWebM nie odrzuca strumieni > 32767 ms (timestamp int16 BE).
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeVint, muxOpusWebM, demuxOpusWebM } from "../webm.js";

function widthOf(n) {
    const out = [];
    writeVint(out, n);
    return out.length;
}

test("A3: writeVint granice szerokosci w=1..5 (2** zamiast zawijanego <<)", () => {
    // n = 2**(7w) - 2  -> szerokosc w
    // n = 2**(7w) - 1  -> szerokosc w+1 (same jedynki sa zarezerwowane)
    const edges = [
        [1, 126], [2, 127],
        [2, 16382], [3, 16383],
        [3, 2097150], [4, 2097151],
        [4, 268435454], [5, 268435455],
        [5, 34359738366], [6, 34359738367],
    ];
    for (const [w, n] of edges) {
        assert.equal(widthOf(n), w, `writeVint(${n}) ma miec ${w} bajtow`);
    }
});

test("A3: writeVint(n) dlaw>=5 koduje marker i wartosc poprawnie (bez zawijania)", () => {
    // 2**28 - 1 = 268435455: 5 bajtow, pierwszy = 0x08 (marker 5-bajtowego vint)
    const out = [];
    writeVint(out, 268435455);
    assert.equal(out.length, 5);
    assert.equal(out[0], 0x08);
    // odtworzenie wartosci z bajtow (MSB first, 35 bitow payload)
    let v = out[0] & 0x07;
    for (let i = 1; i < 5; i++) v = v * 256 + out[i];
    assert.equal(v, 268435455);
});

test("A3+A4 regresja: mux -> demux zwraca te same pakiety i timestampy", () => {
    const packets = [
        new Uint8Array([0x11, 0x22, 0x33]),
        new Uint8Array([0x44, 0x55]),
        new Uint8Array([0x66, 0x77, 0x88, 0x99]),
    ];
    const webm = muxOpusWebM(packets);
    const back = demuxOpusWebM(webm);
    assert.equal(back.packets.length, 3);
    for (let i = 0; i < 3; i++) {
        assert.deepEqual(Array.from(back.packets[i]), Array.from(packets[i]));
        assert.equal(back.timestampsMs[i], i * 20);
    }
});

test("A4: muxOpusWebM odrzuca strumien dluzszy niz 32767 ms (int16 SimpleBlock)", () => {
    const tooLong = [];
    for (let i = 0; i < 1639; i++) tooLong.push(new Uint8Array([0xaa]));
    assert.throws(() => muxOpusWebM(tooLong), /32767/);
    // 1638 pakietow = 32760 ms - jeszcze OK
    const ok = [];
    for (let i = 0; i < 1638; i++) ok.push(new Uint8Array([0xbb]));
    assert.doesNotThrow(() => muxOpusWebM(ok));
});
