// Drabinka 1.1.0: dieta mikrofonu z deterministycznego enkodera, rung
// best-fit PO trimie. Kontrakt:
//   * stop() bez webm w wyniku (WebKit-safe) — dieta NIE zalezy od
//     MediaRecorder
//   * enkoder dostaje bitrate najlepszego rungu mieszczacego nagranie
//     w budzecie linii (solo 5 s -> 12k, solo 9 s -> 8k, duo 4 s -> 12k),
//     ustalany po trimie, nie przy starcie
//   * enkodowanie tylko gdy odbiorca ma caps 0x20; awaria enkodera =
//     diet null i spadek drabinki na Codec2, NIGDY blad "niekompletne"
//   * webm z MediaRecorder (gdyby byl) jest ignorowany — zrodlem diety
//     jest wylacznie deterministyczny enkoder z capped.pcm
//   * solo-tele: krotka wiadomosc dostaje Opus 6k (koniec epoki forced-C2)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
    VOICE_OPUS_RUNGS,
    cutVoiceCap,
    opusDietBytes,
    trimSilence,
    voiceCapMs,
    voiceMinimumSamples,
    voiceTierLines,
} from "../vos.js";
import { voiceBudgetBytes } from "../wire.js";
import { demuxOpusWebM, muxOpusWebM, packOpusDiet, unpackOpusDiet } from "../webm.js";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function functionSource(name, nextName) {
    const start = source.indexOf(`function ${name}(`);
    const asyncStart = source.indexOf(`async function ${name}(`);
    const actual = asyncStart >= 0 ? asyncStart : start;
    const end = source.indexOf(`\nfunction ${nextName}(`, actual + 1);
    const asyncEnd = source.indexOf(`\nasync function ${nextName}(`, actual + 1);
    const candidates = [end, asyncEnd].filter((n) => n > actual);
    assert.ok(actual >= 0 && candidates.length > 0, `nie znaleziono ${name}`);
    return source.slice(actual, Math.min(...candidates));
}

const PLAN_SNIPPET = functionSource("vosLadderPlan", "startVosRecording")
    .replace('function vosLadderPlan(budgetBytes: number, mode: "solo" | "multi"): { capMs: number }', "function vosLadderPlan(budgetBytes, mode)")
    .replace("function vosBudgetLines(n: number, targets: Contact[]): number", "function vosBudgetLines(n, targets)")
    .replace("function bestOpusRung(budgetBytes: number, durationMs: number): number | null", "function bestOpusRung(budgetBytes, durationMs)")
      .replace("function bestFileOpusRung(budgetBytes: number, durationMs: number): number | null", "function bestFileOpusRung(budgetBytes, durationMs)");

const START_SNIPPET = functionSource("startVosRecording", "finishVosRecording")
    .replace("async function startVosRecording(): Promise<void>", "async function startVosRecording()")
    .replace('const mode: "solo" | "multi" =', "const mode =")
    .replace('const startMode: "solo" | "multi" =', "const startMode =");

const FINISH_SNIPPET = functionSource("finishVosRecording", "renderVosRecIndicator")
    .replace("async function finishVosRecording(): Promise<void>", "async function finishVosRecording()")
    .replace("let res: VosStopResult;", "let res;")
    .replace("let micDiet: Uint8Array | null = null;", "let micDiet = null;");

const REAL_PLAN = {
    voiceCapMs,
    cutVoiceCap,
    opusDietBytes,
    VOICE_OPUS_RUNGS,
    voiceBudgetBytes,
    voiceMinimumSamples,
    voiceTierLines,
    VOICE_SHORT_OR_INCOMPLETE: "Nagranie jest za krótkie lub niekompletne — spróbuj ponownie",
};

// prawdziwe demux+repack (jak produkcja) — test wykrywa zawartosc diety,
// nie tylko jej obecnosc
function realDietFromWebm(webm) {
    if (!webm) return null;
    try {
        return packOpusDiet(demuxOpusWebM(new Uint8Array(webm)).packets);
    } catch {
        return null;
    }
}

