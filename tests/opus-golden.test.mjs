// B1: złoty wektor Opus op6_wasm.bit (spike 12, spec §18 TV-V1):
// opus_demo -e voip 48000 1 6000, 3,1 s mowy = 156 pakietow, framing
// opus_demo (len u32LE + range u32LE + payload). Spec od 2026-09-19
// cytuje ten wektor (WASM == native bajt-w-bajt), ale ZADEN test go nie
// referencjonowal - plik lezal martwy w docs/arkszept-wasm/wektory/.
//
// Wejsciowy PCM mowy nie jest w repo, wiec golden ENCODE jest
// niewykonalny; przypinamy golden DECODE (README: dekodowanie wektora =
// dokladnie 299 520 B PCM): shippingowy dekoder WASM czyta wektor do
// dokladnie 156 x 960 probek, deterministycznie, z energia mowy.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "url";
import createArkszeptOpus from "../arkszept_opus.js";
import { OPUS_WASM_B64 } from "../vos_wasm.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const VEC = join(HERE, "../docs/arkszept-wasm/wektory/op6_wasm.bit");

// framing opus_demo: [len u32BE][range 4B][payload len] - dlugosc jest
// BIG-ENDIAN (opus_demo zapisuje ja oktetowo); payload zaczyna sie od
// bajtu TOC Opusa (0x08)
function parseOpusDemo(bit) {
    const packets = [];
    let off = 0;
    while (off < bit.length) {
        const len = bit.readUInt32BE(off);
        off += 8; // len + final_range (range niepotrzebny dekoderowi)
        packets.push(new Uint8Array(bit.buffer, bit.byteOffset + off, len));
        off += len;
    }
    return packets;
}

function decodeAll(M, packets) {
    const dec = M._vos_dec_create();
    const pktPtr = M._malloc(4000);
    const outPtr = M._malloc(5760 * 2);
    const chunks = [];
    for (const p of packets) {
        M.HEAPU8.set(p, pktPtr);
        const n = M._vos_dec_decode(dec, pktPtr, p.length, outPtr, 5760);
        assert.ok(n > 0, `dekodowanie pakietu ${chunks.length + 1} niepowodzeniem: ${n}`);
        chunks.push(new Int16Array(M.HEAPU8.buffer, outPtr, n).slice());
    }
    M._vos_dec_destroy(dec);
    M._free(pktPtr);
    M._free(outPtr);
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const pcm = new Int16Array(total);
    let off = 0;
    for (const c of chunks) { pcm.set(c, off); off += c.length; }
    return pcm;
}

describe("zloty wektor Opus op6_wasm.bit (B1, spec §18 TV-V1)", () => {
    test("dekoder WASM czyta wektor do dokladnie 299 520 B PCM, deterministycznie, z energia", async () => {
        const bit = readFileSync(VEC);
        const packets = parseOpusDemo(bit);
        assert.equal(packets.length, 156, `oczekiwano 156 pakietow (3,1 s mowy po 20 ms), jest ${packets.length}`);

        const M = await createArkszeptOpus({ wasmBinary: Buffer.from(OPUS_WASM_B64, "base64") });
        const pcm = decodeAll(M, packets);
        // README (zweryfikowane fakty): dekodowanie zlotego = 299 520 B PCM
        assert.equal(pcm.length, 149760, `149 760 probek (299 520 B), jest ${pcm.length * 2} B`);
        // energia mowy (nie cisza, nie szum dekodera)
        let s = 0;
        for (const v of pcm) s += v * v;
        const rms = Math.sqrt(s / pcm.length);
        assert.ok(rms > 400, `RMS=${rms.toFixed(0)} - za malo jak na mowe`);

        // determinizm dekodera: drugi przebieg bajt w bajt
        const M2 = await createArkszeptOpus({ wasmBinary: Buffer.from(OPUS_WASM_B64, "base64") });
        const pcm2 = decodeAll(M2, packets);
        assert.deepEqual(pcm2, pcm, "dekoder niedeterministyczny miedzy modulami");
    });
});
