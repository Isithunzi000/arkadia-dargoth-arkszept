import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
const start = source.indexOf("function onRootKeydown(");
const end = source.indexOf("\n}\n", start);
assert.ok(start >= 0 && end > start);
const onRoot = source.slice(start, end + 3)
  .replace("function onRootKeydown(ev: KeyboardEvent): void", "function onRootKeydown(ev)")
  .replace("const t = ev.target as HTMLElement | null;", "const t = ev.target;")
  .replace('const overlay = ui.root.querySelector(".arkszept-img-overlay") as HTMLElement | null;', 'const overlay = ui.root.querySelector(".arkszept-img-overlay");');

function compile(layer) {
  const calls = { zoomClose: 0, guardClose: 0, history: 0, picker: 0, menu: 0, closeMenu: 0, finish: 0 };
  const factory = new Function("deps", `
    const { calls, layer } = deps;
    let ui = {};
    let bindCapturing = false;
    let pickerOpen = layer === "pickerPreview";
    let iosPreview = null;
    let vosPreview = layer === "pickerPreview" ? {} : null;
    let iosEncoding = false;
    let vosProcessingFile = false;
    let sasViewOpen = layer === "sas";
    let ttlMenuOpen = layer === "ttl";
    let settingsOpen = layer === "settings";
    let helpOpen = layer === "help";
    let inlineMode = layer === "inlineGuard" ? "edit" : null;
    let inlineDirty = layer === "inlineGuard";
    let inlineGuardAction = layer === "inlineGuard" ? (() => undefined) : null;
    let emojiOpen = layer === "emoji";
    let bearerMenuOpen = layer === "bearer";
    let menuOpen = layer === "menu" || layer === "pendingConfirm";
    let pendingConfirm = layer === "pendingConfirm" ? "wipe" : null;
    let reactPickerFor = layer === "reaction" ? {} : null;
    let delConfirmEntry = layer === "delete" ? {} : null;
    let iosOverlayUrl = layer === "zoom" ? "blob:zoom" : null;
    // 4.7.0-dev.1: dziennik ramek — modalna warstwa nad zoomem (z-62)
    let sentLogViewOpen = false;
    const closeSentLogView = () => { sentLogViewOpen = false; };
    let vosRecording = null;
    let vosStartPending = layer === "pendingStart" ? {} : null;
    let vosStopPending = null;
    const isWindowOpen = () => true;
    const isImeKeyboardEvent = () => false;
    const handleVoiceBindKeydown = () => false;
    const loadVoiceBind = () => null;
    const loadVoicePtt = () => false;
    const renderHistory = () => { calls.history += 1; };
    const renderPicker = () => { calls.picker += 1; };
    const renderMenu = () => { calls.menu += 1; };
    const applyScrollForActive = () => undefined;
    const iosAbort = () => { iosPreview = null; };
    const vosAbort = () => { vosPreview = null; };
    const iosCloseOverlay = () => { calls.zoomClose += 1; iosOverlayUrl = null; };
    const removeInlineGuard = () => { calls.guardClose += 1; inlineGuardAction = null; };
    const cancelInline = () => { inlineMode = null; inlineDirty = false; inlineGuardAction = null; };
    const closeMenu = () => { calls.closeMenu += 1; menuOpen = false; pendingConfirm = null; };
    const finishVosRecording = () => { calls.finish += 1; vosStartPending = null; };
    const startVosRecording = () => undefined;
    ${onRoot}
    return {
      calls, onRootKeydown,
      state: () => ({
        pickerOpen, iosPreview, vosPreview, sasViewOpen, ttlMenuOpen,
        settingsOpen, helpOpen, inlineMode, inlineDirty, inlineGuardAction,
        emojiOpen, bearerMenuOpen, menuOpen, pendingConfirm,
        reactPickerFor, delConfirmEntry, iosOverlayUrl,
      }),
    };
  `);
  return factory({ calls, layer });
}

function ev() {
  return {
    code: "Escape", repeat: false, target: null, prevented: 0, stopped: 0,
    preventDefault() { this.prevented += 1; },
    stopPropagation() { this.stopped += 1; },
  };
}

function handled(h) {
  const event = ev();
  h.onRootKeydown(event);
  assert.equal(event.prevented, 1);
  assert.equal(event.stopped, 1);
}

test("UI1 Escape zamyka zoom jako najwyzsza warstwe", () => {
  const h = compile("zoom");
  handled(h);
  assert.equal(h.calls.zoomClose, 1);
  assert.equal(h.state().iosOverlayUrl, null);
});

test("UI1 Escape zamyka tylko guard, zachowujac brudny formularz", () => {
  const h = compile("inlineGuard");
  handled(h);
  assert.equal(h.calls.guardClose, 1);
  assert.equal(h.state().inlineGuardAction, null);
  assert.equal(h.state().inlineMode, "edit");
  assert.equal(h.state().inlineDirty, true);
});

test("UI1 Escape zamyka reakcje bez skutku protokolowego", () => {
  const h = compile("reaction");
  handled(h);
  assert.equal(h.state().reactPickerFor, null);
  assert.equal(h.calls.history, 1);
});

test("UI1 Escape zamyka potwierdzenie delete bez usuniecia", () => {
  const h = compile("delete");
  handled(h);
  assert.equal(h.state().delConfirmEntry, null);
  assert.equal(h.calls.history, 1);
});

test("UI1 Escape zamyka pendingConfirm, pozostawiajac menu", () => {
  const h = compile("pendingConfirm");
  handled(h);
  assert.equal(h.state().pendingConfirm, null);
  assert.equal(h.state().menuOpen, true);
  assert.equal(h.calls.closeMenu, 0);
  assert.equal(h.calls.menu, 1);
});

test("UI1 pierwszy Escape zamyka picker, drugi dopiero podglad", () => {
  const h = compile("pickerPreview");
  handled(h);
  assert.equal(h.state().pickerOpen, false);
  assert.ok(h.state().vosPreview);
  handled(h);
  assert.equal(h.state().vosPreview, null);
});

for (const [layer, flag, call] of [
  ["emoji", "emojiOpen", "picker"],
  ["bearer", "bearerMenuOpen", "menu"],
  ["menu", "menuOpen", "closeMenu"],
  ["sas", "sasViewOpen", "history"],
  ["ttl", "ttlMenuOpen", "history"],
  ["settings", "settingsOpen", "history"],
  ["help", "helpOpen", "history"],
]) {
  test(`UI1 Escape zachowuje warstwe ${layer}`, () => {
    const h = compile(layer);
    handled(h);
    assert.equal(h.state()[flag], false);
    assert.ok(h.calls[call] > 0);
  });
}


test("UI audio: koncowy Escape anuluje oczekujacy start", () => {
  const h = compile("pendingStart");
  handled(h);
  assert.equal(h.calls.finish, 1);
});
