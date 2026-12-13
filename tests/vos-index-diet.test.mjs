// FAZA 5 (fala 4.0.19 "jakosc z budzetu"): UI/index.ts spin drabinki
// diety VoS. Pinowane kontrakty:
//   * vosDietPlan(n): solo 12k/8720 ms, duo 8k/6320 ms, trio 6.4k/5140 ms,
//     N >= 4 -> null (brak diety, sam Codec2 + cap multi 10 s)
//   * startVosRecording: vos.start({bitrateBps}) z tieru, stop-timer na
//     capMs tieru, status "max X s" liczony z capMs (nie sztywne 30/10)
//   * finishVosRecording: podglad mic capowany do capMs z nagrania
//     (zapisany w stanie vosRecording), nie do VOICE_HARD_STOP_SOLO_MS
//   * vosProcessAudioFile: PCM w oryginalnej probkowaniu, cap solo =
//     8720 ms (nie 30 s), encodeOpusWebm ZAWSZE gdy jest plan diety
//     (przed zmiana: tylko <= 2600 ms — to byl glowny zrodlo niskiej
//     jakosci), bitrate z tieru, dla N >= 4 brak enkodowania Opus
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

const FILE_SNIPPET = functionSource("vosProcessAudioFile", "renderVosPreview")
    .replace("async function vosProcessAudioFile(bytes: Uint8Array, name: string, fileGeneration: number | null = null): Promise<void>", "async function vosProcessAudioFile(bytes, name, fileGeneration = null)")
    .replace("let decoded: { pcm: Int16Array; sampleRate: number };", "let decoded;")
    .replace("let webm: Uint8Array | null = null;", "let webm = null;")
    .replace("let encodedDiet: Uint8Array | null = null;", "let encodedDiet = null;");

const REAL_PLAN = {
    voiceDietCapMs,
    cutVoiceCap,
    voiceBudgetBytes,
    voiceMinimumSamples,
    voiceTierLines,
    VOICE_DIET_BITRATE_BPS,
    VOICE_SHORT_OR_INCOMPLETE: "Nagranie jest za krótkie lub niekompletne — spróbuj ponownie",
};

