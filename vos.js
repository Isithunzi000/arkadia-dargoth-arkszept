// ---------------------------------------------------------------------------
// ArkSzept VoS - pure voice module logic (spec ARKSZEPT-v1 sec. 16).
// No DOM, no Web Audio: silence trim, codec auto-selection ladder (16.5),
// multicast split into variants by caps (16.6 item 6, decision 26).
// Input/output: Int16Array PCM 8 kHz mono + numbers. Tests: vos.test.mjs.
// ---------------------------------------------------------------------------

import { VOICE_MAX_BODY, voiceBudgetBytes } from "./wire.js";
import { arkadiaProfile } from "./profile.js";
import { unpackOpusDiet } from "./webm.js";

export const VOICE_HARD_STOP_MS = 10000; // V5: multicast time cap (N >= 2)
export const VOICE_HARD_STOP_SOLO_MS = 30000; // V2 v1.8: solo time cap (N = 1)

// v1.8 (wave W): line tier per recipient count N (sec. 16.3 V1, hard
// floor; N >= 4 -> 1 line and the rest of the budget is forfeited - accepted deliberately)
export const VOICE_TIER_LINES = { 1: 6, 2: 3, 3: 2 };
export function voiceTierLines(n) {
    return n >= 4 ? 1 : VOICE_TIER_LINES[n];
}

// Unified best-fit codec ladder (spec 16.5, library 1.3.0): one ladder
// for every carrier. Opus CBR rungs (peer caps bit5 required), best
// first, then Codec2 3200 -> 2400. Since 1.2.0 the ladder stops at 2400:
// 1300 is receive-only (accepted and decoded from legacy senders, never
// selected) - the same clause as 700C (id 3). Since 1.3.0 a 24k rung
// tops the ladder: short audio fits a high-quality rung inside the same
// budget (24k frame = 62 B incl. container). Best fit is computed
// analytically from the actual duration after silence trim
// (opusDietBytes / codec2Bytes) - no trial encoding. A 20 ms Opus frame
// = bitrate/400 B (CBR, bitrate divisible by 400 -> whole frame bytes);
// the Opus container = 2 B header + 2 B/packet (tests/vos-diet.test.mjs).
export const VOICE_OPUS_RUNGS = [24000, 12000, 8000, 6000];

// File-path Opus rungs (16.6, library 1.3.0): files never plan a rung
// below 12k - quality floor for file sends. The sender ladder for a file
// is [24k, 12k] plus the terminal Codec2 3200 at send time. The encoder
// application mode is a host choice: file -> OPUS_APPLICATION_AUDIO,
// microphone -> OPUS_APPLICATION_VOIP (module vos_opus, arg app).
export const VOICE_OPUS_FILE_RUNGS = [24000, 12000];

// Sender-side Codec2 rungs of the ladder (16.5, library 1.2.0): 3200 and
// 2400 only. 1300 (id 2) and 700C (id 3) keep full receive/decode support
// in C2_FRAME, voiceMinimumSamples and the wire codecs, but no sender
// rung selects them.
export const VOICE_C2_RUNGS = [0, 1];

/** Opus container size for CBR: ceil(d/20) frames x (bytes+2) + 2. */
export function opusDietBytes(bitrateBps, durationMs) {
    const frame = bitrateBps / 400;
    const frames = Math.ceil(durationMs / 20);
    return frames * (frame + 2) + 2;
}

// Longest duration fitting the budget at one Opus rung (whole 20 ms frames,
// 2 B container header subtracted before the division).
function opusRungCapMs(bitrateBps, budget) {
    const frame = bitrateBps / 400;
    const frames = Math.floor((budget - 2) / (frame + 2));
    return frames * 20;
}

// Longest duration fitting the budget at one Codec2 rung (whole frames).
function c2RungCapMs(codecId, budget) {
    const [frameMs, bpf] = C2_FRAME[codecId];
    return Math.floor(budget / bpf) * frameMs;
}

