import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildTextTimedInner,
  ContactMachine2,
  INNER2_TEXT,
  TIMED_TEXT_MAX_TTL_SEC,
} from "../wire.js";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");
const OPTS = { timeout: 20000 };

function functionSource(name) {
  const start = source.indexOf(`function ${name}(`);
  const asyncStart = source.indexOf(`async function ${name}(`);
  const selected = asyncStart >= 0 ? asyncStart : start;
  const end = source.indexOf("\n}\n", selected);
  assert.ok(selected >= 0 && end > selected, `brak funkcji ${name}`);
  return source.slice(selected, end + 3);
}

function parse(inner) {
  return ContactMachine2.prototype.applyInner.call({}, inner);
}

function rawTimed(ttlSec) {
  const inner = new Uint8Array(6);
  inner[0] = 0x05;
  new DataView(inner.buffer).setUint32(1, ttlSec, false);
  inner[5] = 120;
  return inner;
}

test("serializer i parser akceptuja granice 1 oraz 3600", OPTS, () => {
  assert.equal(TIMED_TEXT_MAX_TTL_SEC, 3600);
  for (const ttlSec of [1, TIMED_TEXT_MAX_TTL_SEC]) {
    const inner = buildTextTimedInner(ttlSec, "granica");
    assert.equal(inner[0], 0x05);
    assert.equal(new DataView(inner.buffer).getUint32(1, false), ttlSec);
    const decoded = parse(inner);
    assert.equal(decoded.kind, "text");
    assert.equal(decoded.text, "granica");
    assert.equal(decoded.ttlSec, ttlSec);
  }
});

test("serializer odrzuca niepoprawne TTL przed zlozeniem ramki", OPTS, () => {
  const invalid = [
    -1, 0, 3601, 0x100000000, 0x100000001,
    1.5, NaN, Infinity, -Infinity,
    "120", null, undefined, {}, Number.MAX_SAFE_INTEGER,
  ];
  for (const value of invalid) {
    assert.throws(() => buildTextTimedInner(value, "nie wyslac"), /TTL|ttl/,
      `wartosc powinna zostac odrzucona: ${String(value)}`);
  }
});

test("parser ma zgodne granice i nie przyjmuje recznie zawinietych wartosci", OPTS, () => {
  for (const ttlSec of [0, 3601, 0xffffffff]) {
    assert.equal(parse(rawTimed(ttlSec)).kind, "unknown");
  }
  const plain = new Uint8Array([INNER2_TEXT, 120]);
  assert.deepEqual(parse(plain), { kind: "text", text: "x" });
});

function senderHarness(transportResult = { ok: true, status: "wyslano", sentLines: 3, totalLines: 3 }) {
  let now = 100000;
  let clearCount = 0;
  const entryBox = [];
  const contact = {
    name: "KontaktA",
    encryptOut: true,
    bearer: "szept",
    history: [],
    unseenCount: 1,
    machine: {
      fp8: new Uint8Array(8),
      session: {
        active: true,
        async seal(inner) {
          assert.equal(new DataView(inner.buffer).getUint32(1, false), 120);
          return { ok: true, frame: new Uint8Array([2]) };
        },
      },
    },
  };
  const statuses = [];
  const deps = {
    apiRef: {},
    captureDraftOperation: (contactName) => ({ contactName, value: "test", version: 1 }),
    claimDraft: () => true,
    releaseDraft: () => {},
    normalizeComposerText: (value) => value.replace(/\s+$/, ""),
    clearDraftIfCurrent: () => { clearCount += 1; return true; },
    ui: { textarea: { value: "czasowa" } },
    activeContactName: "KontaktA",
    contacts: new Map([["KontaktA", contact]]),
    bearerOf: () => "szept",
    gateForms: () => true,
    mcMode: "current",
    loadTtlSec: () => 120,
    buildTextTimedInner,
    INNER2_TEXT,
    captureCharacterOperation: () => ({}),
    characterOperationCurrent: () => true,
    msgIdOfMsgFrame: () => "AAA",
    parseFrame2: () => ({ type: "msg", counter: 0 }),
    fp8Hex: () => "0000000000000000",
    HISTORY_CAP: 100,
    pushCapped: (history, entry) => { history.push(entry); entryBox.push(entry); },
    noteSent: () => ({}),
    sendFrameLines: async () => {
      now = 500000;
      assert.equal(entryBox[0].expiresAt, undefined, "TTL nie moze startowac przed transportem");
      return transportResult;
    },
    pendingKey: (name, id) => name + ":" + id,
    pendingSends: new Map(),
    window: { setTimeout: () => 1, clearTimeout: () => {} },
    isWindowOpen: () => false,
    setStatus: (...args) => statuses.push(args),
    humanizeSealReason: String,
    SEND_ECHO_TIMEOUT_MS: 5000,
  };
  const fn = functionSource("sendText")
    .replace("async function sendText(): Promise<void> {", "async function sendText() {")
    .replace("    let inner: Uint8Array;", "    let inner;")
    .replace("        const plainEntry: HistoryEntry = {", "        const plainEntry = {")
    .replace(
      "    let sealed: { ok: true; frame: Uint8Array } | { ok: false; reason: string };",
      "    let sealed;"
    )
    .replace("    const entry: HistoryEntry = {", "    const entry = {");
  const factory = new Function("deps", "Date", `
    const {
      apiRef, ui, activeContactName, contacts, bearerOf, gateForms, mcMode,
      loadTtlSec, buildTextTimedInner, INNER2_TEXT, captureCharacterOperation,
      characterOperationCurrent, msgIdOfMsgFrame, parseFrame2, fp8Hex,
      HISTORY_CAP, pushCapped, noteSent, sendFrameLines, pendingKey,
      pendingSends, window, isWindowOpen, setStatus, humanizeSealReason,
      SEND_ECHO_TIMEOUT_MS, captureDraftOperation, claimDraft, releaseDraft, clearDraftIfCurrent,
      normalizeComposerText,
    } = deps;
    const revokeImageUrl = () => undefined;
    function registerPendingSend(key, record) { pendingSends.set(key, record); return true; }
    ${fn}
    return sendText;
  `);
  return {
    async run() {
      await factory(deps, { now: () => now })();
      return { entry: entryBox[0], statuses, clearCount };
    },
  };
}

