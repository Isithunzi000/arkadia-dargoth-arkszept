// Drabinka 1.2.0 (jedna drabinka dla wszystkich nosnikow): UI/index.ts
// spin rung VoS. Pinowane kontrakty:
//   * vosLadderPlan(budzet, tryb): cap = min(stop trybu, cap najgorszego
//     rungu budzetu) — solo 13 980 B -> 30 000 ms; multi 6 975 B ->
//     10 000 ms; solo-tele 4 640 B -> 15 460 ms; multi 2 305 B -> 7 680 ms
//   * vosBudgetLines: noga tele solo capowana do TELEPATHY_MAX_LINES,
//     reszta tier z liczby odbiorcow
//   * startVosRecording: stop-timer na capMs z planu, stan trzyma
//     opusRungBps = null (rung dopiero po trimie), status "max X s"
//     liczony z capMs (telepatia: "max 15,5 s")
//   * finishVosRecording: rung best-fit PO trimie (analitycznie), enkoder
//     tylko gdy odbiorca ma caps 0x20 i istnieje rung; awaria rungu Opus
//     = zejscie o schodek w rungach Opus, potem drabinka C2 na wysylce
//   * vosProcessAudioFile: cap = voiceOpusFloorCapMs (ostatni rung Opus
//     6k: solo 16 440 ms, duo 8 200 ms, tele/trio 5 440 ms), plik wylacznie
//     Opus (awaria wszystkich rungow Opus = diet null, terminal C2 3200
//     probuje wysylka lancuchem)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
    VOICE_OPUS_RUNGS,
    cutVoiceCap,
    opusDietBytes,
    rungChain,
    trimSilence,
    voiceCapMs,
    voiceMinimumSamples,
    voiceOpusFloorCapMs,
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

const PLAN_SNIPPET = functionSource("vosLadderPlan", "startVosRecording")
    .replace('function vosLadderPlan(budgetBytes: number, mode: "solo" | "multi"): { capMs: number }', "function vosLadderPlan(budgetBytes, mode)")
    .replace("function vosBudgetLines(n: number, targets: Contact[]): number", "function vosBudgetLines(n, targets)")
    .replace("function bestOpusRung(budgetBytes: number, durationMs: number): number | null", "function bestOpusRung(budgetBytes, durationMs)");

const START_SNIPPET = functionSource("startVosRecording", "finishVosRecording")
    .replace("async function startVosRecording(): Promise<void>", "async function startVosRecording()")
    .replace('const mode: "solo" | "multi" =', "const mode =")
    .replace('const startMode: "solo" | "multi" =', "const startMode =");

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
    voiceCapMs,
    cutVoiceCap,
    opusDietBytes,
    VOICE_OPUS_RUNGS,
    rungChain,
    voiceOpusFloorCapMs,
    voiceBudgetBytes,
    voiceMinimumSamples,
    voiceTierLines,
    VOICE_SHORT_OR_INCOMPLETE: "Nagranie jest za krótkie lub niekompletne — spróbuj ponownie",
};

