// ---------------------------------------------------------------------------
// Fala 4.0.19: cap czasu dieta liczony z budzetu tieru + Opus CBR per tier.
// RED udowodniony lokalnie na 42b9fc7: eksporty VOICE_DIET_BITRATE_BPS,
// VOICE_DIET_FLOOR_MS, voiceDietCapMs, opusDietBytes nie istnieja, a
// cutVoiceCap nie przyjmuje jawnego capMs.
// Arytmetyka CBR: ramka 20 ms = bitrate/400 bajtow; kontener diet
// = 2 B naglowek + 2 B/pakiet (patrz tests/vos-diet.test.mjs).
// ---------------------------------------------------------------------------
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { voiceBudgetBytes } from "../wire.js";
import {
    VOICE_DIET_BITRATE_BPS,
    VOICE_DIET_FLOOR_MS,
    voiceDietCapMs,
    opusDietBytes,
    cutVoiceCap,
    resampleTo8k,
} from "../vos.js";

describe("diet-cap: cap czasu dieta per tier (budzetowy, CBR)", () => {
    test("stale: bity per tier + podloga 5 s", () => {
        assert.deepEqual(VOICE_DIET_BITRATE_BPS, { 1: 12000, 2: 8000, 3: 6400 });
        assert.equal(VOICE_DIET_FLOOR_MS, 5000);
    });
    test("solo N=1: 12 kbps, cap 8720 ms w budzecie 13 980 B", () => {
        assert.equal(voiceDietCapMs(1, voiceBudgetBytes(6), 0), 8720);
        // 436 ramek x (30 B ramka + 2 B kontener) + 2 B naglowek = 13 954
        assert.equal(opusDietBytes(12000, 8720), 436 * 32 + 2);
        assert.ok(opusDietBytes(12000, 8720) <= voiceBudgetBytes(6));
    });
    test("duo N=2: 8 kbps, cap 6320 ms w budzecie 6 975 B", () => {
        assert.equal(voiceDietCapMs(2, voiceBudgetBytes(3), 0), 6320);
        assert.equal(opusDietBytes(8000, 6320), 316 * 22 + 2);
        assert.ok(opusDietBytes(8000, 6320) <= voiceBudgetBytes(3));
    });
    test("trio N=3: 6,4 kbps, cap 5140 ms w budzecie 4 640 B", () => {
        assert.equal(voiceDietCapMs(3, voiceBudgetBytes(2), 0), 5140);
        assert.equal(opusDietBytes(6400, 5140), 257 * 18 + 2);
        assert.ok(opusDietBytes(6400, 5140) <= voiceBudgetBytes(2));
    });
    test("grupa N>=4: brak dieta (cap ponizej podlogi 5 s)", () => {
        assert.equal(voiceDietCapMs(4, voiceBudgetBytes(1), 0), null);
        assert.equal(voiceDietCapMs(8, voiceBudgetBytes(1), 0), null);
    });
    test("caption skraca cap (100 B => solo 8660 ms)", () => {
        assert.equal(voiceDietCapMs(1, voiceBudgetBytes(6), 100), 8660);
    });
    test("opusDietBytes: niepelne ramki zaokraglane w gore", () => {
        assert.equal(opusDietBytes(12000, 1000), 50 * 32 + 2);
        assert.equal(opusDietBytes(12000, 1), 1 * 32 + 2);
    });
});

describe("cutVoiceCap: jawny capMs (fala 4.0.19)", () => {
    const sr = 8000;
    test("capMs przycina powyzej capu z flaga", () => {
        const long_ = new Int16Array(sr * 12); // 12 s
        const r = cutVoiceCap(long_, sr, "solo", 8720);
        assert.equal(r.cut, true);
        assert.equal(r.pcm.length, Math.round((8720 * sr) / 1000));
    });
    test("capMs: ponizej capu nietkniety", () => {
        const short_ = new Int16Array(sr * 5);
        const r = cutVoiceCap(short_, sr, "solo", 8720);
        assert.equal(r.cut, false);
        assert.equal(r.pcm.length, short_.length);
    });
    test("bez capMs: stary sufit per tryb (multi 10 s)", () => {
        const long_ = new Int16Array(sr * 12);
        const r = cutVoiceCap(long_, sr, "multi");
        assert.equal(r.cut, true);
        assert.equal(r.pcm.length, 10 * sr);
    });
});

describe("resampleTo8k: filtr antyaliasingowy (FIR)", () => {
    // Ton 6 kHz probkowany 16 kHz: decymacja bez filtra odbija go do
    // 2 kHz (Nyquist po decymacji = 4 kHz). FIR ma odbicie stlumic.
    function tone(rate, freq, secs) {
        const n = Math.round(rate * secs);
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) out[i] = Math.sin((2 * Math.PI * freq * i) / rate);
        return out;
    }
    // Amplituda skladowej freq w sygnale (kwadratura sin/cos).
    function ampAt(x, sr, freq) {
        let s = 0;
        let c = 0;
        for (let i = 0; i < x.length; i++) {
            const ph = (2 * Math.PI * freq * i) / sr;
            s += x[i] * Math.sin(ph);
            c += x[i] * Math.cos(ph);
        }
        return (2 * Math.sqrt(s * s + c * c)) / x.length;
    }
    test("ton 6 kHz @16 kHz: alias 2 kHz stlumiony >= 20 dB wzgledem pasma", () => {
        const alias = ampAt(resampleTo8k(tone(16000, 6000, 0.5), 16000), 8000, 2000);
        const ref = ampAt(resampleTo8k(tone(16000, 2000, 0.5), 16000), 8000, 2000);
        assert.ok(ref > 0.5, "referencja pasmowa zywa");
        const db = 20 * Math.log10(alias / ref);
        assert.ok(db <= -20, `alias ${db.toFixed(1)} dB, oczekiwano <= -20 dB`);
    });
    test("dlugosc wyjscia bez zmian wzgledem toru liniowego", () => {
        const pcm = new Float32Array(16000);
        assert.equal(resampleTo8k(pcm, 16000).length, 8000);
    });
});
