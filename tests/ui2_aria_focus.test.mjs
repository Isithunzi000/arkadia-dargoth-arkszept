import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
function body(name) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end + 3);
}

test("UI2 kontrolki i panele mają zgodne role oraz stany ARIA", () => {
  assert.match(body("renderMenuBtn"), /aria-expanded/);
  assert.match(body("renderDoBtn"), /aria-expanded/);
  assert.match(body("renderEmojiPanel"), /panel\.setAttribute\("role", "dialog"\)/);
  assert.match(body("renderEmojiPanel"), /panel\.setAttribute\("aria-label"/);
  assert.match(body("renderMenu"), /menu\.setAttribute\("role", pendingConfirm \? "alertdialog" : "menu"\)/);
  assert.match(body("showInlineGuard"), /bar\.setAttribute\("role", "alertdialog"\)/);
  assert.match(source, /emojiBtn\.setAttribute\("aria-haspopup", "dialog"\)/);
  assert.match(source, /emojiBtn\.setAttribute\("aria-controls", "arkszept-emoji-host"\)/);
  assert.match(source, /menuHost\.id = "arkszept-menu-host"/);
  assert.match(source, /emojiHost\.id = "arkszept-emoji-host"/);
});

function compileOverlay() {
  const open = body("iosOpenOverlay")
    .replace("function iosOpenOverlay(e: HistoryEntry): void", "function iosOpenOverlay(e)")
    .replaceAll("document.activeElement as HTMLElement | null", "document.activeElement");
  let close = "";
  if (source.includes("function iosCloseOverlay(")) {
    close = body("iosCloseOverlay")
      .replace("function iosCloseOverlay(restoreFocus = true): void", "function iosCloseOverlay(restoreFocus = true)");
  }
  const calls = { revoke: 0, overlayFocus: 0, anchorFocus: 0 };
  const factory = new Function("deps", `
    const { calls } = deps;
    let currentOverlay = null;
    const anchor = {
      isConnected: true,
      getClientRects: () => [{}],
      focus: () => { calls.anchorFocus += 1; },
    };
    const document = {
      activeElement: anchor,
      createElement(tag) {
        const el = {
          tag, attrs: {}, children: {}, style: {}, tabIndex: -1,
          className: "", src: "", alt: "",
          setAttribute(name, value) { this.attrs[name] = value; },
          appendChild(child) { this.children[child.tag || "child"] = child; },
          addEventListener(name, fn) { this.listener = fn; },
          remove() { if (currentOverlay === this) currentOverlay = null; },
          focus() { calls.overlayFocus += 1; },
        };
        return el;
      },
    };
    let ui = {
      root: {
        querySelector: (selector) => selector === ".arkszept-img-overlay" ? currentOverlay : null,
        appendChild(el) { currentOverlay = el; },
      },
    };
    let iosOverlayUrl = null;
    let iosOverlayReturnFocus = null;
    const ios = { createImageUrl: () => "blob:zoom" };
    const URL = { revokeObjectURL: () => { calls.revoke += 1; } };
    ${close}
    ${open}
    return {
      iosOpenOverlay, calls, anchor,
      overlay: () => currentOverlay,
      state: () => ({ iosOverlayUrl, iosOverlayReturnFocus }),
    };
  `);
  return factory({ calls });
}

test("UI2 zoom jest modalny i otrzymuje fokus początkowy", () => {
  const h = compileOverlay();
  h.iosOpenOverlay({ text: "podgląd", image: { bytes: new Uint8Array(), format: 1 } });
  const ov = h.overlay();
  assert.equal(ov.attrs.role, "dialog");
  assert.equal(ov.attrs["aria-modal"], "true");
  assert.ok(ov.attrs["aria-label"]);
  assert.equal(ov.tabIndex, 0);
  assert.equal(h.calls.overlayFocus, 1);
  assert.equal(h.state().iosOverlayReturnFocus, h.anchor);
});

test("UI2 zoom idempotentnie zwalnia URL i wraca fokusem do kotwicy", () => {
  const h = compileOverlay();
  h.iosOpenOverlay({ text: "podgląd", image: { bytes: new Uint8Array(), format: 1 } });
  const ov = h.overlay();
  ov.listener();
  ov.listener();
  assert.equal(h.calls.revoke, 1);
  assert.equal(h.state().iosOverlayUrl, null);
  assert.equal(h.calls.anchorFocus, 1);
});

test("UI2 zoom nie fokusuje odłączonej kotwicy", () => {
  const h = compileOverlay();
  h.iosOpenOverlay({ text: "podgląd", image: { bytes: new Uint8Array(), format: 1 } });
  h.anchor.isConnected = false;
  h.overlay().listener();
  assert.equal(h.calls.anchorFocus, 0);
});

function compileTab(layer) {
  const onRoot = body("onRootKeydown")
    .replace("function onRootKeydown(ev: KeyboardEvent): void", "function onRootKeydown(ev)")
    .replace("const t = ev.target as HTMLElement | null;", "const t = ev.target;")
    .replace('const overlay = ui.root.querySelector(".arkszept-img-overlay") as HTMLElement | null;', 'const overlay = ui.root.querySelector(".arkszept-img-overlay");');
  const calls = { focus: 0 };
  const factory = new Function("deps", `
    const { calls, layer } = deps;
    const overlay = { focus: () => { calls.focus += 1; } };
    let ui = { root: { querySelector: () => layer === "zoom" ? overlay : null } };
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
    let inlineMode = null;
    let inlineDirty = false;
    let inlineGuardAction = null;
    let emojiOpen = layer === "emoji";
    let bearerMenuOpen = false;
    let menuOpen = false;
    let pendingConfirm = null;
    let reactPickerFor = null;
    let delConfirmEntry = null;
    let iosOverlayUrl = layer === "zoom" ? "blob:zoom" : null;
    let vosRecording = null;
    let vosStartPending = null;
    const isWindowOpen = () => true;
    const isImeKeyboardEvent = () => false;
    const handleVoiceBindKeydown = () => false;
    const loadVoiceBind = () => null;
    const loadVoicePtt = () => false;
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
    ${onRoot}
    return { onRootKeydown };
  `);
  return { ...factory({ calls, layer }), calls };
}

for (const shiftKey of [false, true]) {
  test(`UI2 zoom przechwytuje ${shiftKey ? "Shift+Tab" : "Tab"}`, () => {
    const h = compileTab("zoom");
    const ev = { code: "Tab", key: "Tab", repeat: false, shiftKey, target: null, prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; } };
    h.onRootKeydown(ev);
    assert.equal(ev.prevented, 1);
    assert.equal(ev.stopped, 1);
    assert.equal(h.calls.focus, 1);
  });
}

test("UI2 niemodalne emoji nie dostaje focus trapu", () => {
  const h = compileTab("emoji");
  const ev = { code: "Tab", key: "Tab", repeat: false, target: null, prevented: 0, stopped: 0, preventDefault() { this.prevented += 1; }, stopPropagation() { this.stopped += 1; } };
  h.onRootKeydown(ev);
  assert.equal(ev.prevented, 0);
  assert.equal(ev.stopped, 0);
  assert.equal(h.calls.focus, 0);
});
