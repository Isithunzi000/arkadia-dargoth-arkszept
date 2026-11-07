// VoS diet container (codec_id 6): surowe pakiety Opus zamiast WebM
// na drucie. Oszczednosc ~150-1000 B na ramce (WebM MediaRecordera
// znika), jakosc identyczna. Punkt 2 fali W6 (zielone swiatlo ownera
// 2026-09-26); 700C ma odbior i dekodowanie, ale nie nadawczy dobor.
// Uruchomienie z repo root: node --test tests/vos-diet.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { packOpusDiet, unpackOpusDiet, muxOpusWebM, demuxOpusWebM } from "../webm.js";
import { pickCodec, planMulticastVariants, CODEC_LABELS } from "../vos.js";
import { buildVoiceInner, parseVoiceInner, buildPairOfferFrame, VOICE_KNOWN_CODECS } from "../wire.js";

function pkt(...bytes) {
    return new Uint8Array(bytes);
}

test("diet: pack/unpack round-trip (pakiety o roznych dlugosciach)", () => {
    const packets = [pkt(1, 2, 3), pkt(4), pkt(5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16)];
    const packed = packOpusDiet(packets);
    const out = unpackOpusDiet(packed);
    assert.ok(out, "unpack zwraca wynik");
    assert.equal(out.packets.length, 3);
    packets.forEach((p, i) => assert.deepEqual([...out.packets[i]], [...p]));
});

test("diet: rozmiar naglowka = 2 + 2*n bajtow (minimum dla 20 ms Opusa)", () => {
    // 2 pakietowe ramki: 2B count + 2x2B len = 6 B narzutu
    const packed = packOpusDiet([pkt(1, 2), pkt(3, 4)]);
    assert.equal(packed.length, 2 + 2 * 2 + 4);
});

test("diet: pakiet pusty odrzucany (len 0 nie jest pakietem Opus)", () => {
    // recznie: count=1, len=0
    const bad = new Uint8Array([1, 0, 0, 0]);
    assert.equal(unpackOpusDiet(bad), null);
});

test("diet: unpack odrzuca uszkodzone ramki (null, bez wyjatku)", () => {
    assert.equal(unpackOpusDiet(new Uint8Array(0)), null, "pusty bufor");
    assert.equal(unpackOpusDiet(new Uint8Array([0, 0])), null, "count=0");
    assert.equal(unpackOpusDiet(new Uint8Array([1, 0, 5, 1, 2])), null, "len wykracza poza bufor");
    assert.equal(unpackOpusDiet(new Uint8Array([1, 0, 2, 1, 2, 9])), null, "smieci na koncu");
});

test("diet: webm -> demux -> diet -> unpack == te same pakiety", () => {
    const packets = [
        pkt(0xf1, 0x02, 0x03, 0x04),
        pkt(0xf2, 0x05),
        pkt(0xf3, 0x06, 0x07, 0x08, 0x09, 0x0a),
    ];
    const webm = muxOpusWebM(packets);
    const demuxed = demuxOpusWebM(webm);
    const diet = packOpusDiet(demuxed.packets);
    const out = unpackOpusDiet(diet);
    assert.ok(out);
    packets.forEach((p, i) => assert.deepEqual([...out.packets[i]], [...p]));
});

test("drabinka: diet (6) wygrywa gdy peer ma bit5", () => {
    assert.equal(
        pickCodec({ durationMs: 2000, captionLen: 0, dietBytes: 1300, peerCaps: 0x29 }),
        6
    );
});

test("W7: brak bit5 -> NIE legacy (4 wyciety), spadek na Codec2", () => {
    assert.equal(
        pickCodec({ durationMs: 2000, captionLen: 0, dietBytes: 1300, peerCaps: 0x09 }),
        0
    );
});

test("W7: bit5 ale brak bitstreamu diet -> spadek na Codec2 (nie legacy)", () => {
    assert.equal(
        pickCodec({ durationMs: 2000, captionLen: 0, dietBytes: null, peerCaps: 0x29 }),
        0
    );
});