function makeEncoderVos(opts = {}) {
    const calls = [];
    const encoderPayload = new Uint8Array(64).fill(opts.encoderByte ?? 0xa5);
    return {
        calls,
        async start(options) { calls.push({ start: options }); },
        async stop() {
            const sr = 8000;
            const n = Math.round((opts.durationMs ?? 1500) * sr / 1000);
            const pcm = new Int16Array(n);
            for (let i = 0; i < n; i += 1) pcm[i] = 1000;
            // webm z MediaRecorder: albo brak (WebKit), albo obcy payload
            let webm = null;
            if (opts.mrByte !== undefined) {
                const mrPayload = new Uint8Array(64).fill(opts.mrByte);
                webm = new Uint8Array(muxOpusWebM([mrPayload]));
            }
            return { pcm, sampleRate: sr, webm };
        },
        async encodeOpusWebm(pcm, fromRate, bitrateBps) {
            calls.push({ encode: { pcmLen: pcm.length, fromRate, bitrateBps } });
            if (opts.throwEncode) throw new Error("enkoder niedostepny");
            return new Uint8Array(muxOpusWebM([encoderPayload]));
        },
    };
}

function compileMic(targets, vos) {
    const statuses = [];
    const deps = {
        ...REAL_PLAN,
        vos,
        statuses,
        apiRef: {},
        ui: { root: { querySelector: () => null } },
        activeContact: () => ({ encryptOut: true }),
        setStatus: (text, kind) => statuses.push({ text, kind }),
        window: {
            setInterval: () => 11,
            setTimeout: () => 12,
            clearInterval: () => undefined,
            clearTimeout: () => undefined,
        },
        mcVoiceTargets: () => ({ targets }),
        VOICE_HARD_STOP_MS: 10000,
        VOICE_HARD_STOP_SOLO_MS: 30000,
        loadVoicePtt: () => false,
        trimSilence,
        dietFromWebm: realDietFromWebm,
        bearerOf: (c) => c.bearer || "szept",
        TELEPATHY_MAX_LINES: 2,
        renderHistory: () => undefined,
        renderVosRecIndicator: () => undefined,
        updateControlsEnabled: () => undefined,
        renderPicker: () => undefined,
        iosAbort: () => undefined,
        isWindowOpen: () => true,
        scrollHistoryToBottom: () => undefined,
        renderBackBadge: () => undefined,
        renderNewBelow: () => undefined,
        renderContactList: () => undefined,
        applyScrollForActive: () => undefined,
    };
    const factory = new Function("deps", `
    const {
      voiceCapMs, cutVoiceCap, opusDietBytes, VOICE_OPUS_RUNGS, voiceBudgetBytes,
      voiceMinimumSamples, voiceTierLines, VOICE_SHORT_OR_INCOMPLETE,
      bearerOf, TELEPATHY_MAX_LINES,
      vos, statuses, apiRef, ui, activeContact, setStatus, window, mcVoiceTargets,
      VOICE_HARD_STOP_MS, VOICE_HARD_STOP_SOLO_MS, loadVoicePtt,
      trimSilence, dietFromWebm,
      renderHistory, renderVosRecIndicator, updateControlsEnabled, renderPicker,
      iosAbort, isWindowOpen, scrollHistoryToBottom, renderBackBadge,
      renderNewBelow, renderContactList, applyScrollForActive,
    } = deps;
    let vosRecording = null;
    let vosPreview = null;
    let vosStartPending = null;
    let vosStopPending = null;
    let vosGeneration = 0;
    let ttlMenuOpen = false;
    let settingsOpen = false;
    let helpOpen = false;
    let sasViewOpen = false;
    let pickerOpen = false;
    ${PLAN_SNIPPET}
    ${START_SNIPPET}
    ${FINISH_SNIPPET}
    return {
      startVosRecording, finishVosRecording,
      state: () => ({ vosRecording, vosPreview, statuses }),
    };
  `);
    return factory(deps);
}

