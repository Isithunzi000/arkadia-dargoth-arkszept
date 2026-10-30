// FAZA 4 (fala 4.0.19 "jakosc z budzetu"): kontrakt toru plikowego VoS
// w pelnym pasmie. Trzy zmiany wzgledem v1.8, kazda tu pinowana:
//   1. start({bitrateBps}) — MediaRecorder nagrywa z bitrate'em tieru
//      zamiast sztywnych 6000 bps (domyslnie 6000 = stare zachowanie).
//   2. decodeAudioFile zwraca {pcm, sampleRate} w ORYGINALNEJ
//      probkowaniu pliku (bylo: resample do 8 kHz juz w decoderze,
//      co skazowalo tor Opus na pasmo telefoniczne).
//   3. encodeOpusWebm(pcm, fromRate, bitrateBps) — resampling do 48 kHz
//      windowed-sinc (zero-stuff z v1.8 zostawial obrazy przy wielokro-
//      tnoscach fromRate) + CBR z bitrate'u tieru (deterministyczny
//      rozmiar pakietu = bitrate/400 B na ramke 20 ms).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { makeAudioEnv } from "./audio_worklet_testkit.mjs";
import { createWebVosAdapter } from "../arkszept_audio.js";
import { resampleTo48k } from "../vos.js";
import { demuxOpusWebM } from "../webm.js";
import createArkszeptOpus from "../arkszept_opus.js";
import { OPUS_WASM_B64 } from "../vos_wasm.js";

function sine8k(freqHz, seconds) {
  const n = Math.floor(8000 * seconds);
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    pcm[i] = Math.round(12000 * Math.sin((2 * Math.PI * freqHz * i) / 8000));
  }
  return pcm;
}

// prosta FFT radix-2 dla asercji widmowych (deterministyczna, bez deps)
function fftMagnitudes(samples) {
  let n = 1;
  while (n < samples.length) n <<= 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < samples.length; i++) re[i] = samples[i];
  for (let i = 0; i < n; i++) {
    const r = Number(i).toString(2).padStart(Math.log2(n), "0").split("").reverse().join("");
    const j = parseInt(r, 2);
    if (j > i) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  const mags = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mags[i] = Math.hypot(re[i], im[i]);
  return mags;
}

async function decodeAllPackets(webm) {
  const M = await createArkszeptOpus({ wasmBinary: Buffer.from(OPUS_WASM_B64, "base64") });
  const d = demuxOpusWebM(webm);
  const dec = M._vos_dec_create();
  const pktPtr = M._malloc(4000);
  const outPtr = M._malloc(5760 * 2);
  const parts = [];
  for (const p of d.packets) {
    M.HEAPU8.set(p, pktPtr);
    const n = M._vos_dec_decode(dec, pktPtr, p.length, outPtr, 5760);
    if (n > 0) parts.push(new Int16Array(M.HEAPU8.buffer, outPtr, n).slice());
  }
  M._vos_dec_destroy(dec);
  M._free(pktPtr);
  M._free(outPtr);
  const total = parts.reduce((sum, a) => sum + a.length, 0);
  const pcm = new Int16Array(total);
  let off = 0;
  for (const a of parts) { pcm.set(a, off); off += a.length; }
  return { pcm, packets: d.packets };
}

describe("start({bitrateBps}) -> MediaRecorder", () => {
  test("bitrate tieru 12000 laduje w audioBitsPerSecond", async () => {
    const kit = makeAudioEnv({ mediaRecorder: true });
    kit.install();
    try {
      const vos = createWebVosAdapter();
      await vos.start({ bitrateBps: 12000 });
      assert.equal(kit.recorders.length, 1);
      assert.equal(kit.recorders[0].options.audioBitsPerSecond, 12000);
      await vos.abort();
    } finally {
      kit.restore();
    }
  });

  test("start() bez opcji: domyslne 6000 bps (stare zachowanie)", async () => {
    const kit = makeAudioEnv({ mediaRecorder: true });
    kit.install();
    try {
      const vos = createWebVosAdapter();
      await vos.start();
      assert.equal(kit.recorders[0].options.audioBitsPerSecond, 6000);
      await vos.abort();
    } finally {
      kit.restore();
    }
  });
});

describe("decodeAudioFile: oryginalna probkowanie", () => {
  test("zwraca {pcm, sampleRate} bez resamplu (44.1 kHz stereo)", async () => {
    const seconds = 0.5;
    const rate = 44100;
    const left = new Float32Array(Math.floor(rate * seconds));
    const right = new Float32Array(left.length);
    for (let i = 0; i < left.length; i++) {
      left[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / rate);
      right[i] = left[i];
    }
    const kit = makeAudioEnv({
      decodeAudioData: () => ({
        numberOfChannels: 2,
        sampleRate: rate,
        getChannelData: (c) => (c === 0 ? left : right),
      }),
    });
    kit.install();
    try {
      const vos = createWebVosAdapter();
      const result = await vos.decodeAudioFile(new Uint8Array([0, 1, 2, 3]));
      assert.equal(result.sampleRate, rate);
      assert.equal(result.pcm.length, left.length);
      assert.ok(result.pcm instanceof Int16Array);
      // konwersja float->int16 zachowuje amplitude (0.4 * 32767)
      const peak = Math.max(...Array.from(result.pcm.slice(100, 500)).map(Math.abs));
      assert.ok(peak > 10000 && peak < 16000, `peak ${peak} poza zakresem`);
    } finally {
      kit.restore();
    }
  });
});

