import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { VOICE_OPUS_RUNGS, opusDietBytes, voiceCapMs, voiceTierLines } from "../vos.js";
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

function fakeTimers() {
  let nextId = 100;
  const timeouts = new Map();
  return {
    timeouts,
    setTimeout(callback, ms) {
      const id = ++nextId;
      timeouts.set(id, { callback, ms });
      return id;
    },
    clearTimeout(id) { timeouts.delete(id); },
    fire(id) {
      const timer = timeouts.get(id);
      assert.ok(timer, `brak timera ${id}`);
      timeouts.delete(id);
      timer.callback();
    },
    setInterval: () => ++nextId,
    clearInterval: () => undefined,
  };
}

function compileHarness(vos, timers = null) {
  const dietPlan = functionSource("vosLadderPlan", "startVosRecording")
    .replace('function vosLadderPlan(budgetBytes: number, mode: "solo" | "multi"): { capMs: number }', "function vosLadderPlan(budgetBytes, mode)")
    .replace("function vosBudgetLines(n: number, targets: Contact[]): number", "function vosBudgetLines(n, targets)")
    .replace("function bestOpusRung(budgetBytes: number, durationMs: number): number | null", "function bestOpusRung(budgetBytes, durationMs)")
      .replace("function bestFileOpusRung(budgetBytes: number, durationMs: number): number | null", "function bestFileOpusRung(budgetBytes, durationMs)");
  const start = functionSource("startVosRecording", "finishVosRecording")
    .replace("async function startVosRecording(): Promise<void>", "async function startVosRecording()")
    .replace('const mode: "solo" | "multi" =', "const mode =")
    .replace('const startMode: "solo" | "multi" =', "const startMode =");
  const abort = functionSource("vosAbort", "normalizeEmojiRecent")
    .replace("function vosAbort(): void", "function vosAbort()");
  const destroyAt = source.indexOf("export async function destroy()");
  assert.ok(destroyAt >= 0);
  const destroy = source.slice(destroyAt)
    .replace("export async function destroy(): Promise<void>", "async function destroy()")
    .replace("new Set<string>()", "new Set()");
  const statuses = [];
  const contact = { encryptOut: true, history: [] };
  const deps = {
    EMOJI_ALL: [],
    vos,
    statuses,
    apiRef: { aliases: { remove() {} }, triggers: { removeByTag() {} } },
    ui: { root: { querySelector: () => null } },
    activeContact: () => contact,
    setStatus: (text, kind) => statuses.push({ text, kind }),
    window: {
      setInterval: timers ? timers.setInterval : () => 11,
      setTimeout: timers ? timers.setTimeout : () => 12,
      clearInterval: timers ? timers.clearInterval : () => undefined,
      clearTimeout: timers ? timers.clearTimeout : () => undefined,
      removeEventListener: () => undefined,
    },
    mcVoiceTargets: () => ({ targets: [contact] }),
    VOICE_HARD_STOP_MS: 10000,
    VOICE_HARD_STOP_SOLO_MS: 30000,
    loadVoicePtt: () => false,
    aliasId: null,
    menuHandle: null,
    footerHandle: { removed: 0, remove() { this.removed += 1; } },
    popup: null,
    removeStyle: () => undefined,
    reassembly: { clear() {} },
    pendingSends: new Map(),
    controlEcho: { clear() {} },
    noticedEchoes: { clear() {} },
    sendErrors: { clear() {} },
    sweepTimerId: null,
    contacts: new Map(),
    iosPreviewUrl: null,
    iosOverlayUrl: null,
    activeContactName: "test",
    inlineMode: null,
    inlineDirty: false,
    inlineSubmit: null,
    inlineGuardAction: null,
    lastSentAt: 0,
    lastSentRef: null,
    busy: false,
    entropyPool: null,
    keygenAsync: null,
    spareKeyPair: null,
    mcMode: "current",
    mcPicked: new Set(),
    mcAutoNote: null,
    voiceCapMs,
    opusDietBytes,
    VOICE_OPUS_RUNGS,
    voiceBudgetBytes,
    voiceTierLines,
    bearerOf: (c) => c.bearer || "szept",
    TELEPATHY_MAX_LINES: 2,
    singlePaneView: "conversation",
    helpOpen: false,
    sasViewOpen: false,
    bindCapturing: false,
    rootResizeObserver: null,
    onOutsideClick: () => undefined,
    resetTransientOverlays: () => undefined,
    iosAbort: () => undefined,
    ios: { close: async () => undefined },
    ambiguousPendingSends: { clear() {} },
    TAG: "test",
  };
  const factory = new Function("deps", `
    let {
      EMOJI_ALL, vos, statuses, apiRef, ui, activeContact, setStatus, window, mcVoiceTargets,
      VOICE_HARD_STOP_MS, VOICE_HARD_STOP_SOLO_MS, loadVoicePtt,
      aliasId, menuHandle, footerHandle, popup, removeStyle, reassembly, pendingSends,
      controlEcho, noticedEchoes, sendErrors, sweepTimerId, contacts, iosPreviewUrl,
      iosOverlayUrl, activeContactName, inlineMode, inlineDirty, inlineSubmit,
      inlineGuardAction, lastSentAt, lastSentRef, busy, entropyPool, keygenAsync,
      spareKeyPair, mcMode, mcPicked, mcAutoNote, singlePaneView, helpOpen,
      sasViewOpen, bindCapturing, rootResizeObserver, onOutsideClick,
      resetTransientOverlays, ios, ambiguousPendingSends, TAG,
      voiceCapMs, opusDietBytes, VOICE_OPUS_RUNGS, voiceBudgetBytes, voiceTierLines,
      bearerOf, TELEPATHY_MAX_LINES,
    } = deps;
    let pluginLifecycleGeneration = 1;
    let pluginLifecycleActive = true;
    let pluginDestroyPromise = null;
    // 4.7.0-dev.1: bufor dziennika ramek — destroy zeruje RAM
    const sentLog = { clear() {}, append() {} };
    let sentLogViewOpen = false;
    let vosRecording = null;
    let vosPreview = null;
    let vosStartPending = null;
    let vosStopPending = null;
    let vosGeneration = 0;
    const iosAbortCalls = [];
    const iosAbort = () => {
      iosAbortCalls.push({ recording: vosRecording !== null });
      deps.iosAbort();
    };
    let ttlMenuOpen = false;
    let settingsOpen = false;
    const renderHistory = () => undefined;
    const renderVosRecIndicator = () => undefined;
    const updateControlsEnabled = () => undefined;
    const onRootKeydown = () => undefined;
    const onVoiceBindKeyup = () => undefined;
    const onWindowBlur = () => undefined;
    const onCharacterStorage = () => undefined;
    const onCharacterGmcp = () => undefined;
    const resetCharacterRuntime = () => undefined;
    ${dietPlan}
    ${start}
    ${abort}
    ${destroy}
    return {
      startVosRecording, vosAbort, destroy, statuses, iosAbortCalls,
      state: () => ({ vosRecording, vosPreview, vosStartPending, vosStopPending, vosGeneration }),
    };
  `);
  return factory(deps);
}

