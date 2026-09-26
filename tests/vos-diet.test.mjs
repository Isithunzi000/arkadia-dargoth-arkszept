// VoS diet container (codec_id 6): surowe pakiety Opus zamiast WebM
// na drucie. Oszczednosc ~150-1000 B na ramce (WebM MediaRecordera
// znika), jakosc identyczna. Punkt 2 fali W6 (zielone swiatlo ownera
// 2026-09-26); 700C (punkt 1) odrzucone na zawsze decyzja ownera.
// Uruchomienie z repo root: node --test tests/vos-diet.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { packOpusDiet, unpackOpusDiet, muxOpusWebM, demuxOpusWebM } from "../webm.js";
import { pickCodec, planMulticastVariants, CODEC_LABELS } from "../vos.js";
import { buildVoiceInner, parseVoiceInner, buildPairOfferFrame } from "../wire.js";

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

test("drabinka: diet (6) wygrywa z WebM (4) gdy peer ma bit5", () => {
    // webm mniejszy od diet jest nierealne; testujemy priorytet: oba mieszcza
    // sie, peer 0x29 (bit0+bit3+bit5) -> wybieramy 6
    assert.equal(
        pickCodec({ durationMs: 2000, captionLen: 0, webmBytes: 1500, dietBytes: 1300, peerCaps: 0x29 }),
        6
    );
});

test("drabinka: brak bit5 -> legacy WebM (4) jak dotychczas", () => {
    assert.equal(
        pickCodec({ durationMs: 2000, captionLen: 0, webmBytes: 1500, dietBytes: 1300, peerCaps: 0x09 }),
        4
    );
});

test("drabinka: bit5 ale brak bitrstreamu diet -> legacy WebM (4)", () => {
    assert.equal(
        pickCodec({ durationMs: 2000, captionLen: 0, webmBytes: 1500, dietBytes: null, peerCaps: 0x29 }),
        4
    );
});

test("drabinka: diet za duzy, WebM sie nie liczy (nierealne) -> codec2", () => {
    // oba powyzej budzetu 2305
    assert.equal(
        pickCodec({ durationMs: 2000, captionLen: 0, webmBytes: 5000, dietBytes: 4000, peerCaps: 0x29 }),
        0
    );
});

test("multicast: grupowanie per kodek z diet (0x29 vs 0x09)", () => {
    const plan = planMulticastVariants({
        durationMs: 2000,
        captionLen: 0,
        webmBytes: 1500,
        dietBytes: 1300,
        recipients: [
            { name: "Ala", caps: 0x29 },
            { name: "Bolek", caps: 0x09 },
        ],
    });
    const byCodec = new Map(plan.variants.map((v) => [v.codecId, v.names]));
    assert.deepEqual(byCodec.get(6), ["Ala"]);
    assert.deepEqual(byCodec.get(4), ["Bolek"]);
    assert.equal(plan.skipped.length, 0);
});

test("etykiety: 6 ma jakosc komunikatorowa (jak Opus)", () => {
    assert.equal(CODEC_LABELS[6], "komunikatorowa");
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
