// arkszept_audio.js - web audio adapter (recording, playback, file path).
// Contract: start/stop (recording), encodeCodec2/decodeCodec2 (WASM codecs),
// playPcm/playWebm (playback), decodeAudioFile/encodeOpusWebm (file path).
//
// Codec modules load lazily through injectable loaders
// (options.loadCodec2Module / options.loadOpusModule); by default the adapter
// instantiates the bundled WASM builds (vos_wasm.js base64 blobs). Session
// error strings come from the host profile (profile.audio), so non-Arkadia
// hosts can localize them; the default profile keeps the Arkadia wording
// byte-identical with the source plugin.
import { CODEC2_WASM_B64, OPUS_WASM_B64 } from "./vos_wasm.js";
import { muxOpusWebM, demuxOpusWebM } from "./webm.js";
import { downmixToMono, resampleTo8k, resampleTo48k } from "./vos.js";
import { ARKSZEPT_AUDIO_WORKLET_SOURCE } from "./arkszept_audio_worklet.js";
import { arkadiaProfile } from "./profile.js";

// WASM binaries from the base64 bundle (strict b64 - the data is ours)
function wasmFromB64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function createWebVosAdapter(options = {}) {
  const flushTimeoutMs = options.flushTimeoutMs ?? 2000;
  const resumeTimeoutMs = options.resumeTimeoutMs ?? 1500;
  const setTimer = options.setTimeoutFn || ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = options.clearTimeoutFn || ((id) => clearTimeout(id));
  const profile = options.profile || arkadiaProfile;
  let session = null;
  let generation = 0;
  let startPromise = null;
  let stopPromise = null;
  let playCtx = null;

  function autoplayBlockedError() {
    const err = new Error("playback context is not running");
    err.code = "ASK_AUDIO_AUTOPLAY_BLOCKED";
    return err;
  }

  async function ensurePlayContext() {
    if (playCtx && playCtx.state === "closed") playCtx = null;
    if (!playCtx) playCtx = new AudioContext();
    const ctx = playCtx;
    if (ctx.state === "running") return ctx;
    let timerId = null;
    try {
      const resumeCall = Promise.resolve().then(() => ctx.resume());
      const limit = new Promise((_, reject) => {
        timerId = setTimer(() => reject(autoplayBlockedError()), resumeTimeoutMs);
      });
      await Promise.race([resumeCall, limit]);
    } finally {
      if (timerId !== null) clearTimer(timerId);
    }
    if (ctx.state !== "running" || playCtx !== ctx) throw autoplayBlockedError();
    return ctx;
  }

  // One initializer per module. A failure releases the Promise for retry;
  // close() immediately rejects waiters and invalidates a late-loaded module.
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

  const c2Slot = moduleSlot(options.loadCodec2Module || (async () => {
    const mod = await import("./arkszept_codec2.js");
    return mod.default({
      wasmBinary: wasmFromB64(CODEC2_WASM_B64),
      locateFile: (path) => path,
    });
  }));
  const opusSlot = moduleSlot(options.loadOpusModule || (async () => {
    const mod = await import("./arkszept_opus.js");
    return mod.default({
      wasmBinary: wasmFromB64(OPUS_WASM_B64),
      locateFile: (path) => path,
    });
  }));

  async function c2() {
    return c2Slot.get();
  }

  async function opus() {
    return opusSlot.get();
  }

  function abortError() {
    return new Error(profile.audio.closedOrAborted);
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
        settleFlush(s, new Error(profile.audio.workletAckTimeout));
      }, flushTimeoutMs);
      try {
        s.processor.port.postMessage({ type: "flush", id: s.flushId });
      } catch (error) {
        settleFlush(s, error);
      }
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
    ensureActive(s);
    // Stop result without webm - the Opus diet is built deterministically from
    // this PCM by encodeOpusWebm (WebKit-safe), not by MediaRecorder.
    if (sr !== 8000) {
      // The device may ignore the requested 8 kHz. Apply the same anti-alias
      // filter as the file path instead of plain decimation.
      return { pcm: resampleTo8k(f32, sr), sampleRate: 8000 };
    }
    const pcm = new Int16Array(total);
    for (let i = 0; i < total; i++) {
      const value = Math.max(-1, Math.min(1, f32[i]));
      pcm[i] = Math.round(value * 32767);
    }
    return { pcm, sampleRate: 8000 };
  }

  function start() {
    if (startPromise || session) return Promise.reject(new Error(profile.audio.recordingInProgress));
    const s = {
      id: ++generation,
      stream: null,
      ctx: null,
      source: null,
      processor: null,
      pcmChunks: [],
      flushId: 1,
      flushed: false,
      flushTimer: null,
      flushResolve: null,
      flushReject: null,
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
        // MediaRecorder removed - worklet PCM is the only recording path;
        // the diet is built by the caller from encodeOpusWebm (WebKit-safe).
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
    if (!s) return Promise.reject(new Error(profile.audio.noActiveRecording));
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
      const ctx = await ensurePlayContext();
      const buf = ctx.createBuffer(1, pcm.length, sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
      const srcNode = ctx.createBufferSource();
      srcNode.buffer = buf;
      srcNode.connect(ctx.destination);
      await new Promise((r) => {
        srcNode.onended = () => r();
        srcNode.start();
      });
    },
    async playWebm(bytes) {
      const ctx = await ensurePlayContext();
      try {
        const copy = bytes.slice().buffer;
        const buf = await ctx.decodeAudioData(copy);
        const srcNode = ctx.createBufferSource();
        srcNode.buffer = buf;
        srcNode.connect(ctx.destination);
        await new Promise((r) => {
          srcNode.onended = () => r();
          srcNode.start();
        });
      } catch {
        // Safari: no native WebM/Opus - demux + WASM decoder
        // (packets carry at most 5760 samples, see the protocol docs)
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
    // File decoding via decodeAudioData (mp3/wav/ogg/flac/m4a - whatever the
    // browser digests), downmix to mono. Returns the PCM at the ORIGINAL
    // sample rate ({pcm, sampleRate}); resampling to 8 kHz (Codec2) or 48 kHz
    // (Opus) happens later in the encoding path.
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
    // Pure-WASM Opus candidate for a file: windowed-sinc resampling to 48 kHz
    // (full band from the original file), CBR vos_enc at the tier bitrate,
    // WebM mux (webm.js) - deterministic, no MediaRecorder, no real-time.
    // app: 0 = VOIP (microphone path, default keeps legacy callers unchanged),
    // 1 = AUDIO (file path, better fidelity for music-like material).
    async encodeOpusWebm(pcm, fromRate = 8000, bitrateBps = 6000, app = 0) {
      const M = await opus();
      const f32 = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) f32[i] = pcm[i] / 32768;
      const up = resampleTo48k(f32, fromRate);
      const enc = M._vos_enc_create(bitrateBps, 0, app);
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
