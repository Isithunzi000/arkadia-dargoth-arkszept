import { test } from "node:test";
import assert from "node:assert/strict";
import { deferred, makeAudioEnv } from "./audio_worklet_testkit.mjs";
import { resampleTo8k } from "../vos.js";

async function withEnv(opts, fn) {
  const kit = makeAudioEnv(opts);
  kit.install();
  try { return await fn(kit); } finally { kit.restore(); }
}

async function adapter(options = {}) {
  const { createWebVosAdapter } = await import("../arkszept_audio.js");
  return createWebVosAdapter({ flushTimeoutMs: 20, ...options });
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

async function waitFor(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("nie osiagnieto oczekiwanej fazy audio");
}

test("adapter: NotSupportedError z konstruktora 8 kHz ma fallback bez jawnego rate", async () => {
  await withEnv({ constructorError: "NotSupportedError", deviceRate: 8000 }, async (kit) => {
    const a = await adapter();
    await a.start();
    assert.equal(kit.contexts.length, 1);
    assert.equal(kit.contexts[0].requestedRate, null);
    kit.pump(new Array(128).fill(0.25));
    const result = await a.stop();
    assert.equal(result.pcm.length, 128);
  });
});

test("adapter: inny blad konstruktora nie ma fallbacku i zatrzymuje stream", async () => {
  await withEnv({ constructorError: "TypeError" }, async (kit) => {
    const a = await adapter();
    await assert.rejects(a.start(), /konstruktora/);
    assert.equal(kit.contexts.length, 0);
    assert.equal(kit.tracks[0].stopped, true);
  });
});

test("adapter: blad addModule zwalnia Blob URL, kontekst i stream", async () => {
  await withEnv({ moduleError: "TypeError" }, async (kit) => {
    const a = await adapter();
    await assert.rejects(a.start(), /addModule/);
    assert.equal(kit.createdUrls, 1);
    assert.equal(kit.revokedUrls, 1);
    assert.equal(kit.contexts[0].closed, true);
    assert.equal(kit.tracks[0].stopped, true);
  });
});

test("adapter: po bledzie addModule mozna rozpoczac nowe nagranie", async () => {
  await withEnv({ moduleError: "TypeError", moduleErrorOnce: true }, async (kit) => {
    const a = await adapter();
    await assert.rejects(a.start(), /addModule/);
    await a.start();
    kit.pump(new Array(128).fill(0.25));
    const result = await a.stop();
    assert.equal(result.pcm.length, 128);
    assert.equal(kit.revokedUrls, 2);
  });
});

test("adapter: abort podczas getUserMedia konczy sie natychmiast i gasi pozny stream", async () => {
  const gate = deferred();
  await withEnv({ gumGate: gate }, async (kit) => {
    const a = await adapter();
    const starting = a.start();
    assert.equal(typeof a.abort, "function");
    await within(a.abort());
    gate.resolve();
    await assert.rejects(starting, /zamkn|przerw/i);
    assert.equal(kit.tracks[0].stopped, true);
  });
});

test("adapter: abort podczas addModule nie czeka na modul i sprzata pozny start", async () => {
  const gate = deferred();
  await withEnv({ moduleGate: gate }, async (kit) => {
    const a = await adapter();
    const starting = a.start();
    await waitFor(() => kit.moduleCalls.length === 1);
    await within(a.abort());
    assert.equal(kit.contexts[0].closed, true);
    assert.equal(kit.tracks[0].stopped, true);
    gate.resolve();
    await assert.rejects(starting, /zamkn|przerw/i);
    assert.equal(kit.revokedUrls, 1);
  });
});

test("adapter: close podczas addModule uniewaznia start i zwalnia pozny Blob URL", async () => {
  const gate = deferred();
  await withEnv({ moduleGate: gate }, async (kit) => {
    const a = await adapter();
    const starting = a.start();
    await waitFor(() => kit.moduleCalls.length === 1);
    await within(a.close());
    gate.resolve();
    await assert.rejects(starting, /zamkn|przerw/i);
    assert.equal(kit.revokedUrls, 1);
    assert.equal(kit.tracks[0].stopped, true);
  });
});

test("adapter: stop podczas getUserMedia przerywa start zamiast czekac na pozny stream", async () => {
  const gate = deferred();
  await withEnv({ gumGate: gate }, async (kit) => {
    const a = await adapter();
    const starting = a.start();
    const stopping = a.stop();
    await assert.rejects(within(stopping), /zamkn|przerw/i);
    gate.resolve();
    await assert.rejects(starting, /zamkn|przerw/i);
    assert.equal(kit.tracks[0].stopped, true);
  });
});

test("adapter: zachowany handler starego workleta nie zasila nowej sesji", async () => {
  await withEnv({}, async (kit) => {
    const a = await adapter();
    await a.start();
    const oldHandler = kit.nodes[0].port.onmessage;
    await a.close();
    await a.start();
    oldHandler({ data: { type: "pcm", samples: new Float32Array(4096).fill(1).buffer } });
    kit.pump(new Array(128).fill(0.25));
    const result = await a.stop();
    assert.equal(result.pcm.length, 128);
    assert.ok(result.pcm.every((v) => v === Math.round(0.25 * 32767)));
  });
});

test("adapter: pozny MediaRecorder starej sesji nie zasila nowego WebM", async () => {
  await withEnv({ mediaRecorder: true }, async (kit) => {
    const a = await adapter();
    await a.start();
    const oldHandler = kit.recorders[0].ondataavailable;
    await a.close();
    await a.start();
    oldHandler({ data: new Blob(["stare"]) });
    const result = await a.stop();
    assert.equal(result.webm, null);
  });
});

test("adapter: abort nagrania nie zamyka kontekstu odtwarzania, close zamyka", async () => {
  await withEnv({}, async (kit) => {
    const a = await adapter();
    await a.playPcm(new Int16Array([0, 1, -1]), 8000);
    assert.equal(kit.contexts.length, 1);
    await a.abort();
    assert.equal(kit.contexts[0].closed, false);
    await a.close();
    assert.equal(kit.contexts[0].closed, true);
  });
});

test("adapter: podwojny start nie wywoluje drugiego getUserMedia", async () => {
  const gate = deferred();
  await withEnv({ gumGate: gate }, async (kit) => {
    const a = await adapter();
    const starting = a.start();
    const second = a.start();
    const secondResult = await within(second).then(
      () => new Error("drugi start nie zostal odrzucony"),
      (error) => error,
    );
    gate.resolve();
    await Promise.allSettled([starting, second]);
    assert.match(String(secondResult), /juz trwa/i);
    await starting;
    assert.equal(kit.gumCalls, 1);
    await a.stop();
  });
});

test("adapter: fallback 16 kHz resampluje dokladnie do polowy probek 8 kHz", async () => {
  await withEnv({ connectError: "NotSupportedError", deviceRate: 16000 }, async (kit) => {
    const a = await adapter();
    await a.start();
    kit.pump(Array.from({ length: 128 }, (_, i) => i / 128));
    const result = await a.stop();
    assert.equal(result.sampleRate, 8000);
    assert.equal(result.pcm.length, 64);
  });
});

test("5.6 adapter: fallback 44,1/48/96 kHz filtruje sygnal powyzej Nyquista", async () => {
  for (const deviceRate of [44100, 48000, 96000]) {
    await withEnv({ constructorError: "NotSupportedError", deviceRate }, async (kit) => {
      const a = await adapter();
      await a.start();
      const samples = Float32Array.from(
        { length: deviceRate },
        (_, i) => 0.75 * Math.sin(2 * Math.PI * 6000 * i / deviceRate),
      );
      kit.pump(samples);
      const result = await a.stop();
      const expected = resampleTo8k(samples, deviceRate);
      assert.equal(result.sampleRate, 8000);
      assert.equal(result.pcm.length, 8000);
      assert.deepEqual(result.pcm, expected);

      const ratio = deviceRate / 8000;
      const aliased = new Int16Array(Math.floor(samples.length / ratio));
      for (let i = 0; i < aliased.length; i++) {
        aliased[i] = Math.round(samples[Math.floor(i * ratio)] * 32767);
      }
      const rms = (pcm) => {
        const middle = pcm.slice(64, -64);
        return Math.sqrt(middle.reduce((sum, value) => sum + value * value, 0) / middle.length);
      };
      assert.ok(rms(result.pcm) < rms(aliased) * 0.35,
        `pozostaly alias przy ${deviceRate} Hz: ${rms(result.pcm)} >= ${rms(aliased) * 0.35}`);
    });
  }
});

test("5.7 adapter: brak onstop ma timeout, pozne zdarzenie jest bezskuteczne i nowe nagranie dziala", async () => {
  await withEnv({ mediaRecorder: true, noRecorderStop: "first" }, async (kit) => {
    const a = await adapter({ recorderTimeoutMs: 20 });
    await a.start();
    const recorder = kit.recorders[0];
    let settlements = 0;
    const stopping = a.stop();
    const lateStop = recorder.onstop;
    stopping.then(() => { settlements += 1; }, () => { settlements += 1; });
    const outcome = await within(stopping).then(() => null, (error) => error);
    // Na starej bazie to zwalnia celowo zawieszony Promise po udowodnieniu RED.
    lateStop();
    await stopping.catch(() => undefined);
    assert.match(String(outcome), /MediaRecorder onstop timeout/i);
    assert.equal(recorder.stopCalls, 1);
    assert.equal(kit.tracks[0].stopped, true);
    assert.equal(kit.contexts[0].closed, true);
    assert.equal(recorder.onstop, null);
    assert.equal(recorder.onerror, null);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settlements, 1);

    await a.start();
    await a.stop();
    assert.equal(kit.recorders.length, 2);
    assert.equal(kit.recorders[1].stopCalls, 1);
    assert.ok(kit.tracks.every((track) => track.stopped));
  });
});