test("UI audio destroy: pozny start po destroy nie odtwarza nagrania", async () => {
  const gate = deferred();
  const h = compileHarness({ start: () => gate.promise, close: async () => undefined });
  const starting = h.startVosRecording();
  const generation = h.state().vosGeneration;
  await h.destroy();
  gate.resolve();
  await starting;
  assert.ok(h.state().vosGeneration > generation);
  assert.equal(h.state().vosRecording, null);
  assert.equal(h.state().vosPreview, null);
});

test("UI audio destroy: aktywne nagrywanie przerywa sie bez oczekiwania na stop", async () => {
  const stopGate = deferred();
  let aborts = 0;
  let stops = 0;
  let closes = 0;
  const h = compileHarness({
    start: async () => undefined,
    stop: () => { stops += 1; return stopGate.promise; },
    abort: async () => { aborts += 1; },
    close: async () => { closes += 1; },
  });
  await h.startVosRecording();
  const destroying = h.destroy();
  await Promise.resolve();
  assert.equal(aborts, 1);
  assert.equal(stops, 0);
  assert.equal(closes, 1);
  stopGate.resolve({ pcm: new Int16Array(), sampleRate: 8000, webm: null });
  await destroying;
  assert.equal(h.state().vosRecording, null);
});

test("UI audio start: obraz znika dopiero po skutecznym starcie nagrania", async () => {
  const failing = compileHarness({
    start: async () => { throw new Error("brak mikrofonu"); },
    close: async () => undefined,
  });
  await failing.startVosRecording();
  assert.equal(failing.iosAbortCalls.length, 0, "blad startu musi zachowac ostatni obraz");
  assert.equal(failing.state().vosRecording, null);

  const h = compileHarness({
    start: async () => undefined,
    abort: async () => undefined,
    close: async () => undefined,
  });
  await h.startVosRecording();
  assert.equal(h.iosAbortCalls.length, 1, "skuteczny start musi zastapic stary obraz nagraniem");
  assert.equal(h.iosAbortCalls[0].recording, true, "nagrywanie musi byc aktywne przed usunieciem obrazu");
  h.vosAbort();
});

