import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../audio-work/index.ts", import.meta.url), "utf8");
const start = source.indexOf("function togglePopup(");
const end = source.indexOf("\n}\n", start);
assert.ok(start >= 0 && end > start);
const togglePopup = source.slice(start, end + 3)
  .replace("function togglePopup(): void", "function togglePopup()");

function compile({ stale = false, dirty = false } = {}) {
  const calls = { open: 0, close: 0, finish: 0, guard: 0, cancel: 0, reset: 0, landing: 0, scroll: 0 };
  const factory = new Function("deps", `
    const { calls, stale, dirty } = deps;
    let popup = { isOpen: false, open() { calls.open += 1; this.isOpen = true; }, close() { calls.close += 1; this.isOpen = false; } };
    let inlineMode = dirty ? "edit" : null;
    let inlineDirty = dirty;
    let vosRecording = null;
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
    const finishVosRecording = () => { calls.finish += 1; };
    const applyOpenLanding = () => { calls.landing += 1; };
    const scheduleInitialScroll = () => { calls.scroll += 1; };
    ${togglePopup}
    return { calls, popup, togglePopup, state: () => ({
      inlineMode, inlineDirty, iosOverlayUrl, reactPickerFor, delConfirmEntry,
      pendingConfirm, inlineGuardAction, menuOpen, bearerMenuOpen, emojiOpen,
    }) };
  `);
  return factory({ calls, stale, dirty });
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
