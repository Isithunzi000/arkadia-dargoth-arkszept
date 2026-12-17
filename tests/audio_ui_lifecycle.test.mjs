import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { VOICE_OPUS_RUNGS, cutVoiceCap, opusDietBytes, voiceCapMs, voiceTierLines } from "../vos.js";
import { voiceBudgetBytes } from "../wire.js";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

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

function compileUi(vos, trim = null) {
  const snippet = [
    functionSource("onVoiceBindKeyup", "voiceBindPolicyError"),
    functionSource("onWindowBlur", "imageUrlFor"),
    functionSource("vosLadderPlan", "startVosRecording")
      .replace('function vosLadderPlan(budgetBytes: number, mode: "solo" | "multi"): { capMs: number }', "function vosLadderPlan(budgetBytes, mode)")
      .replace("function vosBudgetLines(n: number, targets: Contact[]): number", "function vosBudgetLines(n, targets)")
      .replace("function bestOpusRung(budgetBytes: number, durationMs: number): number | null", "function bestOpusRung(budgetBytes, durationMs)")
      .replace("function bestFileOpusRung(budgetBytes: number, durationMs: number): number | null", "function bestFileOpusRung(budgetBytes, durationMs)"),
    functionSource("startVosRecording", "finishVosRecording"),
    functionSource("finishVosRecording", "renderVosRecIndicator"),
    functionSource("vosAbort", "normalizeEmojiRecent"),
  ].join("\n")
    .replaceAll("async function startVosRecording(): Promise<void>", "async function startVosRecording()")
    .replaceAll("async function finishVosRecording(): Promise<void>", "async function finishVosRecording()")
    .replace('const mode: "solo" | "multi" =', "const mode =")
    .replace('const startMode: "solo" | "multi" =', "const startMode =")
    .replace("let res: VosStopResult;", "let res;")
    .replace("let micDiet: Uint8Array | null = null;", "let micDiet = null;")
    .replace("function vosAbort(): void", "function vosAbort()")
    .replace("function onVoiceBindKeyup(ev: KeyboardEvent): void", "function onVoiceBindKeyup(ev)")
    .replace("function onWindowBlur(): void", "function onWindowBlur()");
  const statuses = [];
  const contact = { encryptOut: true };
  const deps = {
    EMOJI_ALL: [],
    vos,
    statuses,
    apiRef: {},
    ui: { root: { querySelector: () => null } },
    activeContact: () => contact,
    setStatus: (text, kind) => statuses.push({ text, kind }),
    window: {
      setInterval: () => 11,
      setTimeout: () => 12,
      clearInterval: () => undefined,
      clearTimeout: () => undefined,
    },
    mcVoiceTargets: () => ({ targets: [contact] }),
    VOICE_HARD_STOP_MS: 10000,
    VOICE_HARD_STOP_SOLO_MS: 30000,
    VOICE_SHORT_OR_INCOMPLETE: "Nagranie jest za krótkie lub niekompletne — spróbuj ponownie",
    loadVoicePtt: () => true,
    loadVoiceBind: () => ({ code: "KeyV", ctrl: false, alt: false, shift: false }),
    isWindowOpen: () => true,
    trimSilence: trim || ((pcm) => ({ pcm, durationMs: 1000 })),
    dietFromWebm: () => null,
    voiceCapMs,
    opusDietBytes,
    VOICE_OPUS_RUNGS,
    cutVoiceCap,
    voiceMinimumSamples: (sampleRate, codecId = 6) => Math.ceil(sampleRate * (codecId === 2 ? 40 : 20) / 1000),
    voiceBudgetBytes,
    voiceTierLines,
    bearerOf: (c) => c.bearer || "szept",
    TELEPATHY_MAX_LINES: 2,
  };
  const factory = new Function("deps", `
    const isImeKeyboardEvent = () => false;
    const {
      EMOJI_ALL, vos, statuses, apiRef, ui, activeContact, setStatus, window, mcVoiceTargets,
      VOICE_HARD_STOP_MS, VOICE_HARD_STOP_SOLO_MS, VOICE_SHORT_OR_INCOMPLETE, loadVoicePtt,
      loadVoiceBind, isWindowOpen, trimSilence, dietFromWebm,
      voiceCapMs, opusDietBytes, VOICE_OPUS_RUNGS, cutVoiceCap, voiceMinimumSamples, voiceBudgetBytes, voiceTierLines,
      bearerOf, TELEPATHY_MAX_LINES,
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
    const renderHistory = () => undefined;
    const renderVosRecIndicator = () => undefined;
    const updateControlsEnabled = () => undefined;
    const renderPicker = () => undefined;
    const iosAbort = () => undefined;
    ${snippet}
    return {
      onVoiceBindKeyup, onWindowBlur, startVosRecording, finishVosRecording, vosAbort, statuses,
      openViews: () => { ttlMenuOpen = true; settingsOpen = true; sasViewOpen = true; helpOpen = true; },
      setRecording: (value) => { vosRecording = value; },
      state: () => ({
        vosRecording, vosPreview, vosStartPending, vosStopPending, vosGeneration,
        ttlMenuOpen, settingsOpen, sasViewOpen, helpOpen,
      }),
    };
  `);
  return factory(deps);
}

