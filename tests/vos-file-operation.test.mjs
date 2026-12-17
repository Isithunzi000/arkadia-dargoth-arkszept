import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function compile(vos, hooks = {}) {
  const start = source.indexOf("async function readFileForCharacter(");
  const end = source.indexOf("\nfunction renderVosPreview()", start);
  assert.ok(start >= 0 && end > start, "brak kompletnego toru pliku audio");
  const statuses = [];
  const deps = {
    vos,
    statuses,
    apiRef: {},
    ui: {},
    activeContact: () => ({ encryptOut: true }),
    setStatus: (text, kind) => statuses.push({ text, kind }),
    mcVoiceTargets: () => ({ targets: hooks.targets || [] }),
    VOICE_HARD_STOP_MS: 10000,
    VOICE_HARD_STOP_SOLO_MS: 30000,
    VOICE_SHORT_OR_INCOMPLETE: "Nagranie jest za krótkie lub niekompletne — spróbuj ponownie",
    vosLadderPlan: (budgetBytes, mode) => ({ capMs: mode === "multi" ? 10000 : 30000 }),
    voiceFileCapMs: (budgetBytes) => budgetBytes,
    voiceBudgetBytes: () => 13980,
    vosBudgetLines: () => 6,
    bestOpusRung: (budgetBytes, durationMs) => (durationMs <= 8720 ? 12000 : null),
    bestFileOpusRung: (budgetBytes, durationMs) => (durationMs <= 8720 ? 12000 : null),
    VOICE_OPUS_RUNGS: [24000, 12000, 8000, 6000],
    VOICE_OPUS_FILE_RUNGS: [24000, 12000],
    opusDietBytes: () => 0,
    trimSilence: (pcm) => ({ pcm, durationMs: 1000 }),
    cutVoiceCap: (pcm) => ({ pcm, cut: false }),
    voiceMinimumSamples: (sampleRate, codecId = 6) => Math.ceil(sampleRate * (codecId === 2 ? 40 : 20) / 1000),
    dietFromWebm: hooks.dietFromWebm || ((webm) => webm && webm.length > 1 ? new Uint8Array([1]) : null),
    renderPicker: () => undefined,
    renderHistory: () => undefined,
    iosAbort: () => undefined,
    paintYield: () => Promise.resolve(),
    captureCharacterOperation: hooks.capture || (() => ({})),
    characterOperationCurrent: hooks.isCurrent || (() => true),
  };
  const body = `
    let vosPreview = null;
    let vosRecording = null;
    let vosProcessingFile = false;
    let vosGeneration = 0;
    let settingsOpen = false;
    let helpOpen = false;
    let ttlMenuOpen = false;
    let sasViewOpen = false;
    let pickerOpen = false;
    ${source.slice(start, end)}
    return {
      vosProcessPickedFile, vosProcessAudioFile,
      state: () => ({ vosPreview, vosProcessingFile, vosGeneration, statuses }),
    };`;
  const wrapped = `function __harness() {\n${body}\n}`;
  const js = stripTypeScriptTypes(wrapped, { mode: "strip" });
  return new Function("deps", `with (deps) { ${js}\nreturn __harness(); }`)(deps);
}

function file(id, name, arrayBuffer) {
  return { name, arrayBuffer: () => arrayBuffer.then((buffer) => buffer || new Uint8Array([id]).buffer) };
}

function fullFrame(first, second = -first) {
  const pcm = new Int16Array(160).fill(first);
  pcm[1] = second;
  return pcm;
}

test("starszy wybor konczacy odczyt pozniej nie wyprzedza nowszego decode", async () => {
  const readA = deferred();
  const readB = deferred();
  const decodeB = deferred();
  const decodeBStarted = deferred();
  const decodeCalls = [];
  const h = compile({
    decodeAudioFile: (bytes) => {
      decodeCalls.push(bytes[0]);
      if (bytes[0] === 2) {
        decodeBStarted.resolve();
        return decodeB.promise;
      }
      return Promise.resolve({ pcm: fullFrame(100), sampleRate: 8000 });
    },
    encodeOpusWebm: async () => new Uint8Array([1]),
  });
  const operationA = h.vosProcessPickedFile(file(1, "starszy.mp3", readA.promise));
  const operationB = h.vosProcessPickedFile(file(2, "nowszy.mp3", readB.promise));
  readB.resolve(new Uint8Array([2]).buffer);
  await decodeBStarted.promise;
  readA.resolve(new Uint8Array([1]).buffer);
  await operationA;
  decodeB.resolve({ pcm: fullFrame(200), sampleRate: 8000 });
  await operationB;
  assert.deepEqual(decodeCalls, [2]);
  assert.equal(h.state().vosPreview.sourceName, "z pliku: nowszy.mp3");
  assert.equal(h.state().vosProcessingFile, false);
});

