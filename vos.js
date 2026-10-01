// ---------------------------------------------------------------------------
// ArkSzept VoS — czysta logika modulu glosu (spec ARKSZEPT-v1 pkt. 16).
// Bez DOM, bez Web Audio: trim ciszy, drabinka auto-doboru kodeka (16.5),
// podzial multicastu na warianty wg caps (16.6 pkt 6, decyzja 26).
// Wejscie/wyjscie: Int16Array PCM 8 kHz mono + liczby. Testy: vos.test.mjs.
// ---------------------------------------------------------------------------

import { VOICE_MAX_BODY, voiceBudgetBytes } from "./wire.js";

export const VOICE_HARD_STOP_MS = 10000; // V5: cap czasu multicastu (N >= 2)
export const VOICE_HARD_STOP_SOLO_MS = 30000; // V2 v1.8: cap czasu solo (N = 1)

// v1.8 (fala W): tier linii per liczba odbiorcow N (pkt 16.3 V1, twardy
// floor; N >= 4 -> 1 linia i reszta budzetu przepada — przyjete swiadomie)
export const VOICE_TIER_LINES = { 1: 6, 2: 3, 3: 2 };
export function voiceTierLines(n) {
    return n >= 4 ? 1 : VOICE_TIER_LINES[n];
}

// etykiety jakosci do podgladu (16.5: "jakosc: dobra radiowa" itd.)
export const CODEC_LABELS = {
    6: "komunikatorowa",
    0: "dobra radiowa",
    1: "radiowa",
    2: "radiowa taktyczna",
};

// parametry ramek Codec2 (zmierzone 2026-09-18/19, spec pkt. 16.2):
// [frame_ms, bytes_per_frame]; 700C (3) poza drabinka (16.5)
const C2_FRAME = { 0: [20, 8], 1: [20, 6], 2: [40, 7], 3: [40, 4] };

// trim ciszy (16.6 pkt 2): energy-gate z hiszterza czasowa ~150 ms -
// krotka pauza w mowie nie jest cieta, szeptany poczatek slowa zostaje
const TRIM_THRESHOLD = 500; // prog energii int16 (konserwatywny)
const TRIM_HYSTERESIS_MS = 150;
const TRIM_WINDOW_MS = 10;

/**
 * @param {Int16Array} pcm 8 kHz mono
 * @param {number} sampleRate
 * @returns {{pcm: Int16Array, durationMs: number}} durationMs=0 = sama cisza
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
 * Rozmiar bitstreamu Codec2 dla nagrania (sufit ramek x bajty ramki).
 * @param {number} codecId 0-3
 * @param {number} durationMs
 */
export function codec2Bytes(codecId, durationMs) {
    const [frameMs, bpf] = C2_FRAME[codecId];
    return Math.ceil(durationMs / frameMs) * bpf;
}

/**
 * Drabinka auto-doboru (16.5 v1.8): najlepszy kodek, ktory sie miesci.
 * budzet_audio = budgetBytes - caption_len; budgetBytes per tier L
 * (voiceBudgetBytes(L), pkt 16.1) — domyslnie VOICE_MAX_BODY = tier
 * 1 linii (kompatybilnosc wywolan z v1.7). Opus diet (codec 6) gdy
 * peer ma bit5 (0x20) i bitstream diet istnieje i miesci sie w budzecie;
 * potem Codec2 3200 -> 2400 -> 1300. Ponad 30 s -> null (V2 v1.8);
 * multicast pilnuje capu 10 s wyzej (VOICE_HARD_STOP_MS, guard V5).
 * 700C (id 3) odrzucone na zawsze decyzja ownera 2026-09-26: nawet przy
 * capie 10 s multicastu 1300 zawsze wystarcza (10 s ~ 1760 B <= 2305 B),
 * wiec 700C pozostaje martwe we wszystkich tierach.
 * W7 (3.8.0): legacy Opus/WebM (codec 4, caps bit3) wyciety - zero
 * kompatybilnosci wstecznej (decyzja ownera 2026-09-27, brak userow);
 * peer ze starym caps 0x08 dostaje po prostu Codec2.
 * @param {{budgetBytes?: number, durationMs: number, captionLen: number,
 *   dietBytes?: number|null, peerCaps: number}} arg
 * @returns {number|null} codec_id albo null (nie miesci sie)
 */