/**
 * Rung caps of the ladder for a voice budget: how long a recording may
 * be to still fit each rung. Caption bytes shrink the budget first.
 * @param {number} budgetBytes voice budget of the tier (voiceBudgetBytes)
 * @param {number} [captionLen] caption bytes (default 0)
 * @returns {{opus: {bps: number, capMs: number}[],
 *   c2: {codecId: number, capMs: number}[], worstCapMs: number}}
 */
export function voiceLadderCaps(budgetBytes, captionLen = 0) {
    const budget = budgetBytes - captionLen;
    const opus = VOICE_OPUS_RUNGS.map((bps) => ({ bps, capMs: opusRungCapMs(bps, budget) }));
    const c2 = VOICE_C2_RUNGS.map((codecId) => ({ codecId, capMs: c2RungCapMs(codecId, budget) }));
    return { opus, c2, worstCapMs: c2[c2.length - 1].capMs };
}

/**
 * Recording cap for a carrier mode: the hard stop of the mode
 * (multicast 10 s / solo 30 s) or the worst-rung cap, whichever binds
 * first. Below the cap the ladder always finds a rung.
 * @param {number} budgetBytes voice budget of the tier (voiceBudgetBytes)
 * @param {"solo"|"multi"} mode carrier mode
 * @param {number} [captionLen] caption bytes (default 0)
 * @returns {number} cap in ms
 */
export function voiceCapMs(budgetBytes, mode, captionLen = 0) {
    const stop = mode === "solo" ? VOICE_HARD_STOP_SOLO_MS : VOICE_HARD_STOP_MS;
    return Math.min(stop, voiceLadderCaps(budgetBytes, captionLen).worstCapMs);
}

// quality labels for the preview (16.5: "quality: good radio" etc.)
export const CODEC_LABELS = {
    6: "komunikatorowa",
    0: "dobra radiowa",
    1: "radiowa",
    2: "radiowa taktyczna",
};

// Codec2 frame parameters (measured 2026-09-18/19, spec sec. 16.2):
// [frame_ms, bytes_per_frame]; 700C (3) has receive and decode support,
// but the sender ladder does not select it (16.5)
const C2_FRAME = { 0: [20, 8], 1: [20, 6], 2: [40, 7], 3: [40, 4] };

/** Minimum PCM for one full frame of the selected codec. */
export function voiceMinimumSamples(sampleRate, codecId = 6) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return Number.POSITIVE_INFINITY;
    const frameMs = codecId === 2 ? 40 : 20;
    return Math.ceil(sampleRate * frameMs / 1000);
}

/**
 * Validation of a freshly encoded sender variant: zero bytes,
 * a fractional Codec2 frame and a broken diet are not ready to send.
 * ID 3 is outside the sender ladder; this function does not classify reception.
 */
export function voiceBitstreamComplete(codecId, bitstream) {
    if (!(bitstream instanceof Uint8Array) || bitstream.length === 0) return false;
    if (codecId === 6) return unpackOpusDiet(bitstream) !== null;
    const frame = C2_FRAME[codecId];
    if (!frame || codecId === 3) return false;
    return bitstream.length % frame[1] === 0;
}

// silence trim (16.6 item 2): energy gate with ~150 ms time hysteresis -
// a short pause in speech is not cut, a whispered word onset is preserved
const TRIM_THRESHOLD = 500; // int16 energy threshold (conservative)
const TRIM_HYSTERESIS_MS = 150;
const TRIM_WINDOW_MS = 10;

/**
 * @param {Int16Array} pcm 8 kHz mono
 * @param {number} sampleRate
 * @returns {{pcm: Int16Array, durationMs: number}} durationMs=0 = silence only
 */
