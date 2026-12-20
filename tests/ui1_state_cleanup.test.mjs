import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
function extract(name, signature, replacement) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end + 3).replace(signature, replacement).replaceAll("new Set<string>()", "new Set()");
}

test("UI1 zmiana rozmowy zamyka reakcje i zoom starego wpisu", () => {
  const fn = extract("switchTo", "function switchTo(name: string, openConversation = false): void", "function switchTo(name, openConversation = false)");
  const factory = new Function("fn", `
    let ui = null;
    let inlineMode = null;
    let inlineDirty = false;
    let sasViewOpen = false;
    let helpOpen = false;
    let ttlMenuOpen = false;
    let settingsOpen = false;
    let bearerMenuOpen = false;
    let delConfirmEntry = {};
    let menuOpen = false;
    let pendingConfirm = null;
    let pickerOpen = false;
    let mcMode = "current";
    let mcPicked = new Set();
    let mcAutoNote = null;
    let vosRecording = null;
    let emojiOpen = false;
    let activeContactName = "stary";
    let singlePaneView = "conversation";
    let twoPane = false;
    let reactPickerFor = {};
    let iosOverlayUrl = "blob:zoom";
    const cancelInline = () => { inlineMode = null; inlineDirty = false; };
    const vosAbort = () => undefined;
    const iosAbort = () => undefined;
    const iosCloseOverlay = () => { iosOverlayUrl = null; };
    const noteDraftContact = () => undefined;
    ${fn}
    return { switchTo, state: () => ({ activeContactName, reactPickerFor, iosOverlayUrl, delConfirmEntry }) };
  `);
  const h = factory(fn);
  h.switchTo("nowy", true);
  assert.equal(h.state().activeContactName, "nowy");
  assert.equal(h.state().reactPickerFor, null);
  assert.equal(h.state().iosOverlayUrl, null);
  assert.equal(h.state().delConfirmEntry, null);
});

test("UI1 pusty stan nie zostawia aktywnych widokow i transientow", () => {
  const fn = extract("renderEmptyState", "function renderEmptyState(): void", "function renderEmptyState()");
  const factory = new Function("fn", `
    let activeContactName = "stary";
    let singlePaneView = "conversation";
    let settingsOpen = true;
    let helpOpen = true;
    let ttlMenuOpen = true;
    let sasViewOpen = true;
    let bearerMenuOpen = true;
    let menuOpen = true;
    let pickerOpen = true;
    let emojiOpen = true;
    let pendingConfirm = "wipe";
    let reactPickerFor = {};
    let delConfirmEntry = {};
    let inlineMode = "edit";
    let inlineDirty = true;
    let inlineGuardAction = () => undefined;
    let iosOverlayUrl = "blob:zoom";
    let iosPreview = {};
    let vosPreview = {};
    let mcMode = "selected";
    let mcPicked = new Set(["x"]);
    let mcAutoNote = "stara";
    let ui = null;
    const cancelInline = () => { inlineMode = null; inlineDirty = false; inlineGuardAction = null; };
    const resetTransientOverlays = () => {
      menuOpen = false; bearerMenuOpen = false; emojiOpen = false; pickerOpen = false;
      pendingConfirm = null; reactPickerFor = null; delConfirmEntry = null;
      inlineGuardAction = null; iosOverlayUrl = null;
    };
    const vosAbort = () => { vosPreview = null; };
    const iosAbort = () => { iosPreview = null; };
    ${fn}
    return { renderEmptyState, state: () => ({
      activeContactName, singlePaneView, settingsOpen, helpOpen, ttlMenuOpen, sasViewOpen,
      bearerMenuOpen, menuOpen, pickerOpen, emojiOpen, pendingConfirm, reactPickerFor,
      delConfirmEntry, inlineMode, inlineDirty, inlineGuardAction, iosOverlayUrl,
      iosPreview, vosPreview, mcMode, mcPicked, mcAutoNote,
    }) };
  `);
  const h = factory(fn);
  h.renderEmptyState();
  const s = h.state();
  assert.equal(s.activeContactName, null);
  assert.equal(s.singlePaneView, "list");
  for (const key of ["settingsOpen", "helpOpen", "ttlMenuOpen", "sasViewOpen", "bearerMenuOpen", "menuOpen", "pickerOpen", "emojiOpen"]) assert.equal(s[key], false, key);
  for (const key of ["pendingConfirm", "reactPickerFor", "delConfirmEntry", "inlineMode", "inlineGuardAction", "iosOverlayUrl", "iosPreview", "vosPreview", "mcAutoNote"]) assert.equal(s[key], null, key);
  assert.equal(s.inlineDirty, false);
  assert.equal(s.mcMode, "current");
  assert.equal(s.mcPicked.size, 0);
});

