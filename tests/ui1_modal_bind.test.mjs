import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
function extract(name, signature, replacement) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end + 3).replace(signature, replacement);
}
const onRoot = extract("onRootKeydown", "function onRootKeydown(ev: KeyboardEvent): void", "function onRootKeydown(ev)")
  .replace("const t = ev.target as HTMLElement | null;", "const t = ev.target;")
  .replace('const overlay = ui.root.querySelector(".arkszept-img-overlay") as HTMLElement | null;', 'const overlay = ui.root.querySelector(".arkszept-img-overlay");');
const onKeyup = extract("onVoiceBindKeyup", "function onVoiceBindKeyup(ev: KeyboardEvent): void", "function onVoiceBindKeyup(ev)");
const onVoiceBind = extract("handleVoiceBindKeydown", "function handleVoiceBindKeydown(ev: KeyboardEvent): boolean", "function handleVoiceBindKeydown(ev)")
  .replaceAll(" as HTMLElement | null", "");
const voiceBindPolicy = extract("voiceBindPolicyError", "function voiceBindPolicyError(ev: KeyboardEvent): string | null", "function voiceBindPolicyError(ev)");

function compileRoot(layer) {
  const calls = { start: 0, toggle: 0 };
  const factory = new Function("deps", `
    const { calls, layer } = deps;
    let ui = {};
    let bindCapturing = false;
    let pickerOpen = false;
    let iosPreview = null;
    let vosPreview = null;
    let iosEncoding = false;
    let vosProcessingFile = false;
    let sasViewOpen = false;
    let ttlMenuOpen = false;
    let settingsOpen = false;
    let helpOpen = false;
    let inlineMode = layer === "contactDelete" ? "confirmDelete" : null;
    let inlineDirty = false;
    let inlineGuardAction = layer === "guard" ? (() => undefined) : null;
    let emojiOpen = layer === "emoji";
    let bearerMenuOpen = false;
    let menuOpen = layer === "menu";
    let pendingConfirm = layer === "confirm" ? "wipe" : null;
    let reactPickerFor = layer === "reaction" ? {} : null;
    let delConfirmEntry = layer === "delete" ? {} : null;
    let iosOverlayUrl = layer === "zoom" ? "blob:zoom" : null;
    // 4.7.0-dev.1: dziennik ramek — modalna warstwa nad zoomem (z-62)
    let sentLogViewOpen = false;
    const closeSentLogView = () => { sentLogViewOpen = false; };
    let vosRecording = null;
    let vosStartPending = null;
    const isWindowOpen = () => true;
    const isImeKeyboardEvent = () => false;
    const loadVoiceBind = () => ({ code: "KeyV", ctrl: false, alt: false, shift: false });
    const loadVoicePtt = () => true;
    const voiceBindStart = () => { calls.start += 1; };
    const voiceBindToggle = () => { calls.toggle += 1; };
    const renderHistory = () => undefined;
    const renderPicker = () => undefined;
    const renderMenu = () => undefined;
    const applyScrollForActive = () => undefined;
    const iosAbort = () => undefined;
    const vosAbort = () => undefined;
    const iosCloseOverlay = () => { iosOverlayUrl = null; };
    const removeInlineGuard = () => { inlineGuardAction = null; };
    const cancelInline = () => undefined;
    const closeMenu = () => { menuOpen = false; };
    const finishVosRecording = () => undefined;
    const startVosRecording = () => undefined;
    const saveVoiceBind = () => undefined;
    const setStatus = () => undefined;
    const formatVoiceBind = () => "";
    ${voiceBindPolicy}
    ${onVoiceBind}
    ${onRoot}
    return { calls, onRootKeydown };
  `);
  return factory({ calls, layer });
}

function keydown() {
  return {
    code: "KeyV", repeat: false, ctrlKey: false, altKey: false, shiftKey: false, target: null,
    preventDefault() {}, stopPropagation() {},
  };
}

for (const layer of ["zoom", "guard", "confirm", "reaction", "delete", "contactDelete"]) {
  test(`UI1 bind nie startuje za warstwa ${layer}`, () => {
    const h = compileRoot(layer);
    h.onRootKeydown(keydown());
    assert.equal(h.calls.start, 0);
    assert.equal(h.calls.toggle, 0);
  });
}

for (const layer of ["none", "menu", "emoji"]) {
  test(`UI1 bind pozostaje dostepny przy stanie ${layer}`, () => {
    const h = compileRoot(layer);
    h.onRootKeydown(keydown());
    assert.equal(h.calls.start, 1);
  });
}

test("UI1 PTT keyup konczy nagranie mimo otwartego zoomu", () => {
  const calls = { finish: 0 };
  const factory = new Function("deps", `
    const { calls } = deps;
    let vosRecording = {};
    let vosStartPending = null;
    let iosOverlayUrl = "blob:zoom";
    let ui = {};
    const isWindowOpen = () => true;
    const isImeKeyboardEvent = () => false;
    const loadVoicePtt = () => true;
    const loadVoiceBind = () => ({ code: "KeyV", ctrl: false, alt: false, shift: false });
    const finishVosRecording = () => { calls.finish += 1; };
    ${onKeyup}
    return { onVoiceBindKeyup };
  `);
  const h = factory({ calls });
  h.onVoiceBindKeyup({ code: "KeyV" });
  assert.equal(calls.finish, 1);
});