test("nowszy plik zastepuje istniejacy podglad", async () => {
  const h = compile({
    decodeAudioFile: async (bytes) => ({ pcm: fullFrame(bytes[0]), sampleRate: 8000 }),
    encodeOpusWebm: async () => new Uint8Array([1]),
  });
  await h.vosProcessAudioFile(new Uint8Array([1]), "pierwszy.mp3");
  await h.vosProcessAudioFile(new Uint8Array([2]), "drugi.mp3");
  assert.equal(h.state().vosPreview.sourceName, "z pliku: drugi.mp3");
  assert.deepEqual(Array.from(h.state().vosPreview.pcm.slice(0, 2)), [2, -2]);
  assert.equal(h.state().vosPreview.pcm.length, 160);
});

test("blad starszego decode po sukcesie nowszego nie zmienia podgladu ani statusu", async () => {
  const decodeA = deferred();
  const decodeB = deferred();
  const decodeAStarted = deferred();
  const h = compile({
    decodeAudioFile: (bytes) => {
      if (bytes[0] === 1) {
        decodeAStarted.resolve();
        return decodeA.promise;
      }
      return decodeB.promise;
    },
    encodeOpusWebm: async () => new Uint8Array([1]),
  });
  const operationA = h.vosProcessAudioFile(new Uint8Array([1]), "starszy.mp3");
  await decodeAStarted.promise;
  const operationB = h.vosProcessAudioFile(new Uint8Array([2]), "nowszy.mp3");
  decodeB.resolve({ pcm: fullFrame(200), sampleRate: 8000 });
  await operationB;
  const statusCount = h.state().statuses.length;
  decodeA.reject(new Error("kontrolowany blad"));
  await operationA;
  assert.equal(h.state().vosPreview.sourceName, "z pliku: nowszy.mp3");
  assert.equal(h.state().statuses.length, statusCount);
  assert.equal(h.state().vosProcessingFile, false);
});

test("zmiana postaci podczas odczytu zatrzymuje tor przed decode", async () => {
  const read = deferred();
  let current = true;
  let decodeCalls = 0;
  const h = compile({
    decodeAudioFile: async () => { decodeCalls += 1; return { pcm: new Int16Array([1]), sampleRate: 8000 }; },
  }, { isCurrent: () => current });
  const originalCapture = h.vosProcessPickedFile;
  assert.equal(typeof originalCapture, "function");
  const operation = h.vosProcessPickedFile(file(1, "kontekst.mp3", read.promise));
  current = false;
  read.resolve(new Uint8Array([1]).buffer);
  await operation;
  assert.equal(decodeCalls, 0);
  assert.equal(h.state().vosPreview, null);
});

test("destroy podczas decode nie publikuje podgladu", async () => {
  const decode = deferred();
  let current = true;
  const h = compile({
    decodeAudioFile: () => decode.promise,
  }, { isCurrent: () => current });
  const operation = h.vosProcessAudioFile(new Uint8Array([1]), "destroy.mp3");
  await Promise.resolve();
  await Promise.resolve();
  current = false;
  decode.resolve({ pcm: new Int16Array([1]), sampleRate: 8000 });
  await operation;
  assert.equal(h.state().vosPreview, null);
});


test("plik z PCM krotszym niz 20 ms jest odrzucany przed kodowaniem", async () => {
  let encodeCalls = 0;
  const h = compile({
    decodeAudioFile: async () => ({ pcm: new Int16Array(159).fill(1000), sampleRate: 8000 }),
    encodeOpusWebm: async () => { encodeCalls += 1; return new Uint8Array([1, 2]); },
  });
  await h.vosProcessAudioFile(new Uint8Array([1]), "krotki.webm");
  assert.equal(h.state().vosPreview, null);
  assert.equal(encodeCalls, 0);
  assert.match(h.state().statuses.at(-1).text, /za krótkie|niekompletne/);
});

test("pusty wynik Opus dla pliku: podglad zyje z diet null (terminal C2 probuje wysylka)", async () => {
  const h = compile({
    decodeAudioFile: async () => ({ pcm: new Int16Array(320).fill(1000), sampleRate: 8000 }),
    encodeOpusWebm: async () => new Uint8Array(0),
  }, { targets: [{ name: "Odbiorca", machine: { peerCaps: 0x21 } }], dietFromWebm: () => null });
  await h.vosProcessAudioFile(new Uint8Array([1]), "pusty.webm");
  assert.ok(h.state().vosPreview, "podglad istnieje mimo pustego Opusa");
  assert.equal(h.state().vosPreview.diet, null);
  assert.equal(h.state().vosProcessingFile, false);
});
