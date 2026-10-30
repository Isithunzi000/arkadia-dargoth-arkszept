import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
const start = source.indexOf("function togglePopup(");
const end = source.indexOf("\n}\n", start);
assert.ok(start >= 0 && end > start);
const togglePopup = source.slice(start, end + 3)
  .replace("function togglePopup(): void", "function togglePopup()");

function compile({ stale = false, dirty = false, pending = false, recording = false, preview = false } = {}) {
  const calls = { open: 0, close: 0, finish: 0, guard: 0, cancel: 0, reset: 0, landing: 0, scroll: 0 };
  const factory = new Function("deps", `
    const { calls, stale, dirty, pending, recording, preview } = deps;
    let popup = { isOpen: false, open() { calls.open += 1; this.isOpen = true; }, close() { calls.close += 1; this.isOpen = false; } };
    let inlineMode = dirty ? "edit" : null;
    let inlineDirty = dirty;
    let vosRecording = recording ? {} : null;
    let vosStartPending = pending ? {} : null;
    let vosStopPending = null;
    let lastClientCloseAt = 0;
    let selfCloseInProgress = false;
    const CLIENT_CLOSE_GUARD_MS = 500;
    let vosPreview = preview ? { caption: "szkic" } : null;
    let iosPreview = preview ? { caption: "obraz" } : null;
    let iosOverlayUrl = stale ? "blob:zoom" : null;
    let reactPickerFor = stale ? {} : null;
    let delConfirmEntry = stale ? {} : null;
    let pendingConfirm = stale ? "wipe" : null;
    let inlineGuardAction = stale ? (() => undefined) : null;
    let menuOpen = stale;
    let bearerMenuOpen = stale;
    let emojiOpen = stale;
    const resetTransientOverlays = () => {
      calls.reset += 1;
      iosOverlayUrl = null;
      reactPickerFor = null;
      delConfirmEntry = null;
      pendingConfirm = null;
      inlineGuardAction = null;
      menuOpen = false;
      bearerMenuOpen = false;
      emojiOpen = false;
    };
    const showInlineGuard = () => { calls.guard += 1; };
    const cancelInline = () => { calls.cancel += 1; inlineMode = null; inlineDirty = false; };
    const finishVosRecording = () => {
      calls.finish += 1;
      vosStartPending = null;
      if (vosRecording) { vosRecording = null; vosPreview = { caption: "" }; }
    };
    const applyOpenLanding = () => { calls.landing += 1; };
    const scheduleInitialScroll = () => { calls.scroll += 1; };
    ${togglePopup}
    return { calls, popup, togglePopup, state: () => ({
      inlineMode, inlineDirty, iosOverlayUrl, reactPickerFor, delConfirmEntry,
      pendingConfirm, inlineGuardAction, menuOpen, bearerMenuOpen, emojiOpen,
      vosRecording, vosStartPending, vosPreview, iosPreview,
    }) };
  `);
  return factory({ calls, stale, dirty, pending, recording, preview });
}

test("UI1 reopen sprzata osierocone warstwy, nie kasujac brudnego formularza", () => {
  const h = compile({ stale: true, dirty: true });
  h.togglePopup();
  assert.equal(h.calls.open, 1);
  assert.equal(h.calls.reset, 1);
  const s = h.state();
  assert.equal(s.iosOverlayUrl, null);
  assert.equal(s.reactPickerFor, null);
  assert.equal(s.delConfirmEntry, null);
  assert.equal(s.pendingConfirm, null);
  assert.equal(s.inlineGuardAction, null);
  assert.equal(s.menuOpen, false);
  assert.equal(s.bearerMenuOpen, false);
  assert.equal(s.emojiOpen, false);
  assert.equal(s.inlineMode, "edit");
  assert.equal(s.inlineDirty, true);
  assert.equal(h.calls.cancel, 0);
});

test("UI1 zwykly reopen nie kasuje formularza", () => {
  const h = compile({ dirty: true });
  h.togglePopup();
  assert.equal(h.calls.open, 1);
  assert.equal(h.state().inlineMode, "edit");
  assert.equal(h.state().inlineDirty, true);
  assert.equal(h.calls.cancel, 0);
});

test("UI1 zamkniecie brudnego formularza pokazuje guard", () => {
  const h = compile({ dirty: true });
  h.popup.isOpen = true;
  h.togglePopup();
  assert.equal(h.calls.guard, 1);
  assert.equal(h.calls.close, 0);
  assert.equal(h.state().inlineMode, "edit");
});

test("UI1 zamkniecie czystego formularza zamyka popup", () => {
  const h = compile();
  h.popup.isOpen = true;
  h.togglePopup();
  assert.equal(h.calls.close, 1);
  assert.equal(h.calls.guard, 0);
});


test("UI audio: zamkniecie podczas pending start przechodzi przez abort bez podgladu", () => {
  const h = compile({ pending: true });
  h.popup.isOpen = true;
  h.togglePopup();
  assert.equal(h.calls.finish, 1);
  assert.equal(h.calls.close, 1);
  assert.equal(h.state().vosStartPending, null);
  assert.equal(h.state().vosPreview, null);
});

test("UI audio: zamkniecie aktywnego nagrania konczy do podgladu, reopen go zachowuje", () => {
  const h = compile({ recording: true });
  h.popup.isOpen = true;
  h.togglePopup();
  assert.equal(h.calls.finish, 1);
  assert.ok(h.state().vosPreview);
  h.togglePopup();
  assert.ok(h.state().vosPreview);
});

test("UI audio: close/reopen zachowuje istniejace podglady VoS i IoS", () => {
  const h = compile({ preview: true });
  h.popup.isOpen = true;
  h.togglePopup();
  h.togglePopup();
  assert.equal(h.calls.finish, 0);
  assert.ok(h.state().vosPreview);
  assert.ok(h.state().iosPreview);
});
