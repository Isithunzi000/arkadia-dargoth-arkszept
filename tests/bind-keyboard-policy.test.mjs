import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_TEST_INDEX || new URL("../index.ts", import.meta.url), "utf8");

function extract(name) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) return "";
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `nie domknieto ${name}`);
  return source.slice(start, end + 3)
    .replace(new RegExp(`function ${name}\\(ev: KeyboardEvent\\): (?:void|boolean|string \\| null)`), `function ${name}(ev)`)
    .replaceAll(" as HTMLElement | null", "");
}

const policy = extract("voiceBindPolicyError");
const voiceBind = extract("handleVoiceBindKeydown");
const onRoot = extract("onRootKeydown")
  .replace('const overlay = ui.root.querySelector(".arkszept-img-overlay");', 'const overlay = ui.root.querySelector(".arkszept-img-overlay");');

function compile({ capturing = false, bind = { code: "KeyV", ctrl: false, alt: false, shift: false } } = {}) {
  const calls = { start: 0, toggle: 0, saved: [], statuses: [] };
  const factory = new Function("deps", `
    const { calls, capturing, bind } = deps;
    let ui = { root: { querySelector: () => null } };
    let bindCapturing = capturing;
    let pickerOpen = false;
    let iosPreview = null;
    let vosPreview = null;
    let iosEncoding = false;
    let vosProcessingFile = false;
    let sasViewOpen = false;
    let ttlMenuOpen = false;
    let settingsOpen = false;
    let helpOpen = false;
    let inlineMode = null;
    let inlineDirty = false;
    let inlineGuardAction = null;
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
    let vosRecording = null;
    let vosStartPending = null;
    let vosStopPending = null;
    const isWindowOpen = () => true;
    const isImeKeyboardEvent = () => false;
    const loadVoiceBind = () => bind;
    const loadVoicePtt = () => true;
    const voiceBindStart = () => { calls.start += 1; };
    const voiceBindToggle = () => { calls.toggle += 1; };
    const renderHistory = () => undefined;
    const renderPicker = () => undefined;
    const renderMenu = () => undefined;
    const applyScrollForActive = () => undefined;
    const iosAbort = () => undefined;
    const vosAbort = () => undefined;
    const iosCloseOverlay = () => undefined;
    const removeInlineGuard = () => undefined;
    const cancelInline = () => undefined;
    const closeMenu = () => undefined;
    const finishVosRecording = () => undefined;
    const startVosRecording = () => undefined;
    const setStatus = (message, kind) => { calls.statuses.push({ message, kind }); };
    const saveVoiceBind = async (next) => { calls.saved.push(next); return true; };
    const formatVoiceBind = () => "test";
    ${policy}
    ${voiceBind}
    ${onRoot}
    return { calls, onRootKeydown, capturing: () => bindCapturing };
  `);
  return factory({ calls, capturing, bind });
}

function keyboardEvent({ code = "KeyV", key = "v", target = null, path = null, ctrlKey = false, altKey = false, shiftKey = false, metaKey = false, altGraph = false } = {}) {
  return {
    code, key, target, path, ctrlKey, altKey, shiftKey, metaKey,
    repeat: false, isComposing: false, keyCode: 86,
    prevented: 0, stopped: 0,
    preventDefault() { this.prevented += 1; },
    stopPropagation() { this.stopped += 1; },
    composedPath() { return this.path || (this.target ? [this.target] : []); },
    getModifierState(name) { return name === "AltGraph" && altGraph; },
  };
}

function assertNotConsumed(ev) {
  assert.equal(ev.prevented, 0);
  assert.equal(ev.stopped, 0);
}

for (const code of ["Tab", "Enter", "NumpadEnter", "Space"]) {
  test(`6.3 capture odrzuca zarezerwowany ${code} bez przejmowania klawiatury`, () => {
    const h = compile({ capturing: true });
    const ev = keyboardEvent({ code, key: code });
    h.onRootKeydown(ev);
    assert.equal(h.calls.saved.length, 0);
    assert.equal(h.capturing(), true);
    assert.equal(h.calls.statuses.at(-1)?.kind, "error");
    assertNotConsumed(ev);
  });
}

