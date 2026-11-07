import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { voiceMinimumSamples } from "../vos.js";

const source = readFileSync(process.env.ARKSZEPT_TEST_INDEX || new URL("../index.ts", import.meta.url), "utf8");

function functionSource(name, nextName) {
  const start = source.indexOf(`function ${name}(`);
  const asyncStart = source.indexOf(`async function ${name}(`);
  const actualStart = asyncStart >= 0 ? asyncStart : start;
  const end = source.indexOf(`function ${nextName}(`, actualStart);
  assert.ok(actualStart >= 0 && end > actualStart, `brak wycinka ${name}`);
  return source.slice(actualStart, end);
}

const processFile = functionSource("vosProcessAudioFile", "renderVosPreview")
  .replace("async function vosProcessAudioFile(bytes: Uint8Array, name: string, fileGeneration: number | null = null): Promise<void>", "async function vosProcessAudioFile(bytes, name, fileGeneration = null)")
  .replace("let decoded: { pcm: Int16Array; sampleRate: number };", "let decoded;")
  .replace("let webm: Uint8Array | null = null;", "let webm = null;")
  .replace("let encodedDiet: Uint8Array | null = null;", "let encodedDiet = null;");
const abort = functionSource("vosAbort", "normalizeEmojiRecent")
  .replace("function vosAbort(): void", "function vosAbort()");

function compile(vos) {
  const statuses = [];
  const factory = new Function("deps", `
    const {
      EMOJI_ALL, vos, statuses, apiRef, ui, activeContact, setStatus, mcVoiceTargets,
      VOICE_HARD_STOP_MS, VOICE_HARD_STOP_SOLO_MS,
      trimSilence, cutVoiceCap, dietFromWebm, voiceMinimumSamples,
      VOICE_SHORT_OR_INCOMPLETE,
      renderPicker, renderHistory, iosAbort, paintYield,
      captureCharacterOperation, characterOperationCurrent,
      window, renderVosRecIndicator, updateControlsEnabled,
    } = deps;
    let vosPreview = null;
    let vosRecording = null;
    let vosStartPending = null;
    let vosStopPending = null;
    let vosProcessingFile = false;
    let vosGeneration = 0;
    let settingsOpen = false;
    let helpOpen = false;
    let ttlMenuOpen = false;
    let sasViewOpen = false;
    let pickerOpen = false;
    ${processFile}
    ${abort}
    return {
      vosProcessAudioFile, vosAbort,
      state: () => ({ vosPreview, vosProcessingFile, vosGeneration, statuses }),
    };
  `);
  return factory({
    EMOJI_ALL: [],
    vos, statuses,
    apiRef: {}, ui: {},
    activeContact: () => ({ encryptOut: true }),
    setStatus: (text, kind) => statuses.push({ text, kind }),
    mcVoiceTargets: () => ({ targets: [] }),
    VOICE_HARD_STOP_MS: 10000,
    VOICE_HARD_STOP_SOLO_MS: 30000,
    trimSilence: (pcm) => ({ pcm, durationMs: 1000 }),
    cutVoiceCap: (pcm) => ({ pcm, cut: false }),
    dietFromWebm: () => null,
    voiceMinimumSamples,
    VOICE_SHORT_OR_INCOMPLETE: "Nagranie jest za krótkie lub niekompletne — spróbuj ponownie",
    renderPicker: () => undefined,
    renderHistory: () => undefined,
    iosAbort: () => undefined,
    paintYield: () => Promise.resolve(),
    captureCharacterOperation: () => ({}),
    characterOperationCurrent: () => true,
    window: { clearInterval: () => undefined, clearTimeout: () => undefined },
    renderVosRecIndicator: () => undefined,
    updateControlsEnabled: () => undefined,
  });
}

test("6.4 pozny decode po anulowaniu nie publikuje podgladu ani nie wysyla", async () => {
  let resolveDecode;
  let announceDecode;
  const decodeStarted = new Promise((resolve) => { announceDecode = resolve; });
  let encodeCalls = 0;
  const h = compile({
    decodeAudioFile: () => {
      announceDecode();
      return new Promise((resolve) => { resolveDecode = resolve; });
    },
    encodeOpusWebm: async () => { encodeCalls += 1; return new Uint8Array([1]); },
    abort: async () => undefined,
  });
  const operation = h.vosProcessAudioFile(new Uint8Array([1]), "probka.mp3");
  await decodeStarted;
  h.vosAbort();
  assert.equal(h.state().vosProcessingFile, false);
  resolveDecode({ pcm: new Int16Array([100, -100]), sampleRate: 8000 });
  await operation;
  assert.equal(h.state().vosPreview, null);
  assert.equal(h.state().vosProcessingFile, false);
  assert.equal(encodeCalls, 0);
});

test("6.4 nieanulowane przetwarzanie pliku nadal tworzy podglad", async () => {
  const h = compile({
    decodeAudioFile: async () => ({ pcm: new Int16Array(160).fill(100), sampleRate: 8000 }),
    encodeOpusWebm: async () => new Uint8Array([1]),
    abort: async () => undefined,
  });
  await h.vosProcessAudioFile(new Uint8Array([1]), "probka.mp3");
  assert.ok(h.state().vosPreview);
  assert.equal(h.state().vosPreview.sourceName, "z pliku: probka.mp3");
  assert.equal(h.state().vosProcessingFile, false);
});