export function trimSilence(pcm, sampleRate) {
    const win = Math.max(1, Math.round((TRIM_WINDOW_MS * sampleRate) / 1000));
    const hang = Math.round((TRIM_HYSTERESIS_MS * sampleRate) / 1000);
    const n = pcm.length;
    let first = -1;
    for (let i = 0; i < n; i += win) {
        let peak = 0;
        const end = Math.min(i + win, n);
        for (let j = i; j < end; j++) {
            const v = Math.abs(pcm[j]);
            if (v > peak) peak = v;
        }
        if (peak >= TRIM_THRESHOLD) {
            first = i;
            break;
        }
    }
    if (first < 0) return { pcm: new Int16Array(0), durationMs: 0 };
    let last = -1;
    for (let i = n - 1; i >= first; i--) {
        if (Math.abs(pcm[i]) >= TRIM_THRESHOLD) {
            last = i;
            break;
        }
    }
    const from = Math.max(0, first - hang);
    const to = Math.min(n, last + hang);
    return {
        pcm: pcm.slice(from, to),
        durationMs: Math.round(((to - from) / sampleRate) * 1000),
    };
}

/**
 * Codec2 bitstream size for a recording (frame ceiling x frame bytes).
 * @param {number} codecId 0-3
 * @param {number} durationMs
 */
export function codec2Bytes(codecId, durationMs) {
    const [frameMs, bpf] = C2_FRAME[codecId];
    return Math.ceil(durationMs / frameMs) * bpf;
}

/**
 * Auto-selection ladder (16.5, best-fit 1.2.0): the best rung that
 * fits the actual duration. audio_budget = budgetBytes - caption_len;
 * budgetBytes per tier L (voiceBudgetBytes(L), sec. 16.1) - default
 * VOICE_MAX_BODY = tier of 1 line (call compatibility with v1.7).
 * Opus rungs 12k/8k/6k (codec 6) when the peer has bit5 (0x20), best
 * bitrate first; then Codec2 3200 -> 2400. Over 30 s -> null
 * (V2 v1.8); multicast enforces the 10 s cap above (VOICE_HARD_STOP_MS,
 * guard V5). 1300 (id 2) and 700C (id 3) stay outside the sender ladder,
 * while the receiver accepts and decodes them. Consequence: the smallest
 * budget (1 line, 2305 B) caps a multicast-4+ recording at 7 680 ms -
 * the 2400 rung does not stretch to the 10 s stop there.
 * W7 (3.8.0): legacy Opus/WebM (codec 4, caps bit3) removed - zero
 * backward compatibility (owner decision 2026-09-27, no users);
 * a peer with the old caps 0x08 simply gets Codec2.
 * @param {{budgetBytes?: number, durationMs: number, captionLen: number,
 *   peerCaps: number}} arg
 * @returns {number|null} codec_id or null (does not fit)
 */
export function pickCodec({ budgetBytes = VOICE_MAX_BODY, durationMs, captionLen = 0, peerCaps }) {
    if (durationMs > VOICE_HARD_STOP_SOLO_MS) return null;
    const budget = budgetBytes - captionLen;
    if ((peerCaps & 0x20) !== 0) {
        for (const bps of VOICE_OPUS_RUNGS) {
            if (opusDietBytes(bps, durationMs) <= budget) return 6;
        }
    }
    for (const id of VOICE_C2_RUNGS) {
        if (codec2Bytes(id, durationMs) <= budget) return id;
    }
    return null;
}

/**
 * Fallback chain for the send-time encoder walk (16.5, library 1.2.0):
 * the ladder rungs from the best fit down to the floor rung, inclusive.
 * The host encodes rung by rung and stops at the first success; the
 * budget is monotonic (lower rung = smaller output), so every rung
 * below the best fit still fits the budget.
 * @param {number} budgetBytes voice budget of the tier (voiceBudgetBytes)
 * @param {number} durationMs actual duration after trim/cap
 * @param {number} peerCaps peer capability bits (bit5 = Opus rungs)
 * @param {number} floorCodecId last rung of the chain: 1 = microphone
 *   (ladder floor 2400), 0 = file (ladder floor 3200)
 * @param {number} [captionLen] caption bytes (default 0)
 * @returns {{codecId: number, bps?: number}[]} rungs best-first; empty
 *   when nothing fits (the caller refuses the send)
 */
