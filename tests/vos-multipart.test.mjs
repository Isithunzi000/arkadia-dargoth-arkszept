// ---------------------------------------------------------------------------
// Fala W4 (spec v1.8, 2026-10-01): VoS-6linie — zlote wektory ramki glosowej
// na drucie: buildVoiceInner -> armorPayload -> matchHeader2 -> zlozenie
// fragmentow -> base32Decode -> parseVoiceInner. Bajty inner deterministyczne
// per kodek (6 Opus-diet, 0/1/2 Codec2) i per tier linii (6/3/2/1).
// Zlote wektory pinaja FORMAT NA DRUCIE v1.8: kazda przyszla zmiana
// (marker, naglowek fragmentu, base32, rekord VOICE) psuje ten test.
// Uwaga: wektory wygenerowane z HEAD fali W3 (commit 64963793) i zapisane
// w docs/arkszept-wasm/wektory/vos_v18_<codec>-<tier>.armor; ramka MSG
// (naglowek sesji + tag GCM) NIE jest czescia wektora — zalezy od licznika
// i klucza, wiec golden obejmuje payload (inner) pakowany w armor.
// NIE regenerowac automatycznie: pliki .armor sa specyfikacja formatu.
// ---------------------------------------------------------------------------
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "url";
import {
    buildVoiceInner,
    parseVoiceInner,
    matchHeader2,
    base32Decode,
    voiceBudgetBytes,
    INNER2_VOICE,
} from "../wire.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const VEC_DIR = join(HERE, "../docs/arkszept-wasm/wektory");

const enc = new TextEncoder();

// deterministyczny bitstream testowy (nie przechodzi przez kodek —
// buildVoiceInner waliduje tylko rozmiar; wektor pina RAMKE, nie audio)
function patternedBytes(len, seed) {
    const b = new Uint8Array(len);
    for (let i = 0; i < len; i++) b[i] = (i * 31 + seed * 7) & 0xff;
    return b;
}

// zlote przypadki: [nazwa, codecId, tierL, durationMs, caption, bitstreamLen]
const CASES = [
    ["Opus-diet solo tier-6 (komunikatorowa)", 6, 6, 2500, "Hej", 3000],
    ["Codec2 3200 solo tier-6 (dobra radiowa)", 0, 6, 6000, "", 2400],
    ["Codec2 2400 multicast tier-3 (radiowa)", 1, 3, 6000, "Grupa", 1800],
    ["Codec2 1300 solo-tele tier-2 (radiowa taktyczna)", 2, 2, 20480, "", 3328],
    ["Codec2 1300 multicast tier-1 (radiowa taktyczna)", 2, 1, 10000, "A", 1625],
];

function buildCase([, codecId, L, durationMs, captionText, bitsLen]) {
    const caption = enc.encode(captionText);
    const bitstream = patternedBytes(bitsLen, codecId + L);
    const inner = buildVoiceInner(codecId, durationMs, caption, bitstream, voiceBudgetBytes(L));
    return { codecId, L, durationMs, caption, bitstream, inner };
}

function loadGolden(key) {
    return readFileSync(join(VEC_DIR, `vos_v18_${key}.armor`), "utf8")
        .split("\n")
        .filter((l) => l.length > 0);
}

function unarmor(lines) {
    const frags = [];
    let partCount = 0;
    for (const line of lines) {
        const m = matchHeader2(line);
        assert.equal(m.kind, "ok", `naglowek fragmentu poprawny: ${line.slice(0, 13)}`);
        if (partCount === 0) partCount = m.partCount;
        assert.equal(m.partCount, partCount, "spójny partCount we wszystkich fragmentach");
        frags[m.partIdx - 1] = m.fragment;
    }
    assert.equal(frags.filter(Boolean).length, partCount, "wszystkie fragmenty obecne");
    return base32Decode(frags.join(""));
}

describe("W4: VoS armor->parse roundtrip deterministyczny per kodek i tier", () => {
    for (const c of CASES) {
        const { codecId, L, durationMs, caption, bitstream } = buildCase(c);
        const key = `${codecId}-${L}`;
        test(`${c[0]}: zloty wektor zlozony z powrotem do inner`, () => {
            const { inner } = buildCase(c);
            // buildVoiceInner pina typ VOICE + pola naglowka rekordu
            assert.equal(inner[0], INNER2_VOICE);
            assert.equal(inner[1], codecId);
            assert.equal(inner[2] | (inner[3] << 8), durationMs);
            assert.equal(inner[4], caption.length);
            const goldenLines = loadGolden(key);
            assert.ok(goldenLines.length >= 1 && goldenLines.length <= 6,
                `ramka VoS mieści się w tierze ${L} (${goldenLines.length} linii)`);
            const decoded = unarmor(goldenLines);
            assert.deepEqual(decoded, inner, "bajty inner identyczne z zlotym wektorem");
            // parser odbiorczy widzi te same pola
            const parsed = parseVoiceInner(decoded);
            assert.ok(parsed, "parseVoiceInner akceptuje rekord");
            assert.equal(parsed.codecId, codecId);
            assert.equal(parsed.durationMs, durationMs);
            assert.deepEqual(parsed.caption, caption);
            assert.deepEqual(parsed.bitstream, bitstream);
        });
    }

    test("wektory pokrywaja wszystkie 4 kodeki i tiery 6/3/2/1", () => {
        const keys = CASES.map((c) => `${c[1]}-${c[2]}`).sort();
        assert.deepEqual(keys, ["0-6", "1-3", "2-1", "2-2", "6-6"]);
        for (const k of keys) assert.ok(loadGolden(k).length > 0, `wektor ${k} istnieje`);
    });
});
