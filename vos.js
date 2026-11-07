// ---------------------------------------------------------------------------
// ArkSzept VoS — czysta logika modulu glosu (spec ARKSZEPT-v1 pkt. 16).
// Bez DOM, bez Web Audio: trim ciszy, drabinka auto-doboru kodeka (16.5),
// podzial multicastu na warianty wg caps (16.6 pkt 6, decyzja 26).
// Wejscie/wyjscie: Int16Array PCM 8 kHz mono + liczby. Testy: vos.test.mjs.
// ---------------------------------------------------------------------------

import { VOICE_MAX_BODY, voiceBudgetBytes } from "./wire.js";
import { unpackOpusDiet } from "./webm.js";

export const VOICE_HARD_STOP_MS = 10000; // V5: cap czasu multicastu (N >= 2)
export const VOICE_HARD_STOP_SOLO_MS = 30000; // V2 v1.8: cap czasu solo (N = 1)

// v1.8 (fala W): tier linii per liczba odbiorcow N (pkt 16.3 V1, twardy
// floor; N >= 4 -> 1 linia i reszta budzetu przepada — przyjete swiadomie)
export const VOICE_TIER_LINES = { 1: 6, 2: 3, 3: 2 };
export function voiceTierLines(n) {
    return n >= 4 ? 1 : VOICE_TIER_LINES[n];
}

// fala 4.0.19 (jakosc z budzetu): Opus CBR per tier, cap czasu dieta
// liczony z budzetu zamiast sztywnych 30 s. Ramka 20 ms = bitrate/400 B
// (CBR, bitrate podzielne przez 400 -> calkowite bajty ramki); kontener
// diet = 2 B naglowek + 2 B/pakiet (tests/vos-diet.test.mjs). Ponizej
// podlogi 5 s dieta nie wchodzi (N >= 4 zawsze dostaje Codec2 1300).
export const VOICE_DIET_BITRATE_BPS = { 1: 12000, 2: 8000, 3: 6400 };
export const VOICE_DIET_FLOOR_MS = 5000;

/** Rozmiar kontenera diet dla CBR: ceil(d/20) ramek x (bajty+2) + 2. */
export function opusDietBytes(bitrateBps, durationMs) {
    const frame = bitrateBps / 400;
    const frames = Math.ceil(durationMs / 20);
    return frames * (frame + 2) + 2;
}

/**
 * Najdluzsze nagranie, jakie zmiesci sie w budzecie jako dieta CBR
 * (naglowek kontenera + caption odejmowane przed podzialem).
 * @param {number} n liczba odbiorcow (tier)
 * @param {number} budgetBytes budzet glosu tieru (voiceBudgetBytes)
 * @param {number} [captionLen] bajty captionu (domyslnie 0)
 * @returns {number|null} cap w ms albo null (tier bez diety)
 */
export function voiceDietCapMs(n, budgetBytes, captionLen = 0) {
    const br = n >= 4 ? undefined : VOICE_DIET_BITRATE_BPS[n];
    if (!br) return null;
    const frame = br / 400;
    const frames = Math.floor((budgetBytes - captionLen - 2) / (frame + 2));
    const capMs = frames * 20;
    return capMs >= VOICE_DIET_FLOOR_MS ? capMs : null;
}

// etykiety jakosci do podgladu (16.5: "jakosc: dobra radiowa" itd.)
export const CODEC_LABELS = {
    6: "komunikatorowa",
    0: "dobra radiowa",
    1: "radiowa",
    2: "radiowa taktyczna",
};

// parametry ramek Codec2 (zmierzone 2026-09-18/19, spec pkt. 16.2):
// [frame_ms, bytes_per_frame]; 700C (3) ma odbior i dekodowanie,
// ale nadawcza drabinka go nie wybiera (16.5)
const C2_FRAME = { 0: [20, 8], 1: [20, 6], 2: [40, 7], 3: [40, 4] };

/** Minimalny PCM dla jednej pelnej ramki wybranego kodeka. */
export function voiceMinimumSamples(sampleRate, codecId = 6) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return Number.POSITIVE_INFINITY;
    const frameMs = codecId === 2 ? 40 : 20;
    return Math.ceil(sampleRate * frameMs / 1000);
}

