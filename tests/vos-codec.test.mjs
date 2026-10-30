// VoS: prawdziwe kodeki WASM (bundle plugina) - determinizm enkodera,
// dekoder na zlotych wektorach z repo (sygnal, nie cisza), roundtrip,
// WebM mux/demux + modul Opus (decyzja 23: sciezka WASM dla Safari).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "url";
import createArkszeptCodec2 from "../arkszept_codec2.js";
import createArkszeptOpus from "../arkszept_opus.js";
import { muxOpusWebM, demuxOpusWebM } from "../webm.js";
import { CODEC2_WASM_B64, OPUS_WASM_B64 } from "../vos_wasm.js";

// moduly laduja binaria z base64 bundle'a (tak jak w paczce ZIP Dargotha)
const b64ToBytes = (b64) => new Uint8Array(Buffer.from(b64, "base64"));
const codec2Factory = () => createArkszeptCodec2({ wasmBinary: b64ToBytes(CODEC2_WASM_B64) });
const opusFactory = () => createArkszeptOpus({ wasmBinary: b64ToBytes(OPUS_WASM_B64) });

const HERE = dirname(fileURLToPath(import.meta.url));
const WEKTORY = join(HERE, "../docs/arkszept-wasm/wektory");

// naglowek pliku .c2 (c2file.h): magic(3) + major + minor + mode + flags = 7 B
const C2_HDR = 7;

function sinePcm(seconds, sr = 8000) {
    const n = Math.round(seconds * sr);
    const pcm = new Int16Array(n);
    for (let i = 0; i < n; i++) {
        pcm[i] = Math.round(
            9000 * Math.sin((2 * Math.PI * 440 * i) / sr) +
            5000 * Math.sin((2 * Math.PI * 880 * i) / sr)
        );
    }
    return pcm;
}

function rms(pcm) {
    let s = 0;
    for (const v of pcm) s += v * v;
    return Math.sqrt(s / pcm.length);
}

function c2Encode(M, pcm, id) {
    const st = M._c2_create(id);
    const spf = M._c2_samples_per_frame(st);
    const bpf = M._c2_bytes_per_frame(st);
    const frames = Math.floor(pcm.length / spf);
    const pcmPtr = M._malloc(spf * 2);
    const outPtr = M._malloc(bpf);
    const out = new Uint8Array(frames * bpf);
    for (let f = 0; f < frames; f++) {
        M.HEAPU8.set(new Uint8Array(pcm.buffer, pcm.byteOffset + f * spf * 2, spf * 2), pcmPtr);
        M._c2_encode(st, pcmPtr, outPtr);
        out.set(M.HEAPU8.slice(outPtr, outPtr + bpf), f * bpf);
    }
    M._c2_destroy(st);
    M._free(pcmPtr);
    M._free(outPtr);
    return out;
}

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
    return pcm;
}

describe("codec2 WASM (bundle plugina)", () => {
    test("enkoder deterministyczny: dwa przebiegi bajt w bajt", async () => {
        const M = await codec2Factory();
        const pcm = sinePcm(1);
        const a = c2Encode(M, pcm, 0);
        const b = c2Encode(M, pcm, 0);
        assert.deepEqual(a, b);
    });

    test("dekoder czyta zlote wektory z repo: sygnal, nie cisza (4 tryby)", async () => {
        const M = await codec2Factory();
        for (const [id, file] of [[0, "wasm_3200"], [1, "wasm_2400"], [2, "wasm_1300"], [3, "wasm_700C"]]) {
            const vec = readFileSync(join(WEKTORY, file + ".c2")).subarray(C2_HDR);
            const pcm = c2Decode(M, vec, id);
            assert.ok(rms(pcm) > 400, `${file}: RMS=${rms(pcm).toFixed(0)} (oczekiwany sygnal)`);
        }
    });

    test("roundtrip enc->dec: energia zachowana (RMS w 25%)", async () => {
        const M = await codec2Factory();
        const pcm = sinePcm(1);
        const back = c2Decode(M, c2Encode(M, pcm, 0), 0);
        assert.equal(back.length, Math.floor(pcm.length / 160) * 160);
        const ratio = rms(back) / rms(pcm);
        assert.ok(ratio > 0.75 && ratio < 1.33, `RMS ratio=${ratio.toFixed(2)}`);
    });

    test("frame sizes wg specu: 8B/6B/7B/4B i 160/160/320/320 probek", async () => {
        const M = await codec2Factory();
        const expect_ = [[0, 160, 8], [1, 160, 6], [2, 320, 7], [3, 320, 4]];
        for (const [id, spf, bpf] of expect_) {
            const st = M._c2_create(id);
            assert.equal(M._c2_samples_per_frame(st), spf, `spf id=${id}`);
            assert.equal(M._c2_bytes_per_frame(st), bpf, `bpf id=${id}`);
            M._c2_destroy(st);
        }
    });
});