const DEPS_LIST = `
      voiceCapMs, cutVoiceCap, opusDietBytes, VOICE_OPUS_RUNGS, voiceBudgetBytes,
      voiceMinimumSamples, voiceTierLines, VOICE_SHORT_OR_INCOMPLETE,
      rungChain, voiceOpusFloorCapMs,
      bearerOf, TELEPATHY_MAX_LINES,
      vos, statuses, apiRef, ui, activeContact, setStatus, window, mcVoiceTargets,
      VOICE_HARD_STOP_MS, VOICE_HARD_STOP_SOLO_MS, loadVoicePtt,
      trimSilence, dietFromWebm,
      renderHistory, renderVosRecIndicator, updateControlsEnabled, renderPicker,
      iosAbort, isWindowOpen, scrollHistoryToBottom, renderBackBadge,
      renderNewBelow, renderContactList, applyScrollForActive,
      paintYield, captureCharacterOperation, characterOperationCurrent,
`;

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
    const { ${DEPS_LIST.trim()} } = deps;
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
        // vosProcessAudioFile wywoluje paintYield (oddech UI przy enkodzie)
        paintYield: () => Promise.resolve(),
        captureCharacterOperation: () => ({}),
        characterOperationCurrent: () => true,
    };
    const factory = new Function("deps", `
    const { ${DEPS_LIST.trim()} } = deps;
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


// ---------- vosLadderPlan / vosBudgetLines ----------

test("vosLadderPlan: cap = min(stop trybu, cap najgorszego rungu budzetu)", () => {
    const deps = {
        ...REAL_PLAN,
        bearerOf: (c) => c.bearer || "szept",
        TELEPATHY_MAX_LINES: 2,
    };
    const factory = new Function("deps", `
    const { voiceCapMs, voiceBudgetBytes, voiceTierLines, opusDietBytes, VOICE_OPUS_RUNGS,
            bearerOf, TELEPATHY_MAX_LINES } = deps;
    ${PLAN_SNIPPET}
    return { vosLadderPlan, vosBudgetLines, bestOpusRung };
  `);
    const { vosLadderPlan, vosBudgetLines, bestOpusRung } = factory(deps);
    const tierBudget = (n) => voiceBudgetBytes(voiceTierLines(n));
    // solo szept (6 linii): najgorszy rung 46 600 > stop 30 000
    assert.deepEqual(vosLadderPlan(tierBudget(1), "solo"), { capMs: 30000 });
    // multicast: stop 10 000 wiaze dla 2 i 3 odbiorcow; N>=4 capuje 7 680
    assert.deepEqual(vosLadderPlan(tierBudget(2), "multi"), { capMs: 10000 });
    assert.deepEqual(vosLadderPlan(tierBudget(3), "multi"), { capMs: 10000 });
    assert.deepEqual(vosLadderPlan(tierBudget(6), "multi"), { capMs: 7680 });
    // telepatia solo (2 linie = 4640 B): najgorszy rung 15 460 < 30 000
    assert.deepEqual(vosLadderPlan(tierBudget(3), "solo"), { capMs: 15460 });
    // budzet linii: noga tele solo capowana do 2 linii
    assert.equal(vosBudgetLines(1, [{ bearer: "telepatia" }]), 2);
    assert.equal(vosBudgetLines(1, [{ bearer: "szept" }]), 6);
    assert.equal(vosBudgetLines(2, [{}, {}]), 3);
    assert.equal(vosBudgetLines(4, [{}, {}, {}, {}]), 1);
    // bestOpusRung: najwyzszy rung mieszczacy nagranie (13 980 B)
    assert.equal(bestOpusRung(13980, 5000), 12000);
    assert.equal(bestOpusRung(13980, 9000), 8000); // 12k: 14 402 B za duzo
    assert.equal(bestOpusRung(13980, 16000), 6000);
    assert.equal(bestOpusRung(13980, 16440), 6000);
    assert.equal(bestOpusRung(13980, 16441), null); // spadek na Codec2
    // 4640 B (telepatia): rungi do 5440 ms
    assert.equal(bestOpusRung(4640, 5440), 6000);
    assert.equal(bestOpusRung(4640, 5441), null);
});

// ---------- startVosRecording ----------

const contact = (over = {}) => ({ encryptOut: true, machine: { peerCaps: 0x21 }, ...over });
const teleContact = () => contact({ bearer: "telepatia" });

test("start solo: opusRungBps null w stanie, cap 30 000, status 'max 30 s'", async () => {
    const h = compileStart([contact()], { start: async () => undefined });
    await h.startVosRecording();
    assert.equal(h.state().vosRecording.opusRungBps, null, "rung dopiero po trimie");
    assert.equal(h.state().vosRecording.capMs, 30000);
    assert.ok(h.state().statuses.some((s) => s.text.includes("max 30 s")), JSON.stringify(h.state().statuses));
});

test("start duo: cap 10 000 (stop multi), status 'max 10 s — wielu odbiorców'", async () => {
    const h = compileStart([contact(), contact()], { start: async () => undefined });
    await h.startVosRecording();
    assert.equal(h.state().vosRecording.capMs, 10000);
    assert.ok(h.state().statuses.some((s) => s.text.includes("max 10 s — wielu odbiorców")));
});

test("start solo-tele: cap 15 460 z planu, status 'max 15,5 s'", async () => {
    const h = compileStart([teleContact()], { start: async () => undefined });
    await h.startVosRecording();
    assert.equal(h.state().vosRecording.capMs, 15460);
    assert.ok(h.state().statuses.some((s) => s.text.includes("max 15,5 s")), JSON.stringify(h.state().statuses));
});

test("start N=4: cap 7 680 (worst rung 2305 B), status z suffixem wielu odbiorcow", async () => {
    const h = compileStart([contact(), contact(), contact(), contact()], { start: async () => undefined });
    await h.startVosRecording();
    assert.equal(h.state().vosRecording.capMs, 7680);
    assert.ok(h.state().statuses.some((s) => s.text.includes("max 7,7 s — wielu odbiorców")));
});

// ---------- finishVosRecording ----------

function encoderVos(calls, over = {}) {
    return {
        start: async () => undefined,
        stop: async () => ({ pcm: new Int16Array(8000 * (over.seconds ?? 9)).fill(1000), sampleRate: 8000, webm: null }),
        encodeOpusWebm: async (pcm, fromRate, bitrateBps) => {
            if (over.throwEncode) throw new Error("awaria enkodera");
            calls.push({ bitrateBps, fromRate, len: pcm.length });
            return new Uint8Array([5, 5]);
        },
    };
}

test("finish solo 9 s: brak ciecia (cap 30 000), rung 8k best-fit po trimie", async () => {
    const calls = [];
    const h = compileStart([contact()], encoderVos(calls, { seconds: 9 }));
    await h.startVosRecording();
    await h.finishVosRecording();
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(preview.durationMs, 9000);
    assert.equal(calls.length, 1, "enkoder wywolany dokladnie raz");
    // 9 s @13 980 B: 12k = 14 402 B za duzo, 8k = 9902 B miesci
    assert.equal(calls[0].bitrateBps, 8000, "best-fit: najwyzszy rung mieszczacy nagranie");
    assert.deepEqual(Array.from(preview.diet), [7, 7, 7]);
});

test("finish solo 5 s: rung 12k (najlepszy jakosciowo)", async () => {
    const calls = [];
    const h = compileStart([contact()], encoderVos(calls, { seconds: 5 }));
    await h.startVosRecording();
    await h.finishVosRecording();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].bitrateBps, 12000);
});

test("finish solo 20 s: za dlugie na kazdy rung — bez enkodera, diet null (Codec2)", async () => {
    const calls = [];
    const h = compileStart([contact()], encoderVos(calls, { seconds: 20 }));
    await h.startVosRecording();
    await h.finishVosRecording();
    assert.equal(calls.length, 0, "brak rungu = brak enkodera");
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(preview.durationMs, 20000);
    assert.equal(preview.diet, null);
});

test("finish solo-tele 10 s: za dlugie na kazdy rung 4640 B — diet null (Codec2)", async () => {
    const calls = [];
    const h = compileStart([teleContact()], encoderVos(calls, { seconds: 10 }));
    await h.startVosRecording();
    await h.finishVosRecording();
    assert.equal(calls.length, 0, "10 s nie ma rungu Opus w budzecie 4640 B");
    assert.equal(h.state().vosPreview.diet, null);
});

test("finish solo-tele 5 s: rung 6k — telepatia DOSTAJE Opus (nie forced-C2)", async () => {
    const calls = [];
    const h = compileStart([teleContact()], encoderVos(calls, { seconds: 5 }));
    await h.startVosRecording();
    await h.finishVosRecording();
    assert.equal(calls.length, 1);
    // 5 s @4640 B: 12k = 8002 B za duzo, 8k = 5502 B za duzo, 6k = 4252 B OK
    assert.equal(calls[0].bitrateBps, 6000);
    assert.deepEqual(Array.from(h.state().vosPreview.diet), [7, 7, 7]);
});

test("finish duo 6 s: budzet 6975 B, rung 8k", async () => {
    const calls = [];
    const h = compileStart([contact(), contact()], encoderVos(calls, { seconds: 6 }));
    await h.startVosRecording();
    await h.finishVosRecording();
    assert.equal(calls.length, 1);
    // 6 s @6975 B: 12k = 9602 B za duzo, 8k = 6602 B OK
    assert.equal(calls[0].bitrateBps, 8000);
});

test("finish: odbiorca bez caps 0x20 — enkoder NIE wywolywany nawet gdy rung istnieje", async () => {
    const calls = [];
    const noOpus = contact({ machine: { peerCaps: 0x01 } });
    const h = compileStart([noOpus], encoderVos(calls, { seconds: 2 }));
    await h.startVosRecording();
    await h.finishVosRecording();
    assert.equal(calls.length, 0);
    assert.equal(h.state().vosPreview.diet, null);
});

test("finish: awaria enkodera = diet null, podglad ok, bez bledu niekompletnosci", async () => {
    const h = compileStart([contact()], encoderVos([], { seconds: 5, throwEncode: true }));
    await h.startVosRecording();
    await h.finishVosRecording();
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(preview.diet, null);
    const err = h.state().statuses.filter((s) => /niekompletne|za krótkie/.test(s.text));
    assert.equal(err.length, 0);
});

test("finish: awaria rungu 8k schodzi na 6k (lancuch bezpieczenstwa 1.2.0)", async () => {
    const calls = [];
    const vos = {
        start: async () => undefined,
        stop: async () => ({ pcm: new Int16Array(8000 * 9).fill(1000), sampleRate: 8000, webm: null }),
        encodeOpusWebm: async (pcm, fromRate, bitrateBps) => {
            calls.push(bitrateBps);
            if (bitrateBps === 8000) throw new Error("awaria rungu 8k");
            return new Uint8Array([5, 5]);
        },
    };
    const h = compileStart([contact()], vos);
    await h.startVosRecording();
    await h.finishVosRecording();
    // 9 s @13 980 B: best-fit 8k pada -> zejscie na 6k, diet z 6k
    assert.deepEqual(calls, [8000, 6000]);
    assert.deepEqual(Array.from(h.state().vosPreview.diet), [7, 7, 7]);
});


// ---------- vosProcessAudioFile ----------

function fileHarness(targets, state) {
    return compileFile(targets, {
        decodeAudioFile: async () => state.decoded,
        encodeOpusWebm: state.encodeOpusWebm || (async (pcm, fromRate, bitrateBps) => {
            state.encCalls.push({ len: pcm.length, fromRate, bitrateBps });
            return new Uint8Array([5, 5]);
        }),
    });
}

test("plik solo 9 s @44.1k: cap 30 000 (bez ciecia), rung 8k, pełne pasmo", async () => {
    const rate = 44100;
    const seconds = 9;
    const vos = { encCalls: [], decoded: { pcm: new Int16Array(rate * seconds).fill(2000), sampleRate: rate } };
    const h = fileHarness([contact()], vos);
    await h.vosProcessAudioFile(new Uint8Array([0]), "probka.mp3");
    assert.equal(vos.encCalls.length, 1, "enkoder wywolany (rung istnieje)");
    assert.equal(vos.encCalls[0].bitrateBps, 8000);
    assert.equal(vos.encCalls[0].fromRate, rate);
    assert.equal(vos.encCalls[0].len, Math.floor((9000 * rate) / 1000));
    const preview = h.state().vosPreview;
    assert.ok(preview);
    assert.equal(preview.durationMs, 9000);
    assert.equal(preview.cut, false);
    assert.deepEqual(Array.from(preview.diet), [7, 7, 7]);
});

test("plik solo 35 s @44.1k: cap pliku 16 440 (rung 6k) — przyciety, Opus 6k", async () => {
    const rate = 44100;
    const vos = { encCalls: [], decoded: { pcm: new Int16Array(rate * 35).fill(2000), sampleRate: rate } };
    const h = fileHarness([contact()], vos);
    await h.vosProcessAudioFile(new Uint8Array([0]), "dlugi.mp3");
    // 16 440 ms = dokladnie cap rungu 6k: 410 x 17 + 2 = 6972 B <= 13 980
    assert.equal(vos.encCalls.length, 1, "16,44 s ma rung 6k w 13 980 B");
    assert.equal(vos.encCalls[0].bitrateBps, 6000);
    const preview = h.state().vosPreview;
    assert.equal(preview.durationMs, 16440);
    assert.equal(preview.cut, true);
    assert.equal(preview.cutToMs, 16440);
    assert.deepEqual(Array.from(preview.diet), [7, 7, 7]);
});

test("plik solo-tele 30 s: cap pliku 5 440 — przyciety, Opus 6k (5440 = cap 6k)", async () => {
    const rate = 44100;
    const vos = { encCalls: [], decoded: { pcm: new Int16Array(rate * 30).fill(2000), sampleRate: rate } };
    const h = fileHarness([teleContact()], vos);
    await h.vosProcessAudioFile(new Uint8Array([0]), "tele.mp3");
    // 5 440 ms @ 4640 B: 6k = 272 x 17 + 2 = 4626 B <= 4640 — rung na styk
    assert.equal(vos.encCalls.length, 1);
    assert.equal(vos.encCalls[0].bitrateBps, 6000);
    const preview = h.state().vosPreview;
    assert.equal(preview.durationMs, 5440);
    assert.equal(preview.cut, true);
    assert.equal(preview.cutToMs, 5440);
});

test("plik N=4 2 s: krotka wiadomosc DOSTAJE Opus 8k (dawniej nigdy)", async () => {
    const rate = 44100;
    const vos = { encCalls: [], decoded: { pcm: new Int16Array(rate * 2).fill(2000), sampleRate: rate } };
    const h = fileHarness([contact(), contact(), contact(), contact()], vos);
    await h.vosProcessAudioFile(new Uint8Array([0]), "krotka.mp3");
    assert.equal(vos.encCalls.length, 1, "2 s ma rung w budzecie 2305 B (8k = 2202 B)");
    assert.equal(vos.encCalls[0].bitrateBps, 8000);
    const preview = h.state().vosPreview;
    assert.equal(preview.durationMs, 2000);
    assert.equal(preview.cut, false);
    assert.deepEqual(Array.from(preview.diet), [7, 7, 7]);
});

test("plik N=4 12 s: cap pliku 2 700 (rung 6k @ 2305 B) — przyciety, Opus 6k", async () => {
    const rate = 44100;
    const vos = { encCalls: [], decoded: { pcm: new Int16Array(rate * 12).fill(2000), sampleRate: rate } };
    const h = fileHarness([contact(), contact(), contact(), contact()], vos);
    await h.vosProcessAudioFile(new Uint8Array([0]), "grupa.mp3");
    // 2 700 ms @ 2305 B: 6k = 135 x 17 + 2 = 2297 B <= 2305 — na styk
    assert.equal(vos.encCalls.length, 1);
    assert.equal(vos.encCalls[0].bitrateBps, 6000);
    const preview = h.state().vosPreview;
    assert.equal(preview.durationMs, 2700);
    assert.equal(preview.cut, true);
    assert.equal(preview.cutToMs, 2700);
});

test("plik duo 12 s: cap pliku 8 200 (rung 6k @ 6975 B) — przyciety, Opus 6k", async () => {
    const rate = 44100;
    const vos = { encCalls: [], decoded: { pcm: new Int16Array(rate * 12).fill(2000), sampleRate: rate } };
    const h = fileHarness([contact(), contact()], vos);
    await h.vosProcessAudioFile(new Uint8Array([0]), "duo.mp3");
    // 8 200 ms @ 6975 B: 6k = 410 x 17 + 2 = 6972 B <= 6975 — na styk
    assert.equal(vos.encCalls.length, 1);
    assert.equal(vos.encCalls[0].bitrateBps, 6000);
    const preview = h.state().vosPreview;
    assert.equal(preview.durationMs, 8200);
    assert.equal(preview.cut, true);
    assert.equal(preview.cutToMs, 8200);
});

test("plik: awaria wszystkich rungow Opus = diet null, podglad zyje (terminal C2 na wysylce)", async () => {
    const rate = 44100;
    const vos = {
        encCalls: [], decoded: { pcm: new Int16Array(rate * 5).fill(2000), sampleRate: rate },
        encodeOpusWebm: async () => { throw new Error("awaria enkodera"); },
    };
    const h = fileHarness([contact()], vos);
    await h.vosProcessAudioFile(new Uint8Array([0]), "awaria.mp3");
    const preview = h.state().vosPreview;
    assert.ok(preview, "podglad istnieje mimo awarii Opusa");
    assert.equal(preview.diet, null, "terminal C2 3200 probuje wysylka");
});

test("plik odbiorca bez 0x20: enkoder nie wywolywany mimo dostepnego rungu", async () => {
    const rate = 44100;
    const vos = { encCalls: [], decoded: { pcm: new Int16Array(rate * 2).fill(2000), sampleRate: rate } };
    const noOpus = contact({ machine: { peerCaps: 0x01 } });
    const h = fileHarness([noOpus], vos);
    await h.vosProcessAudioFile(new Uint8Array([0]), "c2only.mp3");
    assert.equal(vos.encCalls.length, 0);
    assert.equal(h.state().vosPreview.diet, null);
});
