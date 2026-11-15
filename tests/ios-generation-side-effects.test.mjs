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

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function decoded() {
  return { rgba: new Uint8Array(4), width: 1, height: 1 };
}

function preview(byte, overrides = {}) {
  return {
    decoded: decoded(),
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

async function flush() {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

function grayHarness({ empty = false, deferredSave = false } = {}) {
  const iosSt = createIosPreviewState();
  const encode = deferred();
  const save = deferred();
  const calls = { renders: 0, statuses: [], vosAbort: 0, saves: [], errors: [], clears: [] };
  const state = { operationValid: true, encodeCalls: 0 };
  const contact = { name: "KontaktTest", bearer: "szept", characterGeneration: 1 };
  const body = `
    let iosPreview = null;
    let iosEncoding = false;
    let contact = deps.contact;
    const iosSt = deps.iosSt;
    const ui = {};
    const activeContact = () => contact;
    const captureCharacterOperation = (c) => c ? { contact: c, lifecycle: 1 } : null;
    const characterOperationCurrent = (operation) => deps.state.operationValid &&
      !!operation && operation.contact === contact;
    const loadTtlSec = () => null;
    const bearerOf = (c) => c.bearer;
    const TELEPATHY_MAX_LINES = 2;
    const IOS_PRESETS = { avif: { gray: [[480, 40]], color: [[480, 40]] }, webp: { gray: [[480, 40]], color: [[480, 40]] } };
    const IMAGE_FORMAT_AVIF = 3;
    const iosSpeed = { 0: { avg: 0, n: 0 }, 3: { avg: 0, n: 0 } };
    const paintYield = async () => undefined;
    const ios = {
      encodeImage: async () => {
        deps.state.encodeCalls += 1;
        return deps.encode.promise;
      },
    };
    const runIosLadder = async ({ encodeRung }) => {
      const encoded = await encodeRung(480, 40);
      return deps.empty ? null : { encoded, maxDim: 480, quality: 40 };
    };
    const imageWireLines = () => 1;
    const iosSyncMirror = () => { iosPreview = iosSt.preview; iosEncoding = iosSt.encoding; };
    const renderHistory = () => { deps.calls.renders += 1; };
    const setStatus = (...args) => { deps.calls.statuses.push(args); };
    const iosLimitStatus = (err) => err && err.code === "IOS_RUNG_TIMEOUT" ? "timeout" : null;
    const console = { error: (...args) => { deps.calls.errors.push(args); } };
    const clearIosPreviewUrl = (owner) => { deps.calls.clears.push(owner); };
    const vosAbort = () => { deps.calls.vosAbort += 1; };
    const saveIosGray = async (gray) => {
      deps.calls.saves.push(gray);
      return deps.deferredSave ? deps.save.promise : true;
    };
    const isWindowOpen = () => true;
    ${optionalFunctionSource("iosOperationCurrent")}
    ${functionSource("iosReencodeGray")}
    return {
      iosReencodeGray,
      sync() { iosSyncMirror(); },
      replacePreview(value) {
        const gen = iosSt.beginPick();
        iosSt.publishFinal(gen, value);
        iosSyncMirror();
      },
      setContact(value) { contact = value; },
      currentPreview() { return iosPreview; },
    };
  `;
  const h = compile(body, { iosSt, encode, save, calls, state, contact, empty, deferredSave });
  const firstGen = iosSt.beginPick();
  assert.equal(iosSt.publishFinal(firstGen, preview(10)), true);
  h.sync();
  return { ...h, iosSt, encode, save, calls, state, contact };
}

function effects(h) {
  return {
    renders: h.calls.renders,
    statuses: h.calls.statuses.length,
    vosAbort: h.calls.vosAbort,
    saves: h.calls.saves.length,
    errors: h.calls.errors.length,
  };
}

for (const outcome of ["success", "empty", "error", "timeout"]) {
  test(`5.13 stara rekompresja (${outcome}) nie zmienia nowej generacji`, OPTS, async () => {
    const h = grayHarness({ empty: outcome === "empty" });
    const pending = h.iosReencodeGray(true);
    await flush();
    assert.equal(h.state.encodeCalls, 1);
    h.replacePreview(preview(20));
    const before = effects(h);
    const error = new Error(outcome);
    if (outcome === "timeout") error.code = "IOS_RUNG_TIMEOUT";
    if (outcome === "error" || outcome === "timeout") h.encode.reject(error);
    else h.encode.resolve(new Uint8Array([30, 2, 3]));
    await pending;
    assert.deepEqual(effects(h), before);
    assert.equal(h.currentPreview().encoded[0], 20);
  });
}

test("5.13 stara rekompresja po zapisie nie renderuje ani nie ustawia statusu nowego kontekstu", OPTS, async () => {
  const h = grayHarness({ deferredSave: true });
  const pending = h.iosReencodeGray(true);
  await flush();
  h.encode.resolve(new Uint8Array([31, 2, 3]));
  await flush();
  assert.deepEqual(h.calls.saves, [true]);
  h.replacePreview(preview(21));
  const before = effects(h);
  h.save.resolve(false);
  await pending;
  assert.deepEqual(effects(h), before);
  assert.equal(h.currentPreview().encoded[0], 21);
});

test("5.13 zmiana kontaktu podczas rungu blokuje wszystkie skutki", OPTS, async () => {
  const h = grayHarness();
  const pending = h.iosReencodeGray(true);
  await flush();
  h.setContact({ name: "InnyKontakt", bearer: "szept", characterGeneration: 1 });
  const before = effects(h);
  h.encode.resolve(new Uint8Array([32, 2, 3]));
  await pending;
  assert.deepEqual(effects(h), before);
});

test("5.13 destroy podczas rungu blokuje zapis, audio, render i status", OPTS, async () => {
  const h = grayHarness();
  const pending = h.iosReencodeGray(true);
  await flush();
  h.state.operationValid = false;
  h.iosSt.clear();
  h.sync();
  const before = effects(h);
  h.encode.resolve(new Uint8Array([33, 2, 3]));
  await pending;
  assert.deepEqual(effects(h), before);
  assert.equal(h.currentPreview(), null);
});

test("5.13 aktualna rekompresja zachowuje normalny sukces", OPTS, async () => {
  const h = grayHarness();
  const pending = h.iosReencodeGray(true);
  await flush();
  h.encode.resolve(new Uint8Array([34, 2, 3]));
  await pending;
  assert.equal(h.currentPreview().encoded[0], 34);
  assert.equal(h.currentPreview().gray, true);
  assert.deepEqual(h.calls.saves, [true]);
  assert.equal(h.calls.vosAbort, 1);
  assert.equal(h.calls.statuses.length, 0);
});

function processHarness() {
  const iosSt = createIosPreviewState();
  const quick = deferred();
  const calls = { renders: 0, statuses: [], vosAbort: 0, ladders: 0, errors: [], quick: 0, clears: [] };
  const state = { operationValid: true };
  const contact = { name: "KontaktTest", bearer: "szept", encryptOut: true, machine: { peerCaps: 4 }, characterGeneration: 1 };
  const body = `
    let iosPreview = null;
    let iosEncoding = false;
    let settingsOpen = false;
    let helpOpen = false;
    let ttlMenuOpen = false;
    let sasViewOpen = false;
    let pickerOpen = false;
    const apiRef = {};
    const ui = {};
    const iosSt = deps.iosSt;
    const activeContact = () => deps.contact;
    const captureCharacterOperation = (c) => c ? { contact: c, lifecycle: 1 } : null;
    const characterOperationCurrent = () => deps.state.operationValid;
    const validateImageInputBytes = () => undefined;
    const validateDecodedImage = () => undefined;
    const withIosTimeout = (promise) => promise;
    const IOS_DECODE_TIMEOUT_MS = 1000;
    const IOS_RUNG_TIMEOUT_MS = 1000;
    const paintYield = async () => undefined;
    const ios = {
      decodeImage: async () => deps.decoded,
      encodeImage: async () => { deps.calls.quick += 1; return deps.quick.promise; },
    };
    const IMAGE_FORMAT_AVIF = 3;
    const IMAGE_FORMAT_WEBP = 0;
    const loadIosGray = () => false;
    const loadTtlSec = () => null;
    const bearerOf = (c) => c.bearer;
    const TELEPATHY_MAX_LINES = 2;
    const IOS_PRESETS = { avif: { gray: [[480, 40]], color: [[480, 40]] }, webp: { gray: [[480, 40]], color: [[480, 40]] } };
    const iosSpeed = { 0: { avg: 0, n: 0 }, 3: { avg: 0, n: 0 } };
    const imageWireLines = () => 1;
    const runIosLadder = async () => { deps.calls.ladders += 1; throw new Error("nieoczekiwana drabinka"); };
    const iosSyncMirror = () => { iosPreview = iosSt.preview; iosEncoding = iosSt.encoding; };
    const renderHistory = () => { deps.calls.renders += 1; };
    const renderPicker = () => undefined;
    const setStatus = (...args) => { deps.calls.statuses.push(args); };
    const iosLimitStatus = () => null;
    const console = { error: (...args) => { deps.calls.errors.push(args); } };
    const clearIosPreviewUrl = (owner) => { deps.calls.clears.push(owner); };
    const vosAbort = () => { deps.calls.vosAbort += 1; };
    ${optionalFunctionSource("iosOperationCurrent")}
    ${functionSource("iosProcessBytes")}
    return {
      iosProcessBytes,
      sync() { iosSyncMirror(); },
      replacePreview(value) {
        const gen = iosSt.beginPick();
        iosSt.publishFinal(gen, value);
        iosSyncMirror();
      },
      currentPreview() { return iosPreview; },
    };
  `;
  return { ...compile(body, { iosSt, quick, calls, state, contact, decoded: decoded() }), iosSt, quick, calls, state };
}

test("5.13 odrzucona stara prowizorka nie przerywa nowego audio ani nie renderuje", OPTS, async () => {
  const h = processHarness();
  const pending = h.iosProcessBytes(new Uint8Array([1]));
  await flush();
  assert.equal(h.calls.quick, 1, "prowizorka musi byc w toku: " + JSON.stringify({
    generation: h.iosSt.generation,
    encoding: h.iosSt.encoding,
    statuses: h.calls.statuses,
    errors: h.calls.errors.map((args) => args.map((value) => String(value && value.stack || value))),
    operationValid: h.state.operationValid,
  }));
  h.replacePreview(preview(40));
  const before = {
    renders: h.calls.renders,
    statuses: h.calls.statuses.length,
    vosAbort: h.calls.vosAbort,
    ladders: h.calls.ladders,
    errors: h.calls.errors.length,
  };
  h.quick.resolve(new Uint8Array([41, 2, 3]));
  await pending;
  assert.deepEqual({
    renders: h.calls.renders,
    statuses: h.calls.statuses.length,
    vosAbort: h.calls.vosAbort,
    ladders: h.calls.ladders,
    errors: h.calls.errors.length,
  }, before);
  assert.equal(h.currentPreview().encoded[0], 40);
});


test("Parytet: blad nowego obrazu po prowizorce zachowuje stary final, VoS i jego URL", OPTS, async () => {
  const h = processHarness();
  const old = preview(50);
  h.replacePreview(old);
  const before = { renders: h.calls.renders, clears: h.calls.clears.length, vosAbort: h.calls.vosAbort };

  const pending = h.iosProcessBytes(new Uint8Array([2]));
  await flush();
  assert.equal(h.calls.quick, 1, "prowizorka nowego obrazu musi wystartowac");
  assert.equal(h.currentPreview().encoded[0], 50, "stary final zostaje podczas nowej operacji");
  assert.equal(h.calls.clears.length, before.clears, "URL starego finalu nie jest zwalniany przy picku");
  assert.equal(h.calls.vosAbort, before.vosAbort, "prowizorka nie moze przerywac starego VoS");

  h.quick.reject(new Error("kontrolowany blad prowizorki"));
  await pending;
  assert.equal(h.currentPreview().encoded[0], 50, "porazka przywraca ostatni final");
  assert.equal(h.calls.clears.length, before.clears + 1, "porzucony adres jest sprzatany dokladnie raz");
  assert.equal(h.calls.vosAbort, before.vosAbort, "porazka nie zmienia starego VoS");
});