export function pickCodec({ budgetBytes = VOICE_MAX_BODY, durationMs, captionLen = 0, dietBytes = null, peerCaps }) {
    if (durationMs > VOICE_HARD_STOP_SOLO_MS) return null;
    const budget = budgetBytes - captionLen;
    if ((peerCaps & 0x20) !== 0 && dietBytes !== null && dietBytes <= budget) return 6;
    for (const id of [0, 1, 2]) {
        if (codec2Bytes(id, durationMs) <= budget) return id;
    }
    return null;
}

// ---------------------------------------------------------------------------
// U4c: tor plikowy (spec 16.6 pkt 1b) - czyste funkcje DSP
// ---------------------------------------------------------------------------

/**
 * Downmix do mono (srednia kanalow). Wejscie: kanaly Float32 tej samej
 * dlugosci (jak z AudioBuffer.getChannelData).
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

/**
 * Resampling liniowy do 8 kHz mono int16 (tor Codec2; Opus upsampluje
 * osobno do 48 k). Dla fromRate === 8000 dlugosc bez zmian.
 * @param {Float32Array} pcm float -1..1
 * @param {number} fromRate
 * @returns {Int16Array}
 */
export function resampleTo8k(pcm, fromRate) {
    const ratio = fromRate / 8000;
    const n = Math.floor(pcm.length / ratio);
    const out = new Int16Array(n);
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

/**
 * Twardy cap czasu dla pliku (V2/V5 v1.8): nagranie z mikrofonu
 * zatrzymuje sie samo, plik jest ciety do capu (z notka w podgladzie).
 * Tryb solo (N = 1): 30 s; tryb multi (N >= 2): 10 s. Domyslnie multi
 * (kompatybilnosc wywolan z v1.7).
 * @param {Int16Array} pcm
 * @param {number} sampleRate
 * @param {"solo"|"multi"} [mode]
 * @returns {{pcm: Int16Array, cut: boolean}}
 */
export function cutVoiceCap(pcm, sampleRate, mode = "multi") {
    const capMs = mode === "solo" ? VOICE_HARD_STOP_SOLO_MS : VOICE_HARD_STOP_MS;
    const max = capMs * (sampleRate / 1000);
    if (pcm.length <= max) return { pcm, cut: false };
    return { pcm: pcm.slice(0, max), cut: true };
}

/**
 * Multicast z doborem kodeka per odbiorca (decyzja 26): drabinka liczona
 * osobno wg caps kazdego odbiorcy; odbiorcy grupowani wg wariantu (co
 * najwyzej dwa: Opus-diet i Codec2). Odbiorcy bez caps bit0 (stara
 * wersja, brak glosu) pomijani z powodem (spec 16.4). Budzet per tier
 * v1.8: N = liczba odbiorcow w planie -> voiceTierLines(N) linii ->
 * voiceBudgetBytes(L) B (pkt 16.3 V1/V3, decyzja 29).
 * @param {{durationMs: number, captionLen: number,
 *   dietBytes?: number|null, budgetBytes?: number,
 *   recipients: {name: string, caps: number}[]}} arg
 * @returns {{variants: {codecId: number, names: string[]}[],
 *   skipped: {name: string, reason: string}[]}}
 */
export function planMulticastVariants({ durationMs, captionLen, dietBytes = null, recipients, budgetBytes = voiceBudgetBytes(voiceTierLines(recipients.length)), pickCodecFn = pickCodec }) {
    const skipped = [];
    const byCodec = new Map();
    for (const r of recipients) {
        if ((r.caps & 0x01) === 0) {
            skipped.push({ name: r.name, reason: "starsza wersja — brak głosu (VoS)" });
            continue;
        }
        const codecId = pickCodecFn({ budgetBytes, durationMs, captionLen, dietBytes, peerCaps: r.caps });
        if (codecId === null) {
            skipped.push({ name: r.name, reason: "nagranie nie mieści się w budżecie" });
            continue;
        }
        if (!byCodec.has(codecId)) byCodec.set(codecId, []);
        byCodec.get(codecId).push(r.name);
    }
    // F-10 (W8 fala C): twardy cap 2 wariantow (decyzja 26) — regresja
    // drabinki kodekow = wyjatek zamiast cichego planu 3+ wariantow
    if (byCodec.size > 2) throw new Error("planMulticastVariants: więcej niż 2 warianty kodeka (decyzja 26)");
    const variants = [...byCodec.entries()].map(([codecId, names]) => ({ codecId, names }));
    return { variants, skipped };
}
