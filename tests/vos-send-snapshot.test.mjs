import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { packOpusDiet, unpackOpusDiet } from "../webm.js";
import { rungChain } from "../vos.js";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function contact(name = "Odbiorca") {
  return {
    name,
    encryptOut: true,
    characterGeneration: 1,
    history: [],
    unseenCount: 0,
    machine: { session: { id: name + "-sesja-1" }, peerCaps: 63, fp8: new Uint8Array(8) },
  };
}

function preview(overrides = {}) {
  return {
    pcm: new Int16Array(160).fill(100),
    sampleRate: 8000,
    durationMs: 1000,
    diet: new Uint8Array([3, 4]),
    caption: "pierwotny podpis",
    sourceName: "z pliku: pierwotny.webm",
    revision: 0,
    ...overrides,
  };
}

function compile(initial, hooks = {}) {
  const start = source.indexOf("async function sendVosPreview(");
  const end = source.indexOf("\nfunction cancelVosPreview()", start);
  assert.ok(start >= 0 && end > start, "brak pelnej funkcji wysylki glosowki");
  const host = contact("Nadawca");
  const rc = contact();
  const contacts = new Map([[host.name, host], [rc.name, rc]]);
  const statuses = [];
  const sent = [];
  const inners = [];
  const encodeCalls = [];
  const deps = {
    apiRef: {}, ui: {}, host, rc, contacts, statuses, sent, inners, encodeCalls,
    activeContact: () => host,
    captureCharacterOperation: () => ({}),
    characterOperationCurrent: hooks.isCurrent || (() => true),
    vosPreviewPlan: (p) => ({ targets: [rc], skipped: [], lines: 6, variants: [{ codecId: hooks.codecId ?? 0, names: [rc.name] }] }),
    vosPreviewPcm8k: (p) => (p || initial).pcm,
    voiceMinimumSamples: (sampleRate, codecId = 6) => Math.ceil(sampleRate * (codecId === 2 ? 40 : 20) / 1000),
    voiceBitstreamComplete: (codecId, bits) => {
      if (!(bits instanceof Uint8Array) || bits.length === 0) return false;
      if (codecId === 6) return unpackOpusDiet(bits) !== null;
      const frameBytes = { 0: 8, 1: 6, 2: 7 }[codecId];
      return Number.isInteger(frameBytes) && bits.length % frameBytes === 0;
    },
    TextEncoder,
    VOICE_HARD_STOP_MS: 10000,
    VOICE_SHORT_OR_INCOMPLETE: "Nagranie jest za krótkie lub niekompletne — spróbuj ponownie",
    TELEPATHY_MAX_LINES: 2,
    setStatus: (text, kind) => statuses.push({ text, kind }),
    paintYield: hooks.paintYield || (() => Promise.resolve()),
    vos: {
      encodeCodec2: hooks.encode || (async (pcm, codecId) => { encodeCalls.push({ pcm, codecId }); return new Uint8Array([7]); }),
      encodeOpusWebm: hooks.encodeOpusWebm || (async () => { throw new Error("brak enkodera Opus w tescie"); }),
    },
    dietFromWebm: (webm) => (webm ? packOpusDiet([new Uint8Array([3, 4])]) : null),
    rungChain,
    voiceTierLines: () => 6,
    voiceBudgetBytes: () => 10000,
    buildVoiceInner: (codecId, durationMs, capBytes, bits) => { inners.push({ codecId, durationMs, capBytes, bits }); return bits; },
    voiceLabelText: () => "wiadomosc glosowa",
    bearerOf: () => "szept",
    pushCapped: (history, entry) => history.push(entry),
    revokeImageUrl: () => undefined,
    HISTORY_CAP: 100,
    isWindowOpen: () => false,
    renderHistory: () => undefined,
    scrollHistoryToBottom: () => undefined,
    renderBackBadge: () => undefined,
    renderNewBelow: () => undefined,
    renderContactList: () => undefined,
    gateForms: () => true,
    humanizeSealReason: (x) => x,
    sendMulticastLeg: hooks.send || (async (h, r, entry, leg, inner) => { sent.push({ host: h, rc: r, entry, leg, inner, session: r.machine.session }); leg.status = "wyslano"; }),
    mcAggregate: () => undefined,
    vosCooldownStart: async () => true,
    renderMicGate: () => undefined,
    console: { error: (...args) => { (hooks.errors || []).push(args); } },
  };
  const body = `
    let vosPreview = null;
    let vosSendPending = null;
    ${source.slice(start, end)}
    return {
      sendVosPreview,
      setPreview: (value) => { vosPreview = value; },
      state: () => ({ vosPreview, vosSendPending }),
    };`;
  const js = stripTypeScriptTypes(`function __harness() {${body}}`, { mode: "strip" });
  const h = new Function("deps", `with (deps) { ${js}\nreturn __harness(); }`)(deps);
  h.setPreview(initial);
  return { h, host, rc, contacts, statuses, sent, inners, encodeCalls };
}

