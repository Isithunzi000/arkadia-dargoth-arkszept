import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");

function fn(name) {
  const plain = source.indexOf(`function ${name}(`);
  const asyncAt = source.indexOf(`async function ${name}(`);
  const start = asyncAt >= 0 ? asyncAt : plain;
  assert.ok(start >= 0, `brak ${name}`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `brak konca ${name}`);
  return source.slice(start, end + 3)
    .replace(`function ${name}(): void`, `function ${name}()`)
    .replace(`function ${name}(ev: KeyboardEvent): void`, `function ${name}(ev)`)
    .replace("const t = ev.target as HTMLElement | null;", "const t = ev.target;")
    .replace('const overlay = ui.root.querySelector(".arkszept-img-overlay") as HTMLElement | null;', 'const overlay = ui.root.querySelector(".arkszept-img-overlay");');
}

function compile({ twoPane = false, hasContact = true, dirty = true } = {}) {
  const snippet = [
    fn("onRootKeydown"), fn("cancelInline"), fn("openSettingsView"),
    fn("openTtlView"), fn("onShieldClick"), fn("onMenuBtn"),
  ].join("\n");
  const calls = { guard: 0, renders: 0 };
  const contact = {
    encryptOut: true,
    machine: { state: "sparowany", session: { active: true } },
  };
  const factory = new Function("deps", `
    const { calls, activeContact } = deps;
    let ui = {};
    let twoPane = ${twoPane};
    let singlePaneView = "list";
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
    let inlineMode = "edit";
    let inlineDirty = ${dirty};
    let inlineSubmit = null;
    let inlineGuardAction = null;
    let emojiOpen = false;
    let bearerMenuOpen = false;
    let menuOpen = false;
    let pendingConfirm = null;
    let vosRecording = null;
    // 4.7.0-dev.1: dziennik ramek — modalna warstwa nad zoomem (z-62)
    let sentLogViewOpen = false;
    const closeSentLogView = () => { sentLogViewOpen = false; };
    const isWindowOpen = () => true;
    const isImeKeyboardEvent = () => false;
    const handleVoiceBindKeydown = () => false;
    const loadVoiceBind = () => null;
    const loadVoicePtt = () => false;
    const renderHistory = () => { calls.renders += 1; };
    const renderPicker = () => undefined;
    const renderMenu = () => undefined;
    const renderPaneVisibility = () => undefined;
    const applyScrollForActive = () => undefined;
    const updateControlsEnabled = () => undefined;
    const clearInlineHosts = () => undefined;
    const renderBanner = () => undefined;
    const closeMenu = () => undefined;
    const iosAbort = () => undefined;
    const vosAbort = () => undefined;
    const setStatus = () => undefined;
    const toggleMenu = () => undefined;
    const startVosRecording = () => undefined;
    const finishVosRecording = () => undefined;
    const showInlineGuard = (after) => {
      calls.guard += 1;
      inlineGuardAction = after;
    };
    ${snippet}
    return {
      calls,
      onRootKeydown, openSettingsView, openTtlView, onShieldClick, onMenuBtn,
      state: () => ({
        inlineMode, inlineDirty, inlineGuardAction, settingsOpen,
        ttlMenuOpen, sasViewOpen, helpOpen, singlePaneView,
      }),
    };
  `);
  return factory({ calls, activeContact: () => hasContact ? contact : null });
}

function escapeEvent() {
  return {
    code: "Escape", repeat: false, target: null,
    prevented: 0, stopped: 0,
    preventDefault() { this.prevented += 1; },
    stopPropagation() { this.stopped += 1; },
  };
}

for (const twoPane of [false, true]) {
  test(`UI1 dirty Escape zachowuje formularz (twoPane=${twoPane})`, () => {
    const h = compile({ twoPane });
    const ev = escapeEvent();
    h.onRootKeydown(ev);
    assert.equal(h.calls.guard, 1);
    assert.equal(h.state().inlineMode, "edit");
    assert.equal(h.state().inlineDirty, true);
    assert.ok(h.state().inlineGuardAction);
    assert.equal(ev.prevented, 1);
    assert.equal(ev.stopped, 1);
  });
}

test("UI1 czysty Escape zachowuje dotychczasowy cancel", () => {
  const h = compile({ dirty: false });
  const ev = escapeEvent();
  h.onRootKeydown(ev);
  assert.equal(h.calls.guard, 0);
  assert.equal(h.state().inlineMode, null);
  assert.equal(h.state().inlineDirty, false);
  assert.equal(ev.prevented, 1);
  assert.equal(ev.stopped, 1);
});

for (const [name, method, flag] of [
  ["Ustawienia", "openSettingsView", "settingsOpen"],
  ["TTL", "openTtlView", "ttlMenuOpen"],
  ["SAS", "onShieldClick", "sasViewOpen"],
]) {
  test(`UI1 dirty ${name} przechodzi przez guard`, () => {
    const h = compile();
    h[method]();
    assert.equal(h.calls.guard, 1);
    assert.equal(h.state()[flag], false);
    assert.equal(h.state().inlineMode, "edit");
    assert.equal(h.state().inlineDirty, true);
  });
}

test("UI1 dirty Pomoc bez kontaktu przechodzi przez guard", () => {
  const h = compile({ hasContact: false });
  h.onMenuBtn();
  assert.equal(h.calls.guard, 1);
  assert.equal(h.state().helpOpen, false);
  assert.equal(h.state().inlineMode, "edit");
  assert.equal(h.state().inlineDirty, true);
});