function firstDietByte(diet) {
    assert.ok(diet, "dieta powinna istniec");
    const unpacked = unpackOpusDiet(diet);
    assert.ok(unpacked && unpacked.packets.length > 0, "dieta rozpakowuje sie w pakiety");
    return unpacked.packets[0][0];
}

const contact = (over = {}) => ({ encryptOut: true, machine: { peerCaps: 0x21 }, ...over });
const teleContact = () => contact({ bearer: "telepatia" });

test("WebKit (webm=null) — dieta z deterministycznego enkodera, nie z MediaRecorder", async () => {
    const vos = makeEncoderVos(); // stop() -> webm: null (brak MediaRecorder)
    const h = compileMic([contact()], vos);
    await h.startVosRecording();
    await h.finishVosRecording();
    const preview = h.state().vosPreview;
    assert.ok(preview, "podglad powstaje mimo braku MediaRecorder");
    assert.equal(firstDietByte(preview.diet), 0xa5, "dieta pochodzi z enkodera (0xa5), nie z webm (null)");
    const enc = vos.calls.filter((c) => c.encode);
    assert.equal(enc.length, 1, "enkoder wywolany dokladnie raz");
    assert.equal(enc[0].encode.fromRate, 8000, "enkoder dostaje probkowanie nagrania");
});


test("bitrate enkodera = rung best-fit po trimie (solo 5 s -> 12k, solo 9 s -> 8k, duo 4 s -> 12k)", async () => {
    const vosSolo5 = makeEncoderVos({ durationMs: 5000 });
    const hSolo5 = compileMic([contact()], vosSolo5);
    await hSolo5.startVosRecording();
    await hSolo5.finishVosRecording();
    const encSolo5 = vosSolo5.calls.filter((c) => c.encode);
    assert.equal(encSolo5.length, 1, "enkoder wywolany przy mic solo 5 s");
    assert.equal(encSolo5[0].encode.bitrateBps, 12000, "5 s w 13 980 B: rung 12k (8002 B)");

    const vosSolo9 = makeEncoderVos({ durationMs: 9000 });
    const hSolo9 = compileMic([contact()], vosSolo9);
    await hSolo9.startVosRecording();
    await hSolo9.finishVosRecording();
    const encSolo9 = vosSolo9.calls.filter((c) => c.encode);
    assert.equal(encSolo9.length, 1, "enkoder wywolany przy mic solo 9 s");
    assert.equal(encSolo9[0].encode.bitrateBps, 8000, "9 s: 12k = 14 402 B za duzo -> rung 8k");

    const vosDuo4 = makeEncoderVos({ durationMs: 4000 });
    const hDuo4 = compileMic([contact(), contact()], vosDuo4);
    await hDuo4.startVosRecording();
    await hDuo4.finishVosRecording();
    const encDuo4 = vosDuo4.calls.filter((c) => c.encode);
    assert.equal(encDuo4.length, 1, "enkoder wywolany przy mic duo 4 s");
    assert.equal(encDuo4[0].encode.bitrateBps, 12000, "4 s w 6975 B: rung 12k (6402 B)");
});

test("awaria enkodera = diet null, podglad ok, bez bledu niekompletnosci (spadek na Codec2)", async () => {
    const vos = makeEncoderVos({ throwEncode: true });
    const h = compileMic([contact()], vos);
    await h.startVosRecording();
    await h.finishVosRecording();
    const preview = h.state().vosPreview;
    assert.ok(preview, "podglad istnieje mimo awarii enkodera");
    assert.equal(preview.diet, null, "dieta null -> drabinka Codec2");
    const err = h.state().statuses.filter((s) => /niekompletne|za krótkie/.test(s.text));
    assert.equal(err.length, 0, "awaria enkodera nie jest bledem niekompletnosci");
});

