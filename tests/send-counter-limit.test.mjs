import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ContactMachine2,
  Session2,
  buildDeleteInner,
  buildReactionInner,
  deriveSessionKeys2,
  parseFrame2,
  parseMachineSnapshot2,
  x25519Base,
} from "../wire.js";

const LIMIT = 0x100000000;
const LAST = 0xffffffff;
const REASON = "przepelnienie licznika wysylkowego";
const MESSAGE = "Nie wysłano. Osiągnięto limit numerów wiadomości dla tego parowania. Sparuj ponownie, aby kontynuować.";
const OPTS = { timeout: 20000 };
const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function textInner(text = "x") {
  return new Uint8Array([0, ...new TextEncoder().encode(text)]);
}

function keypair(label) {
  const priv = createHash("sha256").update(label).digest();
  return { priv: new Uint8Array(priv), pub: x25519Base(new Uint8Array(priv)) };
}

function countingCrypt() {
  let encryptions = 0;
  return {
    get encryptions() { return encryptions; },
    async aesGcmEncrypt(key, nonce, plaintext, aad) {
      encryptions += 1;
      const imported = await webcrypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, ["encrypt"]);
      return new Uint8Array(await webcrypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
        imported,
        plaintext,
      ));
    },
    async sha256(data) {
      return new Uint8Array(await webcrypto.subtle.digest("SHA-256", data));
    },
  };
}

async function limitedSession(nextSend = LAST - 1) {
  const a = keypair("counter-limit-a");
  const b = keypair("counter-limit-b");
  const keys = await deriveSessionKeys2(a.priv, a.pub, b.pub);
  const snapshots = [];
  const crypt = countingCrypt();
  const session = new Session2({
    kSend: keys.kSend,
    kRecv: keys.kRecv,
    nextSend,
    persist(snapshot) { snapshots.push(snapshot); return true; },
    crypt,
  });
  return { session, snapshots, crypt };
}

function generator(queue) {
  const pending = queue.slice();
  return () => {
    assert.ok(pending.length > 0, "brak zaplanowanego klucza");
    return pending.shift();
  };
}

function machine(queue, extra = {}) {
  return new ContactMachine2({
    generateKeyPair: generator(queue),
    persist: () => true,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
    ...extra,
  });
}

test("seal akceptuje dwa ostatnie countery i blokuje kolejny przed AES oraz zapisem", OPTS, async () => {
  const { session, snapshots, crypt } = await limitedSession();
  const beforeLast = await session.seal(textInner("przedostatnia"));
  assert.equal(beforeLast.ok, true);
  assert.equal(parseFrame2(beforeLast.frame).counter, LAST - 1);
  const last = await session.seal(textInner("ostatnia"));
  assert.equal(last.ok, true);
  assert.equal(parseFrame2(last.frame).counter, LAST);
  assert.equal(session.nextSend, LIMIT);
  assert.equal(snapshots.length, 2);

  const key = session.kSend.slice();
  const blocked = await session.seal(textInner("nie wyslac"));
  assert.deepEqual(blocked, { ok: false, reason: REASON });
  assert.equal(crypt.encryptions, 2, "trzecia operacja nie moze wywolac AES");
  assert.equal(snapshots.length, 2, "trzecia operacja nie moze zmienic persist");
  assert.equal(session.nextSend, LIMIT);
  assert.deepEqual(session.kSend, key, "odmowa nie zuzywa klucza");
});