test("wysylka uzywa niezmiennej kopii PCM i diety przechwyconej przy kliknieciu", async () => {
  const paint = deferred();
  const p = preview({ diet: packOpusDiet([new Uint8Array([3, 4])]) });
  const x = compile(p, { codecId: 6, paintYield: () => paint.promise });
  const operation = x.h.sendVosPreview();
  p.pcm[0] = 999;
  p.diet[0] = 99;
  paint.resolve();
  await operation;
  assert.equal(x.sent.length, 1);
  assert.deepEqual(Array.from(unpackOpusDiet(x.inners[0].bits).packets[0]), [3, 4]);
});

test("nowszy podglad podczas kodowania uniewaznia stara wysylke przed transportem", async () => {
  const encode = deferred();
  const started = deferred();
  const p = preview();
  const newer = preview({ caption: "nowszy", sourceName: "z pliku: nowszy.webm" });
  const x = compile(p, { encode: () => { started.resolve(); return encode.promise; } });
  const operation = x.h.sendVosPreview();
  await started.promise;
  x.h.setPreview(newer);
  encode.resolve(new Uint8Array([7]));
  await operation;
  assert.equal(x.sent.length, 0);
  assert.equal(x.h.state().vosPreview, newer);
  assert.equal(x.host.history.length, 0);
});

test("zmiana podpisu podczas kodowania uniewaznia operacje i zachowuje szkic", async () => {
  const encode = deferred();
  const started = deferred();
  const p = preview();
  const x = compile(p, { encode: () => { started.resolve(); return encode.promise; } });
  const operation = x.h.sendVosPreview();
  await started.promise;
  p.caption = "zmieniony podpis";
  p.revision += 1;
  encode.resolve(new Uint8Array([7]));
  await operation;
  assert.equal(x.sent.length, 0);
  assert.equal(x.h.state().vosPreview, p);
  assert.equal(p.caption, "zmieniony podpis");
});

test("podmiana kontaktu podczas kodowania zatrzymuje wysylke przed komenda", async () => {
  const encode = deferred();
  const started = deferred();
  const p = preview();
  const x = compile(p, { encode: () => { started.resolve(); return encode.promise; } });
  const operation = x.h.sendVosPreview();
  await started.promise;
  const replacement = contact();
  replacement.machine.session = { id: "obca-sesja" };
  x.contacts.set(x.rc.name, replacement);
  encode.resolve(new Uint8Array([7]));
  await operation;
  assert.equal(x.sent.length, 0);
  assert.equal(x.host.history.length, 0);
});

test("zmiana sesji odbiorcy podczas kodowania zatrzymuje stara operacje", async () => {
  const encode = deferred();
  const started = deferred();
  const p = preview();
  const x = compile(p, { encode: () => { started.resolve(); return encode.promise; } });
  const operation = x.h.sendVosPreview();
  await started.promise;
  x.rc.machine.session = { id: "nowa-sesja" };
  encode.resolve(new Uint8Array([7]));
  await operation;
  assert.equal(x.sent.length, 0);
  assert.equal(x.host.history.length, 0);
});