test("drabinka: diet za duzy -> codec2", () => {
    // powyzej budzetu 2305
    assert.equal(
        pickCodec({ durationMs: 2000, captionLen: 0, dietBytes: 4000, peerCaps: 0x29 }),
        0
    );
});

test("multicast: grupowanie per kodek z diet; W7: sam bit3 (0x09) laduje w Codec2", () => {
    const plan = planMulticastVariants({
        durationMs: 2000,
        captionLen: 0,
        dietBytes: 1300,
        recipients: [
            { name: "Ala", caps: 0x29 },
            { name: "Bolek", caps: 0x09 },
        ],
    });
    const byCodec = new Map(plan.variants.map((v) => [v.codecId, v.names]));
    assert.deepEqual(byCodec.get(6), ["Ala"]);
    assert.deepEqual(byCodec.get(0), ["Bolek"]);
    assert.equal(byCodec.get(4), undefined, "variant 4 nie istnieje (legacy wyciety)");
    assert.equal(plan.skipped.length, 0);
});

test("etykiety: 6 ma jakosc komunikatorowa (jak Opus); 4 bez etykiety (W7)", () => {
    assert.equal(CODEC_LABELS[6], "komunikatorowa");
    assert.equal(CODEC_LABELS[4], undefined);
});

test("W7: kodek 4 (legacy WebM) wyciety - build rzuca, parse zwraca null", () => {
    // zero kompatybilnosci wstecznej (decyzja ownera 2026-09-27): ramki
    // codec_id 4 sa dla nas nieznanym kodekiem, tak jak MELP (5)
    assert.ok(!VOICE_KNOWN_CODECS.includes(4), "4 spoza VOICE_KNOWN_CODECS");
    assert.throws(() => buildVoiceInner(4, 2000, new Uint8Array(0), new Uint8Array([1, 2, 3])));
    const ok6 = buildVoiceInner(6, 2000, new Uint8Array(0), new Uint8Array([1, 2, 3]));
    const crafted = new Uint8Array(ok6);
    crafted[1] = 4; // podmiana codec_id po budowie
    assert.equal(parseVoiceInner(crafted), null, "parse: codec_id 4 odrzucany");
});

test("wire: VOICE codec_id 6 przechodzi build/parse, 5 odrzucane", () => {
    const ok = buildVoiceInner(6, 2000, new Uint8Array([65]), new Uint8Array([1, 2, 3]));
    const parsed = parseVoiceInner(ok);
    assert.ok(parsed);
    assert.equal(parsed.codecId, 6);
    assert.deepEqual([...parsed.bitstream], [1, 2, 3]);
    // build strony odrzuca nieznany kodek wyjatkiem (twarda regula V3);
    // parse strony odrzuca go null-em (obrona glebokosci) — weryfikacja
    // recznie zlozona ramka z codec_id 5 (MELP, rezerwacja)
    assert.throws(() => buildVoiceInner(5, 2000, new Uint8Array(0), new Uint8Array([1])));
    const crafted = new Uint8Array([ok[0], 5, 2000 & 0xff, (2000 >> 8) & 0xff, 0, 1]);
    assert.equal(parseVoiceInner(crafted), null, "parse: codec_id 5 odrzucany");
});

test("wire: caps 0x3f akceptowane (bit5 = diet), 0x40 odrzucane", () => {
    const f = buildPairOfferFrame(new Uint8Array(32).fill(7), 0x3f);
    assert.equal(f[33], 0x3f);
    assert.throws(() => buildPairOfferFrame(new Uint8Array(32), 0x40));
});


// --- W8 fala C (F-3): writeVint odrzuca niepoprawne rozmiary ---
test("F-3: writeVint eksportowany, n <= 0 odrzucane", async () => {
    const { writeVint } = await import("../webm.js");
    assert.equal(typeof writeVint, "function", "writeVint musi byc eksportowany");
    assert.throws(() => writeVint([], 0), /rozmiar/, "n = 0 odrzucane");
    assert.throws(() => writeVint([], -5), /rozmiar/, "n < 0 odrzucane");
    // poprawne rozmiary nietknięte
    const out = [];
    writeVint(out, 1);
    assert.equal(out.length, 1);
    assert.equal(out[0], 0x81);
});