test("restart zachowuje wyczerpany counter i nadal blokuje seal", OPTS, async () => {
  const { session, snapshots } = await limitedSession(LAST);
  assert.equal((await session.seal(textInner())).ok, true);
  const stored = snapshots.at(-1);
  const encoded = {
    version: 1,
    state: "sparowany",
    verified: false,
    pending: [],
    incoming: null,
    fp8: Buffer.alloc(8).toString("base64"),
    peerCaps: 0,
    session: {
      kSend: Buffer.from(stored.kSend).toString("base64"),
      kRecv: Buffer.from(stored.kRecv).toString("base64"),
      nextSend: stored.nextSend,
      lastRecv: stored.lastRecv,
    },
  };
  const parsed = parseMachineSnapshot2(encoded, (value) => new Uint8Array(Buffer.from(value, "base64")));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.snapshot.session.nextSend, LIMIT);

  let persists = 0;
  const restored = machine([], {
    snapshot: parsed.snapshot,
    persist: () => { persists += 1; return true; },
    crypt: countingCrypt(),
  });
  const blocked = await restored.session.seal(textInner("po restarcie"));
  assert.deepEqual(blocked, { ok: false, reason: REASON });
  assert.equal(restored.session.nextSend, LIMIT);
  assert.equal(persists, 0);
});

test("DELETE i REACTION zachowuja pelny uint32 bez zawijania", OPTS, () => {
  const del = buildDeleteInner([LAST]);
  assert.equal(new DataView(del.buffer).getUint32(2, false), LAST);
  assert.deepEqual(ContactMachine2.prototype.applyInner.call({}, del), { kind: "delete", counters: [LAST] });

  const reaction = buildReactionInner(3, LAST);
  assert.equal(new DataView(reaction.buffer).getUint32(2, false), LAST);
  assert.deepEqual(ContactMachine2.prototype.applyInner.call({}, reaction), { kind: "reaction", emoji: 3, counter: LAST });
});

test("limit nie wywoluje automatycznego rekey; swiadomy re-pair otwiera nowa epoke", OPTS, async () => {
  const a0 = keypair("counter-repair-a0");
  const a1 = keypair("counter-repair-a1");
  const b0 = keypair("counter-repair-b0");
  const b1 = keypair("counter-repair-b1");
  const A = machine([a0, a1]);
  const B = machine([b0, b1]);
  A.clickPair();
  B.rxOffer(parseFrame2(A.lastOfferFrame).pub);
  const accepted = await B.clickAccept();
  await A.rxAccept(parseFrame2(accepted.frame).pub, parseFrame2(accepted.frame).echo);

  A.session.nextSend = LIMIT;
  A.session.lastRecv = 17;
  const oldEpoch = A.session.epoch;
  const oldKey = A.session.kSend.slice();
  const blocked = await A.session.seal(textInner("limit"));
  assert.equal(blocked.ok, false);
  assert.equal(A.session.epoch, oldEpoch);
  assert.equal(A.session.nextSend, LIMIT);
  assert.equal(A.session.lastRecv, 17);
  assert.deepEqual(A.session.kSend, oldKey);

  const offer = A.clickPair();
  assert.equal(A.session.epoch, oldEpoch, "sama oferta nie resetuje epoki");
  assert.equal(A.session.nextSend, LIMIT);
  assert.equal(A.session.lastRecv, 17);
  B.rxOffer(parseFrame2(offer.frame).pub);
  const repaired = await B.clickAccept();
  const done = await A.rxAccept(parseFrame2(repaired.frame).pub, parseFrame2(repaired.frame).echo);
  assert.equal(done.kind, "repaired");
  assert.equal(A.session.epoch, oldEpoch + 1);
  assert.equal(A.session.nextSend, 0);
  assert.equal(A.session.lastRecv, -1);
  const sent = await A.session.seal(textInner("nowa epoka"));
  assert.equal(sent.ok, true);
  assert.equal(parseFrame2(sent.frame).counter, 0);
  assert.equal((await B.session.open(sent.frame)).kind, "ok");
});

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

