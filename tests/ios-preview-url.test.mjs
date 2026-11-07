import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import test from "node:test";

import { createIosPreviewState } from "../ios_state.js";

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

function preview(byte, overrides = {}) {
  return {
    decoded: { rgba: new Uint8Array(4), width: 1, height: 1 },
    encoded: new Uint8Array([byte, 2, 3]),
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
  set src(value) { this.setAttribute("src", value); }
  get src() { return this.getAttribute("src") || ""; }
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

function harness() {
  const iosSt = createIosPreviewState();
  const history = new FakeElement("div");
  const calls = { created: [], revoked: [], statuses: [] };
  let sequence = 0;
  const body = `
    let iosPreview = null;
    let iosEncoding = false;
    let iosPreviewUrl = null;
    const contact = { name: "KontaktTest", bearer: "szept", encryptOut: true };
    const history = deps.history;
    const document = deps.document;
    const makeButton = deps.makeButton;
    const URL = deps.URL;
    const ui = { history };
    const iosSt = deps.iosSt;
    const activeContact = () => contact;
    const captureCharacterOperation = (c) => c ? { context: {}, contact: c, lifecycle: 1 } : null;
    const bearerOf = (c) => c.bearer;
    const ios = {
      createImageUrl(bytes) {
        deps.calls.created.push(bytes[0]);
        deps.sequence += 1;
        return "blob:obraz-" + bytes[0] + "-" + deps.sequence;
      },
    };
    const imagePreviewLabel = () => "podglad";
    const iosEta = () => "~1 s";
    const IMG_NOTE_PROCESSING = "przetwarzanie";
    const IMG_NOTE_GRAY = "szarosc";
    const IMG_NOTE_SEND_WAIT = "czekaj";
    const setRenderFocusKey = () => undefined;
    const iosReencodeGray = async () => undefined;
    const iosCooldownLeft = () => 0;
    const iosSendDisabled = () => true;
    const sendIosPreview = async () => undefined;
    const iosSyncMirror = () => { iosPreview = iosSt.preview; iosEncoding = iosSt.encoding; };
    const renderHistory = () => undefined;
    const applyScrollForActive = () => undefined;
    const setStatus = (...args) => { deps.calls.statuses.push(args); };
    const mcMode = "current";
    ${optionalFunctionSource("clearIosPreviewUrl")}
    ${optionalFunctionSource("iosPreviewUrlFor")}
    ${functionSource("renderIosPreview")}
    return {
      renderIosPreview,
      sync() { iosSyncMirror(); },
      history,
      currentUrl() { return iosPreviewUrl; },
    };
  `;
  const compiled = compile(body, {
    iosSt,
    history,
    calls,
    document,
    makeButton,
    sequence,
    URL: { revokeObjectURL: (url) => { calls.revoked.push(url); } },
  });
  // Obiekt deps jest celowo wspólny: licznik jest zmieniany przez wycinek produkcji.
  return { ...compiled, iosSt, history, calls };
}

function publish(h, byte, { provisional = false, generation = null } = {}) {
  const gen = generation === null ? h.iosSt.beginPick() : generation;
  const value = preview(byte, { provisional });
  const accepted = provisional
    ? h.iosSt.publishProvisional(gen, value)
    : h.iosSt.publishFinal(gen, value);
  assert.equal(accepted, true);
  h.sync();
  return gen;
}

function images(h) { return h.history.querySelectorAll(".arkszept-ios-img"); }
function latestImage(h) { return images(h).at(-1); }
function cancelButton(h) { return h.history.querySelectorAll(".arkszept-ios-cancel").at(-1); }

test("5.12 Anuluj zwalnia URL, a nowy obraz nigdy nie uzywa starego adresu", OPTS, () => {
  const h = harness();
  publish(h, 10);
  h.renderIosPreview();
  const first = latestImage(h).src;
  cancelButton(h).dispatch("click");
  assert.deepEqual(h.calls.revoked, [first]);
  publish(h, 20);
  h.renderIosPreview();
  assert.notEqual(latestImage(h).src, first);
  assert.match(latestImage(h).src, /^blob:obraz-20-/);
  assert.deepEqual(h.calls.revoked, [first]);
});

test("5.12 nowa wersja podgladu zastepuje i zwalnia poprzedni URL", OPTS, () => {
  const h = harness();
  publish(h, 11);
  h.renderIosPreview();
  const first = latestImage(h).src;
  publish(h, 21);
  h.renderIosPreview();
  assert.match(latestImage(h).src, /^blob:obraz-21-/);
  assert.deepEqual(h.calls.revoked, [first]);
});

test("5.12 final nie pozostawia adresu prowizorki", OPTS, () => {
  const h = harness();
  const gen = h.iosSt.beginPick();
  h.iosSt.publishProvisional(gen, preview(12, { provisional: true }));
  h.sync();
  h.renderIosPreview();
  const provisionalUrl = latestImage(h).src;
  publish(h, 22, { generation: gen });
  h.renderIosPreview();
  assert.match(latestImage(h).src, /^blob:obraz-22-/);
  assert.deepEqual(h.calls.revoked, [provisionalUrl]);
});

test("5.12 ponowny render tej samej wersji nie tworzy ani nie zwalnia URL", OPTS, () => {
  const h = harness();
  publish(h, 13);
  h.renderIosPreview();
  const first = latestImage(h).src;
  h.renderIosPreview();
  h.renderIosPreview();
  assert.equal(latestImage(h).src, first);
  assert.deepEqual(h.calls.created, [13]);
  assert.deepEqual(h.calls.revoked, []);
});

test("5.12 stary load i error nie zmieniaja nowszego UI ani revoke", OPTS, () => {
  const h = harness();
  publish(h, 14);
  h.renderIosPreview();
  const oldImage = latestImage(h);
  const oldUrl = oldImage.src;
  assert.ok(oldImage.listeners.has("load"), "load musi miec kontrole wlasciciela");
  assert.ok(oldImage.listeners.has("error"), "error musi miec kontrole wlasciciela");
  publish(h, 24);
  h.renderIosPreview();
  const currentImage = latestImage(h);
  const currentUrl = currentImage.src;
  const statusCount = h.calls.statuses.length;
  oldImage.dispatch("error");
  oldImage.dispatch("load");
  assert.equal(currentImage.src, currentUrl);
  assert.equal(h.currentUrl().url, currentUrl);
  assert.deepEqual(h.calls.revoked, [oldUrl]);
  assert.equal(h.calls.statuses.length, statusCount);
});

test("5.12 zamkniecie przed onload zwalnia dokladnie raz", OPTS, () => {
  const h = harness();
  publish(h, 15);
  h.renderIosPreview();
  const oldImage = latestImage(h);
  const oldUrl = oldImage.src;
  cancelButton(h).dispatch("click");
  const statusCount = h.calls.statuses.length;
  oldImage.dispatch("load");
  oldImage.dispatch("error");
  assert.deepEqual(h.calls.revoked, [oldUrl]);
  assert.equal(h.currentUrl(), null);
  assert.equal(h.calls.statuses.length, statusCount);
});

test("5.12 odwrocone zakonczenie dwoch enkodow zachowuje URL nowej generacji", OPTS, () => {
  const h = harness();
  const oldGen = h.iosSt.beginPick();
  const newGen = h.iosSt.beginPick();
  publish(h, 26, { generation: newGen });
  h.renderIosPreview();
  const currentUrl = latestImage(h).src;
  assert.equal(h.iosSt.publishFinal(oldGen, preview(16)), false);
  h.sync();
  h.renderIosPreview();
  assert.equal(latestImage(h).src, currentUrl);
  assert.deepEqual(h.calls.created, [26]);
  assert.deepEqual(h.calls.revoked, []);
});