test("5.7 adapter: onerror wygrywa z pozniejszym onstop i rozstrzyga operacje raz", async () => {
  await withEnv({ mediaRecorder: true, recorderError: true }, async (kit) => {
    const a = await adapter({ recorderTimeoutMs: 20 });
    await a.start();
    const recorder = kit.recorders[0];
    let settlements = 0;
    const stopping = a.stop();
    const lateStop = recorder.onstop;
    stopping.then(() => { settlements += 1; }, () => { settlements += 1; });
    await assert.rejects(stopping, /syntetyczny blad MediaRecorder/);
    lateStop();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settlements, 1);
    assert.equal(kit.tracks[0].stopped, true);
    assert.equal(kit.contexts[0].closed, true);
  });
});

test("5.7 adapter: close podczas oczekiwania na onstop konczy stop i zwalnia zasoby", async () => {
  await withEnv({ mediaRecorder: true, noRecorderStop: true }, async (kit) => {
    const a = await adapter({ recorderTimeoutMs: 1000 });
    await a.start();
    const stopping = a.stop();
    await waitFor(() => kit.recorders[0].stopCalls === 1);
    const lateStop = kit.recorders[0].onstop;
    const closed = a.close();
    const outcome = await within(stopping).then(() => null, (error) => error);
    lateStop();
    await stopping.catch(() => undefined);
    await within(closed);
    assert.match(String(outcome), /zamkn|przerw/i);
    assert.equal(kit.tracks[0].stopped, true);
    assert.equal(kit.contexts[0].closed, true);
  });
});

test("adapter: MediaRecorder konczy sie przed jedynym flushem workleta", async () => {
  await withEnv({ mediaRecorder: true }, async (kit) => {
    const a = await adapter();
    await a.start();
    await a.stop();
    assert.equal(kit.recorders[0].stopCalls, 1);
    assert.equal(kit.flushCalls, 1);
    assert.ok(kit.events.indexOf("recorder-stop") < kit.events.indexOf("flush"));
  });
});

test("adapter: abort podczas ACK konczy stop natychmiast i zwalnia zasoby", async () => {
  await withEnv({ noAck: true }, async (kit) => {
    const a = await adapter();
    await a.start();
    const stopping = a.stop();
    await within(a.abort());
    await assert.rejects(within(stopping), /zamkn|przerw/i);
    assert.equal(kit.contexts[0].closed, true);
    assert.equal(kit.tracks[0].stopped, true);
  });
});
