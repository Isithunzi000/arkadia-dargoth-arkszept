import { test } from "node:test";
import assert from "node:assert/strict";
import { deferred, makeAudioEnv } from "./audio_worklet_testkit.mjs";

async function withEnv(opts, fn) {
  const kit = makeAudioEnv(opts);
  kit.install();
  try { return await fn(kit); } finally { kit.restore(); }
}

async function adapter() {
  const { createWebVosAdapter } = await import("../arkszept_audio.js");
  return createWebVosAdapter({ flushTimeoutMs: 20 });
}

test("adapter: AudioWorklet zbiera PCM, stop flushuje ogon i sprzata", async () => {
  await withEnv({}, async (kit) => {
    const a = await adapter();
    await a.start();
    kit.pump(Array.from({ length: 128 }, (_, i) => i / 128));
    const result = await a.stop();
    assert.equal(result.sampleRate, 8000);
    assert.equal(result.pcm.length, 128);
    assert.equal(result.pcm[0], 0);
    assert.equal(result.pcm[127], Math.round((127 / 128) * 32767));
    assert.equal(kit.modules.length, 1);
    assert.equal(kit.createdUrls, 1);
    assert.equal(kit.revokedUrls, 1);
    assert.equal(kit.contexts[0].closed, true);
    assert.equal(kit.contexts[0].processorNode.disconnected, true);
    assert.equal(kit.tracks[0].stopped, true);
    assert.ok(kit.outputs.every((out) => out.every((v) => v === 0)));
  });
});

test("adapter: rownolegle stop() jest single-flight i wysyla jeden flush", async () => {
  await withEnv({}, async (kit) => {
    const a = await adapter();
    await a.start();
    kit.pump(new Array(128).fill(0.5));
    const first = a.stop();
    const second = a.stop();
    assert.strictEqual(first, second);
    const [r1, r2] = await Promise.all([first, second]);
    assert.strictEqual(r1, r2);
    assert.equal(r1.pcm.length, 128);
    assert.equal(kit.tracks[0].stopped, true);
    await a.close();
  });
});

test("adapter: NotSupportedError przy 8 kHz daje jeden fallback bez jawnego rate", async () => {
  await withEnv({ connectError: "NotSupportedError" }, async (kit) => {
    const a = await adapter();
    await a.start();
    assert.equal(kit.contexts.length, 2);
    assert.equal(kit.contexts[0].requestedRate, 8000);
    assert.equal(kit.contexts[0].closed, true);
    assert.equal(kit.contexts[1].requestedRate, null);
    kit.pump(new Array(128).fill(0.25));
    const result = await a.stop();
    assert.equal(result.sampleRate, 8000);
    assert.ok(result.pcm.length > 0);
  });
});

test("adapter: inny blad grafu nie jest maskowany fallbackiem i sprzata start", async () => {
  await withEnv({ connectError: "TypeError" }, async (kit) => {
    const a = await adapter();
    await assert.rejects(a.start(), /syntetyczny blad/);
    assert.equal(kit.contexts.length, 1);
    assert.equal(kit.contexts[0].closed, true);
    assert.equal(kit.tracks[0].stopped, true);
  });
});

test("adapter: timeout ACK przerywa stop, zwalnia zasoby i nie zwraca ucietych danych", async () => {
  await withEnv({ noAck: true }, async (kit) => {
    const a = await adapter();
    await a.start();
    kit.pump(new Array(128).fill(0.5));
    await assert.rejects(a.stop(), /timeout/i);
    assert.equal(kit.contexts[0].closed, true);
    assert.equal(kit.tracks[0].stopped, true);
  });
});

test("adapter: close podczas oczekiwania na ACK konczy stop natychmiast", async () => {
  await withEnv({ noAck: true }, async (kit) => {
    const a = await adapter();
    await a.start();
    const stopping = a.stop();
    const closed = a.close();
    await assert.rejects(stopping, /zamkn|przerw/i);
    await closed;
    await a.close();
    assert.equal(kit.contexts[0].closed, true);
    assert.equal(kit.tracks[0].stopped, true);
  });
});

test("adapter: close podczas getUserMedia nie czeka i gasi pozny stream", async () => {
  const gate = deferred();
  await withEnv({ gumGate: gate }, async (kit) => {
    const a = await adapter();
    const starting = a.start();
    await a.close();
    gate.resolve();
    await assert.rejects(starting, /zamkn|przerw/i);
    assert.equal(kit.tracks.length, 1);
    assert.equal(kit.tracks[0].stopped, true);
  });
});

test("adapter: komunikaty zamknietej sesji nie zasilaja nowego nagrania", async () => {
  await withEnv({}, async (kit) => {
    const a = await adapter();
    await a.start();
    const oldNode = kit.nodes[0];
    await a.close();
    await a.start();
    oldNode.port.onmessage?.({ data: { type: "pcm", samples: new Float32Array(4096).fill(1).buffer } });
    kit.pump(new Array(128).fill(0.25));
    const result = await a.stop();
    assert.equal(result.pcm.length, 128);
    assert.ok(result.pcm.every((v) => v === Math.round(0.25 * 32767)));
  });
});