/**
 * Walidacja swiezo zakodowanego wariantu nadawczego: zero bajtow,
 * ulamkowa ramka Codec2 i uszkodzony diet nie sa gotowa wysylka.
 * ID 3 jest poza drabinka nadawcy; ta funkcja nie klasyfikuje odbioru.
 */
export function voiceBitstreamComplete(codecId, bitstream) {
    if (!(bitstream instanceof Uint8Array) || bitstream.length === 0) return false;
    if (codecId === 6) return unpackOpusDiet(bitstream) !== null;
    const frame = C2_FRAME[codecId];
    if (!frame || codecId === 3) return false;
    return bitstream.length % frame[1] === 0;
}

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
 * 700C (id 3) pozostaje poza drabinka nadawcy, natomiast odbiorca
 * akceptuje go i dekoduje. Nawet przy capie 10 s multicastu 1300
 * zawsze wystarcza (10 s ~ 1760 B <= 2305 B); gdy 0/1/2 nie miesci
 * sie w budzecie, wynikiem jest null zamiast wariantu 700C.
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

// fala 4.0.19: antyaliasing w torze 8 kHz. Decymacja bez filtra
// odbija czestotliwosci powyzej 4 kHz z powrotem do pasma (np. ton
// 6 kHz z 16 kHz laduje na 2 kHz — metaliczna grzechotka). Rdzen:
// windowed-sinc low-pass + Blackman, 33 tagi, cutoff 3600 Hz
// (90% Nyquista wyjscia), suma znormalizowana do 1 (jednostkowe DC).
const FIR_M = 16;
const FIR_CUTOFF_HZ = 3600;
const firCache = new Map();

// Rdzen windowed-sinc (Blackman) o zadanym pol-rozmiarze i cutoff w Hz
// wejscia. Cache pod kluczem rate+cutoff+rozmiar — wspolny dla toru 8 k
// i 48 k (fala 4.0.19).
function firKernelFor(fromRate, cutoffHz, halfM) {
    const key = `${fromRate}:${cutoffHz}:${halfM}`;
    let k = firCache.get(key);
    if (k) return k;
    const normCut = cutoffHz / fromRate; // cykle na probke wejscia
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
 * Resampling do 8 kHz mono int16 (tor Codec2; Opus plikowy ma osobny
 * resampler do 48 k). fromRate > 8000: konwolucja windowed-sinc
 * (antyaliasing, powyzej). fromRate <= 8000: interpolacja liniowa
 * (up-sampling, brak obrazow do tloczenia). Dla 8000 dlugosc bez zmian.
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
            // rdzen probkowany w (t - frac): lerp miedzy k[t-1] a k[t],
            // deterministyczny blad fazy << 1 probki wejscia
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
 * Resampling do 48 kHz mono int16 (tor plikowy Opus, fala 4.0.19) —
 * pelne pasmo z oryginalnej probkowania pliku. Konwolucja windowed-sinc
 * w obie strony: antyaliasing przy decymacji (>48 k) i tlumienie obrazow
 * przy interpolacji (<48 k; zero-stuff z v1.8 zostawial kopie widma
 * przy wielokrotnosciach fromRate). Cutoff 90% Nyquista strony wejscia,
 * przy upsamplingu polowa tagow skalowana w gore (FIR_M * 48000/fromRate),
 * zeby zbocze filtra bylo rownie strome. 48000: czysta konwersja float ->
 * int16.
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
 * Twardy cap czasu dla pliku (V2/V5 v1.8 + fala 4.0.19): nagranie z
 * mikrofonu zatrzymuje sie samo, plik jest ciety do capu (z notka w
 * podgladzie). Tryb solo (N = 1): 30 s; tryb multi (N >= 2): 10 s.
 * Domyslnie multi (kompatybilnosc wywolan z v1.7). Jawny capMs
 * (fala 4.0.19) nadpisuje cap trybu — tor plikowy solo tnie do capu
 * diety, nie do sufitu protokolu.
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