function compileStart(targets, vos) {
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
        dietFromWebm: (webm) => (webm ? new Uint8Array([7, 7, 7]) : null),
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

function compileFile(targets, vos) {
    const statuses = [];
    const deps = {
        ...REAL_PLAN,
        vos,
        statuses,
        apiRef: {},
        ui: { root: { querySelector: () => null } },
        activeContact: () => ({ encryptOut: true }),
        setStatus: (text, kind) => statuses.push({ text, kind }),
        mcVoiceTargets: () => ({ targets }),
        VOICE_HARD_STOP_MS: 10000,
        VOICE_HARD_STOP_SOLO_MS: 30000,
        trimSilence,
        cutVoiceCap,
        dietFromWebm: (webm) => (webm ? new Uint8Array([7, 7, 7]) : null),
        bearerOf: (c) => c.bearer || "szept",
        TELEPATHY_MAX_LINES: 2,
        renderPicker: () => undefined,
        renderHistory: () => undefined,
        iosAbort: () => undefined,
        // fala 4.0.21: vosProcessAudioFile wywoluje paintYield (oddech UI
        // przy enkodzie) — w izolowanym slicu dajemy no-op
        paintYield: () => Promise.resolve(),
        captureCharacterOperation: () => ({}),
        characterOperationCurrent: () => true,
    };
    const factory = new Function("deps", `
    const {
      voiceDietCapMs, cutVoiceCap, voiceBudgetBytes, voiceMinimumSamples, voiceTierLines,
      VOICE_DIET_BITRATE_BPS, VOICE_SHORT_OR_INCOMPLETE,
      bearerOf, TELEPATHY_MAX_LINES,
      vos, statuses, apiRef, ui, activeContact, setStatus, mcVoiceTargets,
      VOICE_HARD_STOP_MS, VOICE_HARD_STOP_SOLO_MS,
      trimSilence, dietFromWebm,
      renderPicker, renderHistory, iosAbort, paintYield,
      captureCharacterOperation, characterOperationCurrent,
    } = deps;
    let vosPreview = null;
    let vosRecording = null;
    let vosGeneration = 0;
    let vosProcessingFile = false;
    let settingsOpen = false;
    let helpOpen = false;
    let ttlMenuOpen = false;
    let sasViewOpen = false;
    let pickerOpen = false;
    ${PLAN_SNIPPET}
    ${FILE_SNIPPET}
    return { vosProcessAudioFile, state: () => ({ vosPreview, statuses }) };
  `);
    return factory(deps);
}

// ---------- vosDietPlan ----------

test("vosDietPlan: solo 12k/8720, duo 8k/6320, trio 6.4k/5140, N>=4 null", () => {
    const deps = {
        ...REAL_PLAN,
        bearerOf: (c) => c.bearer || "szept",
        TELEPATHY_MAX_LINES: 2,
    };
    const factory = new Function("deps", `
    const { voiceDietCapMs, voiceBudgetBytes, voiceTierLines, VOICE_DIET_BITRATE_BPS,
            bearerOf, TELEPATHY_MAX_LINES } = deps;
    ${PLAN_SNIPPET}
    return { vosDietPlan };
  `);
    const { vosDietPlan } = factory(deps);
    const tierBudget = (n) => voiceBudgetBytes(voiceTierLines(n));
    assert.deepEqual(vosDietPlan(1, tierBudget(1)), { bitrateBps: 12000, capMs: 8720 });
    assert.deepEqual(vosDietPlan(2, tierBudget(2)), { bitrateBps: 8000, capMs: 6320 });
    assert.deepEqual(vosDietPlan(3, tierBudget(3)), { bitrateBps: 6400, capMs: 5140 });
    assert.equal(vosDietPlan(4, tierBudget(4)), null);
    assert.equal(vosDietPlan(6, tierBudget(6)), null);
});

test("vosDietPlan: solo-tele (budzet 2 linie) — dieta fizycznie nie wchodzi, null", () => {
    const deps = { ...REAL_PLAN, bearerOf: (c) => c.bearer || "szept", TELEPATHY_MAX_LINES: 2 };
    const factory = new Function("deps", `
    const { voiceDietCapMs, voiceBudgetBytes, voiceTierLines, VOICE_DIET_BITRATE_BPS,
            bearerOf, TELEPATHY_MAX_LINES } = deps;
    ${PLAN_SNIPPET}
    return { vosDietPlan, vosDietLines };
  `);
    const { vosDietPlan, vosDietLines } = factory(deps);
    const teleTarget = { bearer: "telepatia" };
    const lines = vosDietLines(1, [teleTarget]);
    assert.equal(lines, 2);
    assert.equal(vosDietPlan(1, voiceBudgetBytes(lines)), null);
});

// ---------- startVosRecording ----------

test("start solo: vos.start() bez opcji, dietBitrateBps 12000 w stanie, cap 8720, status 'max 8,7 s'", async () => {
    const calls = [];
    const contact = { encryptOut: true };
    const h = compileStart([contact], {
        // fala 3: start() bez opcji (MediaRecorder wykreslony); bitrate
        // trafia do enkodera przy finishVosRecording przez stan nagrania
        start: async (...args) => { calls.push(args); },
        stop: async () => ({ pcm: new Int16Array(800), sampleRate: 8000, webm: null }),
    });
    await h.startVosRecording();
    assert.deepEqual(calls, [[]], "start() bez opcji");
    assert.equal(h.state().vosRecording.dietBitrateBps, 12000);
    assert.equal(h.state().vosRecording.capMs, 8720);
    assert.ok(h.state().statuses.some((s) => s.text.includes("max 8,7 s")), JSON.stringify(h.state().statuses));
});

test("start duo: dietBitrateBps 8000, cap 6320, status 'max 6,3 s'", async () => {
    const a = { encryptOut: true };
    const b = { encryptOut: true };
    const h = compileStart([a, b], { start: async () => undefined });
    await h.startVosRecording();
    assert.equal(h.state().vosRecording.dietBitrateBps, 8000);
    assert.equal(h.state().vosRecording.capMs, 6320);
    assert.ok(h.state().statuses.some((s) => s.text.includes("max 6,3 s")));
});

test("start solo-tele: dieta nie wchodzi w 2 linie — dietBitrateBps null, cap v1.8 30 s", async () => {
    const contact = { encryptOut: true, bearer: "telepatia" };
    const h = compileStart([contact], { start: async () => undefined });
    await h.startVosRecording();
    assert.equal(h.state().vosRecording.dietBitrateBps, null);
    assert.equal(h.state().vosRecording.capMs, 30000);
    assert.ok(h.state().statuses.some((s) => s.text.includes("max 30 s")));
});

test("start N=4: brak diety — dietBitrateBps null, cap 10 s", async () => {
    const targets = [{ encryptOut: true }, { encryptOut: true }, { encryptOut: true }, { encryptOut: true }];
    const h = compileStart(targets, { start: async () => undefined });
    await h.startVosRecording();
    assert.equal(h.state().vosRecording.dietBitrateBps, null);
    assert.equal(h.state().vosRecording.capMs, 10000);
    assert.ok(h.state().statuses.some((s) => s.text.includes("max 10 s")));
});

// ---------- finishVosRecording ----------

test("finish solo: podglad capowany do 8720 ms mimo nagrania 9 s", async () => {
    const contact = { encryptOut: true };
    const h = compileStart([contact], {
        start: async () => undefined,
        stop: async () => ({
            pcm: new Int16Array(8000 * 9).fill(1000),
            sampleRate: 8000,
            webm: null,
        }),
        // fala 3: dieta mic z enkodera — tu brak Opusa, drabinka Codec2
        encodeOpusWebm: async () => { throw new Error("brak Opus w tym tescie"); },
    });
    await h.startVosRecording();
    await h.finishVosRecording();
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(preview.durationMs, 8720);
    assert.equal(preview.sampleRate, 8000);
    assert.equal(preview.diet, null, "awaria enkodera = diet null (Codec2)");
});

// ---------- vosProcessAudioFile ----------

test("plik solo 9 s @44.1k: cap 8720, Opus ZAWSZE (brak progu 2600), bitrate 12000", async () => {
    const encCalls = [];
    const seconds = 9;
    const rate = 44100;
    const pcm = new Int16Array(rate * seconds).fill(2000);
    const contact = { encryptOut: true };
    const h = compileFile([contact], {
        decodeAudioFile: async () => ({ pcm, sampleRate: rate }),
        encodeOpusWebm: async (p, fromRate, bitrateBps) => {
            encCalls.push({ len: p.length, fromRate, bitrateBps });
            return new Uint8Array([5, 5]);
        },
    });
    await h.vosProcessAudioFile(new Uint8Array([0]), "probka.mp3");
    assert.equal(encCalls.length, 1, "encodeOpusWebm nie wywolany (próg 2600?)");
    assert.equal(encCalls[0].bitrateBps, 12000);
    assert.equal(encCalls[0].fromRate, rate);
    assert.equal(encCalls[0].len, Math.floor((8720 * rate) / 1000));
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(preview.durationMs, 8720);
    assert.equal(preview.cut, true);
    assert.equal(preview.cutToMs, 8720);
    assert.equal(preview.sampleRate, rate);
    assert.deepEqual(Array.from(preview.diet), [7, 7, 7]);
});

test("plik duo: cap 6320, bitrate 8000", async () => {
    const encCalls = [];
    const rate = 44100;
    const pcm = new Int16Array(rate * 9).fill(2000);
    const a = { encryptOut: true };
    const b = { encryptOut: true };
    const h = compileFile([a, b], {
        decodeAudioFile: async () => ({ pcm, sampleRate: rate }),
        encodeOpusWebm: async (p, fromRate, bitrateBps) => {
            encCalls.push({ bitrateBps });
            return new Uint8Array([5, 5]);
        },
    });
    await h.vosProcessAudioFile(new Uint8Array([0]), "x.mp3");
    assert.equal(encCalls.length, 1);
    assert.equal(encCalls[0].bitrateBps, 8000);
    assert.equal(h.state().vosPreview.durationMs, 6320);
    assert.equal(h.state().vosPreview.cutToMs, 6320);
});

test("plik N=4: brak diety — bez encodeOpusWebm, cap 10 s, 9 s plik bez ciecia", async () => {
    const encCalls = [];
    const rate = 44100;
    const pcm = new Int16Array(rate * 9).fill(2000);
    const targets = [{ encryptOut: true }, { encryptOut: true }, { encryptOut: true }, { encryptOut: true }];
    const h = compileFile(targets, {
        decodeAudioFile: async () => ({ pcm, sampleRate: rate }),
        encodeOpusWebm: async () => {
            encCalls.push(1);
            return new Uint8Array([5]);
        },
    });
    await h.vosProcessAudioFile(new Uint8Array([0]), "x.mp3");
    assert.equal(encCalls.length, 0, "dla N>=4 Opus niepotrzebny");
    const preview = h.state().vosPreview;
    assert.equal(preview.durationMs, 9000);
    assert.equal(preview.cut, false);
    assert.equal(preview.diet, null);
    assert.equal(preview.cutToMs, 10000);
});