export function rungChain(budgetBytes, durationMs, peerCaps, floorCodecId, captionLen = 0) {
    const budget = budgetBytes - captionLen;
    const rungs = [];
    if ((peerCaps & 0x20) !== 0) {
        for (const bps of VOICE_OPUS_RUNGS) rungs.push({ codecId: 6, bps });
    }
    for (const id of VOICE_C2_RUNGS) rungs.push({ codecId: id });
    // index of the best-fit rung: first rung the duration fits at
    let best = -1;
    for (let i = 0; i < rungs.length; i++) {
        const r = rungs[i];
        const size = r.codecId === 6 ? opusDietBytes(r.bps, durationMs) : codec2Bytes(r.codecId, durationMs);
        if (size <= budget) { best = i; break; }
    }
    if (best === -1 || durationMs > VOICE_HARD_STOP_SOLO_MS) return [];
    const floor = rungs.findIndex((r) => r.codecId === floorCodecId);
    return rungs.slice(best, floor + 1);
}

/**
 * Cap of the last Opus rung (6k) for a budget - the longest audio any
 * Opus rung of the full ladder accepts. Kept for the microphone path;
 * file sends use voiceFileCapMs (12k floor, library 1.3.0).
 */
export function voiceOpusFloorCapMs(budgetBytes, captionLen = 0) {
    return opusRungCapMs(VOICE_OPUS_RUNGS[VOICE_OPUS_RUNGS.length - 1], budgetBytes - captionLen);
}

/**
 * File cap (16.6 item 1b, library 1.3.0): the longest audio file the
 * sender accepts = the cap of the file floor rung (12k) for the budget.
 * Longer files are cut to this cap; a file never plans a rung below 12k
 * nor Codec2. Caption bytes shrink the budget first.
 * @param {number} budgetBytes voice budget of the tier (voiceBudgetBytes)
 * @param {number} [captionLen] caption bytes (default 0)
 * @returns {number} cap in ms
 */
export function voiceFileCapMs(budgetBytes, captionLen = 0) {
    return opusRungCapMs(VOICE_OPUS_FILE_RUNGS[VOICE_OPUS_FILE_RUNGS.length - 1], budgetBytes - captionLen);
}

// ---------------------------------------------------------------------------
// U4c: file path (spec 16.6 item 1b) - pure DSP functions
// ---------------------------------------------------------------------------

/**
 * Downmix to mono (channel average). Input: Float32 channels of the same
 * length (as from AudioBuffer.getChannelData).
 * @param {Float32Array[]} channels
 * @returns {Float32Array}
 */
export function downmixToMono(channels) {
    const n = channels[0].length;
    const out = new Float32Array(n);
    for (const ch of channels) {
        for (let i = 0; i < n; i++) out[i] += ch[i];
    }
    const k = channels.length;
    if (k > 1) for (let i = 0; i < n; i++) out[i] /= k;
    return out;
}

// wave 4.0.19: anti-aliasing in the 8 kHz path. Decimation without a filter
// folds frequencies above 4 kHz back into the band (e.g. a 6 kHz tone
// from 16 kHz lands at 2 kHz - a metallic rattle). Core:
// windowed-sinc low-pass + Blackman, 33 taps, cutoff 3600 Hz
// (90% of the output Nyquist), sum normalized to 1 (unity DC).
const FIR_M = 16;
const FIR_CUTOFF_HZ = 3600;
const firCache = new Map();

