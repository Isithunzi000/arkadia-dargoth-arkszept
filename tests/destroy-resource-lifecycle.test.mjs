import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { IOS_RUNG_TIMEOUT_MS, validateImageRungGeometry, withIosTimeout } from "../ios.js";

const OPTS = { timeout: 20000 };
const sourcePath = process.env.ARKSZEPT_TEST_INDEX
  ? resolve(process.env.ARKSZEPT_TEST_INDEX)
  : new URL("../index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");

function functionSource(name, required = true) {
  const match = new RegExp("(?:async )?function " + name + "\\(").exec(source);
  if (!match && !required) return "";
  assert.ok(match, `brak funkcji ${name}`);
  const open = source.indexOf("{", match.index);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, i + 1);
    }
  }
  assert.fail(`niezamknieta funkcja ${name}`);
}

function compile(body, deps) {
  const wrapped = `function __harness() {\n${body}\n}\n`;
  const js = stripTypeScriptTypes(wrapped, { mode: "strip" });
  return new Function("deps", `${js}\nreturn __harness();`)(deps);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

function lifecycleHarness({ popupGate = null } = {}) {
  const counts = {
    menu: 0, footer: 0, alias: 0, triggers: 0, intervals: 0,
    vosClose: 0, iosClose: 0, popupClose: 0, commands: 0, content: 0, imageRevoke: 0,
  };
  const handles = [];
  let popupOptions = null;
  const api = {
    ui: {
      async registerPersistentPopup(options) {
        popupOptions = options;
        const handle = {
          isOpen: true,
          onClose() {},
          close() { this.isOpen = false; counts.popupClose += 1; },
        };
        handles.push(handle);
        if (popupGate) await popupGate.promise;
        return handle;
      },
      addPopupMenuEntry() { counts.menu += 1; return { remove() {} }; },
      registerFooterButton() { counts.footer += 1; return { remove() {} }; },
    },
    aliases: { register() { counts.alias += 1; return "alias"; }, remove() {} },
    triggers: { register() { counts.triggers += 1; }, removeByTag() {} },
    events: { on() {}, off() {} },
    command: { async send() { counts.commands += 1; } },
  };
  const context = Object.freeze({ name: "PostacTestowa", prefix: "PostacTestowa:", generation: 1 });
  const deps = {
    apiRef: null,
    pluginLifecycleGeneration: 0,
    pluginLifecycleActive: false,
    pluginDestroyPromise: null,
    contacts: new Map(),
    sendErrors: { clear() {} },
    sentLog: { clear() {}, append() {} },
    sentLogViewOpen: false,
    characterContext: { capture: () => context, isCurrent: (token) => token === context },
    popup: null, menuHandle: null, footerHandle: null, aliasId: null,
    enterSends: false,
    loadEnterSends: () => false,
    syncCharacterContext: () => false,
    resetCharacterRuntime: () => undefined,
    loadContacts: () => undefined,
    buildContent: async () => { counts.content += 1; return {}; },
    POPUP_ID: "arkszept-test", PLUGIN_VERSION: "0.0.0-test",
    ALIAS_REGEX: /test/, TAG: "test",
    INCOMING_RE: /x/, ECHO_RE: /x/, TELEPATHY_ECHO_RE: /x/,
    TELEPATHY_REMOTE_RE: /x/, TELEPATHY_LOCAL_RE: /x/, ERR_WHISPER_RE: /x/,
    ERR_TELEPATHY_RE: /x/, ERR_TELEPATHY_OFFLINE_RE: /x/, ERR_TELEPATHY_INACTIVE_RE: /x/,
    handleIncoming: () => null, handleEcho: () => null,
    handleIncomingTeleRemote: () => null, handleIncomingTeleLocal: () => null,
    handleSendError: () => null,
    onCharacterStorage: () => undefined, onCharacterGmcp: () => undefined,
    sweepExpired: () => undefined,
    window: {
      addEventListener() {}, removeEventListener() {},
      setInterval() { counts.intervals += 1; return 77; },
      clearInterval() {}, clearTimeout() {},
    },
    sweepTimerId: null,
    removeStyle: () => undefined,
    reassembly: { clear() {} }, pendingSends: new Map(),
    ambiguousPendingSends: { clear() {} }, controlEcho: { clear() {} }, noticedEchoes: { clear() {} },
    resetTransientOverlays: () => undefined,
    vosAbort: () => undefined, iosAbort: () => undefined,
    vos: { async close() { counts.vosClose += 1; } },
    ios: { async close() { counts.iosClose += 1; } },
    ui: null, activeContactName: null,
    iosPreviewUrl: null, iosOverlayUrl: null,
    revokeImageUrl: (entry) => {
      if (!entry.image?.url) return;
      entry.image.url = undefined;
      counts.imageRevoke += 1;
    },
    inlineMode: null, inlineDirty: false, inlineSubmit: null, inlineGuardAction: null,
    lastSentAt: 0, lastSentRef: null, busy: false,
    mcMode: "current", mcPicked: new Set(), mcAutoNote: null,
    lastClientCloseAt: 0, selfCloseInProgress: false,
    singlePaneView: "list", settingsOpen: false, helpOpen: false,
    ttlMenuOpen: false, sasViewOpen: false, bindCapturing: false,
    rootResizeObserver: null,
    onRootKeydown: () => undefined, onOutsideClick: () => undefined,
    onVoiceBindKeyup: () => undefined, onWindowBlur: () => undefined,
  };
  const body = `
    let {
      apiRef, pluginLifecycleGeneration, pluginLifecycleActive, pluginDestroyPromise,
      contacts, sendErrors, sentLog, sentLogViewOpen, characterContext, popup, menuHandle, footerHandle, aliasId, enterSends,
      loadEnterSends, syncCharacterContext, resetCharacterRuntime, loadContacts,
      buildContent, POPUP_ID, PLUGIN_VERSION, ALIAS_REGEX, TAG,
      INCOMING_RE, ECHO_RE, TELEPATHY_ECHO_RE, TELEPATHY_REMOTE_RE, TELEPATHY_LOCAL_RE,
      ERR_WHISPER_RE, ERR_TELEPATHY_RE, ERR_TELEPATHY_OFFLINE_RE, ERR_TELEPATHY_INACTIVE_RE,
      handleIncoming, handleEcho, handleIncomingTeleRemote, handleIncomingTeleLocal, handleSendError,
      onCharacterStorage, onCharacterGmcp, sweepExpired, window, sweepTimerId,
      removeStyle, reassembly, pendingSends, ambiguousPendingSends, controlEcho, noticedEchoes,
      resetTransientOverlays, vosAbort, iosAbort, vos, ios, ui, activeContactName,
      iosPreviewUrl, iosOverlayUrl, revokeImageUrl, inlineMode, inlineDirty, inlineSubmit,
      inlineGuardAction, lastSentAt, lastSentRef, busy, mcMode, mcPicked, mcAutoNote,
      lastClientCloseAt, selfCloseInProgress, singlePaneView, settingsOpen, helpOpen,
      ttlMenuOpen, sasViewOpen, bindCapturing, rootResizeObserver, onRootKeydown,
      onOutsideClick, onVoiceBindKeyup, onWindowBlur,
    } = deps;
    ${functionSource("captureCharacterContext")}
    ${functionSource("characterContextIsCurrent")}
    ${functionSource("captureCharacterOperation")}
    ${functionSource("characterOperationCurrent")}
    ${functionSource("init").replace("export async function init", "async function init")}
    ${functionSource("destroy").replace("export async function destroy", "async function destroy")}
    return {
      init, destroy, captureCharacterOperation, characterOperationCurrent,
      state: () => ({ apiRef, popup, pluginLifecycleGeneration, pluginLifecycleActive }),
      contacts,
    };
  `;
  return { ...compile(body, deps), api, counts, handles, popupOptions: () => popupOptions };
}

test("destroy podczas rejestracji okna nie dopuszcza poznej inicjalizacji zasobow", OPTS, async () => {
  const gate = deferred();
  const h = lifecycleHarness({ popupGate: gate });
  const initializing = h.init(h.api);
  await flush();
  const destroying = h.destroy();
  gate.resolve();
  await Promise.all([initializing, destroying]);
  assert.equal(h.counts.popupClose, 1, "pozno zarejestrowane okno zostaje zamkniete");
  assert.equal(h.counts.menu, 0);
  assert.equal(h.counts.footer, 0);
  assert.equal(h.counts.alias, 0);
  assert.equal(h.counts.triggers, 0);
  assert.equal(h.counts.intervals, 0);
  assert.equal(h.state().apiRef, null);
});

test("pozny createContent po destroy nie buduje interfejsu", OPTS, async () => {
  const gate = deferred();
  const h = lifecycleHarness({ popupGate: gate });
  const starting = h.init(h.api);
  await flush();
  await h.destroy();
  const content = await h.popupOptions().createContent();
  assert.equal(h.counts.content, 0, "po destroy fabryka nie moze tworzyc nowego UI");
  assert.equal(content, "", "pozna fabryka zwraca wylacznie pusta zawartosc");
  gate.resolve();
  await starting;
});

test("operacja z poprzedniego uruchomienia jest nieaktualna po reinit tej samej postaci", OPTS, async () => {
  const h = lifecycleHarness();
  await h.init(h.api);
  const oldOperation = h.captureCharacterOperation();
  assert.equal(h.characterOperationCurrent(oldOperation), true);
  await h.destroy();
  await h.init(h.api);
  assert.equal(h.characterOperationCurrent(oldOperation), false);
  assert.equal(h.counts.commands, 0);
});

test("rownolegle i powtorzone destroy zamyka adaptery dokladnie raz", OPTS, async () => {
  const h = lifecycleHarness();
  await h.init(h.api);
  await Promise.all([h.destroy(), h.destroy()]);
  await h.destroy();
  assert.equal(h.counts.vosClose, 1);
  assert.equal(h.counts.iosClose, 1);
  assert.equal(h.counts.commands, 0);
});

test("wielokrotne destroy zwalnia URL historii dokladnie raz", OPTS, async () => {
  const h = lifecycleHarness();
  await h.init(h.api);
  h.contacts.set("KontaktTestowy", {
    history: [{ image: { url: "blob:destroy" } }],
  });
  await Promise.all([h.destroy(), h.destroy()]);
  await h.destroy();
  assert.equal(h.counts.imageRevoke, 1);
});

function operationHarness() {
  const context = Object.freeze({ name: "PostacTestowa", prefix: "PostacTestowa:", generation: 1 });
  const deps = {
    pluginLifecycleGeneration: 1,
    pluginLifecycleActive: true,
    contacts: new Map(),
    sendErrors: { clear() {} },
    sentLog: { clear() {}, append() {} },
    sentLogViewOpen: false,
    characterContext: { capture: () => context, isCurrent: (token) => token === context },
  };
  const body = `
    let { pluginLifecycleGeneration, pluginLifecycleActive, contacts, characterContext } = deps;
    ${functionSource("captureCharacterContext")}
    ${functionSource("characterContextIsCurrent")}
    ${functionSource("captureCharacterOperation")}
    ${functionSource("characterOperationCurrent")}
    return {
      captureCharacterOperation, characterOperationCurrent, contacts, characterContext,
      reinitialize() { pluginLifecycleGeneration += 1; pluginLifecycleActive = true; },
    };
  `;
  return compile(body, deps);
}

test("pozny zapis TTL z poprzedniego uruchomienia nie konczy sie sukcesem", OPTS, async () => {
  const h = operationHarness();
  const gate = deferred();
  const body = `
    const { captureCharacterOperation, characterOperationCurrent, characterContext, gate } = deps;
    ${functionSource("captureCharacterContext")}
    ${functionSource("characterContextIsCurrent")}
    const ttlKey = (name) => "ttl:" + name;
    const checkedStorage = { remove: async () => true, set: () => gate.promise };
    ${functionSource("saveTtlSec")}
    return saveTtlSec("KontaktTestowy", 30);
  `;
  const pending = compile(body, { ...h, gate });
  h.reinitialize();
  gate.resolve(true);
  assert.equal(await pending, false);
});

test("pozny DELETE po reinit nie wysyla i nie publikuje lokalnego skutku", OPTS, async () => {
  const h = operationHarness();
  const sealGate = deferred();
  const entry = { counter: 7 };
  const contact = {
    name: "KontaktTestowy", characterGeneration: 1, history: [entry],
    machine: { session: { active: true, seal: () => sealGate.promise } },
  };
  h.contacts.set(contact.name, contact);
  const calls = { send: 0, remove: 0, status: 0 };
  const body = `
    let apiRef = {};
    const deletingEntries = new Set();
    const {
      captureCharacterOperation, characterOperationCurrent, contacts, calls,
    } = deps;
    const gateForms = () => true;
    const bearerOf = () => "szept";
    const buildDeleteInner = () => new Uint8Array([1]);
    const msgIdOfMsgFrame = () => "AAA";
    const registerControlEcho = () => 1;
    let lastSentAt = 0;
    let lastSentRef = null;
    const sendFrameLines = async () => {
      calls.send += 1;
      return { ok: true, status: "wyslano", sentLines: 1, totalLines: 1 };
    };
    const removeEntry = () => { calls.remove += 1; contact.history = []; };
    const setStatus = () => { calls.status += 1; };
    const sealErrorMessage = String;
    const humanizeSealReason = String;
    const controlEcho = { discard() {} };
    const ctlKey = (id) => id;
    const contact = contacts.get("KontaktTestowy");
    ${functionSource("doDeleteRemote")}
    return doDeleteRemote(contact, contact.history[0]);
  `;
  const pending = compile(body, { ...h, contact, calls });
  await flush();
  h.reinitialize();
  sealGate.resolve({ ok: true, frame: new Uint8Array([1]) });
  await pending;
  assert.equal(calls.send, 0);
  assert.equal(calls.remove, 0);
  assert.equal(calls.status, 0);
  assert.equal(contact.history.length, 1);
});

test("wszystkie operacje kontrolne maja migawke cyklu zycia, a reset czysci delete", OPTS, () => {
  for (const name of [
    "doPairClick", "doAcceptClick", "doRejectClick", "doUnpairClick", "doResetNotifyClick",
    "runWipe", "doDeleteRemote", "mcDeleteLeg", "sendReactionQueued",
  ]) {
    const body = functionSource(name);
    assert.match(body, /captureCharacterOperation/, `${name}: brak migawki operacji`);
    assert.match(body, /characterOperationCurrent/, `${name}: brak kontroli po await`);
  }
  assert.match(functionSource("resetCharacterRuntime"), /deletingEntries\.clear\(\)/);
  assert.match(functionSource("renderTtlView"), /captureCharacterOperation/);
  assert.match(functionSource("renderTtlView"), /characterOperationCurrent/);
});

function vosHarness() {
  const calls = [];
  const gates = [1, 2, 3].map(() => deferred());
  const deps = {
    vosQueue: [], vosPlaying: false, vosPlaybackGeneration: 0,
    ui: null,
    vos: {},
    playDietBits: (bits) => {
      const id = bits[0];
      calls.push(id);
      return gates[id - 1].promise;
    },
    setStatus: () => undefined,
    captureCharacterOperation: (c) => ({ contact: c }),
    characterOperationCurrent: () => true,
    reassembly: { clear() {} }, pendingSends: new Map(),
    ambiguousPendingSends: { clear() {} }, controlEcho: { clear() {} }, noticedEchoes: { clear() {} },
    sendErrors: { clear() {} },
    sentLog: { clear() {}, append() {} },
    sentLogViewOpen: false,
    window: { clearTimeout() {}, clearInterval() {} },
    iosCooldownTimer: null, vosCooldownTimer: null,
    vosAbort: () => undefined, iosAbort: () => undefined,
    resetTransientOverlays: () => undefined,
    contacts: new Map(), activeContactName: null,
    draftContactName: null, draftVersion: 0, claimedDrafts: new Set(),
    inlineMode: null, inlineDirty: false, inlineSubmit: null, inlineGuardAction: null,
    lastSentAt: 0, lastSentRef: null, busy: false,
    mcMode: "current", mcPicked: new Set(), mcAutoNote: null, listSearch: "",
    deletingEntries: new Set(),
    revokeImageUrl: () => undefined,
    VOS_QUEUE_CAP: 4, loadVoiceAutoplay: () => true, appendHistory: () => undefined,
  };
  const body = `
    let {
      vosQueue, vosPlaying, vosPlaybackGeneration, ui, vos, playDietBits, setStatus,
      captureCharacterOperation, characterOperationCurrent,
      reassembly, pendingSends, ambiguousPendingSends, controlEcho, noticedEchoes, sendErrors, sentLog, sentLogViewOpen, window,
      iosCooldownTimer, vosCooldownTimer, vosAbort, iosAbort, resetTransientOverlays,
      contacts, activeContactName, draftContactName, draftVersion, claimedDrafts,
      inlineMode, inlineDirty, inlineSubmit, inlineGuardAction, lastSentAt, lastSentRef,
      busy, mcMode, mcPicked, mcAutoNote, listSearch, deletingEntries, revokeImageUrl,
      VOS_QUEUE_CAP, loadVoiceAutoplay, appendHistory,
    } = deps;
    ${functionSource("vosPlayEntry")}
    ${functionSource("vosPump")}
    ${functionSource("vosEnqueue")}
    ${functionSource("resetCharacterRuntime")}
    return { vosPump, vosEnqueue, resetCharacterRuntime, vosQueue };
  `;
  return { ...compile(body, deps), calls, gates };
}

test("stary vosPump nie konsumuje nowej kolejki i nie zmienia jej stanu", OPTS, async () => {
  const h = vosHarness();
  const entry = (id) => ({ id, voice: { codecId: 6, bitstream: new Uint8Array([id]) } });
  const contact = { name: "KontaktTestowy", voiceMuted: false, history: [] };
  h.vosQueue.push({ c: contact, e: entry(1) });
  const first = h.vosPump();
  await flush();
  h.resetCharacterRuntime();
  h.vosEnqueue(contact, entry(2), true);
  await flush();
  h.vosQueue.push({ c: contact, e: entry(3) });
  h.gates[0].resolve();
  await first;
  await flush();
  const afterOldPlayback = [...h.calls];
  h.gates[1].resolve();
  await flush();
  h.gates[2].resolve();
  await flush();
  assert.deepEqual(afterOldPlayback, [1, 2], "trzeci element czeka na odtwarzanie z aktualnej generacji");
  assert.deepEqual(h.calls, [1, 2, 3]);
});

function iosWorkerHarness({ fetchGate = null } = {}) {
  const workers = [];
  const revoked = [];
  class FakeWorker {
    constructor(url) {
      this.url = url;
      this.messages = [];
      this.terminated = 0;
      this.onmessage = null;
      this.onerror = null;
      workers.push(this);
    }
    postMessage(message) { this.messages.push(message); }
    terminate() { this.terminated += 1; }
  }
  class FakeURL {
    constructor(path, base) { this.href = new URL(path, base).href; }
    static createObjectURL() { return "blob:worker-test"; }
    static revokeObjectURL(url) { revoked.push(url); }
  }
  const context2d = {
    putImageData() {}, drawImage() {},
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  };
  const deps = {
    Worker: FakeWorker,
    fetch: async () => {
      if (fetchGate) await fetchGate.promise;
      return { text: async () => "export default Module;" };
    },
    URL: FakeURL,
    Blob,
    ImageData: class ImageData { constructor(data) { this.data = data; } },
    document: { createElement: () => ({ getContext: () => context2d }) },
    createImageBitmap: async () => { throw new Error("nieuzywane"); },
    AVIF_WASM_B64: "",
    wasmFromB64: () => new Uint8Array([1]),
    IMAGE_FORMAT_AVIF: 1,
    IMAGE_FORMAT_WEBP: 0,
    WORKER_DISPATCH: "",
    validateImageRungGeometry,
    withIosTimeout,
    IOS_RUNG_TIMEOUT_MS,
  };
  const adapterSource = functionSource("createWebIosAdapter")
    .replaceAll("import.meta.url", "'https://example.invalid/index.js'");
  const body = `
    const {
      Worker, fetch, URL, Blob, ImageData, document, createImageBitmap,
      AVIF_WASM_B64, wasmFromB64, IMAGE_FORMAT_AVIF, IMAGE_FORMAT_WEBP, WORKER_DISPATCH,
      validateImageRungGeometry, withIosTimeout, IOS_RUNG_TIMEOUT_MS,
    } = deps;
    ${functionSource("exactArrayBuffer", false)}
    ${adapterSource}
    return createWebIosAdapter();
  `;
  return { adapter: compile(body, deps), workers, revoked };
}

test("close workera konczy pending, zwalnia URL i jest idempotentne", OPTS, async () => {
  const h = iosWorkerHarness();
  const pending = h.adapter.encodeImage(
    { rgba: new Uint8Array(16), width: 2, height: 2 }, 2, 80, 1
  );
  let rejections = 0;
  pending.catch(() => { rejections += 1; });
  await flush();
  assert.equal(h.workers.length, 1);
  const worker = h.workers[0];
  worker.onmessage({ data: { type: "ready" } });
  await flush();
  assert.equal(worker.messages.filter((m) => m.type === "encode").length, 1);
  assert.equal(typeof h.adapter.close, "function", "adapter musi udostepniac wspolne close");
  await h.adapter.close();
  await assert.rejects(pending, /zamkni/);
  await flush();
  assert.equal(worker.terminated, 1);
  assert.deepEqual(h.revoked, ["blob:worker-test"]);
  assert.equal(rejections, 1);
  worker.onmessage?.({ data: { type: "encoded", id: "1", buf: new Uint8Array([1]).buffer } });
  await h.adapter.close();
  assert.equal(worker.terminated, 1);
  assert.equal(h.revoked.length, 1);
  assert.equal(rejections, 1);
});

test("close przed ready konczy utworzony worker i oczekujaca inicjalizacje", OPTS, async () => {
  const h = iosWorkerHarness();
  const pending = h.adapter.encodeImage(
    { rgba: new Uint8Array(16), width: 2, height: 2 }, 2, 80, 1
  );
  pending.catch(() => undefined);
  await flush();
  assert.equal(h.workers.length, 1);
  const worker = h.workers[0];
  assert.equal(worker.messages.some((m) => m.type === "init"), true);
  await h.adapter.close();
  await assert.rejects(pending, /zamkni/);
  assert.equal(worker.terminated, 1, "worker nie moze zostac aktywny po close przed ready");
  assert.deepEqual(h.revoked, ["blob:worker-test"]);
  worker.onmessage?.({ data: { type: "ready" } });
  await h.adapter.close();
  assert.equal(worker.terminated, 1);
  assert.equal(h.revoked.length, 1);
});

test("close podczas pobierania workera uniewaznia pozny boot bez fallbacku", OPTS, async () => {
  const fetchGate = deferred();
  const h = iosWorkerHarness({ fetchGate });
  const pending = h.adapter.encodeImage(
    { rgba: new Uint8Array(16), width: 2, height: 2 }, 2, 80, 1
  );
  pending.catch(() => undefined);
  await flush();
  assert.equal(typeof h.adapter.close, "function", "adapter musi udostepniac wspolne close");
  await h.adapter.close();
  fetchGate.resolve();
  await assert.rejects(pending, /zamkni/);
  await flush();
  assert.equal(h.workers.length, 0, "pozny fetch nie moze utworzyc nowego workera");
  assert.equal(h.revoked.length, 0);
});