test("6.3 capture odrzuca Meta+znak z komunikatem i bez zapisu", () => {
  const h = compile({ capturing: true });
  const ev = keyboardEvent({ metaKey: true });
  h.onRootKeydown(ev);
  assert.equal(h.calls.saved.length, 0);
  assert.equal(h.capturing(), true);
  assert.equal(h.calls.statuses.at(-1)?.kind, "error");
  assertNotConsumed(ev);
});

test("6.3 capture odrzuca AltGraph i nie zapisuje go jako CTRL+ALT", () => {
  const h = compile({ capturing: true });
  const ev = keyboardEvent({ ctrlKey: true, altKey: true, altGraph: true });
  h.onRootKeydown(ev);
  assert.equal(h.calls.saved.length, 0);
  assert.equal(h.capturing(), true);
  assert.equal(h.calls.statuses.at(-1)?.kind, "error");
  assertNotConsumed(ev);
});

test("6.3 capture zachowuje swiadomie wybrane CTRL+V", async () => {
  const h = compile({ capturing: true });
  const ev = keyboardEvent({ ctrlKey: true });
  h.onRootKeydown(ev);
  await Promise.resolve();
  assert.deepEqual(h.calls.saved, [{ code: "KeyV", ctrl: true, alt: false, shift: false }]);
  assert.equal(h.capturing(), false);
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

for (const code of ["Tab", "Enter", "NumpadEnter", "Space"]) {
  test(`6.3 zapisany dawniej ${code} nie przejmuje nawigacji lub aktywacji`, () => {
    const h = compile({ bind: { code, ctrl: false, alt: false, shift: false } });
    const target = { tagName: "BUTTON", clicks: 0, click() { this.clicks += 1; } };
    const ev = keyboardEvent({ code, key: code, target });
    h.onRootKeydown(ev);
    if (!ev.prevented && (code === "Enter" || code === "NumpadEnter" || code === "Space")) target.click();
    assert.deepEqual(h.calls, { start: 0, toggle: 0, saved: [], statuses: [] });
    assert.equal(target.clicks, code === "Tab" ? 0 : 1);
    assertNotConsumed(ev);
  });
}

test("6.3 zwykly bind nie przejmuje contenteditable", () => {
  const h = compile();
  const editable = { tagName: "DIV", isContentEditable: true };
  const ev = keyboardEvent({ target: editable });
  h.onRootKeydown(ev);
  assert.equal(h.calls.start, 0);
  assertNotConsumed(ev);
});

test("6.3 composedPath rozpoznaje contenteditable za hostem Shadow DOM", () => {
  const h = compile();
  const editable = { tagName: "SPAN", isContentEditable: true };
  const host = { tagName: "ARKADIA-HOST" };
  const ev = keyboardEvent({ target: host, path: [editable, host] });
  h.onRootKeydown(ev);
  assert.equal(h.calls.start, 0);
  assertNotConsumed(ev);
});

test("6.3 Meta+V nie uruchamia zwyklego binda V", () => {
  const h = compile();
  const ev = keyboardEvent({ metaKey: true });
  h.onRootKeydown(ev);
  assert.equal(h.calls.start, 0);
  assertNotConsumed(ev);
});

test("6.3 AltGraph nie uruchamia binda CTRL+ALT+V", () => {
  const h = compile({ bind: { code: "KeyV", ctrl: true, alt: true, shift: false } });
  const ev = keyboardEvent({ ctrlKey: true, altKey: true, altGraph: true });
  h.onRootKeydown(ev);
  assert.equal(h.calls.start, 0);
  assertNotConsumed(ev);
});

test("6.3 dokladnie zapisany CTRL+V nadal dziala poza polem tekstowym", () => {
  const h = compile({ bind: { code: "KeyV", ctrl: true, alt: false, shift: false } });
  const ev = keyboardEvent({ ctrlKey: true, target: { tagName: "BUTTON" } });
  h.onRootKeydown(ev);
  assert.equal(h.calls.start, 1);
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

test("6.3 CTRL+SHIFT+V nie uruchamia binda CTRL+V", () => {
  const h = compile({ bind: { code: "KeyV", ctrl: true, alt: false, shift: false } });
  const ev = keyboardEvent({ ctrlKey: true, shiftKey: true });
  h.onRootKeydown(ev);
  assert.equal(h.calls.start, 0);
  assertNotConsumed(ev);
});
