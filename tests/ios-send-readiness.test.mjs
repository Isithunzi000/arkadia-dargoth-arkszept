import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import test from "node:test";

import { createIosPreviewState } from "../ios_state.js";
import { assertImageWireFit } from "../ios.js";
import { buildImageInner, telepathyCommand, whisperCommand } from "../wire.js";

const OPTS = { timeout: 20000 };
const sourcePath = process.env.ARKSZEPT_TEST_INDEX
  ? resolve(process.env.ARKSZEPT_TEST_INDEX)
  : new URL("../index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");

function functionSource(name) {
  const match = new RegExp("(?:async )?function " + name + "\\(").exec(source);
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

function optionalFunctionSource(name) {
  return source.includes(`function ${name}(`) ? functionSource(name) : "";
}

function compile(body, deps) {
  const wrapped = `function __harness() {\n${body}\n}\n`;
  const js = stripTypeScriptTypes(wrapped, { mode: "strip" });
  return new Function("deps", `${js}\nreturn __harness();`)(deps);
}

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

function validPreview(overrides = {}) {
  return {
    decoded: { rgba: new Uint8Array(4), width: 1, height: 1 },
    encoded: new Uint8Array([1, 2, 3]),
    format: 3,
    width: 16,
    height: 8,
    quality: 40,
    maxDim: 480,
    caption: "",
    lines: 1,
    gray: false,
    ...overrides,
  };
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.attrs = new Map();
    this.className = "";
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.title = "";
    this.type = "";
    this.style = {};
    this._textContent = "";
    this.classList = {
      add: (...names) => {
        const values = new Set(this.className.split(/\s+/).filter(Boolean));
        names.forEach((name) => values.add(name));
        this.className = [...values].join(" ");
      },
      toggle: (name, force) => {
        const values = new Set(this.className.split(/\s+/).filter(Boolean));
        const enabled = force === undefined ? !values.has(name) : Boolean(force);
        if (enabled) values.add(name); else values.delete(name);
        this.className = [...values].join(" ");
        return enabled;
      },
    };
  }
  set textContent(value) {
    this._textContent = String(value);
    this.children = [];
  }
  get textContent() {
    return this._textContent + this.children.map((child) => child.textContent).join("");
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  addEventListener(type, listener) {
    const list = this.listeners.get(type) || [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  dispatch(type) {
    const event = { type, target: this, currentTarget: this };
    for (const listener of this.listeners.get(type) || []) listener(event);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const className = selector.startsWith(".") ? selector.slice(1) : null;
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (className && child.className.split(/\s+/).includes(className)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

const document = {
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (text) => ({ textContent: String(text), parentNode: null, children: [], className: "" }),
};

function makeButton(className, label, title = "") {
  const button = new FakeElement("button");
  button.className = className;
  button.type = "button";
  button.textContent = label;
  button.title = title;
  return button;
}

function contactFixture() {
  return {
    name: "KontaktTest",
    bearer: "szept",
    dative: "KontaktowiTest",
    genitive: "KontaktuTest",
    encryptOut: true,
    history: [],
    unseenCount: 0,
  };
}

function uiHarness() {
  const iosSt = createIosPreviewState();
  const history = new FakeElement("div");
  const contact = contactFixture();
  const calls = { send: 0, statuses: [] };
  const body = `
    let iosPreview = null;
    let iosEncoding = false;
    let iosPreviewUrl = null;
    let contact = deps.contact;
    const history = deps.history;
    const document = deps.document;
    const makeButton = deps.makeButton;
    const URL = { revokeObjectURL: () => undefined };
    const ui = { history };
    const apiRef = {};
    const iosSt = deps.iosSt;
    const activeContact = () => contact;
    const captureCharacterOperation = (c) => c ? { context: {}, contact: c, lifecycle: 1 } : null;
    const bearerOf = (c) => c.bearer;
    const ios = { createImageUrl: () => "blob:podglad" };
    const imagePreviewLabel = () => "podglad";
    const iosEta = () => "~1 s";
    const IMG_NOTE_PROCESSING = "przetwarzanie";
    const IMG_NOTE_GRAY = "szarosc";
    const IMG_NOTE_SEND_WAIT = "czekaj";
    const setRenderFocusKey = () => undefined;
    const iosReencodeGray = async () => undefined;
    const iosCooldownLeft = () => 0;
    const sendIosPreview = async () => { deps.calls.send += 1; };
    const iosSyncMirror = () => { iosPreview = iosSt.preview; iosEncoding = iosSt.encoding; };
    const renderHistory = () => undefined;
    const applyScrollForActive = () => undefined;
    const setStatus = (...args) => { deps.calls.statuses.push(args); };
    const mcMode = "current";
    ${optionalFunctionSource("clearIosPreviewUrl")}
    ${optionalFunctionSource("iosPreviewUrlFor")}
    ${optionalFunctionSource("iosSendOperation")}
    ${optionalFunctionSource("iosSendDisabled")}
    ${functionSource("renderIosPreview")}
    return {
      renderIosPreview,
      sync() { iosSyncMirror(); },
      history,
      setContact(value) { contact = value; },
    };
  `;
  return {
    ...compile(body, { iosSt, history, contact, calls, document, makeButton }),
    iosSt,
    calls,
  };
}

function sendHarness() {
  const iosSt = createIosPreviewState();
  const contact = contactFixture();
  const calls = { transport: 0, cooldown: 0, statuses: [], operations: 0, commands: [] };
  const gate = deferred();
  const body = `
    let iosPreview = null;
    let iosPreviewUrl = null;
    let contact = deps.contact;
    const iosSt = deps.iosSt;
    const URL = { revokeObjectURL: () => undefined };
    const ui = { history: {} };
    const apiRef = {};
    const activeContactName = contact.name;
    const activeContact = () => contact;
    const captureCharacterOperation = (c) => {
      deps.calls.operations += 1;
      return c ? { context: {}, contact: c, lifecycle: 1 } : null;
    };
    const characterOperationCurrent = () => true;
    const bearerOf = (c) => c.bearer;
    const setStatus = (...args) => { deps.calls.statuses.push(args); };
    const iosCooldownLeft = () => 0;
    const loadTtlSec = () => null;
    const imageLabelText = () => "obraz";
    const HISTORY_CAP = 20;
    const pushCapped = (history, entry) => { history.push(entry); };
    const revokeImageUrl = () => undefined;
    const iosSyncMirror = () => { iosPreview = iosSt.preview; };
    const isWindowOpen = () => false;
    const renderHistory = () => undefined;
    const scrollHistoryToBottom = () => undefined;
    const renderBackBadge = () => undefined;
    const renderNewBelow = () => undefined;
    const renderContactList = () => undefined;
    const sendMulticastLeg = async (_host, _recipient, entry, leg, _inner, forceBearer) => {
      deps.calls.transport += 1;
      const selectedBearer = forceBearer || bearerOf(contact);
      deps.calls.commands.push(bearerCommandFor(selectedBearer, contact, "PAYLOAD"));
      leg.status = "wyslano";
      await deps.gate.promise;
    };
    const TELEPATHY_MAX_LINES = 2;
    const iosCooldownStart = async () => { deps.calls.cooldown += 1; return true; };
    const humanizeSealReason = () => "blad";
    const renderImgGate = () => undefined;
    const appendHistory = (c, entry) => { c.history.push(entry); };
    const buildImageInner = deps.buildImageInner;
    const assertImageWireFit = deps.assertImageWireFit;
    const telepathyCommand = deps.telepathyCommand;
    const whisperCommand = deps.whisperCommand;
    ${functionSource("normalizeComposerText")}
    ${functionSource("bearerCommandFor")}
    ${functionSource("missingForms")}
    ${functionSource("gateForms")}
    ${optionalFunctionSource("clearIosPreviewUrl")}
    ${optionalFunctionSource("iosSendOperation")}
    ${optionalFunctionSource("iosSendDisabled")}
    ${functionSource("sendIosPreview")}
    return {
      sendIosPreview,
      sync() { iosSyncMirror(); },
      setContact(value) { contact = value; },
    };
  `;
  return {
    ...compile(body, {
      iosSt, contact, calls, gate, buildImageInner, assertImageWireFit,
      telepathyCommand, whisperCommand,
    }),
    iosSt,
    contact,
    calls,
    gate,
  };
}

function publishReady(harness, overrides = {}) {
  const gen = harness.iosSt.beginPick();
  assert.equal(harness.iosSt.publishFinal(gen, validPreview(overrides)), true);
  harness.sync();
  return gen;
}

test("5.11 sam podpis nie odblokowuje Wyslij podczas przetwarzania", OPTS, () => {
  const h = uiHarness();
  const gen = h.iosSt.beginPick();
  h.iosSt.publishProvisional(gen, validPreview({ provisional: true }));
  h.sync();
  h.renderIosPreview();
  const send = h.history.querySelector(".arkszept-ios-send");
  const caption = h.history.querySelector(".arkszept-ios-caption");
  assert.equal(send.disabled, true);
  caption.value = "sam podpis";
  caption.dispatch("input");
  assert.equal(send.disabled, true, "podpis nie zastępuje finalnego obrazu");
  assert.equal(h.calls.send, 0);
});

test("5.11 klik natychmiast blokuje przycisk przed pierwszym await", OPTS, () => {
  const h = uiHarness();
  publishReady(h);
  h.renderIosPreview();
  const send = h.history.querySelector(".arkszept-ios-send");
  assert.equal(send.disabled, false);
  send.dispatch("click");
  assert.equal(send.disabled, true);
  assert.equal(h.calls.send, 1);
});

test("5.11 final wymaga niepustych bajtow, formatu i poprawnych wymiarow", OPTS, () => {
  const invalid = [
    null,
    validPreview({ encoded: new Uint8Array() }),
    validPreview({ encoded: [1, 2, 3] }),
    validPreview({ format: 1 }),
    validPreview({ width: 0 }),
    validPreview({ height: Number.NaN }),
  ];
  for (const candidate of invalid) {
    const st = createIosPreviewState();
    const gen = st.beginPick();
    assert.equal(st.publishFinal(gen, candidate), false);
    assert.equal(st.canSend(), false);
    assert.equal(st.snapshot(), null);
  }
});

test("5.11 gotowosc wymaga zgodnej generacji i wersji podgladu", OPTS, () => {
  const st = createIosPreviewState();
  const gen = st.beginPick();
  assert.equal(st.publishFinal(gen, validPreview()), true);
  assert.equal(st.preview.generation, gen);
  assert.ok(Number.isSafeInteger(st.preview.revision));
  const currentGeneration = st.preview.generation;
  st.preview.generation = currentGeneration + 1;
  assert.equal(st.canSend(), false);
  assert.equal(st.snapshot(), null);
});

test("5.11 stare pole podpisu nie zmienia nowszego podgladu", OPTS, () => {
  const st = createIosPreviewState();
  const firstGen = st.beginPick();
  st.publishFinal(firstGen, validPreview({ caption: "pierwszy" }));
  const oldOwner = st.preview;
  const secondGen = st.beginPick();
  st.publishFinal(secondGen, validPreview({ caption: "drugi" }));
  assert.equal(st.updateCaption(oldOwner, "stara edycja"), false);
  assert.equal(st.preview.caption, "drugi");
  assert.equal(st.updateCaption(st.preview, "aktualna edycja"), true);
  assert.equal(st.preview.caption, "aktualna edycja");
});

test("5.11 migawka kopiuje payload zamiast dzielic zmienny Uint8Array", OPTS, () => {
  const st = createIosPreviewState();
  const gen = st.beginPick();
  const original = new Uint8Array([1, 2, 3]);
  st.publishFinal(gen, validPreview({ encoded: original }));
  const snapshot = st.snapshot();
  assert.ok(snapshot);
  original[0] = 99;
  assert.equal(snapshot.encoded[0], 1);
  snapshot.encoded[1] = 88;
  assert.equal(st.preview.encoded[1], 2);
});

test("5.11 brak szyfrowania lub odbiorcy oznacza zero operacji transportu", OPTS, async () => {
  const unencrypted = sendHarness();
  publishReady(unencrypted);
  unencrypted.contact.encryptOut = false;
  const pending = unencrypted.sendIosPreview();
  await new Promise((resolve) => setImmediate(resolve));
  unencrypted.gate.resolve();
  await pending;
  assert.equal(unencrypted.calls.transport, 0, "obraz wymaga aktywnego szyfrowania");

  const noRecipient = sendHarness();
  publishReady(noRecipient);
  noRecipient.setContact(null);
  await noRecipient.sendIosPreview();
  noRecipient.gate.resolve();
  assert.equal(noRecipient.calls.transport, 0, "brak aktualnego odbiorcy");
});

test("5.11 brak form kontaktu blokuje obraz przed transportem", OPTS, async () => {
  const h = sendHarness();
  publishReady(h);
  h.contact.dative = "";
  const pending = h.sendIosPreview();
  await new Promise((resolve) => setImmediate(resolve));
  const transportCalls = h.calls.transport;
  h.gate.resolve();
  await pending;
  assert.equal(transportCalls, 0, "pusty celownik nie moze trafic na drut");
  assert.equal(h.calls.cooldown, 0, "odrzucony obraz nie uruchamia blokady czasowej");
  const image = h.contact.history.find((entry) => entry.image);
  assert.equal(image?.status, "nie-wyslano");
  assert.ok(h.calls.statuses.some(([text, kind]) =>
    kind === "error" && text.includes("Brakuje form dla KontaktTest: celownik (wysyłka obrazu)")
  ));
});

test("5.12 obraz zachowuje nosnik wpisu, komendy i ikony", OPTS, async () => {
  for (const bearer of ["telepatia", "szept"]) {
    const h = sendHarness();
    h.contact.bearer = bearer;
    publishReady(h);
    const pending = h.sendIosPreview();
    await new Promise((resolve) => setImmediate(resolve));
    h.gate.resolve();
    await pending;
    const image = h.contact.history.find((entry) => entry.image);
    assert.equal(image?.bearer, bearer, "wpis obrazu zachowuje nosnik kontaktu");
    assert.equal(h.calls.transport, 1);
    assert.equal(h.calls.commands.length, 1);
    assert.match(h.calls.commands[0], bearer === "telepatia"
      ? /^pomysl do KontaktuTest PAYLOAD$/
      : /^szepnij KontaktowiTest PAYLOAD$/);
  }
  const render = functionSource("renderHistory");
  assert.match(render, /e\.bearer === "telepatia"/);
  assert.match(render, /swIcon\("telepathy"\)/, "wpis telepatii ma widoczna ikone nosnika");
});

test("5.11 dwa wywolania tworza najwyzej jedna operacje", OPTS, async () => {
  const h = sendHarness();
  publishReady(h);
  const first = h.sendIosPreview();
  const second = h.sendIosPreview();
  assert.equal(h.calls.transport, 1);
  h.gate.resolve();
  await Promise.all([first, second]);
  assert.equal(h.calls.transport, 1);
  assert.equal(h.contact.history.length, 1);
});

test("5.11 clear uniewaznia stary final przed jakimkolwiek transportem", OPTS, async () => {
  const h = sendHarness();
  publishReady(h);
  const stale = h.iosSt.snapshot();
  assert.ok(stale);
  h.iosSt.clear();
  h.sync();
  assert.equal(h.iosSt.canSend(), false);
  assert.equal(h.iosSt.snapshot(), null);
  await h.sendIosPreview();
  assert.equal(h.calls.transport, 0);
  h.gate.resolve();
});