// Rdzen windowed-sinc (Blackman) o zadanym pol-rozmiarze i cutoff w Hz
// Windowed-sinc (Blackman) core of the given half-size and input cutoff in Hz.
// and the 48 k path (wave 4.0.19).
function firKernelFor(fromRate, cutoffHz, halfM) {
    const key = `${fromRate}:${cutoffHz}:${halfM}`;
    let k = firCache.get(key);
    if (k) return k;
    const normCut = cutoffHz / fromRate; // cycles per input sample
    const raw = new Float64Array(2 * halfM + 1);
    let sum = 0;
    for (let i = 0; i <= 2 * halfM; i++) {
        const t = i - halfM;
        const win = 0.42 + 0.5 * Math.cos((Math.PI * t) / halfM) + 0.08 * Math.cos((2 * Math.PI * t) / halfM);
        const s = t === 0 ? 2 * normCut : Math.sin(2 * Math.PI * normCut * t) / (Math.PI * t);
        raw[i] = s * win;
        sum += raw[i];
    }
    k = new Float64Array(2 * halfM + 1);
    for (let i = 0; i <= 2 * halfM; i++) k[i] = raw[i] / sum;
    firCache.set(key, k);
    return k;
}

function firKernel(fromRate) {
    return firKernelFor(fromRate, FIR_CUTOFF_HZ, FIR_M);
}

/**
 * Resampling to 8 kHz mono int16 (Codec2 path; file Opus has a separate
 * resampler to 48 k). fromRate > 8000: windowed-sinc convolution
 * (anti-aliasing, above). fromRate <= 8000: linear interpolation
 * (up-sampling, no images to fold). For 8000 the length is unchanged.
 * @param {Float32Array} pcm float -1..1
 * @param {number} fromRate
 * @returns {Int16Array}
 */
export function resampleTo8k(pcm, fromRate) {
    const ratio = fromRate / 8000;
    const n = Math.floor(pcm.length / ratio);
    const out = new Int16Array(n);
    if (fromRate <= 8000) {
        for (let i = 0; i < n; i++) {
            const pos = i * ratio;
            const a = Math.floor(pos);
            const b = Math.min(a + 1, pcm.length - 1);
            const frac = pos - a;
            const v = pcm[a] + (pcm[b] - pcm[a]) * frac;
            out[i] = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
        }
        return out;
    }
    const k = firKernel(fromRate);
    const len = pcm.length;
    for (let i = 0; i < n; i++) {
        const pos = (i * fromRate) / 8000;
        const base = Math.floor(pos);
        const frac = pos - base;
        let acc = 0;
        for (let t = 0; t <= 2 * FIR_M; t++) {
            // the core sampled at (t - frac): lerp between k[t-1] and k[t],
            // deterministic phase error << 1 input sample
            const k0 = k[t - 1 < 0 ? 0 : t - 1];
            const k1 = k[t];
            const w = k0 * frac + k1 * (1 - frac);
            const idx = base + t - FIR_M;
            const sample = idx < 0 ? pcm[0] : idx >= len ? pcm[len - 1] : pcm[idx];
            acc += w * sample;
        }
        out[i] = Math.round(Math.max(-1, Math.min(1, acc)) * 32767);
    }
    return out;
}

/**
 * Resampling to 48 kHz mono int16 (file Opus path, wave 4.0.19) -
 * the full band of the original sampling. Windowed-sinc convolution
 * in both directions: anti-aliasing on decimation (>48 k) and image
 * attenuation on interpolation (<48 k; the zero-stuffing from v1.8 left spectral
 * copies at multiples of fromRate). Cutoff at 90% of the input-side Nyquist,
 * on upsampling half of the taps scaled up (FIR_M * 48000/fromRate),
 * so the filter slope is equally steep. 48000: a pure float ->
 * int16 conversion.
 * @param {Float32Array} pcm float -1..1
 * @param {number} fromRate
 * @returns {Int16Array} 48 kHz mono
 */
