// Fala 7 (ustal. 7) — mirror www: iosReencodeGray ZAWSZE pelna drabinka
// (blok adaptacyjny avg > 1200 zostaje tylko w swiezym picku), tabele
// .gray przemierzone 2026-12-14, etykieta bez "mniej linii".
// RED 2026-12-14 przed implementacja.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

import { IOS_PRESETS } from "../ios.js";

const sourcePath = process.env.ARKSZEPT_TEST_INDEX
  ? new URL(process.env.ARKSZEPT_TEST_INDEX)
  : new URL("../index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");

function functionSource(name) {
  const match = new RegExp("(?:async )?function " + name + "\\(").exec(source);
  assert.ok(match, `brak funkcji ${name}`);
  const open = source.indexOf("{", match.index);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, i + 1);
    }
  }
  assert.fail(`nie zamknieta funkcja ${name}`);
}

function compile(body, deps) {
  const wrapped = `function __harness() {\n${body}\n}\n`;
  const js = stripTypeScriptTypes(wrapped, { mode: "strip" });
  return new Function("deps", `${js}\nreturn __harness();`)(deps);
}

function preview(overrides = {}) {
  return {
    decoded: { rgba: new Uint8Array(4 * 100), width: 5, height: 5 },
    encoded: new Uint8Array([1, 2, 3]),
    format: 3,
    width: 5, height: 5, quality: 40, maxDim: 1024,
    caption: "", lines: 1, gray: false, sourceName: "x.png",
    ...overrides,
  };
}

test("7a: iosReencodeGray nie zawiera adaptacyjnego ucinania rungow", () => {
  const fn = functionSource("iosReencodeGray");
  assert.ok(!fn.includes("speed.avg > 1200"),
    "blok avg > 1200 wylecial z iosReencodeGray (re-enkod zawsze pelna drabinka)");
});

test("7a: iosReencodeGray przekazuje pelna drabieke mimo wolnego enkodera", async () => {
  // pomiar avg > 1200 istnieje, a mimo to runIosLadder dostaje wszystkie
  // rungi od 1024 px — mirror scenariusza z ios_gray_ladder.test.mjs www
  const body = `
    let iosPreview = null;
    let iosEncoding = false;
    let contact = deps.contact;
    const iosSt = deps.iosSt;
    const activeContact = () => contact;
    const captureCharacterOperation = (c) => c ? { contact: c, lifecycle: 1 } : null;
    const iosOperationCurrent = (gen, operation) => gen === iosSt.generation && !!operation && operation.contact === contact;
    const loadTtlSec = () => null;
    const bearerOf = (c) => c.bearer;
    const TELEPATHY_MAX_LINES = 2;
    const IMAGE_FORMAT_AVIF = 3;
    const IMAGE_MAX_LINES = 6;
    const IOS_PRESETS = deps.IOS_PRESETS;
    const iosSpeed = { 0: { avg: 5000, n: 5 }, 3: { avg: 5000, n: 5 } };
    const paintYield = async () => undefined;
    const ios = { encodeImage: async () => new Uint8Array(400) };
    const runIosLadder = async (opts) => {
      deps.ladderInputs.push(opts.presets.map(([md, q]) => [md, q]));
      const encoded = await opts.encodeRung(opts.presets[0][0], opts.presets[0][1]);
      return { encoded, maxDim: opts.presets[0][0], quality: opts.presets[0][1] };
    };
    const imageWireLines = () => 1;
    const iosSyncMirror = () => { iosPreview = iosSt.preview; iosEncoding = iosSt.encoding; };
    const renderHistory = () => {};
    const setStatus = () => {};
    const iosLimitStatus = () => null;
    const console = { error: () => {} };
    const clearIosPreviewUrl = () => {};
    const vosAbort = () => {};
    const saveIosGray = async () => true;
    const isWindowOpen = () => true;
    const ui = {};
    const TextEncoder = globalThis.TextEncoder;
    ${functionSource("iosReencodeGray")}
    return { iosReencodeGray, sync() { iosSyncMirror(); } };
  `;
  const iosSt = (await import("../ios_state.js")).createIosPreviewState();
  const ladderInputs = [];
  const contact = { name: "KontaktTest", bearer: "szept", characterGeneration: 1 };
  const h = compile(body, { iosSt, IOS_PRESETS, ladderInputs, contact });
  const gen = iosSt.beginPick();
  assert.equal(iosSt.publishFinal(gen, preview()), true);
  h.sync();
  await h.iosReencodeGray(true);
  assert.equal(ladderInputs.length, 1, "jeden przejazd drabinki");
  assert.deepEqual(ladderInputs[0][0], [1024, 40],
    "pelna drabinka od 1024/40 mimo avg > 1200");
  assert.equal(ladderInputs[0].length, IOS_PRESETS.avif.gray.length,
    "wszystkie rungi tabeli gray przekazane");
});

test("7b: tabele gray przemierzone 2026-12-14 (mirror ios.js www)", () => {
  assert.deepEqual(IOS_PRESETS.avif.gray, IOS_PRESETS.avif.color,
    "avif gray: parzystosc zmierzona na fixture");
  assert.deepEqual(IOS_PRESETS.webp.gray,
    [[640, 30], [640, 20], [480, 40], [480, 30], [400, 50], [320, 50]],
    "webp gray: przemierzone rungi 2026-12-14");
  for (const format of ["avif", "webp"]) {
    assert.equal(IOS_PRESETS[format].gray.length, IOS_PRESETS[format].color.length,
      `${format}: tyle samo rung gray co color`);
    IOS_PRESETS[format].gray.forEach(([md, q], i) => {
      const [cmd, cq] = IOS_PRESETS[format].color[i];
      assert.ok(md <= cmd, `${format} rung ${i}: wymiar gray <= color`);
      assert.ok(q >= cq, `${format} rung ${i}: jakosc gray >= color`);
    });
  }
});

test("7c: etykieta podgladu gray bez nieprawdziwego 'mniej linii'", () => {
  assert.ok(!source.includes("mniej linii"), "index.ts dg bez 'mniej linii'");
  assert.ok(source.includes("Wyślij w skali szarości"), "etykieta gray zostaje");
});