function voiceResult() {
  const pcm = new Int16Array(160).fill(100);
  pcm[1] = 200;
  pcm[2] = 300;
  return { pcm, sampleRate: 8000, webm: null };
}

test("UI audio: podwojny start ma jeden gate i jedno wywolanie adaptera", async () => {
  const gate = deferred();
  let starts = 0;
  const h = compileUi({ start: () => { starts += 1; return gate.promise; } });
  const first = h.startVosRecording();
  const second = h.startVosRecording();
  await Promise.resolve();
  const actual = starts;
  gate.resolve();
  await Promise.allSettled([first, second]);
  assert.equal(actual, 1);
});

test("UI audio: abort podczas startu wywoluje adapter abort i odrzuca pozny sukces", async () => {
  const gate = deferred();
  let aborts = 0;
  const h = compileUi({
    start: () => gate.promise,
    abort: async () => { aborts += 1; },
  });
  const starting = h.startVosRecording();
  h.vosAbort();
  gate.resolve();
  await starting;
  assert.equal(aborts, 1);
  assert.equal(h.state().vosRecording, null);
});

test("UI audio: finish podczas oczekujacego startu jest abortem bez stop i bez nagrania", async () => {
  const gate = deferred();
  let aborts = 0;
  let stops = 0;
  const h = compileUi({
    start: () => gate.promise,
    stop: async () => { stops += 1; return voiceResult(); },
    abort: async () => { aborts += 1; },
  });
  const starting = h.startVosRecording();
  await h.finishVosRecording();
  gate.resolve();
  await starting;
  assert.equal(aborts, 1);
  assert.equal(stops, 0);
  assert.equal(h.state().vosRecording, null);
});

test("UI audio: abort aktywnego nagrania uzywa natychmiastowego abort, nie stop", async () => {
  let aborts = 0;
  let stops = 0;
  const h = compileUi({
    start: async () => undefined,
    stop: async () => { stops += 1; return voiceResult(); },
    abort: async () => { aborts += 1; },
  });
  await h.startVosRecording();
  h.vosAbort();
  assert.equal(aborts, 1);
  assert.equal(stops, 0);
  assert.equal(h.state().vosRecording, null);
});

test("UI audio: pozny wynik stop po abort nie tworzy podgladu", async () => {
  const gate = deferred();
  let aborts = 0;
  const h = compileUi({
    start: async () => undefined,
    stop: () => gate.promise,
    abort: async () => { aborts += 1; },
  });
  await h.startVosRecording();
  const finishing = h.finishVosRecording();
  h.vosAbort();
  gate.resolve(voiceResult());
  await finishing;
  assert.equal(aborts, 1);
  assert.equal(h.state().vosPreview, null);
});

test("UI audio: rownolegle finish pozostaje single-flight i tworzy jeden podglad", async () => {
  const gate = deferred();
  let stops = 0;
  const h = compileUi({
    start: async () => undefined,
    stop: () => { stops += 1; return gate.promise; },
    abort: async () => undefined,
  });
  await h.startVosRecording();
  const first = h.finishVosRecording();
  const second = h.finishVosRecording();
  gate.resolve(voiceResult());
  await Promise.all([first, second]);
  assert.equal(stops, 1);
  assert.ok(h.state().vosPreview);
});

test("UI audio: pozny blad startu po abort nie pokazuje falszywego bledu uprawnien", async () => {
  const gate = deferred();
  const h = compileUi({
    start: () => gate.promise,
    abort: async () => undefined,
  });
  const starting = h.startVosRecording();
  h.vosAbort();
  gate.reject(new Error("pozny blad"));
  await starting;
  assert.equal(h.statuses.filter((s) => s.kind === "error").length, 0);
});


