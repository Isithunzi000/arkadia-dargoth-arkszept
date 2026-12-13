// FALA 3 (glos, pkt 2): dieta mikrofonu z deterministycznego enkodera.
// Dotychczas: micDiet = dietFromWebm(res.webm) — webm z MediaRecorder,
// nondeterministyczny i niedostepny w WebKit (isTypeSupported opus = false
// -> webm null -> brak diety mimo planu). Po zmianie: micDiet =
// dietFromWebm(await vos.encodeOpusWebm(capped.pcm, res.sampleRate,
// bitrate z planu diety zapisanego przy starcie nagrania). MediaRecorder
// wykreslony z adaptera (www i dg 1:1). Kontrakt:
//   * stop() bez webm w wyniku (WebKit-safe) — dieta NIE zalezy od
//     MediaRecorder
//   * enkoder dostaje bitrate tieru planu (solo 12000 / duo 8000 /
//     trio 6400), nie domyslne 6000
//   * awaria enkodera = diet null i spadek drabinki na Codec2, NIGDY
//     blad "za krotkie lub niekompletne"
//   * webm z MediaRecorder (gdyby byl) jest ignorowany — zrodlem diety
//     jest wylacznie deterministyczny enkoder z capped.pcm
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
    VOICE_DIET_BITRATE_BPS,
    cutVoiceCap,
    trimSilence,
    voiceDietCapMs,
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

const PLAN_SNIPPET = functionSource("vosDietPlan", "startVosRecording")
    .replace("function vosDietPlan(n: number, budgetBytes: number): { bitrateBps: number; capMs: number } | null", "function vosDietPlan(n, budgetBytes)")
    .replace("function vosDietLines(n: number, targets: Contact[]): number", "function vosDietLines(n, targets)");

const START_SNIPPET = functionSource("startVosRecording", "finishVosRecording")
    .replace("async function startVosRecording(): Promise<void>", "async function startVosRecording()")
    .replace('const mode: "solo" | "multi" =', "const mode =");

const FINISH_SNIPPET = functionSource("finishVosRecording", "renderVosRecIndicator")
    .replace("async function finishVosRecording(): Promise<void>", "async function finishVosRecording()")
    .replace("let res: VosStopResult;", "let res;")
    .replace("let micDiet: Uint8Array | null = null;", "let micDiet = null;");

const REAL_PLAN = {
    voiceDietCapMs,
    cutVoiceCap,
    voiceBudgetBytes,
    voiceMinimumSamples,
    voiceTierLines,
    VOICE_DIET_BITRATE_BPS,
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
            for (let i = 0; i < n; i++) pcm[i] = 1000;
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
      voiceDietCapMs, cutVoiceCap, voiceBudgetBytes, voiceMinimumSamples, voiceTierLines,
      VOICE_DIET_BITRATE_BPS, VOICE_SHORT_OR_INCOMPLETE,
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

const contact = () => ({ encryptOut: true });

test("RED fala 3: WebKit (webm=null) — dieta z deterministycznego enkodera, nie z MediaRecorder", async () => {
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

test("RED fala 3: bitrate enkodera = tier planu (solo 12000, duo 8000), nie domyslny 6000", async () => {
    const vosSolo = makeEncoderVos();
    const hSolo = compileMic([contact()], vosSolo);
    await hSolo.startVosRecording();
    await hSolo.finishVosRecording();
    const encSolo = vosSolo.calls.filter((c) => c.encode);
    assert.equal(encSolo.length, 1, "enkoder wywolany przy mic solo");
    assert.equal(encSolo[0].encode.bitrateBps, 12000, "solo: bitrate z planu diety");

    const vosDuo = makeEncoderVos();
    const hDuo = compileMic([contact(), contact()], vosDuo);
    await hDuo.startVosRecording();
    await hDuo.finishVosRecording();
    const encDuo = vosDuo.calls.filter((c) => c.encode);
    assert.equal(encDuo.length, 1, "enkoder wywolany przy mic duo");
    assert.equal(encDuo[0].encode.bitrateBps, 8000, "duo: bitrate z planu diety");
});

test("fala 3: awaria enkodera = diet null, podglad ok, bez bledu niekompletnosci (spadek na Codec2)", async () => {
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

test("RED fala 3: webm z MediaRecorder (gdyby byl) ignorowany — zrodlem diety wylacznie enkoder", async () => {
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

test("fala 3: enkoder NIE wywolywany gdy dieta nie wchodzi w budzet (solo-tele, cap null)", async () => {
    const vos = makeEncoderVos();
    const h = compileMic([{ encryptOut: true, bearer: "telepatia" }], vos);
    await h.startVosRecording();
    await h.finishVosRecording();
    const enc = vos.calls.filter((c) => c.encode);
    assert.equal(enc.length, 0, "brak planu diety = brak enkodera (sam Codec2)");
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(preview.diet, null);
});

// ---------- straznicy zrodla ----------

test("straznik: finishVosRecording nie czyta res.webm; wynik stop() bez webm", () => {
    assert.ok(!FINISH_SNIPPET.includes("res.webm"), "finishVosRecording nie uzywa res.webm");
    assert.ok(FINISH_SNIPPET.includes("encodeOpusWebm"), "dieta mic z deterministycznego enkodera");
    const typeMatch = source.match(/type VosStopResult = \{[^}]*\}/);
    assert.ok(typeMatch, "znaleziono VosStopResult");
    assert.ok(!typeMatch[0].includes("webm"), "VosStopResult bez webm");
});

test("straznik: adapter arkszept_audio.js wykreslony z MediaRecorder", () => {
    const audioSrc = readFileSync(new URL("../arkszept_audio.js", import.meta.url), "utf8");
    assert.ok(!/new\s+MediaRecorder|webmChunks|\.recorder\b|isTypeSupported/.test(audioSrc), "tor MediaRecorder wykreslony z adaptera");
});