test("UI audio start: watchdog po 10 s przerywa adapter, raportuje jeden blad i pozwala ponowic", async () => {
  const gate = deferred();
  const timers = fakeTimers();
  let starts = 0;
  let aborts = 0;
  const h = compileHarness({
    start: () => {
      starts += 1;
      return starts === 1 ? gate.promise : Promise.resolve();
    },
    abort: async () => { aborts += 1; },
    close: async () => undefined,
  }, timers);

  const starting = h.startVosRecording();
  const watchdog = [...timers.timeouts.entries()].find(([, timer]) => timer.ms === 10000);
  assert.ok(watchdog, "oczekiwanie na mikrofon musi miec limit 10 s");
  timers.fire(watchdog[0]);
  await starting;

  assert.equal(aborts, 1);
  assert.equal(h.state().vosRecording, null);
  assert.equal(h.state().vosStartPending, null);
  assert.equal(timers.timeouts.size, 0);
  assert.deepEqual(h.statuses, [{
    text: "Brak dostępu do mikrofonu — sprawdź uprawnienia przeglądarki",
    kind: "error",
  }]);

  await h.startVosRecording();
  assert.equal(starts, 2);
  assert.ok(h.state().vosRecording, "swiadoma ponowna proba moze rozpoczac nagranie");
  gate.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(h.state().vosRecording, "pozny sukces pierwszego startu nie moze nadpisac nowego nagrania");
  assert.equal(aborts, 1);
  h.vosAbort();
});

test("UI audio start: pozne odrzucenie po watchdogu jest obsluzone i nie zmienia wyniku", async () => {
  const gate = deferred();
  const timers = fakeTimers();
  let aborts = 0;
  const h = compileHarness({
    start: () => gate.promise,
    abort: async () => { aborts += 1; },
    close: async () => undefined,
  }, timers);

  const starting = h.startVosRecording();
  const watchdog = [...timers.timeouts.entries()].find(([, timer]) => timer.ms === 10000);
  assert.ok(watchdog, "oczekiwanie na mikrofon musi miec limit 10 s");
  timers.fire(watchdog[0]);
  await starting;
  const statuses = [...h.statuses];
  gate.reject(new Error("pozne odrzucenie adaptera"));
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(aborts, 1);
  assert.equal(h.state().vosRecording, null);
  assert.deepEqual(h.statuses, statuses);
});

test("UI audio start: abort i destroy kasuja watchdog oraz blokuja pozny start", async () => {
  for (const mode of ["abort", "destroy"]) {
    const gate = deferred();
    const timers = fakeTimers();
    let aborts = 0;
    const h = compileHarness({
      start: () => gate.promise,
      abort: async () => { aborts += 1; },
      close: async () => undefined,
    }, timers);

    const starting = h.startVosRecording();
    const watchdog = [...timers.timeouts.entries()].find(([, timer]) => timer.ms === 10000);
    assert.ok(watchdog, "oczekiwanie na mikrofon musi miec limit 10 s");
    if (mode === "abort") h.vosAbort();
    else await h.destroy();
    assert.equal(timers.timeouts.has(watchdog[0]), false, `${mode}: watchdog musi zostac skasowany`);
    gate.resolve();
    await starting;
    assert.equal(h.state().vosRecording, null, `${mode}: pozny start nie moze odtworzyc nagrania`);
    assert.equal(aborts, 1);
  }
});