test("UI pokazuje dokladny komunikat limitu i nie uruchamia transportu", OPTS, async () => {
  const { session, crypt } = await limitedSession(LIMIT);
  const contact = {
    name: "KontaktA",
    encryptOut: true,
    bearer: "szept",
    history: [],
    unseenCount: 0,
    machine: { fp8: new Uint8Array(8), session },
  };
  const statuses = [];
  let transports = 0;
  const deps = {
    apiRef: {},
    captureDraftOperation: (contactName) => ({ contactName, value: "test", version: 1 }),
    claimDraft: () => true,
    releaseDraft: () => {},
    normalizeComposerText: (value) => value.replace(/\s+$/, ""),
    clearDraftIfCurrent: () => true,
    ui: { textarea: { value: "nie wyslac" } },
    activeContactName: contact.name,
    contacts: new Map([[contact.name, contact]]),
    bearerOf: () => "szept",
    gateForms: () => true,
    mcMode: "current",
    loadTtlSec: () => null,
    INNER2_TEXT: 0,
    captureCharacterOperation: () => ({}),
    characterOperationCurrent: () => true,
    isWindowOpen: () => false,
    setStatus: (...args) => statuses.push(args),
    msgIdOfMsgFrame: () => "AAA",
    parseFrame2: () => ({ type: "msg", counter: 0 }),
    fp8Hex: () => "0000000000000000",
    HISTORY_CAP: 100,
    pushCapped: (history, entry) => history.push(entry),
    noteSent: () => ({}),
    sendFrameLines: async () => { transports += 1; return { ok: true, status: "wyslano", sentLines: 1, totalLines: 1 }; },
    pendingKey: (name, id) => name + ":" + id,
    pendingSends: new Map(),
    window: { setTimeout: () => 1 },
    SEND_ECHO_TIMEOUT_MS: 5000,
  };
  const mapStart = source.indexOf("const SEAL_REASON_HUMAN");
  const mapEnd = source.indexOf("\n};", mapStart);
  assert.ok(mapStart >= 0 && mapEnd > mapStart);
  const map = source.slice(mapStart, mapEnd + 3)
    .replace("SEAL_REASON_HUMAN: Record<string, string>", "SEAL_REASON_HUMAN");
  const humanize = functionSource("humanizeSealReason")
    .replace("function humanizeSealReason(reason: string | null | undefined): string {", "function humanizeSealReason(reason) {");
  const hasFormatter = source.includes("function sealErrorMessage(");
  const formatter = hasFormatter
    ? functionSource("sealErrorMessage").replace("function sealErrorMessage(reason: string | null | undefined): string {", "function sealErrorMessage(reason) {")
    : "function sealErrorMessage(reason) { return 'Błąd szyfrowania: ' + humanizeSealReason(reason); }";
  const send = functionSource("sendText")
    .replace("async function sendText(): Promise<void> {", "async function sendText() {")
    .replace("    let inner: Uint8Array;", "    let inner;")
    .replace("        const plainEntry: HistoryEntry = {", "        const plainEntry = {")
    .replace("    let sealed: { ok: true; frame: Uint8Array } | { ok: false; reason: string };", "    let sealed;")
    .replace("    const entry: HistoryEntry = {", "    const entry = {");
  const factory = new Function("deps", `
    const {
      apiRef, ui, activeContactName, contacts, bearerOf, gateForms, mcMode,
      loadTtlSec, INNER2_TEXT, captureCharacterOperation, characterOperationCurrent,
      isWindowOpen, setStatus, msgIdOfMsgFrame, parseFrame2, fp8Hex, HISTORY_CAP,
      pushCapped, noteSent, sendFrameLines, pendingKey, pendingSends, window,
      SEND_ECHO_TIMEOUT_MS, captureDraftOperation, claimDraft, releaseDraft, clearDraftIfCurrent,
      normalizeComposerText,
    } = deps;
    const revokeImageUrl = () => undefined;
    function registerPendingSend(key, record) { pendingSends.set(key, record); return true; }
    ${map}
    ${humanize}
    ${formatter}
    ${send}
    return sendText;
  `);
  await factory(deps)();
  assert.deepEqual(statuses, [[MESSAGE, "error"]]);
  assert.equal(transports, 0);
  assert.equal(crypt.encryptions, 0);
  assert.equal(contact.history.length, 0);
});
