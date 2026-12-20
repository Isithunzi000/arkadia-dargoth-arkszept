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
    .replace(`function ${name}(ev: KeyboardEvent): void`, `function ${name}(ev)`)
    .replace(`function ${name}(ev: KeyboardEvent): boolean`, `function ${name}(ev)`)
    .replace(`function ${name}(ev: KeyboardEvent): string | null`, `function ${name}(ev)`)
    .replaceAll(" as HTMLElement | null", "");
}

const onRoot = extract("onRootKeydown")
  .replace('const overlay = ui.root.querySelector(".arkszept-img-overlay");', 'const overlay = ui.root.querySelector(".arkszept-img-overlay");');
const voiceBindPolicy = extract("voiceBindPolicyError");
const voiceBindHandler = extract("handleVoiceBindKeydown");

function compile({ ptt = false, layer = "none" } = {}) {
  const calls = { start: 0, toggle: 0 };
  const factory = new Function("deps", `
    const { calls, ptt, layer } = deps;
    let ui = { root: { querySelector: () => null }, micBtn: { disabled: false, title: "" } };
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
    let emojiOpen = false;
    let bearerMenuOpen = false;
    let menuOpen = false;
    let pendingConfirm = layer === "confirm" ? "wipe" : null;
    let reactPickerFor = layer === "reaction" ? {} : null;
    let delConfirmEntry = layer === "delete" ? {} : null;
    let iosOverlayUrl = layer === "zoom" ? "blob:zoom" : null;
    // 4.7.0-dev.1: dziennik ramek — modalna warstwa nad zoomem (z-62)
    let sentLogViewOpen = false;
    const closeSentLogView = () => { sentLogViewOpen = false; };
    let vosRecording = null;
    let vosStartPending = null;
    let vosStopPending = null;
    const isWindowOpen = () => true;
    const isImeKeyboardEvent = () => false;
    const loadVoiceBind = () => ({ code: "KeyV", ctrl: false, alt: false, shift: false });
    const loadVoicePtt = () => ptt;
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
    ${voiceBindPolicy}
    ${voiceBindHandler}
    ${onRoot}
    return { calls, onRootKeydown };
  `);
  return factory({ calls, ptt, layer });
}

function keyboardEvent({ code = "KeyV", target = null, path = null } = {}) {
  return {
    code,
    key: code,
    repeat: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 86,
    target,
    path,
    prevented: 0,
    stopped: 0,
    preventDefault() { this.prevented += 1; },
    stopPropagation() { this.stopped += 1; },
    composedPath() { return this.path || (this.target ? [this.target] : []); },
  };
}

function dispatch(h, ev) {
  let hostCalls = 0;
  h.onRootKeydown(ev);
  if (!ev.stopped) hostCalls += 1;
  return hostCalls;
}

test("6.2 obsluzony bind PTT nie dociera do konfliktowego listenera hosta", () => {
  const h = compile({ ptt: true });
  const ev = keyboardEvent();
  assert.equal(dispatch(h, ev), 0);
  assert.deepEqual(h.calls, { start: 1, toggle: 0 });
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

test("6.2 obsluzony bind toggle wykonuje jedna akcje i zatrzymuje propagacje", () => {
  const h = compile();
  const ev = keyboardEvent();
  assert.equal(dispatch(h, ev), 0);
  assert.deepEqual(h.calls, { start: 0, toggle: 1 });
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

test("6.2 klawisz nieobslugiwany pozostaje zdarzeniem hosta", () => {
  const h = compile({ ptt: true });
  const ev = keyboardEvent({ code: "KeyX" });
  assert.equal(dispatch(h, ev), 1);
  assert.deepEqual(h.calls, { start: 0, toggle: 0 });
  assert.equal(ev.prevented, 0);
  assert.equal(ev.stopped, 0);
});

test("6.2 zwykly bind w polu tekstowym pozostaje nieobsluzony", () => {
  const h = compile({ ptt: true });
  const input = { tagName: "INPUT" };
  const ev = keyboardEvent({ target: input });
  assert.equal(dispatch(h, ev), 1);
  assert.deepEqual(h.calls, { start: 0, toggle: 0 });
  assert.equal(ev.prevented, 0);
  assert.equal(ev.stopped, 0);
});

test("6.2 composedPath rozpoznaje pole tekstowe za retargetowanym hostem Shadow DOM", () => {
  const h = compile({ ptt: true });
  const textarea = { tagName: "TEXTAREA" };
  const host = { tagName: "ARKADIA-HOST" };
  const ev = keyboardEvent({ target: host, path: [textarea, host] });
  assert.equal(dispatch(h, ev), 1);
  assert.deepEqual(h.calls, { start: 0, toggle: 0 });
  assert.equal(ev.prevented, 0);
  assert.equal(ev.stopped, 0);
});

for (const layer of ["zoom", "guard", "confirm", "reaction", "delete", "contactDelete"]) {
  test(`6.2 dialog ${layer} nie jest blednie uznany za obsluzony bind`, () => {
    const h = compile({ ptt: true, layer });
    const ev = keyboardEvent();
    assert.equal(dispatch(h, ev), 1);
    assert.deepEqual(h.calls, { start: 0, toggle: 0 });
    assert.equal(ev.prevented, 0);
    assert.equal(ev.stopped, 0);
  });
}
