// Engine v3 (ArkSzept v1, twarda cesura): caps w ramkach PAIR, odrzut
// ramek bez caps, CHUNK_SIZE 3736, ramka wewnetrzna VOICE 0x03 z
// walidacjami V1-V4, renumeracja TEXT_TIMED->0x05 / DELETE->0x06.
// Wektory zlote: TV-6a/6b (docs/ARKSZEPT-v1.md, przeliczone 2026-09-19).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "url";
import {
    CHUNK_SIZE, FRAME_PAIR_OFFER, FRAME_PAIR_ACCEPT,
    INNER2_TEXT, INNER2_TEXT_TIMED, INNER2_DELETE, INNER2_VOICE,
    VOICE_MAX_DURATION_MS, VOICE_MAX_CAPTION_BYTES, VOICE_MAX_BODY,
    buildPairOfferFrame, buildPairAcceptFrame, parseFrame2,
    buildVoiceInner, parseVoiceInner,
    armorPayload, base32Encode,
    ContactMachine2, x25519Base,
} from "../wire.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const hex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));

// klucze TV-2 (docs/ARKSZEPT-v1.md)
const PUB_A = hex("37a77b756410336f01aa90752ae9d02a73c66c02eef67538ab62494c220aef24");
const PUB_B = hex("a780273fb75779136f2274db232d6a7ab22fb4f2f609e23fcaa0127051edf965");

describe("engine v3: ramki PAIR z caps (TV-6a/6b)", () => {
    test("TV-6a: PAIR_OFFER 34B = typ || pub || caps, zloty wektor", () => {
        const f = buildPairOfferFrame(PUB_A, 0x0f);
        assert.equal(f.length, 34);
        assert.equal(
            Buffer.from(f).toString("hex"),
            "0137a77b756410336f01aa90752ae9d02a73c66c02eef67538ab62494c220aef240f"
        );
        // opancerzony payload (msgId AAA, 1 fragment)
        const lines = armorPayload(f, "AAA");
        assert.equal(lines.length, 1);
        assert.equal(
            lines[0],
            "123ABDAAAABABAE32O63VMQIDG3YBVKIHKKXJ2AVHHRTMALXPM5JYVNRESTBCBLXSIDY"
        );
    });

    test("TV-6b: PAIR_ACCEPT 42B = typ || pub || echo8 || caps, zloty wektor", () => {
        const f = buildPairAcceptFrame(PUB_B, PUB_A.slice(0, 8), 0x0f);
        assert.equal(f.length, 42);
        assert.equal(
            Buffer.from(f).toString("hex"),
            "02a780273fb75779136f2274db232d6a7ab22fb4f2f609e23fcaa0127051edf96537a77b756410336f0f"
        );
        const lines = armorPayload(f, "AAA");
        assert.equal(lines.length, 1);
        assert.equal(
            lines[0],
            "123ABDAAAABABAKTYAJZ7W5LXSE3PEJ2NWIZNNJ5LEL5U6L3ATYR7ZKQBE4CR5X4WKN5HPN2WIEBTN4HQ"
        );
    });

    test("parser odtwarza caps z obu ramek", () => {
        const offer = parseFrame2(buildPairOfferFrame(PUB_A, 0x09));
        assert.deepEqual({ type: offer.type, caps: offer.caps }, { type: "offer", caps: 0x09 });
        const accept = parseFrame2(buildPairAcceptFrame(PUB_B, PUB_A.slice(0, 8), 0x01));
        assert.deepEqual(
            { type: accept.type, caps: accept.caps, echo: Buffer.from(accept.echo).toString("hex") },
            { type: "accept", caps: 0x01, echo: "37a77b756410336f" }
        );
    });

    test("twarda cesura: ramki PAIR bez caps (33B/41B, format WIRE-v2) odrzucane", () => {
        const oldOffer = new Uint8Array(33);
        oldOffer[0] = FRAME_PAIR_OFFER;
        oldOffer.set(PUB_A, 1);
        assert.equal(parseFrame2(oldOffer), null);
        const oldAccept = new Uint8Array(41);
        oldAccept[0] = FRAME_PAIR_ACCEPT;
        oldAccept.set(PUB_B, 1);
        oldAccept.set(PUB_A.slice(0, 8), 33);
        assert.equal(parseFrame2(oldAccept), null);
    });

    test("caps walidowane: 1 bajt, nadawca zeruje bity 4-7", () => {
        assert.throws(() => buildPairOfferFrame(PUB_A, 256));
        assert.throws(() => buildPairOfferFrame(PUB_A, -1));
        assert.throws(() => buildPairAcceptFrame(PUB_B, PUB_A.slice(0, 8), 0xf0));
    });
});

