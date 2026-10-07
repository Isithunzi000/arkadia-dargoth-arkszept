// VoS: konformancja dekodera codec2 — zlote wektory dekodowania
// (kanoniczny build drowe67/codec2 @310777b = v1.2.0, wrapper vos_codec2.c).
// Zlote .raw wygenerowane z kanonicznego modulu WASM (deterministyczny
// build — patrz docs/arkszept-wasm/codec2/build_codec2_wasm.sh); dekoder
// pluginu musi odtworzyc je bajt w bajt. MANIFEST pinuje sha256 wektorow.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "url";
import { createHash } from "node:crypto";
import createArkszeptCodec2 from "../arkszept_codec2.js";
import { CODEC2_WASM_B64 } from "../vos_wasm.js";

const b64ToBytes = (b64) => new Uint8Array(Buffer.from(b64, "base64"));
const codec2Factory = () => createArkszeptCodec2({ wasmBinary: b64ToBytes(CODEC2_WASM_B64) });

const HERE = dirname(fileURLToPath(import.meta.url));
const WEKTORY = join(HERE, "../docs/arkszept-wasm/wektory");

// naglowek pliku .c2 (c2file.h): magic(3) + major + minor + mode + flags = 7 B
const C2_HDR = 7;

// [codecId, payload, golden, spf]
const CASES = [
    [0, "wasm_3200.c2", "golden_decode_3200.raw", 160],
    [1, "wasm_2400.c2", "golden_decode_2400.raw", 160],
    [2, "wasm_1300.c2", "golden_decode_1300.raw", 320],
    [3, "wasm_700C.c2", "golden_decode_700C.raw", 320],
];

function c2Decode(M, bits, id) {
    const st = M._c2_create(id);
    const spf = M._c2_samples_per_frame(st);
    const bpf = M._c2_bytes_per_frame(st);
    const frames = Math.floor(bits.length / bpf);
    const bitsPtr = M._malloc(bpf);
    const pcmPtr = M._malloc(spf * 2);
    const pcm = new Int16Array(frames * spf);
    for (let f = 0; f < frames; f++) {
        M.HEAPU8.set(bits.subarray(f * bpf, (f + 1) * bpf), bitsPtr);
        M._c2_decode(st, bitsPtr, pcmPtr);
        pcm.set(new Int16Array(M.HEAPU8.buffer, pcmPtr, spf), f * spf);
    }
    M._c2_destroy(st);
    M._free(bitsPtr);
    M._free(pcmPtr);
    return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
}

describe("codec2 dekoder: zlote wektory kanonicznego buildu (bajt w bajt)", () => {
    test("MANIFEST.json zgadza sie z plikami na dysku (sha256)", () => {
        const manifest = JSON.parse(readFileSync(join(WEKTORY, "MANIFEST.json"), "utf8"));
        for (const entry of manifest) {
            const data = readFileSync(join(WEKTORY, entry.name));
            const sha = createHash("sha256").update(data).digest("hex");
            assert.equal(sha, entry.sha256, `${entry.name}: sha256 niezgodny z MANIFEST`);
            assert.equal(data.length, entry.size, `${entry.name}: rozmiar niezgodny z MANIFEST`);
        }
    });

    test("dekodowanie 4 trybow == zlote .raw (byte-exact)", async () => {
        const M = await codec2Factory();
        for (const [id, payload, golden, spf] of CASES) {
            const bits = readFileSync(join(WEKTORY, payload)).subarray(C2_HDR);
            const got = c2Decode(M, bits, id);
            const want = readFileSync(join(WEKTORY, golden));
            assert.equal(got.length, want.length, `${golden}: dlugosc ${got.length} != ${want.length}`);
            let firstDiff = -1;
            for (let i = 0; i < got.length; i++) {
                if (got[i] !== want[i]) { firstDiff = i; break; }
            }
            assert.equal(firstDiff, -1,
                `${golden}: pierwsza roznica @${firstDiff} ` +
                `(próbka ${Math.floor(firstDiff / 2)}, ramka ${Math.floor(firstDiff / 2 / spf)})`);
        }
    });

    test("dekoder deterministyczny: drugi przebieg bajt w bajt", async () => {
        const M = await codec2Factory();
        const bits = readFileSync(join(WEKTORY, "wasm_3200.c2")).subarray(C2_HDR);
        assert.deepEqual(c2Decode(M, bits, 0), c2Decode(M, bits, 0));
    });
});