describe("opus WASM + WebM (sciezka Safari, decyzja 23)", () => {
    test("enc -> mux WebM -> demux -> dec: roundtrip z sygnalem", async () => {
        const M = await opusFactory();
        const enc = M._vos_enc_create(6000, 1);
        const sr = 48000;
        const pcm = sinePcm(0.5, sr);
        // enkoder je po 960 probek (20 ms)
        const packets = [];
        const pcmPtr = M._malloc(960 * 2);
        const outPtr = M._malloc(4000);
        for (let o = 0; o + 960 <= pcm.length; o += 960) {
            M.HEAPU8.set(new Uint8Array(pcm.buffer, pcm.byteOffset + o * 2, 960 * 2), pcmPtr);
            const len = M._vos_enc_encode(enc, pcmPtr, outPtr, 4000);
            assert.ok(len > 0, "pakiet Opus niepusty");
            packets.push(M.HEAPU8.slice(outPtr, outPtr + len));
        }
        M._vos_enc_destroy(enc);

        const webm = muxOpusWebM(packets);
        const d = demuxOpusWebM(webm);
        assert.equal(d.packets.length, packets.length, "demux odzyskuje wszystkie pakiety");
        assert.equal(d.preSkip, 312);

        const dec = M._vos_dec_create();
        const pktPtr = M._malloc(4000);
        const decPtr = M._malloc(5760 * 2);
        const out = [];
        for (const p of d.packets) {
            M.HEAPU8.set(p, pktPtr);
            const n = M._vos_dec_decode(dec, pktPtr, p.length, decPtr, 5760);
            assert.ok(n > 0);
            out.push(new Int16Array(M.HEAPU8.buffer, decPtr, n).slice());
        }
        M._vos_dec_destroy(dec);
        const pcmBack = new Int16Array(out.reduce((n, a) => n + a.length, 0));
        let off = 0;
        for (const a of out) { pcmBack.set(a, off); off += a.length; }
        assert.ok(rms(pcmBack) > 400, `RMS po roundtripie=${rms(pcmBack).toFixed(0)}`);
    });

    // U4c: tor plikowy produkuje WebM czysto z WASM (upsampling 8k->48k +
    // vos_enc + mux) - bez MediaRecorder/WebCodecs; identyczny odbior
    test("tor plikowy: PCM 8k -> WebM (WASM+mux) -> demux+dec -> sygnal", async () => {
        const M = await opusFactory();
        const { muxOpusWebM: mux, demuxOpusWebM: demux } = await import("../webm.js");
        // glos 1 s @ 8k -> upsampling x6 do 48k (jak produkcja)
        const src = sinePcm(1, 8000);
        const up = new Int16Array(src.length * 6);
        for (let i = 0; i < up.length; i++) up[i] = src[Math.floor(i / 6)];
        const enc = M._vos_enc_create(6000, 1);
        const pcmPtr = M._malloc(960 * 2);
        const outPtr = M._malloc(4000);
        const packets = [];
        for (let o = 0; o + 960 <= up.length; o += 960) {
            M.HEAPU8.set(new Uint8Array(up.buffer, up.byteOffset + o * 2, 960 * 2), pcmPtr);
            const len = M._vos_enc_encode(enc, pcmPtr, outPtr, 4000);
            packets.push(M.HEAPU8.slice(outPtr, outPtr + len));
        }
        M._vos_enc_destroy(enc);
        const webm = mux(packets);
        // sanity rozmiaru: ~810 B/s +- narzut kontenera (spec 16.2)
        assert.ok(webm.length > 500 && webm.length < 1500, `webm=${webm.length} B za 1 s`);
        const d = demux(webm);
        const dec = M._vos_dec_create();
        const pktPtr = M._malloc(4000);
        const decPtr = M._malloc(5760 * 2);
        const parts = [];
        for (const p of d.packets) {
            M.HEAPU8.set(p, pktPtr);
            const n = M._vos_dec_decode(dec, pktPtr, p.length, decPtr, 5760);
            parts.push(new Int16Array(M.HEAPU8.buffer, decPtr, n).slice());
        }
        M._vos_dec_destroy(dec);
        const back = new Int16Array(parts.reduce((n, a) => n + a.length, 0));
        let off = 0;
        for (const a of parts) { back.set(a, off); off += a.length; }
        assert.ok(rms(back) > 400, `RMS toru plikowego=${rms(back).toFixed(0)}`);
    });
});