test("UI1 destroy resetuje caly stan transient i widokow", async () => {
  const at = source.indexOf("export async function destroy()");
  assert.ok(at >= 0);
  const fn = source.slice(at)
    .replace("export async function destroy(): Promise<void>", "async function destroy()")
    .replaceAll("new Set<string>()", "new Set()");
  const factory = new Function("fn", `
    let apiRef = { aliases: { remove() {} }, triggers: { removeByTag() {} } };
    let aliasId = "alias";
    let menuHandle = null;
    let footerRemovedCount = 0;
    let footerHandle = { remove() { footerRemovedCount += 1; } };
    let popup = null;
    let ui = {};
    let contacts = new Map();
    let activeContactName = "aktywny";
    let inlineMode = "edit";
    let inlineDirty = true;
    let inlineSubmit = () => undefined;
    let inlineGuardAction = () => undefined;
    let lastSentAt = 0;
    let lastSentRef = {};
    const sendErrors = { clear() {} };
    // 4.7.0-dev.1: bufor dziennika ramek — destroy musi go zerowac
    let sentLogClearCount = 0;
    const sentLog = { clear() { sentLogClearCount += 1; } };
    let sentLogViewOpen = false;
    let busy = true;
    let entropyPool = {};
    let keygenAsync = {};
    let spareKeyPair = {};
    let mcMode = "selected";
    let mcPicked = new Set(["x"]);
    let mcAutoNote = "stara";
    let singlePaneView = "conversation";
    let settingsOpen = true;
    let helpOpen = true;
    let ttlMenuOpen = true;
    let sasViewOpen = true;
    let bearerMenuOpen = true;
    let menuOpen = true;
    let pickerOpen = true;
    let emojiOpen = true;
    let pendingConfirm = "wipe";
    let reactPickerFor = {};
    let delConfirmEntry = {};
    let iosOverlayUrl = "blob:zoom";
    let iosPreviewUrl = "blob:preview";
    let iosPreview = {};
    let vosPreview = {};
    let vosRecording = {};
    let bindCapturing = true;
    let sweepTimerId = 1;
    let rootResizeObserver = null;
    const window = { clearInterval() {}, removeEventListener() {} };
    const reassembly = { clear() {} };
    const pendingSends = new Map();
    const ambiguousPendingSends = { clear() {} };
    const controlEcho = { clear() {} };
    const noticedEchoes = { clear() {} };
    const removeStyle = () => undefined;
    const onRootKeydown = () => undefined;
    const onOutsideClick = () => undefined;
    const onVoiceBindKeyup = () => undefined;
    const onWindowBlur = () => undefined;
    const revokeImageUrl = () => undefined;
    const vos = { close: async () => undefined };
    const ios = { close: async () => undefined };
    let pluginLifecycleGeneration = 1;
    let pluginLifecycleActive = true;
    let pluginDestroyPromise = null;
    const vosAbort = () => { vosPreview = null; vosRecording = null; };
    const iosAbort = () => { iosPreview = null; iosPreviewUrl = null; };
    const resetTransientOverlays = () => {
      menuOpen = false; bearerMenuOpen = false; emojiOpen = false; pickerOpen = false;
      pendingConfirm = null; reactPickerFor = null; delConfirmEntry = null;
      inlineGuardAction = null; iosOverlayUrl = null;
    };
    const onCharacterStorage = () => undefined;
    const onCharacterGmcp = () => undefined;
    const resetCharacterRuntime = () => undefined;
    ${fn}
    return { destroy, sentLogClearCount: () => sentLogClearCount, state: () => ({
      ui, activeContactName, inlineMode, inlineDirty, inlineGuardAction,
      singlePaneView, settingsOpen, helpOpen, ttlMenuOpen, sasViewOpen,
      bearerMenuOpen, menuOpen, pickerOpen, emojiOpen, pendingConfirm,
      reactPickerFor, delConfirmEntry, iosOverlayUrl, iosPreview, vosPreview,
      vosRecording, bindCapturing, mcMode, mcPicked, mcAutoNote, footerRemoved: footerRemovedCount,
      sentLogViewOpen,
    }) };
  `);
  const h = factory(fn);
  await h.destroy();
  const s = h.state();
  assert.equal(s.ui, null);
  assert.equal(s.activeContactName, null);
  assert.equal(s.singlePaneView, "list");
  for (const key of ["settingsOpen", "helpOpen", "ttlMenuOpen", "sasViewOpen", "bearerMenuOpen", "menuOpen", "pickerOpen", "emojiOpen", "inlineDirty", "bindCapturing"]) assert.equal(s[key], false, key);
  for (const key of ["inlineMode", "inlineGuardAction", "pendingConfirm", "reactPickerFor", "delConfirmEntry", "iosOverlayUrl", "iosPreview", "vosPreview", "vosRecording", "mcAutoNote"]) assert.equal(s[key], null, key);
  assert.equal(s.mcMode, "current");
  assert.equal(s.mcPicked.size, 0);
  // v4.0.18: teardown footer buttona w destroy()
  assert.equal(s.footerRemoved, 1, "destroy() zdejmuje footer button dokladnie raz");
  // 4.7.0-dev.1: dziennik ramek zamkniety i wyczyszczony po destroy()
  assert.equal(s.sentLogViewOpen, false, "destroy() zamyka widok dziennika");
  assert.equal(h.sentLogClearCount(), 1, "destroy() czysci bufor dziennika dokladnie raz");
});