test("UI audio PTT: keyup podczas oczekujacego startu przerywa bez stop", async () => {
  const gate = deferred();
  let aborts = 0;
  let stops = 0;
  const h = compileUi({
    start: () => gate.promise,
    stop: async () => { stops += 1; return voiceResult(); },
    abort: async () => { aborts += 1; },
  });
  const starting = h.startVosRecording();
  h.onVoiceBindKeyup({ code: "KeyV" });
  gate.resolve();
  await starting;
  assert.equal(aborts, 1);
  assert.equal(stops, 0);
  assert.equal(h.state().vosRecording, null);
});


test("UI audio: blur podczas oczekujacego startu przerywa bez stop i bez poznego nagrania", async () => {
  const gate = deferred();
  let aborts = 0;
  let stops = 0;
  const h = compileUi({
    start: () => gate.promise,
    stop: async () => { stops += 1; return voiceResult(); },
    abort: async () => { aborts += 1; },
  });
  const starting = h.startVosRecording();
  h.onWindowBlur();
  gate.resolve();
  await starting;
  assert.equal(aborts, 1);
  assert.equal(stops, 0);
  assert.equal(h.state().vosRecording, null);
  assert.equal(h.state().vosPreview, null);
});

test("UI audio: start zamyka TTL, ustawienia, SAS i pomoc", async () => {
  const h = compileUi({ start: async () => undefined });
  h.openViews();
  await h.startVosRecording();
  const state = h.state();
  assert.equal(state.ttlMenuOpen, false);
  assert.equal(state.settingsOpen, false);
  assert.equal(state.sasViewOpen, false);
  assert.equal(state.helpOpen, false);
  h.vosAbort();
});


async function microphoneCapCase(length, sampleRate, capMs) {
  const pcm = new Int16Array(length);
  for (let i = 0; i < length; i += 1) pcm[i] = (i % 2000) - 1000;
  const h = compileUi(
    { stop: async () => ({ pcm, sampleRate, webm: null }) },
    (input, rate) => ({ pcm: input, durationMs: Math.floor(input.length * 1000 / rate) }),
  );
  h.setRecording({ tickTimer: 1, stopTimer: 2, startedAt: 0, mode: "solo", capMs });
  await h.finishVosRecording();
  return h.state().vosPreview;
}

test("UI audio: PCM dokladnie na granicy capu zachowuje wszystkie probki i czas", async () => {
  const preview = await microphoneCapCase(8000, 8000, 1000);
  assert.ok(preview.pcm instanceof Int16Array);
  assert.equal(preview.pcm.length, 8000);
  assert.equal(preview.durationMs, 1000);
});

test("UI audio: jedna probka ponad cap jest rzeczywiscie usuwana z PCM", async () => {
  const preview = await microphoneCapCase(8001, 8000, 1000);
  assert.equal(preview.pcm.length, 8000);
  assert.equal(preview.durationMs, 1000);
});

test("UI audio: dlugi material jest ciety do capu, nie tylko do deklarowanego czasu", async () => {
  const preview = await microphoneCapCase(32000, 8000, 1000);
  assert.equal(preview.pcm.length, 8000);
  assert.equal(preview.durationMs, 1000);
});

test("UI audio: cap przy 16 kHz uzywa liczby probek i wylicza czas po cieciu", async () => {
  const preview = await microphoneCapCase(24001, 16000, 1500);
  assert.equal(preview.pcm.length, 24000);
  assert.equal(preview.durationMs, 1500);
});


test("UI audio: PCM krotszy niz 20 ms nie tworzy pustego podgladu", async () => {
  const pcm = new Int16Array(159).fill(1000);
  const h = compileUi(
    { stop: async () => ({ pcm, sampleRate: 8000, webm: null }) },
    (input, rate) => ({ pcm: input, durationMs: Math.ceil(input.length * 1000 / rate) }),
  );
  h.setRecording({ tickTimer: 1, stopTimer: 2, startedAt: 0, mode: "solo", capMs: 1000 });
  await h.finishVosRecording();
  assert.equal(h.state().vosPreview, null);
  assert.match(h.statuses.at(-1).text, /za krótkie|niekompletne/);
});

test("UI audio: dokladnie 20 ms PCM tworzy poprawny podglad", async () => {
  const preview = await microphoneCapCase(160, 8000, 1000);
  assert.equal(preview.pcm.length, 160);
  assert.equal(preview.durationMs, 20);
});