test("webm z MediaRecorder (gdyby byl) ignorowany — zrodlem diety wylacznie enkoder", async () => {
    // WebKit-safe nie znaczy "preferuj stary tor": nawet gdy MediaRecorder
    // cos nagra (payload 0x11), dieta ma pochodzic z enkodera (0xa5)
    const vos = makeEncoderVos({ mrByte: 0x11 });
    const h = compileMic([contact()], vos);
    await h.startVosRecording();
    await h.finishVosRecording();
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(firstDietByte(preview.diet), 0xa5, "dieta z enkodera, nie z webm MediaRecorder (0x11)");
});

test("odbiorca bez caps 0x20 — enkoder NIE wywolywany (Opus nie przeszedlby pickera)", async () => {
    const vos = makeEncoderVos();
    const noOpus = contact({ machine: { peerCaps: 0x01 } });
    const h = compileMic([noOpus], vos);
    await h.startVosRecording();
    await h.finishVosRecording();
    const enc = vos.calls.filter((c) => c.encode);
    assert.equal(enc.length, 0, "bez 0x20 brak enkodera");
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(preview.diet, null);
});

test("solo-tele krotka: rung 6k — telepatia DOSTAJE Opus (koniec forced-C2)", async () => {
    const vos = makeEncoderVos({ durationMs: 5000 });
    const h = compileMic([teleContact()], vos);
    await h.startVosRecording();
    await h.finishVosRecording();
    const enc = vos.calls.filter((c) => c.encode);
    assert.equal(enc.length, 1, "5 s w 4640 B ma rung 6k (4252 B)");
    assert.equal(enc[0].encode.bitrateBps, 6000);
    assert.equal(firstDietByte(h.state().vosPreview.diet), 0xa5);
});

test("solo-tele 20 s: za dlugie na kazdy rung — bez enkodera, przyciety do capu 15 460 ms", async () => {
    const vos = makeEncoderVos({ durationMs: 20000 });
    const h = compileMic([teleContact()], vos);
    await h.startVosRecording();
    await h.finishVosRecording();
    const enc = vos.calls.filter((c) => c.encode);
    assert.equal(enc.length, 0, "20 s nie ma rungu w 4640 B");
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(preview.diet, null);
    assert.equal(preview.durationMs, 15460, "cap telepatii 15 460 przecina 20 s");
});

// ---------- straznicy zrodla ----------

test("straznik: finishVosRecording nie czyta res.webm; wynik stop() bez webm", () => {
    assert.ok(!FINISH_SNIPPET.includes("res.webm"), "finishVosRecording nie uzywa res.webm");
    assert.ok(FINISH_SNIPPET.includes("encodeOpusWebm"), "dieta mic z deterministycznego enkodera");
    const typeMatch = source.match(/type VosStopResult = \{[^}]*\}/);
    assert.ok(typeMatch, "znaleziono VosStopResult");
    assert.ok(!typeMatch[0].includes("webm"), "VosStopResult bez webm");
});

test("straznik: stan nagrania trzyma opusRungBps (null przy starcie)", () => {
    const typeMatch = source.match(/let vosRecording: \{[^}]*\} \| null = null;/);
    assert.ok(typeMatch, "znaleziono typ stanu nagrania");
    assert.ok(typeMatch[0].includes("opusRungBps"), "stan nagrania ma pole opusRungBps");
    assert.ok(!typeMatch[0].includes("dietBitrateBps"), "stan nagrania bez dietBitrateBps");
});

test("straznik: adapter arkszept_audio.js wykreslony z MediaRecorder", () => {
    const audioSrc = readFileSync(new URL("../arkszept_audio.js", import.meta.url), "utf8");
    assert.ok(!/new\s+MediaRecorder|webmChunks|\.recorder\b|isTypeSupported/.test(audioSrc), "tor MediaRecorder wykreslony z adaptera");
});
