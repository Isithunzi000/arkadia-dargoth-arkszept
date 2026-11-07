// arkszept_audio.js — adapter produkcyjny VoS (fala W5-krok 4, port rp 4.0.2
// createWebVosAdapter z index.ts). Kontrakt = deps.audio z arkadia_arkszept:
// start/stop (nagrywanie), encodeCodec2/decodeCodec2 (WASM z bundle'a),
// playPcm/playWebm (odtwarzanie), decodeAudioFile/encodeOpusWebm (tor
// plikowy). W testach adapter wstrzykuje sie przez globalThis
// .__arkszeptVosAdapter — ta sama szew co w rp (twin W5.6).
import { CODEC2_WASM_B64, OPUS_WASM_B64 } from "./vos_wasm.js";
import { muxOpusWebM, demuxOpusWebM } from "./webm.js";
import { downmixToMono, resampleTo8k, resampleTo48k } from "./vos.js";
import { ARKSZEPT_AUDIO_WORKLET_SOURCE } from "./arkszept_audio_worklet.js";

// binaria WASM z base64 bundle'a (strictny b64 — dane sa nasze)
function wasmFromB64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function createWebVosAdapter(options = {}) {
  const flushTimeoutMs = options.flushTimeoutMs ?? 2000;
  const recorderTimeoutMs = options.recorderTimeoutMs ?? 2000;
  let session = null;
  let generation = 0;
  let startPromise = null;
  let stopPromise = null;
  let playCtx = null;

  // Jeden inicjalizator na modul. Blad zwalnia Promise do ponowienia, a close
  // natychmiast odrzuca oczekujacych i uniewaznia pozno zaladowany modul.
  function moduleSlot(load) {
    let value = null;
    let pending = null;
    let cancel = null;
    let epoch = 0;
    function get() {
      if (value !== null) return Promise.resolve(value);
      if (pending) return pending;
      const ticket = ++epoch;
      let rejectCancelled;
      const cancelled = new Promise((_, reject) => { rejectCancelled = reject; });
      const loading = (async () => {
        const loaded = await load();
        if (ticket !== epoch) throw abortError();
        return loaded;
      })();
      const tracked = Promise.race([loading, cancelled]).then(
        (loaded) => {
          if (ticket !== epoch) throw abortError();
          if (pending === tracked) {
            pending = null;
            cancel = null;
          }
          value = loaded;
          return loaded;
        },
        (error) => {
          if (pending === tracked) {
            pending = null;
            cancel = null;
          }
          throw error;
        },
      );
      pending = tracked;
      cancel = () => {
        if (ticket !== epoch) return;
        epoch += 1;
        value = null;
        pending = null;
        cancel = null;
        rejectCancelled(abortError());
      };
      return tracked;
    }
    return {
      get,
      close() {
        if (cancel) cancel();
        else {
          epoch += 1;
          value = null;
        }
      },
    };
  }

  const c2Slot = moduleSlot(async () => {
    const mod = await import("./arkszept_codec2.js");
    return mod.default({
      wasmBinary: wasmFromB64(CODEC2_WASM_B64),
      locateFile: (path) => path,
    });
  });
  const opusSlot = moduleSlot(async () => {
    const mod = await import("./arkszept_opus.js");
    return mod.default({
      wasmBinary: wasmFromB64(OPUS_WASM_B64),
      locateFile: (path) => path,
    });
  });

  async function c2() {
    return c2Slot.get();
  }

  async function opus() {
    return opusSlot.get();
  }

  function abortError() {
    return new Error("Nagrywanie zamkniete lub przerwane");
  }

  function ensureActive(s) {
    if (s.closed || session !== s || s.id !== generation) throw abortError();
  }

  function settleFlush(s, error) {
    if (s.flushTimer) clearTimeout(s.flushTimer);
    s.flushTimer = null;
    const resolve = s.flushResolve;
    const reject = s.flushReject;
    s.flushResolve = null;
    s.flushReject = null;
    if (error) {
      if (reject) reject(error);
    } else if (resolve) {
      resolve();
    }
  }

  function cleanupSession(s) {
    s.closed = true;
    if (session === s) session = null;
    settleFlush(s, abortError());
    if (s.recorderStopCancel) s.recorderStopCancel();
    try { if (s.recorder && s.recorder.state !== "inactive") s.recorder.stop(); } catch { /* best effort */ }
    try { if (s.source) s.source.disconnect(); } catch { /* best effort */ }
    try { if (s.processor) s.processor.disconnect(); } catch { /* best effort */ }
    if (s.processor && s.processor.port) s.processor.port.onmessage = null;
    if (s.stream) {
      for (const track of s.stream.getTracks()) {
        try { track.stop(); } catch { /* best effort */ }
      }
      s.stream = null;
    }
    const ctx = s.ctx;
    s.ctx = null;
    const previous = s.cleanupPromise || Promise.resolve();
    s.cleanupPromise = previous.then(async () => {
      if (ctx) await ctx.close().catch(() => undefined);
    });
    return s.cleanupPromise;
  }

  function onWorkletMessage(s, data) {
    if (s.closed || session !== s || s.id !== generation || !data) return;
    if (data.type === "pcm" && !s.flushed) {
      const raw = data.samples;
      const samples = ArrayBuffer.isView(raw)
        ? new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
        : new Float32Array(raw);
      s.pcmChunks.push(new Float32Array(samples));
      return;
    }
    if (data.type === "flushed" && data.id === s.flushId) {
      s.flushed = true;
      settleFlush(s, null);
    }
  }

  function requestFlush(s) {
    return new Promise((resolve, reject) => {
      s.flushResolve = resolve;
      s.flushReject = reject;
      s.flushTimer = setTimeout(() => {
        settleFlush(s, new Error("AudioWorklet ACK timeout"));
      }, flushTimeoutMs);
      try {
        s.processor.port.postMessage({ type: "flush", id: s.flushId });
      } catch (error) {
        settleFlush(s, error);
      }
    });
  }

  async function stopRecorder(s) {
    if (!s.recorder || s.recorder.state === "inactive") return;
    const recorder = s.recorder;
    await new Promise((resolve, reject) => {
      let timer = null;
      const finish = (error) => {
        // Jedna operacja ma jedno rozstrzygniecie; pozne zdarzenia sa puste.
        if (s.recorderStopCancel !== cancel) return;
        if (timer !== null) clearTimeout(timer);
        timer = null;
        s.recorderStopCancel = null;
        recorder.onstop = null;
        recorder.onerror = null;
        if (error) reject(error);
        else resolve();
      };
      const cancel = () => finish(abortError());
      s.recorderStopCancel = cancel;
      recorder.onstop = () => finish(null);
      recorder.onerror = (event) => finish(
        event && event.error ? event.error : new Error("MediaRecorder onerror"),
      );
      timer = setTimeout(() => finish(new Error("MediaRecorder onstop timeout")), recorderTimeoutMs);
      try { recorder.stop(); } catch (error) { finish(error); }
    });
  }

  async function buildStopResult(s) {
    const sr = s.ctx ? s.ctx.sampleRate : 8000;
    const total = s.pcmChunks.reduce((n, chunk) => n + chunk.length, 0);
    const f32 = new Float32Array(total);
    let offset = 0;
    for (const chunk of s.pcmChunks) {
      f32.set(chunk, offset);
      offset += chunk.length;
    }
    const pcm = new Int16Array(total);
    for (let i = 0; i < total; i++) {
      const value = Math.max(-1, Math.min(1, f32[i]));
      pcm[i] = Math.round(value * 32767);
    }
    const webm = s.webmChunks.length > 0
      ? new Uint8Array(await new Blob(s.webmChunks, { type: "audio/webm" }).arrayBuffer())
      : null;
    ensureActive(s);
    if (sr !== 8000) {
      // Urzadzenie moze zignorowac zadane 8 kHz. Przed kodekiem stosujemy ten
      // sam filtr antyaliasingowy co tor plikowy, zamiast prostej decymacji.
      return { pcm: resampleTo8k(f32, sr), sampleRate: 8000, webm };
    }
    return { pcm, sampleRate: 8000, webm };
  }

  function start(options = {}) {
    if (startPromise || session) return Promise.reject(new Error("Nagrywanie juz trwa"));
    // fala 4.0.19: bitrate nagrania z tieru diety (solo 12k/duo 8k/trio
    // 6.4k); domyslnie 6000 bps = dotychczasowe zachowanie v1.8
    const bitrateBps = options.bitrateBps ?? 6000;
    const s = {
      id: ++generation,
      stream: null,
      ctx: null,
      source: null,
      processor: null,
      recorder: null,
      pcmChunks: [],
      webmChunks: [],
      flushId: 1,
      flushed: false,
      flushTimer: null,
      flushResolve: null,
      flushReject: null,
      recorderStopCancel: null,
      cleanupPromise: null,
      closed: false,
    };
    session = s;
    const operation = (async () => {
      try {
        s.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        ensureActive(s);
        const setupGraph = async (c) => {
          s.ctx = c;
          s.source = c.createMediaStreamSource(s.stream);
          const blob = new Blob([ARKSZEPT_AUDIO_WORKLET_SOURCE], { type: "application/javascript" });
          const url = URL.createObjectURL(blob);
          try {
            await c.audioWorklet.addModule(url);
          } finally {
            URL.revokeObjectURL(url);
          }
          ensureActive(s);
          s.processor = new AudioWorkletNode(c, "arkszept-pcm");
          s.processor.port.onmessage = (event) => onWorkletMessage(s, event.data);
          s.source.connect(s.processor);
          s.processor.connect(c.destination);
        };
        let context8k = null;
        try {
          context8k = new AudioContext({ sampleRate: 8000 });
        } catch (error) {
          if (error.name !== "NotSupportedError") throw error;
        }
        if (!context8k) {
          await setupGraph(new AudioContext());
        } else {
          try {
            await setupGraph(context8k);
          } catch (error) {
            if (s.closed) throw error;
            try { if (s.source) s.source.disconnect(); } catch { /* best effort */ }
            try { if (s.processor) s.processor.disconnect(); } catch { /* best effort */ }
            s.source = null;
            s.processor = null;
            await context8k.close().catch(() => undefined);
            if (s.ctx === context8k) s.ctx = null;
            if (error.name !== "NotSupportedError") throw error;
            await setupGraph(new AudioContext());
          }
        }
        ensureActive(s);
        if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) {
          s.recorder = new MediaRecorder(s.stream, {
            mimeType: "audio/webm;codecs=opus",
            audioBitsPerSecond: bitrateBps,
          });
          s.recorder.ondataavailable = (event) => {
            if (!s.closed && session === s && event.data.size > 0) s.webmChunks.push(event.data);
          };
          s.recorder.start();
        }
      } catch (error) {
        await cleanupSession(s);
        throw error;
      }
    })();
    const tracked = operation.finally(() => {
      if (startPromise === tracked) startPromise = null;
    });
    startPromise = tracked;
    return tracked;
  }

  async function performStop(s) {
    try {
      if (startPromise) await startPromise;
      ensureActive(s);
      await stopRecorder(s);
      ensureActive(s);
      await requestFlush(s);
      ensureActive(s);
      return await buildStopResult(s);
    } finally {
      await cleanupSession(s);
    }
  }

  function stop() {
    if (stopPromise) return stopPromise;
    const s = session;
    if (!s) return Promise.reject(new Error("Brak aktywnego nagrania"));
    if (startPromise) {
      const operation = abort().then(() => { throw abortError(); });
      const tracked = operation.finally(() => {
        if (stopPromise === tracked) stopPromise = null;
      });
      stopPromise = tracked;
      return tracked;
    }
    const operation = performStop(s);
    const tracked = operation.finally(() => {
      if (stopPromise === tracked) stopPromise = null;
    });
    stopPromise = tracked;
    return tracked;
  }

  async function abort() {
    generation += 1;
    if (session) await cleanupSession(session);
  }

  async function close() {
    c2Slot.close();
    opusSlot.close();
    const tasks = [abort()];
    if (playCtx) {
      const ctx = playCtx;
      playCtx = null;
      tasks.push(ctx.close().catch(() => undefined));
    }
    await Promise.all(tasks);
  }

  return {
    start,
    stop,
    abort,
    close,
    async encodeCodec2(pcm, codecId) {
      const M = await c2();
      const st = M._c2_create(codecId);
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
    },
    async decodeCodec2(bits, codecId) {
      const M = await c2();
      const st = M._c2_create(codecId);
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
    },
    async playPcm(pcm, sampleRate) {
      if (!playCtx) playCtx = new AudioContext();
      if (playCtx.state === "suspended") await playCtx.resume();
      const buf = playCtx.createBuffer(1, pcm.length, sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
      const srcNode = playCtx.createBufferSource();
      srcNode.buffer = buf;
      srcNode.connect(playCtx.destination);
      await new Promise((r) => {
        srcNode.onended = () => r();
        srcNode.start();
      });
    },
    async playWebm(bytes) {
      if (!playCtx) playCtx = new AudioContext();
      if (playCtx.state === "suspended") await playCtx.resume();
      try {
        const copy = bytes.slice().buffer;
        const buf = await playCtx.decodeAudioData(copy);
        const srcNode = playCtx.createBufferSource();
        srcNode.buffer = buf;
        srcNode.connect(playCtx.destination);
        await new Promise((r) => {
          srcNode.onended = () => r();
          srcNode.start();
        });
      } catch {
        // Safari: brak natywnego WebM/Opus — demux + dekoder WASM
        // (decyzja 23; pakiety z cap 5760 probek wg README)
        const M = await opus();
        const d = demuxOpusWebM(bytes);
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
        const total = parts.reduce((n, a) => n + a.length, 0);
        const pcm = new Int16Array(total);
        let off = 0;
        for (const a of parts) {
          pcm.set(a, off);
          off += a.length;
        }
        await this.playPcm(pcm, 48000);
      }
    },
    // U4c: dekodowanie pliku przez decodeAudioData (mp3/wav/ogg/flac/
    // m4a — co strawi przegladarka), downmix mono. Fala 4.0.19: zwraca
    // PCM w ORYGINALNEJ probkowaniu ({pcm, sampleRate}) — resampling do
    // 8 k (Codec2) albo 48 k (Opus) dopiero w torze kodowania.
    async decodeAudioFile(bytes) {
      const tmpCtx = new AudioContext();
      try {
        const buf = await tmpCtx.decodeAudioData(bytes.slice().buffer);
        const ch = [];
        for (let c = 0; c < buf.numberOfChannels; c++) {
          ch.push(new Float32Array(buf.getChannelData(c)));
        }
        const mono = downmixToMono(ch);
        const pcm = new Int16Array(mono.length);
        for (let i = 0; i < mono.length; i++) {
          pcm[i] = Math.round(Math.max(-1, Math.min(1, mono[i])) * 32767);
        }
        return { pcm, sampleRate: buf.sampleRate };
      } finally {
        void tmpCtx.close().catch(() => undefined);
      }
    },
    // U4c: kandydat Opus dla pliku czysto z WASM: resampling do 48 kHz
    // windowed-sinc (fala 4.0.19 — pelne pasmo z oryginalnej pliku,
    // zero-stuff z v1.8 zostawial obrazy), vos_enc CBR z bitrate'u
    // tieru, mux WebM (webm.js) — deterministycznie, bez MediaRecorder
    // i bez real-time (spike 11 + decyzja 23)
    async encodeOpusWebm(pcm, fromRate = 8000, bitrateBps = 6000) {
      const M = await opus();
      const f32 = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) f32[i] = pcm[i] / 32768;
      const up = resampleTo48k(f32, fromRate);
      const enc = M._vos_enc_create(bitrateBps, 0);
      const pcmPtr = M._malloc(960 * 2);
      const outPtr = M._malloc(4000);
      const packets = [];
      for (let o = 0; o + 960 <= up.length; o += 960) {
        M.HEAPU8.set(new Uint8Array(up.buffer, up.byteOffset + o * 2, 960 * 2), pcmPtr);
        const len = M._vos_enc_encode(enc, pcmPtr, outPtr, 4000);
        if (len > 0) packets.push(M.HEAPU8.slice(outPtr, outPtr + len));
      }
      M._vos_enc_destroy(enc);
      M._free(pcmPtr);
      M._free(outPtr);
      return muxOpusWebM(packets);
    },
  };
}
