// VoS (ArkSzept v1 pkt. 16): czysta logika modulu vos.js - trim ciszy
// (energy gate z hiszterza 150 ms), drabinka auto-doboru kodeka (16.5),
// podzial multicastu na warianty wg caps (decyzja 26), etykiety jakosci.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
    VOICE_HARD_STOP_MS, CODEC_LABELS,
    trimSilence, codec2Bytes, pickCodec, planMulticastVariants,
    downmixToMono, resampleTo8k, cutVoiceCap,
} from "../vos.js";

// PCM 8 kHz mono int16: cisza 0.5 s | glos 1 s | cisza 0.5 s
function pcmWithSpeech(speechMs, silenceMs = 500, amp = 8000) {
    const sr = 8000;
    const n = Math.round((speechMs + 2 * silenceMs) * sr / 1000);
    const pcm = new Int16Array(n);
    const from = Math.round(silenceMs * sr / 1000);
    const to = from + Math.round(speechMs * sr / 1000);
    for (let i = from; i < to; i++) pcm[i] = (i % 2 ? 1 : -1) * amp;
    return pcm;
}

describe("trim ciszy (16.6 pkt 2)", () => {
    test("przycina cisze z obu koncow, duration po trimie", () => {
        const r = trimSilence(pcmWithSpeech(1000), 8000);
        // glos 1000 ms + hiszterza ~150 ms z kazdej strony
        assert.ok(r.durationMs >= 1000 && r.durationMs <= 1400, `durationMs=${r.durationMs}`);
        assert.ok(r.pcm.length < pcmWithSpeech(1000).length, "PCM krotszy po trimie");
    });

    test("hiszterza 150 ms: krotka przerwa w mowie NIE jest cieta", () => {
        // glos 400 ms | cisza 100 ms | glos 400 ms (przerwa < 150 ms)
        const sr = 8000;
        const pcm = new Int16Array(900 * sr / 1000);
        for (let i = 0; i < 400 * sr / 1000; i++) pcm[i] = 7000;
        for (let i = 500 * sr / 1000; i < 900 * sr / 1000; i++) pcm[i] = 7000;
        const r = trimSilence(pcm, sr);
        assert.ok(r.durationMs >= 890, `przerwa 100 ms zachowana: ${r.durationMs}`);
    });

    test("sama cisza -> durationMs 0 (nagranie puste)", () => {
        const r = trimSilence(new Int16Array(8000), 8000);
        assert.equal(r.durationMs, 0);
    });

    test("cichy poczatek szeptu (pod progiem, ale krotki) zostaje", () => {
        // 100 ms cichego (amp 300) + 800 ms glosu: trim od pierwszego
        // przekroczenia progu, ale z zapasem hiszterzy wstecz
        const sr = 8000;
        const pcm = new Int16Array(900 * sr / 1000);
        for (let i = 100 * sr / 1000; i < pcm.length; i++) pcm[i] = 6000;
        for (let i = 0; i < 100 * sr / 1000; i++) pcm[i] = 300;
        const r = trimSilence(pcm, sr);
        // start najwyzej ~150 ms przed gloskiem, czyli cichy poczatek zjedzony
        // tylko czesciowo; koniec = koniec mowy + do 150 ms
        assert.ok(r.durationMs >= 800 && r.durationMs <= 1050, `durationMs=${r.durationMs}`);
    });
});

describe("drabinka auto-doboru kodeka (16.5)", () => {
    test("twardy stop 10 s i stale", () => {
        assert.equal(VOICE_HARD_STOP_MS, 10000);
        assert.equal(CODEC_LABELS[4], "komunikatorowa");
        assert.equal(CODEC_LABELS[0], "dobra radiowa");
        assert.equal(CODEC_LABELS[1], "radiowa");
        assert.equal(CODEC_LABELS[2], "radiowa taktyczna");
    });

    test("codec2Bytes: ramki x bajty (3200: 8B/20ms, 2400: 6B/20ms, 1300: 7B/40ms)", () => {
        assert.equal(codec2Bytes(0, 1000), 50 * 8);
        assert.equal(codec2Bytes(1, 1000), 50 * 6);
        assert.equal(codec2Bytes(2, 1000), 25 * 7);
        assert.equal(codec2Bytes(2, 1020), 26 * 7); // sufit ramek
    });

    test("Opus na szczycie: <=2.5 s i miesci sie w budzecie i peer bit3=1", () => {
        // webm 1500 B, caption 0 -> budzet 2305: Opus
        assert.equal(pickCodec({ durationMs: 2000, captionLen: 0, webmBytes: 1500, peerCaps: 0x09 }), 4);
    });

    test("peer bez bit3 -> drabinka zaczyna sie od Codec2 3200", () => {
        // 2000 ms @3200: 100 ramek x 8 B = 800 B <= 2305
        assert.equal(pickCodec({ durationMs: 2000, captionLen: 0, webmBytes: 1500, peerCaps: 0x01 }), 0);
    });

    test("Opus za duzy (webm > budzet) -> spadek na Codec2 3200", () => {
        assert.equal(pickCodec({ durationMs: 2400, captionLen: 0, webmBytes: 2400, peerCaps: 0x09 }), 0);
    });

    test("5.7 s -> 3200 (285 x 8 = 2280 <= 2305); caption 100 B zjada budzet -> 2400", () => {
        assert.equal(pickCodec({ durationMs: 5700, captionLen: 0, webmBytes: null, peerCaps: 0x09 }), 0);
        // budzet 2205: 3200 nie miesci (2280), 2400: 285 x 6 = 1710 OK
        assert.equal(pickCodec({ durationMs: 5700, captionLen: 100, webmBytes: null, peerCaps: 0x09 }), 1);
    });

    test("8 s -> 2400 nie miesci (400 x 6 = 2400 > 2305) -> 1300 (200 x 7 = 1400)", () => {
        assert.equal(pickCodec({ durationMs: 8000, captionLen: 0, webmBytes: null, peerCaps: 0x09 }), 2);
    });

    test("10 s -> 1300 (250 x 7 = 1750); ponad 10 s -> null", () => {
        assert.equal(pickCodec({ durationMs: 10000, captionLen: 0, webmBytes: null, peerCaps: 0x09 }), 2);
        assert.equal(pickCodec({ durationMs: 10001, captionLen: 0, webmBytes: null, peerCaps: 0x09 }), null);
    });

    test("brak webm (brak kandydata Opus) -> Codec2 wg dlugosci", () => {
        assert.equal(pickCodec({ durationMs: 1000, captionLen: 0, webmBytes: null, peerCaps: 0x09 }), 0);
    });
});

