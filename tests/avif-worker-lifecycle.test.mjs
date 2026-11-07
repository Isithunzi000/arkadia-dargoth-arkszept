import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import test from "node:test";

import { IOS_RUNG_TIMEOUT_MS, validateImageRungGeometry } from "../ios.js";

const OPTS = { timeout: 20000 };
const sourcePath = process.env.ARKSZEPT_TEST_INDEX
  ? resolve(process.env.ARKSZEPT_TEST_INDEX)
  : new URL("../index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");
const iosSource = readFileSync(new URL("../ios.js", import.meta.url), "utf8");

function functionSource(name, text = source, required = true) {
  const match = new RegExp("(?:async )?function " + name + "\\(").exec(text);
  if (!match && !required) return "";
  assert.ok(match, `brak funkcji ${name}`);
  const open = text.indexOf("{", match.index);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(match.index, i + 1);
    }
  }
  assert.fail(`niezamknieta funkcja ${name}`);
}

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

async function flush() {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

function track(promise) {
  let settled = false;
  const outcome = promise.then(
    (value) => { settled = true; return { status: "fulfilled", value }; },
    (error) => { settled = true; return { status: "rejected", error }; },
  );
  return { outcome, settled: () => settled };
}

function createHarness(t, { holdFetch = false } = {}) {
  const workers = [];
  const revoked = [];
  const timers = new Map();
  const fallbackEncodes = [];
  const fetchGate = deferred();
  let urlSeq = 0;
  let timerSeq = 0;

  class FakeWorker {
    constructor(url) {
      this.url = url;
      this.messages = [];
      this.terminateCalls = 0;
      this.onmessage = null;
      this.onerror = null;
      workers.push(this);
    }
    postMessage(message, transfer) {
      this.messages.push(message);
      this.transfers ||= [];
      this.transfers.push(transfer || []);
    }
    terminate() { this.terminateCalls += 1; }
    emit(data) { if (this.onmessage) this.onmessage({ data }); }
    fail(message) { if (this.onerror) this.onerror({ message }); }
  }

  const context = {
    putImageData() {},
    drawImage() {},
    getImageData(_x, _y, width, height) {
      return { data: new Uint8ClampedArray(width * height * 4).fill(7), width, height };
    },
  };
  const document = {
    createElement(name) {
      assert.equal(name, "canvas");
      return { width: 0, height: 0, getContext: () => context };
    },
  };
  class FakeImageData {
    constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
  }
  const URL = {
    createObjectURL() { return `blob:avif-${++urlSeq}`; },
    revokeObjectURL(url) { revoked.push(url); },
  };
  const fetch = () => holdFetch ? fetchGate.promise : Promise.resolve({
    text: async () => "export default Module;\nimport.meta.url",
  });
  const setTimeout = (callback, ms) => {
    const id = ++timerSeq;
    timers.set(id, { callback, ms });
    return id;
  };
  const clearTimeout = (id) => { timers.delete(id); };
  const loadAvifModule = async () => ({
    default: async () => ({
      encode(px, width, height) {
        fallbackEncodes.push({ px, width, height });
        return new Uint8Array([200, 1, 2]);
      },
    }),
  });

  const dispatch = source.match(/const WORKER_DISPATCH = `([\s\S]*?)`;/);
  assert.ok(dispatch, "brak WORKER_DISPATCH");
  const adapterSource = functionSource("createWebIosAdapter")
    .replace('await import("./avif_enc.js")', "await deps.loadAvifModule()")
    .replace('new URL("./avif_enc.js", import.meta.url)', '"https://test.local/avif_enc.js"')
    .replace("return {\n        async decodeImage", "return {\n        __encodeAvif: encodeAvif,\n        async decodeImage");
  assert.match(adapterSource, /__encodeAvif: encodeAvif/);
  const wasmSource = functionSource("wasmFromB64");
  const timeoutSource = functionSource("iosLimitError", iosSource) + "\n" +
    functionSource("withIosTimeout", iosSource);
  const body = `
    function __createAdapter() {
      const {
        Worker, fetch, URL, document, ImageData, setTimeout, clearTimeout,
        validateImageRungGeometry, IOS_RUNG_TIMEOUT_MS,
      } = deps;
      const Blob = globalThis.Blob;
      const atob = globalThis.atob;
      const AVIF_WASM_B64 = "AQID";
      const IMAGE_FORMAT_AVIF = 3;
      const IMAGE_FORMAT_WEBP = 0;
      const WORKER_DISPATCH = deps.WORKER_DISPATCH;
      ${wasmSource}
      ${functionSource("exactArrayBuffer", source, false)}
      ${timeoutSource}
      ${adapterSource}
      return createWebIosAdapter();
    }
  `;
  const js = stripTypeScriptTypes(body, { mode: "strip" });
  const adapter = new Function("deps", `${js}\nreturn __createAdapter();`)({
    Worker: FakeWorker,
    fetch,
    URL,
    document,
    ImageData: FakeImageData,
    setTimeout,
    clearTimeout,
    validateImageRungGeometry,
    IOS_RUNG_TIMEOUT_MS,
    WORKER_DISPATCH: dispatch[1],
    loadAvifModule,
  });
  t.after(() => adapter.close());

  function encode() {
    return track(adapter.encodeImage({ rgba: new Uint8Array([1, 2, 3, 4]), width: 1, height: 1 }, 1, 40, 3, false));
  }
  function encodeRaw(bytes, width = 1, height = 1) {
    return track(adapter.__encodeAvif(bytes, width, height, {}));
  }
  async function ready(worker) {
    worker.emit({ type: "ready" });
    await flush();
  }
  function fireNextTimer() {
    const next = [...timers.entries()].sort((a, b) => a[0] - b[0])[0];
    assert.ok(next, "oczekiwano aktywnego timeoutu zadania AVIF");
    timers.delete(next[0]);
    next[1].callback();
    return next[1].ms;
  }
  return {
    adapter, workers, revoked, timers, fallbackEncodes, fetchGate,
    encode, encodeRaw, ready, fireNextTimer,
    async finishFetch() {
      fetchGate.resolve({ text: async () => "export default Module;\nimport.meta.url" });
      await flush();
    },
  };
}

function encodedMessage(id, byte = 42) {
  return { type: "encoded", id, buf: new Uint8Array([byte, 2, 3]).buffer };
}

test("5.14 normalny enkod zachowuje requestId i reuzywa sprawnego workera", OPTS, async (t) => {
  const h = createHarness(t);
  const first = h.encode();
  await flush();
  assert.equal(h.workers.length, 1);
  await h.ready(h.workers[0]);
  const firstRequest = h.workers[0].messages.find((m) => m.type === "encode");
  assert.ok(firstRequest);
  h.workers[0].emit(encodedMessage(firstRequest.id, 40));
  const firstResult = await first.outcome;
  assert.equal(firstResult.status, "fulfilled");
  assert.deepEqual([...firstResult.value], [40, 2, 3]);
  assert.equal(h.timers.size, 0, "sukces zdejmuje timeout zadania");

  const second = h.encode();
  await flush();
  assert.equal(h.workers.length, 1);
  const secondRequest = h.workers[0].messages.filter((m) => m.type === "encode")[1];
  assert.ok(secondRequest);
  assert.notEqual(secondRequest.id, firstRequest.id);
  h.workers[0].emit(encodedMessage(secondRequest.id, 41));
  assert.deepEqual([...(await second.outcome).value], [41, 2, 3]);
  assert.equal(h.fallbackEncodes.length, 0);
  assert.equal(h.revoked.length, 0);
});

test("5.14 nieznany requestId nie rozstrzyga oczekujacego zadania", OPTS, async (t) => {
  const h = createHarness(t);
  const pending = h.encode();
  await flush();
  await h.ready(h.workers[0]);
  const request = h.workers[0].messages.find((m) => m.type === "encode");
  h.workers[0].emit(encodedMessage("nieznany", 50));
  await flush();
  assert.equal(pending.settled(), false);
  assert.equal(h.fallbackEncodes.length, 0);
  h.workers[0].emit(encodedMessage(request.id, 51));
  assert.deepEqual([...(await pending.outcome).value], [51, 2, 3]);
});

test("5.14 timeout init zamyka zasoby, a pozne ready nie przechodzi do nowego workera", OPTS, async (t) => {
  const h = createHarness(t);
  const first = h.encode();
  await flush();
  const oldWorker = h.workers[0];
  h.fireNextTimer();
  const firstResult = await first.outcome;
  assert.equal(firstResult.status, "fulfilled");
  assert.deepEqual([...firstResult.value], [200, 1, 2]);
  assert.equal(oldWorker.terminateCalls, 1);
  assert.deepEqual(h.revoked, [oldWorker.url]);

  const second = h.encode();
  await flush();
  assert.equal(h.workers.length, 2, "kolejna operacja kontrolowanie odtwarza worker");
  const newWorker = h.workers[1];
  oldWorker.emit({ type: "ready" });
  oldWorker.emit(encodedMessage("1", 60));
  await flush();
  assert.equal(second.settled(), false);
  assert.equal(h.fallbackEncodes.length, 1);
  await h.ready(newWorker);
  const request = newWorker.messages.find((m) => m.type === "encode");
  newWorker.emit(encodedMessage(request.id, 61));
  assert.deepEqual([...(await second.outcome).value], [61, 2, 3]);
});

test("5.14 timeout encode odrzuca pozna odpowiedz i wykonuje fallback dokladnie raz", OPTS, async (t) => {
  const h = createHarness(t);
  const pending = h.encode();
  await flush();
  const worker = h.workers[0];
  await h.ready(worker);
  const request = worker.messages.find((m) => m.type === "encode");
  h.fireNextTimer();
  const result = await pending.outcome;
  assert.equal(result.status, "fulfilled");
  assert.deepEqual([...result.value], [200, 1, 2]);
  assert.equal(worker.terminateCalls, 1);
  assert.deepEqual(h.revoked, [worker.url]);
  worker.emit(encodedMessage(request.id, 70));
  await flush();
  assert.equal(h.fallbackEncodes.length, 1);
  assert.equal(h.timers.size, 0);
});

test("5.14 blad workera zamyka go i kolejna operacja tworzy nowa instancje", OPTS, async (t) => {
  const h = createHarness(t);
  const first = h.encode();
  await flush();
  const oldWorker = h.workers[0];
  await h.ready(oldWorker);
  oldWorker.fail("kontrolowany blad");
  assert.deepEqual([...(await first.outcome).value], [200, 1, 2]);
  assert.equal(oldWorker.terminateCalls, 1);
  assert.deepEqual(h.revoked, [oldWorker.url]);

  const second = h.encode();
  await flush();
  assert.equal(h.workers.length, 2);
  await h.ready(h.workers[1]);
  const request = h.workers[1].messages.find((m) => m.type === "encode");
  h.workers[1].emit(encodedMessage(request.id, 80));
  assert.deepEqual([...(await second.outcome).value], [80, 2, 3]);
});

test("5.14 destroy podczas pobierania glue odrzuca zadanie i uniewaznia pozny boot", OPTS, async (t) => {
  const h = createHarness(t, { holdFetch: true });
  const pending = h.encode();
  await flush();
  h.adapter.close();
  await flush();
  assert.equal(pending.settled(), true, "close nie moze zostawic Promise oczekujacego na fetch");
  const result = await pending.outcome;
  assert.equal(result.status, "rejected");
  assert.match(result.error.message, /zamknięty/);
  await h.finishFetch();
  assert.equal(h.workers.length, 0);
  assert.equal(h.fallbackEncodes.length, 0);
  h.adapter.close();
});

test("5.14 destroy z oczekujacym enkodem konczy zadanie i zasoby dokladnie raz", OPTS, async (t) => {
  const h = createHarness(t);
  const pending = h.encode();
  await flush();
  const worker = h.workers[0];
  await h.ready(worker);
  const request = worker.messages.find((m) => m.type === "encode");
  h.adapter.close();
  const result = await pending.outcome;
  assert.equal(result.status, "rejected");
  assert.match(result.error.message, /zamknięty/);
  assert.equal(worker.terminateCalls, 1);
  assert.deepEqual(h.revoked, [worker.url]);
  worker.emit(encodedMessage(request.id, 90));
  h.adapter.close();
  await flush();
  assert.equal(worker.terminateCalls, 1);
  assert.deepEqual(h.revoked, [worker.url]);
  assert.equal(h.fallbackEncodes.length, 0);
});

test("5.14 timeout jednego zadania rozstrzyga cala kolejke dokladnie raz", OPTS, async (t) => {
  const h = createHarness(t);
  const first = h.encode();
  await flush();
  const worker = h.workers[0];
  await h.ready(worker);
  const second = h.encode();
  await flush();
  assert.equal(worker.messages.filter((m) => m.type === "encode").length, 2);
  assert.ok(h.timers.size >= 1, "kazde zadanie ma wlasny timeout");
  h.fireNextTimer();
  const results = await Promise.all([first.outcome, second.outcome]);
  for (const result of results) {
    assert.equal(result.status, "fulfilled");
    assert.deepEqual([...result.value], [200, 1, 2]);
  }
  assert.equal(h.fallbackEncodes.length, 2);
  assert.equal(worker.terminateCalls, 1);
  for (const request of worker.messages.filter((m) => m.type === "encode")) {
    worker.emit(encodedMessage(request.id, 100));
  }
  await flush();
  assert.equal(h.fallbackEncodes.length, 2);
  assert.equal(h.timers.size, 0);
});

test("5.16 worker otrzymuje dokladny zakres WASM i subarray RGBA", OPTS, async (t) => {
  const h = createHarness(t);
  const wrapped = new Uint8Array([90, 91, 1, 2, 3, 4, 92, 93]);
  const pending = h.encodeRaw(wrapped.subarray(2, 6));
  await flush();
  const worker = h.workers[0];
  await h.ready(worker);
  const init = worker.messages.find((message) => message.type === "init");
  assert.ok(init);
  assert.deepEqual([...new Uint8Array(init.wasm)], [1, 2, 3]);
  const initIndex = worker.messages.indexOf(init);
  assert.deepEqual(worker.transfers[initIndex], [init.wasm]);

  const request = worker.messages.find((message) => message.type === "encode");
  assert.ok(request);
  assert.equal(request.rgba.byteLength, 4);
  assert.deepEqual([...new Uint8Array(request.rgba)], [1, 2, 3, 4]);
  const requestIndex = worker.messages.indexOf(request);
  assert.deepEqual(worker.transfers[requestIndex], [request.rgba]);
  worker.emit(encodedMessage(request.id, 70));
  const result = await pending.outcome;
  assert.equal(result.status, "fulfilled");
  assert.deepEqual([...result.value], [70, 2, 3]);
});
