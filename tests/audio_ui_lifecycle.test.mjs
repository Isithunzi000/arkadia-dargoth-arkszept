import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { VOICE_DIET_BITRATE_BPS, voiceDietCapMs, voiceTierLines } from "../vos.js";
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

function compileUi(vos) {
  const snippet = [
    functionSource("onVoiceBindKeyup", "voiceBindPolicyError"),
    functionSource("onWindowBlur", "imageUrlFor"),
    functionSource("vosDietPlan", "startVosRecording")
      .replace("function vosDietPlan(n: number, budgetBytes: number): { bitrateBps: number; capMs: number } | null", "function vosDietPlan(n, budgetBytes)")
      .replace("function vosDietLines(n: number, targets: Contact[]): number", "function vosDietLines(n, targets)"),
    functionSource("startVosRecording", "finishVosRecording"),
    functionSource("finishVosRecording", "renderVosRecIndicator"),
    functionSource("vosAbort", "normalizeEmojiRecent"),
  ].join("\n")
    .replaceAll("async function startVosRecording(): Promise<void>", "async function startVosRecording()")
    .replaceAll("async function finishVosRecording(): Promise<void>", "async function finishVosRecording()")
    .replace('const mode: "solo" | "multi" =', "const mode =")
    .replace("let res: VosStopResult;", "let res;")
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
    loadVoicePtt: () => true,
    loadVoiceBind: () => ({ code: "KeyV", ctrl: false, alt: false, shift: false }),
    isWindowOpen: () => true,
    trimSilence: (pcm) => ({ pcm, durationMs: 1000 }),
    dietFromWebm: () => null,
    voiceDietCapMs,
    voiceBudgetBytes,
    voiceTierLines,
    VOICE_DIET_BITRATE_BPS,
    bearerOf: (c) => c.bearer || "szept",
    TELEPATHY_MAX_LINES: 2,
  };
  const factory = new Function("deps", `
    const isImeKeyboardEvent = () => false;
    const {
      EMOJI_ALL, vos, statuses, apiRef, ui, activeContact, setStatus, window, mcVoiceTargets,
      VOICE_HARD_STOP_MS, VOICE_HARD_STOP_SOLO_MS, loadVoicePtt,
      loadVoiceBind, isWindowOpen, trimSilence, dietFromWebm,
      voiceDietCapMs, voiceBudgetBytes, voiceTierLines, VOICE_DIET_BITRATE_BPS,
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
      state: () => ({
        vosRecording, vosPreview, vosStartPending, vosStopPending, vosGeneration,
        ttlMenuOpen, settingsOpen, sasViewOpen, helpOpen,
      }),
    };
  `);
  return factory(deps);
}

function voiceResult() {
  return { pcm: new Int16Array([100, 200, 300]), sampleRate: 8000, webm: null };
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