describe("engine v3: CHUNK_SIZE 3736 (budzet 2335 B/linie)", () => {
    test("stala podniesiona", () => {
        assert.equal(CHUNK_SIZE, 3736);
    });

    test("fragmentacja: 1200 B = 1 linia (przy 1800 byly 2)", () => {
        // 1200 B -> b32 = ceil(9600/5) = 1920 znakow: @1800 -> 2 linie, @3736 -> 1
        const frame = new Uint8Array(1200);
        frame[0] = 0x03; // MSG
        const lines = armorPayload(frame, "AAA");
        assert.equal(lines.length, 1);
        assert.equal(lines[0].length, 13 + 1920); // naglowek 13 + fragment
    });

    test("fragmentacja: granica kubelka 2335/2336 B", () => {
        const atCap = new Uint8Array(2335);
        atCap[0] = 0x03;
        assert.equal(armorPayload(atCap, "AAA").length, 1);
        const over = new Uint8Array(2336);
        over[0] = 0x03;
        const lines = armorPayload(over, "AAA");
        assert.equal(lines.length, 2);
        assert.equal(lines[0].length, 13 + 3736);
    });

    test("base32 bez paddingu: ceil(8n/5)", () => {
        assert.equal(base32Encode(new Uint8Array(1)).length, 2);
        assert.equal(base32Encode(new Uint8Array(2335)).length, 3736);
    });
});

describe("engine v3: renumeracja ramek wewnetrznych", () => {
    test("VOICE=0x03 (spec/TV-V1), TEXT_TIMED=0x05, DELETE=0x06", () => {
        assert.equal(INNER2_VOICE, 0x03);
        assert.equal(INNER2_TEXT_TIMED, 0x05);
        assert.equal(INNER2_DELETE, 0x06);
        assert.equal(INNER2_TEXT, 0x00); // bez zmian
    });
});

describe("engine v3: ramka VOICE (pkt 16.2, TV-V1)", () => {
    // znany bitstream Codec2 2400 z wektorow repo (docs/arkszept-wasm)
    const bitstream = new Uint8Array(
        readFileSync(join(HERE, "../docs/arkszept-wasm/wektory/wasm_2400.c2"))
    );
    const caption = new TextEncoder().encode("atakujemy"); // UTF-8 z ogonkami

    test("budowa: layout 0x03 || codec || duration LE || cap_len || caption || bitstream", () => {
        const inner = buildVoiceInner(1, 1000, caption, bitstream);
        assert.equal(inner[0], 0x03);
        assert.equal(inner[1], 1); // codec_id 2400
        assert.equal(inner[2] | (inner[3] << 8), 1000); // duration LE
        assert.equal(inner[4], caption.length);
        assert.deepEqual(inner.slice(5, 5 + caption.length), caption);
        assert.deepEqual(inner.slice(5 + caption.length), bitstream);
    });

    test("TV-V1: parser odtwarza bajty dokladnie (caption z ogonkami)", () => {
        const inner = buildVoiceInner(1, 3400, caption, bitstream);
        const rec = parseVoiceInner(inner);
        assert.equal(rec.codecId, 1);
        assert.equal(rec.durationMs, 3400);
        assert.equal(new TextDecoder().decode(rec.caption), "atakujemy");
        assert.deepEqual(rec.bitstream, bitstream);
    });

    test("caption pusty (caption_len = 0) i maksymalny (100 B)", () => {
        const noCap = parseVoiceInner(buildVoiceInner(6, 500, new Uint8Array(0), bitstream));
        assert.equal(noCap.caption.length, 0);
        assert.equal(noCap.codecId, 6); // Opus diet
        const maxCap = new Uint8Array(100).fill(0x61);
        const rec = parseVoiceInner(buildVoiceInner(0, 500, maxCap, bitstream));
        assert.equal(rec.caption.length, 100);
    });

    test("V2/V3 nadawcze: duration > 30 s i budzet > tieru odrzucane konstrukcyjnie (v1.8)", () => {
        assert.equal(VOICE_MAX_DURATION_MS, 30000);
        assert.equal(VOICE_MAX_CAPTION_BYTES, 100);
        assert.equal(VOICE_MAX_BODY, 2305);
        assert.throws(() => buildVoiceInner(1, 30001, caption, bitstream));
        const solo20 = buildVoiceInner(1, 20000, caption, bitstream); // solo 20 s legalne (V2 v1.8)
        assert.equal(solo20[2] | (solo20[3] << 8), 20000);
        assert.throws(() => buildVoiceInner(1, 10000, caption, new Uint8Array(2306)));
        // caption wchodzi do budzetu: 100 B caption + 2206 B bitstream > 2305
        assert.throws(() => buildVoiceInner(1, 10000, new Uint8Array(100), new Uint8Array(2206)));
        assert.throws(() => buildVoiceInner(1, 10000, new Uint8Array(101), bitstream));
        assert.throws(() => buildVoiceInner(5, 1000, caption, bitstream)); // codec_id nieznany
    });

    test("parser odrzuca: za krotki rekord, duration > 30 s, codec_id reserved (v1.8)", () => {
        assert.equal(parseVoiceInner(new Uint8Array([0x03, 1])), null);
        const tooLong = buildVoiceInner(1, 30000, caption, bitstream);
        tooLong[2] = 0x31; // 30001 ms (LE: 0x7531) - sfałszowane po budowie
        tooLong[3] = 0x75;
        assert.equal(parseVoiceInner(tooLong), null);
        const badCodec = buildVoiceInner(1, 1000, caption, bitstream);
        badCodec[1] = 77;
        assert.equal(parseVoiceInner(badCodec), null);
        assert.equal(parseVoiceInner(new Uint8Array([0x00, 0x61])), null); // nie VOICE
    });
});