test("TTL nadawcy liczy sie od chwili wyslania", OPTS, async () => {
  const r = await senderHarness().run();
  assert.equal(r.entry.ts, 100000);
  assert.equal(r.entry.status, "wyslano");
  assert.equal(r.entry.expiresAt, 500000 + 120000);
  assert.equal(r.clearCount, 1);
});

test("czesciowa awaria nie startuje TTL i zachowuje szkic", OPTS, async () => {
  const r = await senderHarness({
    ok: false,
    status: "wyslano-czesciowo",
    sentLines: 1,
    totalLines: 3,
    reason: "Błąd wysyłki (linia 2/3)",
  }).run();
  assert.equal(r.entry.status, "wyslano-czesciowo");
  assert.equal(r.entry.expiresAt, undefined);
  assert.equal(r.clearCount, 0);
  assert.deepEqual(r.statuses.at(-1), [
    "Wysłano częściowo: 1 z 3 linii. Pozostałych nie ponowiono; szkic zachowano.",
    "error",
  ]);
});

function receiverHarness(entry) {
  let now = 900000;
  const revoked = [];
  const contact = { name: "KontaktA", history: [entry], unseenCount: 1 };
  const deps = {
    contacts: new Map([["KontaktA", contact]]),
    activeContactName: null,
    syncCharacterContext: () => false,
    revokeImageUrl: (e) => revoked.push(e),
    isWindowOpen: () => false,
    ui: null,
    renderHistory() {},
    renderBackBadge() {},
    renderNewBelow() {},
  };
  const reveal = functionSource("revealTimed").replace(
    "function revealTimed(contact: Contact, e: HistoryEntry): void {",
    "function revealTimed(contact, e) {"
  );
  const sweep = functionSource("sweepExpired")
    .replace("function sweepExpired(): void {", "function sweepExpired() {")
    .replace("        const expired: HistoryEntry[] = [];", "        const expired = [];");
  const factory = new Function("deps", "Date", `
    const {
      contacts, activeContactName, syncCharacterContext, revokeImageUrl,
      isWindowOpen, ui, renderHistory, renderBackBadge, renderNewBelow,
    } = deps;
    ${reveal}
    ${sweep}
    return { revealTimed, sweepExpired };
  `);
  const api = factory(deps, { now: () => now });
  return {
    reveal: () => api.revealTimed(contact, entry),
    at(ms) { now = ms; api.sweepExpired(); },
    contact,
    revoked,
    source: reveal + sweep,
  };
}

test("TTL odbiorcy liczy sie od otwarcia, a wygasniecie jest lokalne", OPTS, () => {
  const entry = { ttlSec: 120, revealed: false };
  const h = receiverHarness(entry);
  assert.equal(entry.expiresAt, undefined);
  h.reveal();
  assert.equal(entry.revealed, true);
  assert.equal(entry.expiresAt, 900000 + 120000);
  h.at(1019999);
  assert.equal(h.contact.history.length, 1);
  h.at(1020000);
  assert.equal(h.contact.history.length, 0);
  assert.deepEqual(h.revoked, [entry]);
  assert.doesNotMatch(h.source, /command\.send|sendConsciousCommand|sendFrameLines|doDeleteRemote/);
});