describe("multicast: warianty per odbiorca (16.6 pkt 6, decyzja 26)", () => {
    test("podzial na dwie grupy wg bit3; bit0=0 pomijany z powodem", () => {
        const r = planMulticastVariants({
            durationMs: 2000,
            captionLen: 0,
            webmBytes: 1500,
            recipients: [
                { name: "Bob", caps: 0x09 },   // VoS + Opus
                { name: "Ewa", caps: 0x01 },   // VoS bez Opus
                { name: "Cel", caps: 0x08 },   // Opus bez VoS (bez bit0!) -> pomijany
                { name: "Daga", caps: 0x00 },  // stara wersja -> pomijana
            ],
        });
        assert.equal(r.variants.length, 2);
        const opus = r.variants.find((v) => v.codecId === 4);
        const c2 = r.variants.find((v) => v.codecId === 0);
        assert.deepEqual(opus.names, ["Bob"]);
        assert.deepEqual(c2.names, ["Ewa"]);
        assert.deepEqual(
            r.skipped.map((s) => s.name).sort(),
            ["Cel", "Daga"]
        );
        assert.ok(r.skipped.every((s) => s.reason.includes("głosu") || s.reason.includes("VoS")));
    });

    test("jedna grupa gdy wszyscy z bit3; Opus za duzy -> wszyscy na Codec2", () => {
        const r = planMulticastVariants({
            durationMs: 2000,
            captionLen: 0,
            webmBytes: 1500,
            recipients: [{ name: "Bob", caps: 0x09 }, { name: "Ewa", caps: 0x09 }],
        });
        assert.equal(r.variants.length, 1);
        assert.equal(r.variants[0].codecId, 4);
        const big = planMulticastVariants({
            durationMs: 2000,
            captionLen: 0,
            webmBytes: 2400, // > budzet
            recipients: [{ name: "Bob", caps: 0x09 }, { name: "Ewa", caps: 0x09 }],
        });
        assert.equal(big.variants[0].codecId, 0);
    });

    test("nadawca enkoduje co najwyzej dwa warianty", () => {
        const r = planMulticastVariants({
            durationMs: 9000,
            captionLen: 0,
            webmBytes: null,
            recipients: [
                { name: "Bob", caps: 0x09 },
                { name: "Ewa", caps: 0x01 },
                { name: "Cel", caps: 0x09 },
            ],
        });
        assert.ok(r.variants.length <= 2);
        assert.equal(r.variants[0].codecId, 2); // 9 s -> 1300 dla wszystkich
    });
});


// ---------------------------------------------------------------------------
// U4c: glosowka z pliku (spec 16.6 pkt 1b) - czyste funkcje toru plikowego
// ---------------------------------------------------------------------------

describe("U4c: tor plikowy - downmix/resample/cap", () => {
    test("downmixToMono: stereo -> mono (srednia kanalow)", () => {
        const L = new Float32Array([1000, -1000, 500, -500]);
        const R = new Float32Array([3000, 1000, -500, 500]);
        const mono = downmixToMono([L, R]);
        assert.deepEqual([...mono], [2000, 0, 0, 0]);
    });

    test("resampleTo8k: 16 kHz -> 8 kHz polowa probek, int16", () => {
        const in16k = new Float32Array(16000);
        for (let i = 0; i < in16k.length; i++) in16k[i] = i % 2 ? 0.5 : -0.5;
        const out = resampleTo8k(in16k, 16000);
        assert.ok(out instanceof Int16Array);
        assert.equal(out.length, 8000);
        assert.ok(Math.abs(out[0]) > 10000); // 0.5 * 32767
    });

    test("resampleTo8k: 8 kHz -> bez zmian dlugosci", () => {
        const in8k = new Float32Array(8000).fill(0.1);
        assert.equal(resampleTo8k(in8k, 8000).length, 8000);
    });

    test("cutVoiceCap: >10 s twardo ciety do 10 s z flaga; krotszy nietkniety", () => {
        const long_ = new Int16Array(12000 * 8); // 12 s @ 8k
        const r = cutVoiceCap(long_, 8000);
        assert.equal(r.cut, true);
        assert.equal(r.pcm.length, 10000 * 8);
        const short_ = new Int16Array(2000 * 8);
        const r2 = cutVoiceCap(short_, 8000);
        assert.equal(r2.cut, false);
        assert.equal(r2.pcm.length, short_.length);
    });
});