export function resampleTo48k(pcm, fromRate) {
    if (fromRate === 48000) {
        const out = new Int16Array(pcm.length);
        for (let i = 0; i < pcm.length; i++) {
            out[i] = Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767);
        }
        return out;
    }
    const lowSide = Math.min(fromRate, 48000);
    const cutoff = (lowSide / 2) * 0.9;
    const halfM = fromRate < 48000
        ? Math.min(128, Math.max(FIR_M, Math.ceil((FIR_M * 48000) / fromRate)))
        : FIR_M;
    const k = firKernelFor(fromRate, cutoff, halfM);
    const ratio = fromRate / 48000;
    const n = Math.floor(pcm.length / ratio);
    const out = new Int16Array(n);
    const len = pcm.length;
    for (let i = 0; i < n; i++) {
        const pos = i * ratio;
        const base = Math.floor(pos);
        const frac = pos - base;
        let acc = 0;
        for (let t = 0; t <= 2 * halfM; t++) {
            const k0 = k[t - 1 < 0 ? 0 : t - 1];
            const k1 = k[t];
            const w = k0 * frac + k1 * (1 - frac);
            const idx = base + t - halfM;
            const sample = idx < 0 ? pcm[0] : idx >= len ? pcm[len - 1] : pcm[idx];
            acc += w * sample;
        }
        out[i] = Math.round(Math.max(-1, Math.min(1, acc)) * 32767);
    }
    return out;
}

/**
 * Hard time cap for a file (V2/V5 v1.8 + wave 4.0.19): a microphone
 * recording stops by itself, the file is cut to the cap (with a note in the
 * preview). Solo mode (N = 1): 30 s; multi mode (N >= 2): 10 s.
 * Default is multi (call compatibility with v1.7). An explicit capMs
 * (wave 4.0.19) overrides the mode cap - the solo file path cuts to the diet
 * cap, not to the protocol ceiling.
 * @param {Int16Array} pcm
 * @param {number} sampleRate
 * @param {"solo"|"multi"} [mode]
 * @param {number|null} [capMs]
 * @returns {{pcm: Int16Array, cut: boolean}}
 */
export function cutVoiceCap(pcm, sampleRate, mode = "multi", capMs = null) {
    const cap = capMs !== null ? capMs : mode === "solo" ? VOICE_HARD_STOP_SOLO_MS : VOICE_HARD_STOP_MS;
    const max = cap * (sampleRate / 1000);
    if (pcm.length <= max) return { pcm, cut: false };
    return { pcm: pcm.slice(0, max), cut: true };
}

/**
 * Multicast with per-recipient codec selection (decision 26): the ladder is
 * computed separately per each recipient's caps; recipients grouped by variant (at
 * most two: Opus-diet and Codec2). Recipients without caps bit0 (old
 * version, no voice) are skipped with a reason (spec 16.4). Budget per tier
 * v1.8: N = number of recipients in the plan -> voiceTierLines(N) lines ->
 * voiceBudgetBytes(L) B (sec. 16.3 V1/V3, decision 29).
 * @param {{durationMs: number, captionLen: number, budgetBytes?: number,
 *   recipients: {name: string, caps: number}[]}} arg
 * @returns {{variants: {codecId: number, names: string[]}[],
 *   skipped: {name: string, reason: string}[]}}
 */
export function planMulticastVariants({ durationMs, captionLen, recipients,
        budgetBytes = voiceBudgetBytes(voiceTierLines(recipients.length)), pickCodecFn = pickCodec,
        profile = arkadiaProfile }) {
    const skipped = [];
    const byCodec = new Map();
    for (const r of recipients) {
        if ((r.caps & 0x01) === 0) {
            skipped.push({ name: r.name, reason: profile.voice.skipNoVoice });
            continue;
        }
        const codecId = pickCodecFn({ budgetBytes, durationMs, captionLen, peerCaps: r.caps });
        if (codecId === null) {
            skipped.push({ name: r.name, reason: profile.voice.skipOverBudget });
            continue;
        }
        if (!byCodec.has(codecId)) byCodec.set(codecId, []);
        byCodec.get(codecId).push(r.name);
    }
    // F-10 (W8 wave C): hard cap of 2 variants (decision 26) - a ladder
    // regression = an exception instead of a silent 3+ variant plan
    if (byCodec.size > 2) throw new Error("ASK_MULTICAST_VARIANTS: more than 2 codec variants (decision 26)");
    const variants = [...byCodec.entries()].map(([codecId, names]) => ({ codecId, names }));
    return { variants, skipped };
}