describe("engine v3: caps w maszynie stanow (E2E parowanie)", () => {
    // wzorzec z wire2.test.mjs: skryptowalny generator par kluczy
    function keypairFromSeed(byte) {
        const priv = new Uint8Array(32).fill(byte);
        return { priv, pub: x25519Base(priv) };
    }
    const KP_TA = keypairFromSeed(11);
    const KP_TB = keypairFromSeed(22);

    function mkMachine(kp, caps, snap) {
        return new ContactMachine2({
            generateKeyPair: () => kp,
            persist: () => true,
            snapshot: snap,
            caps,
        });
    }

    test("clickPair osadza wlasne caps w ramce oferty", () => {
        const m = mkMachine(KP_TA, 0x09);
        const { frame } = m.clickPair();
        const parsed = parseFrame2(frame);
        assert.equal(parsed.type, "offer");
        assert.equal(parsed.caps, 0x09);
    });

    test("rxOffer/rxAccept zapamietuja caps peera; persist w snapshocie", async () => {
        const A = mkMachine(KP_TA, 0x09);
        const B = mkMachine(KP_TB, 0x01);
        const parsedOffer = parseFrame2(A.clickPair().frame);
        B.rxOffer(parsedOffer.pub, parsedOffer.caps);
        assert.equal(B.peerCaps, 0x09, "B zna caps Ali");

        const parsedAccept = parseFrame2((await B.clickAccept()).frame);
        assert.equal(parsedAccept.caps, 0x01, "akceptacja nosi caps Boba");
        await A.rxAccept(parsedAccept.pub, parsedAccept.echo, parsedAccept.caps);
        assert.equal(A.peerCaps, 0x01, "A zna caps Boba");
        assert.equal(A.state, "sparowany");

        // restart: caps przezywa w snapshocie
        const snapA = A.snapshot();
        assert.equal(snapA.peerCaps, 0x01);
        const A2 = mkMachine(KP_TA, 0x09, snapA);
        assert.equal(A2.peerCaps, 0x01);
    });

    test("re-pair nadpisuje caps peera nowa wartoscia", async () => {
        const A = mkMachine(KP_TA, 0x09);
        const B = mkMachine(KP_TB, 0x01);
        const o1 = parseFrame2(A.clickPair().frame);
        B.rxOffer(o1.pub, o1.caps);
        assert.equal(B.peerCaps, 0x09);
        // A aktualizuje sie (caps 0x09 -> 0x0d) i robi re-pair
        const A2 = mkMachine(KP_TA, 0x0d);
        const o2 = parseFrame2(A2.clickPair().frame);
        B.rxOffer(o2.pub, o2.caps);
        assert.equal(B.peerCaps, 0x0d, "nowa oferta nadpisuje caps");
    });
});
