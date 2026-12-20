import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_TEST_INDEX || new URL("../index.ts", import.meta.url), "utf8");
const start = source.indexOf("function onRootKeydown(");
const end = source.indexOf("\n}\n", start);
assert.ok(start >= 0 && end > start);
const onRoot = source.slice(start, end + 3)
  .replace("function onRootKeydown(ev: KeyboardEvent): void", "function onRootKeydown(ev)")
  .replace('const overlay = ui.root.querySelector(".arkszept-img-overlay") as HTMLElement | null;', 'const overlay = ui.root.querySelector(".arkszept-img-overlay");');

function compile({ processing = null, guard = false, ime = false, pendingStart = false, sending = false } = {}) {
  const calls = { iosAbort: 0, vosAbort: 0, finish: 0, guardClose: 0, history: 0, voice: 0, statuses: [] };
  const draft = { text: "nieusuwany szkic", version: 7 };
  const factory = new Function("deps", `
    const { calls, processing, guard, ime, pendingStart, sending, draft } = deps;
    let ui = { root: { querySelector: () => null } };
    let bindCapturing = false;
    let pickerOpen = false;
    let iosPreview = null;
    let vosPreview = null;
    let sasViewOpen = false;
    let ttlMenuOpen = false;
    let settingsOpen = false;
    let helpOpen = false;
    let inlineMode = null;
    let inlineDirty = false;
    let inlineGuardAction = guard ? (() => undefined) : null;
    let emojiOpen = false;
    let bearerMenuOpen = false;
    let menuOpen = false;
    let pendingConfirm = null;
    let reactPickerFor = null;
    let delConfirmEntry = null;
    let iosOverlayUrl = null;
    // 4.7.0-dev.1: dziennik ramek — modalna warstwa nad zoomem (z-62)
    let sentLogViewOpen = false;
    const closeSentLogView = () => { sentLogViewOpen = false; };
    let iosEncoding = processing === "ios";
    let vosProcessingFile = processing === "vos";
    let vosRecording = null;
    let vosStartPending = pendingStart ? {} : null;
    let vosStopPending = null;
    const pendingSends = new Map(sending ? [["kontakt:abc", {}]] : []);
    const isWindowOpen = () => true;
    const isImeKeyboardEvent = () => ime;
    const handleVoiceBindKeydown = () => false;
    const loadVoiceBind = () => null;
    const loadVoicePtt = () => false;
    const voiceBindStart = () => { calls.voice += 1; };
    const voiceBindToggle = () => { calls.voice += 1; };
    const renderHistory = () => { calls.history += 1; };
    const renderPicker = () => undefined;
    const renderMenu = () => undefined;
    const applyScrollForActive = () => undefined;
    const iosAbort = () => { calls.iosAbort += 1; iosEncoding = false; iosPreview = null; };
    const vosAbort = () => { calls.vosAbort += 1; vosProcessingFile = false; vosPreview = null; };
    const iosCloseOverlay = () => undefined;
    const removeInlineGuard = () => { calls.guardClose += 1; inlineGuardAction = null; };
    const cancelInline = () => undefined;
    const closeMenu = () => undefined;
    const finishVosRecording = () => { calls.finish += 1; vosStartPending = null; };
    const startVosRecording = () => undefined;
    const setStatus = (text, kind) => { calls.statuses.push({ text, kind }); };
    ${onRoot}
    return {
      calls, draft, onRootKeydown,
      state: () => ({ iosEncoding, vosProcessingFile, iosPreview, vosPreview, vosStartPending, inlineGuardAction, pendingSends: pendingSends.size }),
    };
  `);
  return factory({ calls, processing, guard, ime, pendingStart, sending, draft });
}

function escapeEvent() {
  return {
    code: "Escape", key: "Escape", repeat: false, target: null,
    prevented: 0, stopped: 0,
    preventDefault() { this.prevented += 1; },
    stopPropagation() { this.stopped += 1; },
  };
}

test("6.4 Escape anuluje samotne enkodowanie obrazu bez komendy gry", () => {
  const h = compile({ processing: "ios" });
  const ev = escapeEvent();
  h.onRootKeydown(ev);
  assert.equal(h.calls.iosAbort, 1);
  assert.equal(h.calls.vosAbort, 0);
  assert.equal(h.calls.voice, 0);
  assert.equal(h.state().iosEncoding, false);
  assert.ok(h.calls.history > 0);
  assert.equal(h.calls.statuses.at(-1)?.text, "Przetwarzanie obrazu przerwane");
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

test("6.4 Escape anuluje samotne przetwarzanie pliku audio bez komendy gry", () => {
  const h = compile({ processing: "vos" });
  const ev = escapeEvent();
  h.onRootKeydown(ev);
  assert.equal(h.calls.vosAbort, 1);
  assert.equal(h.calls.iosAbort, 0);
  assert.equal(h.calls.voice, 0);
  assert.equal(h.state().vosProcessingFile, false);
  assert.ok(h.calls.history > 0);
  assert.equal(h.calls.statuses.at(-1)?.text, "Przetwarzanie pliku audio przerwane");
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

test("6.4 dirty guard ma pierwszenstwo przed przetwarzaniem i zachowuje szkic", () => {
  const h = compile({ processing: "ios", guard: true });
  const before = { ...h.draft };
  const ev = escapeEvent();
  h.onRootKeydown(ev);
  assert.equal(h.calls.guardClose, 1);
  assert.equal(h.calls.iosAbort, 0);
  assert.equal(h.calls.vosAbort, 0);
  assert.deepEqual(h.draft, before);
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

test("6.4 IME nie anuluje przetwarzania i nie uruchamia komendy", () => {
  const h = compile({ processing: "vos", ime: true });
  const ev = escapeEvent();
  h.onRootKeydown(ev);
  assert.equal(h.calls.vosAbort, 0);
  assert.equal(h.calls.voice, 0);
  assert.equal(h.state().vosProcessingFile, true);
  assert.equal(ev.prevented, 0);
  assert.equal(ev.stopped, 0);
});

test("6.4 oczekujacy start nagrania zachowuje dotychczasowe bezpieczne domkniecie", () => {
  const h = compile({ pendingStart: true });
  const ev = escapeEvent();
  h.onRootKeydown(ev);
  assert.equal(h.calls.finish, 1);
  assert.equal(h.calls.vosAbort, 0);
  assert.equal(h.calls.voice, 0);
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

test("6.4 trwajaca wysylka nie jest przedstawiana jako anulowana", () => {
  const h = compile({ sending: true });
  const ev = escapeEvent();
  h.onRootKeydown(ev);
  assert.equal(h.calls.iosAbort, 0);
  assert.equal(h.calls.vosAbort, 0);
  assert.equal(h.calls.finish, 0);
  assert.equal(h.calls.statuses.length, 0);
  assert.equal(h.state().pendingSends, 1);
  assert.equal(h.calls.voice, 0);
});
