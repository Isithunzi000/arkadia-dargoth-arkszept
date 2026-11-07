import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { muxOpusWebM, demuxOpusWebM } from "../webm.js";
import { downmixToMono, resampleTo8k, resampleTo48k } from "../vos.js";
import { ARKSZEPT_AUDIO_WORKLET_SOURCE } from "../arkszept_audio_worklet.js";

function deferred() {
  let resolve, reject;
  const promise = (res, rej) => { resolve = res; reject = rej; };
  return { promise: new Promise(promise), resolve, reject };
}

function compileAdapter({ codec2Factory, opusFactory }) {
  const source = readFileSync(new URL("../arkszept_audio.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "")
    .replace("export function createWebVosAdapter", "function createWebVosAdapter")
    .replace('import("./arkszept_codec2.js")', "Promise.resolve({ default: codec2Factory })")
    .replace('import("./arkszept_opus.js")', "Promise.resolve({ default: opusFactory })");
  return new Function(
    "CODEC2_WASM_B64", "OPUS_WASM_B64", "muxOpusWebM", "demuxOpusWebM",
    "downmixToMono", "resampleTo8k", "resampleTo48k", "ARKSZEPT_AUDIO_WORKLET_SOURCE",
    "codec2Factory", "opusFactory",
    source + "\nreturn createWebVosAdapter;",
  )(
    "", "", muxOpusWebM, demuxOpusWebM, downmixToMono, resampleTo8k, resampleTo48k,
    ARKSZEPT_AUDIO_WORKLET_SOURCE, codec2Factory, opusFactory,
  );
}

function fakeCodec2() {
  let pointer = 0;
  return {
    HEAPU8: new Uint8Array(65536),
    _malloc(size) { const result = pointer; pointer += size + 16; return result; },
    _free() {},
    _c2_create() { return {}; },
    _c2_destroy() {},
    _c2_samples_per_frame() { return 160; },
    _c2_bytes_per_frame() { return 8; },
    _c2_encode() {},
    _c2_decode() {},
  };
}

function fakeOpus() {
  let pointer = 0;
  return {
    HEAPU8: new Uint8Array(65536),
    _malloc(size) { const result = pointer; pointer += size + 16; return result; },
    _free() {},
    _vos_enc_create() { return {}; },
    _vos_enc_destroy() {},
    _vos_enc_encode(_enc, _pcm, out) { this.HEAPU8[out] = 0; return 1; },
  };
}

function unusedOpusFactory() {
  throw new Error("nieoczekiwana inicjalizacja Opus");
}

function unusedCodec2Factory() {
  throw new Error("nieoczekiwana inicjalizacja Codec2");
}

async function waitFor(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("nie osiagnieto oczekiwanej fazy inicjalizacji");
}

function within(promise, ms = 80) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("operacja nie rozstrzygnela sie natychmiast")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

test("5.8 Codec2: rownolegle wywolania maja jedna inicjalizacje", async () => {
  const gate = deferred();
  let calls = 0;
  const module = fakeCodec2();
  const createAdapter = compileAdapter({
    codec2Factory: async () => { calls += 1; await gate.promise; return module; },
    opusFactory: unusedOpusFactory,
  });
  const a = createAdapter();
  const operations = Array.from({ length: 8 }, () => a.encodeCodec2(new Int16Array(160), 0));
  await waitFor(() => calls > 0);
  gate.resolve();
  const results = await Promise.all(operations);
  assert.equal(calls, 1);
  assert.ok(results.every((bits) => bits.length === 8));
});

test("5.8 Opus: rownolegle wywolania maja jedna inicjalizacje", async () => {
  const gate = deferred();
  let calls = 0;
  const createAdapter = compileAdapter({
    codec2Factory: unusedCodec2Factory,
    opusFactory: async () => { calls += 1; await gate.promise; return fakeOpus(); },
  });
  const a = createAdapter();
  const operations = Array.from({ length: 8 }, () => a.encodeOpusWebm(new Int16Array(160), 8000, 6000));
  await waitFor(() => calls > 0);
  gate.resolve();
  const results = await Promise.all(operations);
  assert.equal(calls, 1);
  assert.ok(results.every((webm) => webm.length > 0));
});

test("5.8 Codec2: blad inicjalizacji konczy Promise i pozwala ponowic", async () => {
  let calls = 0;
  const createAdapter = compileAdapter({
    codec2Factory: async () => {
      calls += 1;
      if (calls === 1) throw new Error("pierwszy init nieudany");
      return fakeCodec2();
    },
    opusFactory: unusedOpusFactory,
  });
  const a = createAdapter();
  await assert.rejects(a.encodeCodec2(new Int16Array(160), 0), /pierwszy init nieudany/);
  const bits = await a.encodeCodec2(new Int16Array(160), 0);
  assert.equal(bits.length, 8);
  assert.equal(calls, 2);
});

test("5.8 Codec2: close podczas init przerywa oczekiwanie i nie zachowuje starego modulu", async () => {
  const gate = deferred();
  let calls = 0;
  const createAdapter = compileAdapter({
    codec2Factory: async () => { calls += 1; await gate.promise; return fakeCodec2(); },
    opusFactory: unusedOpusFactory,
  });
  const a = createAdapter();
  const encoding = a.encodeCodec2(new Int16Array(160), 0);
  await waitFor(() => calls === 1);
  await within(a.close());
  const outcome = await within(encoding).then(() => null, (error) => error);
  gate.resolve();
  await encoding.catch(() => undefined);
  assert.match(String(outcome), /zamkn|przerw/i);

  const bits = await a.encodeCodec2(new Int16Array(160), 0);
  assert.equal(bits.length, 8);
  assert.equal(calls, 2);
});