describe("resampleTo48k (bez Opusa w petli)", () => {
  test("8k->48k windowed-sinc: fundament zachowany, obrazy >5k tlumione > 20 dB", () => {
    const n = 4000; // 0.5 s @ 8 kHz
    const pcm = new Float32Array(n);
    for (let i = 0; i < n; i++) pcm[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 8000);
    const up = resampleTo48k(pcm, 8000);
    assert.equal(up.length, 24000);
    assert.ok(up instanceof Int16Array);
    const mags = fftMagnitudes(Array.from(up));
    const binHz = 48000 / (mags.length * 2);
    const peakAt = (hz) => {
      let best = 0;
      for (let i = Math.floor((hz - 60) / binHz); i <= Math.ceil((hz + 60) / binHz); i++) {
        if (i >= 0 && i < mags.length) best = Math.max(best, mags[i]);
      }
      return best;
    };
    const fundamental = peakAt(440);
    let bandMax = 0;
    for (let hz = 5000; hz < 24000; hz += binHz) bandMax = Math.max(bandMax, peakAt(hz));
    assert.ok(fundamental > 1000, `fundament za slaby: ${fundamental}`);
    assert.ok(bandMax < fundamental * 0.1, `obraz 5-24 kHz: ${bandMax} vs ${fundamental}`);
  });

  test("44.1k->48k: dlugosc proporcjonalna, amplitude zachowana", () => {
    const n = 4410; // 0.1 s
    const pcm = new Float32Array(n).fill(0.5);
    const out = resampleTo48k(pcm, 44100);
    assert.equal(out.length, 4800);
    const mean = Array.from(out).reduce((a, b) => a + b, 0) / out.length;
    assert.ok(Math.abs(mean - 0.5 * 32767) < 400, `DC ${mean}`);
  });

  test("48k->48k: passthrough bez utraty probek", () => {
    const pcm = new Float32Array([0, 0.5, -0.5, 1]);
    const out = resampleTo48k(pcm, 48000);
    assert.equal(out.length, 4);
    assert.equal(out[1], Math.round(0.5 * 32767));
  });
});

describe("encodeOpusWebm(pcm, fromRate, bitrateBps)", () => {
  test("CBR 12000: kazdy pakiet 30 B, deterministycznie bajt-w-bajt", async () => {
    const vos = createWebVosAdapter();
    const pcm = sine8k(440, 1.0); // 50 ramek po 20 ms
    const webm = await vos.encodeOpusWebm(pcm, 8000, 12000);
    const d = demuxOpusWebM(webm);
    assert.equal(d.packets.length, 50);
    for (const p of d.packets) assert.equal(p.length, 30);
    const again = await vos.encodeOpusWebm(pcm, 8000, 12000);
    assert.deepEqual(Array.from(again), Array.from(webm));
  });

  test("CBR 8000 -> 20 B i 6400 -> 16 B na pakiet", async () => {
    const vos = createWebVosAdapter();
    const pcm = sine8k(440, 0.5);
    for (const [br, size] of [[8000, 20], [6400, 16]]) {
      const webm = await vos.encodeOpusWebm(pcm, 8000, br);
      const d = demuxOpusWebM(webm);
      assert.ok(d.packets.length > 0);
      for (const p of d.packets) assert.equal(p.length, size, `br ${br}`);
    }
  });

  test("resampling 8k->48k filtrem: obrazy powyzej 5 kHz tlumione > 20 dB", async () => {
    const vos = createWebVosAdapter();
    const pcm = sine8k(440, 0.5);
    const webm = await vos.encodeOpusWebm(pcm, 8000, 12000);
    const { pcm: decoded } = await decodeAllPackets(webm);
    assert.ok(decoded.length >= 24000 * 0.9, `dekodowano ${decoded.length} probek`);
    const mags = fftMagnitudes(Array.from(decoded));
    const binHz = 48000 / (mags.length * 2);
    const peakAt = (hz) => {
      let best = 0;
      for (let i = Math.floor((hz - 60) / binHz); i <= Math.ceil((hz + 60) / binHz); i++) {
        if (i >= 0 && i < mags.length) best = Math.max(best, mags[i]);
      }
      return best;
    };
    const fundamental = peakAt(440);
    let bandMax = 0;
    for (let hz = 5000; hz < 20000; hz += binHz) {
      bandMax = Math.max(bandMax, peakAt(hz));
    }
    assert.ok(fundamental > 0, "brak fundamentu 440 Hz");
    assert.ok(
      bandMax < fundamental * 0.1,
      `obraz w pasmie 5-20 kHz za glosny: ${bandMax} vs ${fundamental}`
    );
  });
});