test("podwojne klikniecie tego samego podgladu ma jedna operacje i jeden transport", async () => {
  const encode = deferred();
  let calls = 0;
  const x = compile(preview(), { encode: () => { calls += 1; return encode.promise; } });
  const first = x.h.sendVosPreview();
  const second = x.h.sendVosPreview();
  encode.resolve(new Uint8Array(8));
  await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(x.sent.length, 1);
});

test("pozny blad starego kodowania nie nadpisuje statusu nowszego podgladu", async () => {
  const encode = deferred();
  const started = deferred();
  const errors = [];
  const newer = preview({ caption: "nowszy" });
  const x = compile(preview(), { errors, encode: () => { started.resolve(); return encode.promise; } });
  const operation = x.h.sendVosPreview();
  await started.promise;
  x.h.setPreview(newer);
  encode.reject(new Error("kontrolowany blad"));
  await operation;
  assert.equal(x.sent.length, 0);
  assert.equal(x.statuses.length, 0);
  assert.equal(x.h.state().vosPreview, newer);
});


test("pusty bitstream Codec2 zachowuje szkic i nie wykonuje transportu", async () => {
  const p = preview();
  const x = compile(p, { encode: async () => new Uint8Array(0) });
  await x.h.sendVosPreview();
  assert.equal(x.sent.length, 0);
  assert.equal(x.h.state().vosPreview, p);
  assert.match(x.statuses.at(-1).text, /za krótkie|niekompletne/);
});

test("ucieta ramka Codec2 jest odrzucana przed szyfrowaniem", async () => {
  const p = preview();
  const x = compile(p, { encode: async () => new Uint8Array(7) });
  await x.h.sendVosPreview();
  assert.equal(x.sent.length, 0);
  assert.equal(x.h.state().vosPreview, p);
  assert.match(x.statuses.at(-1).text, /za krótkie|niekompletne/);
});

test("PCM krotszy niz minimum pierwszego rungu odrzucany przed szyfrowaniem", async () => {
  const p = preview({ pcm: new Int16Array(160), durationMs: 20 });
  const x = compile(p, { codecId: 2 });
  await x.h.sendVosPreview();
  assert.equal(x.sent.length, 0);
  assert.equal(x.h.state().vosPreview, p);
  assert.match(x.statuses.at(-1).text, /za krótkie|niekompletne/);
});

test("uszkodzony kontener Opus z podgladu jest kodowany ponownie przed transportem", async () => {
  const opusCalls = [];
  const p = preview({ diet: new Uint8Array([0, 0]) });
  const x = compile(p, {
    codecId: 6,
    encodeOpusWebm: async (pcm, rate, bps) => { opusCalls.push(bps); return new Uint8Array([8]); },
  });
  await x.h.sendVosPreview();
  // dieta [0,0] nie przechodzi walidacji -> lancuch koduje ponownie (24k)
  assert.equal(x.sent.length, 1);
  assert.deepEqual(opusCalls, [24000]);
  assert.deepEqual(Array.from(unpackOpusDiet(x.inners[0].bits).packets[0]), [3, 4]);
});

test("awaria enkodera 24k schodzi na 12k i wysyla (lancuch bezpieczenstwa 1.3.1)", async () => {
  const opusCalls = [];
  const p = preview({ diet: null });
  const x = compile(p, {
    codecId: 6,
    encodeOpusWebm: async (pcm, rate, bps) => {
      opusCalls.push(bps);
      if (bps === 24000) throw new Error("awaria rungu 24k");
      return new Uint8Array([8]);
    },
  });
  await x.h.sendVosPreview();
  assert.deepEqual(opusCalls, [24000, 12000]);
  assert.equal(x.sent.length, 1);
  assert.equal(x.inners[0].codecId, 6);
});
