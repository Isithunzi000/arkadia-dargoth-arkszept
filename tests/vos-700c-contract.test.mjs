// Codec2 700C (codec_id 3): kontrakt drutu i odbioru rozdzielony od
// nadawczego auto-doboru. Odbiorca akceptuje ID 3; nadawca wybiera 6/0/1/2.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const wirePath = process.env.ARKSZEPT_TEST_WIRE
    ? pathToFileURL(resolve(process.env.ARKSZEPT_TEST_WIRE)).href
    : "../wire.js";
const vosPath = process.env.ARKSZEPT_TEST_VOS
    ? pathToFileURL(resolve(process.env.ARKSZEPT_TEST_VOS)).href
    : "../vos.js";

const {
    VOICE_KNOWN_CODECS,
    buildVoiceInner,
    parseVoiceInner,
} = await import(wirePath);
const {
    codec2Bytes,
    pickCodec,
    voiceBitstreamComplete,
} = await import(vosPath);

describe("Codec2 700C: drut i odbior", () => {
    test("ID 3 jest znane; VOICE zachowuje kodek, caption i bitstream", () => {
        assert.deepEqual(VOICE_KNOWN_CODECS, [0, 1, 2, 3, 6]);
        const caption = new Uint8Array([65]);
        const bits = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
        const inner = buildVoiceInner(3, 1000, caption, bits);
        assert.equal(inner[1], 3);
        const parsed = parseVoiceInner(inner);
        assert.ok(parsed, "parser odbiorczy akceptuje codec_id 3");
        assert.equal(parsed.codecId, 3);
        assert.equal(parsed.durationMs, 1000);
        assert.deepEqual(parsed.caption, caption);
        assert.deepEqual(parsed.bitstream, bits);
    });

    test("C2_FRAME obejmuje cztery tryby, takze 700C: 4 B / 40 ms", () => {
        for (const [id, at1000, at1020] of [
            [0, 400, 408],
            [1, 300, 306],
            [2, 175, 182],
            [3, 100, 104],
        ]) {
            assert.equal(codec2Bytes(id, 1000), at1000, `codec ${id}, 1000 ms`);
            assert.equal(codec2Bytes(id, 1020), at1020, `codec ${id}, sufit ramek`);
        }
    });
});

describe("Codec2 700C: ograniczenia wylacznie nadawcze", () => {
    test("walidator wyniku kodowania odrzuca ulamkowe ramki i nie obsluguje wysylki 700C", () => {
        for (const [id, bytesPerFrame] of [[0, 8], [1, 6], [2, 7]]) {
            assert.equal(voiceBitstreamComplete(id, new Uint8Array(bytesPerFrame * 2)), true);
            assert.equal(voiceBitstreamComplete(id, new Uint8Array(bytesPerFrame * 2 - 1)), false);
            assert.equal(voiceBitstreamComplete(id, new Uint8Array(0)), false);
        }
        assert.equal(voiceBitstreamComplete(3, new Uint8Array(8)), false);
        assert.equal(voiceBitstreamComplete(5, new Uint8Array(8)), false);
    });

    test("drabinka nie uzywa 700C jako ratunku, nawet gdy tylko on by sie zmiescil", () => {
        // 20 s: 1300 = 3500 B > budzet 2305 B, natomiast 700C = 2000 B.
        assert.equal(codec2Bytes(2, 20000), 3500);
        assert.equal(codec2Bytes(3, 20000), 2000);
        for (const peerCaps of [0x01, 0x09, 0x21]) {
            assert.equal(pickCodec({ durationMs: 20000, captionLen: 0, dietBytes: null, peerCaps }), null);
            assert.equal(pickCodec({ durationMs: 10000, captionLen: 0, dietBytes: null, peerCaps }), 2);
        }
    });
});
