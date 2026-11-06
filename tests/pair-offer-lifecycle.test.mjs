import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ContactMachine2,
  parseFrame2,
  parseMachineSnapshot2,
  x25519Base,
} from "../wire.js";

const OPTS = { timeout: 20000 };
const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function keypair(label) {
  const priv = createHash("sha256").update(label).digest();
  return { priv: new Uint8Array(priv), pub: x25519Base(new Uint8Array(priv)) };
}

function harness(queue, options = {}) {
  const keys = queue.slice();
  let generated = 0;
  const snapshots = [];
  const machine = new ContactMachine2({
    generateKeyPair() {
      generated += 1;
      assert.ok(keys.length > 0, "nieoczekiwany keygen");
      return keys.shift();
    },
    persist(snapshot) {
      snapshots.push(snapshot);
      return options.persistResult !== false;
    },
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
  });
  return { machine, snapshots, get generated() { return generated; } };
}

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

test("druga oferta jest odrzucona przed keygen, persist i ramka", OPTS, () => {
  const h = harness([keypair("offer-first"), keypair("offer-forbidden")]);
  const first = h.machine.clickPair();
  assert.equal(first.ok, true);
  assert.equal(parseFrame2(first.frame).type, "offer");
  const pending = h.machine.pending[0];
  const snapshotCount = h.snapshots.length;

  const second = h.machine.clickPair();
  assert.deepEqual(second, { ok: false, reason: "istnieje oczekujaca oferta parowania" });
  assert.equal("frame" in second, false);
  assert.equal(h.generated, 1);
  assert.equal(h.snapshots.length, snapshotCount);
  assert.equal(h.machine.pendingCount, 1);
  assert.equal(h.machine.pending[0], pending);
});

test("swiadome anulowanie nie ma ramki i pozwala utworzyc nowa oferte", OPTS, () => {
  const h = harness([keypair("offer-old"), keypair("offer-new")]);
  const old = h.machine.clickPair();
  const cancelled = h.machine.cancelPairOffer();
  assert.deepEqual(cancelled, { ok: true });
  assert.equal("frame" in cancelled, false);
  assert.equal(h.machine.pendingCount, 0);
  assert.equal(h.machine.state, "niesparowany");
  assert.deepEqual(h.machine.cancelPairOffer(), { ok: false, reason: "brak oczekujacej oferty parowania" });

  const fresh = h.machine.clickPair();
  assert.equal(fresh.ok, true);
  assert.notDeepEqual(parseFrame2(fresh.frame).pub, parseFrame2(old.frame).pub);
  assert.equal(h.machine.pendingCount, 1);
});

test("reject jedynej oferty jest jednoznaczny, duplikat nie zmienia stanu", OPTS, () => {
  const h = harness([keypair("offer-reject")]);
  h.machine.clickPair();
  h.machine.rxOffer(keypair("offer-incoming").pub);
  const incoming = h.machine.incoming;
  assert.deepEqual(h.machine.rxReject(), { kind: "rejected" });
  assert.equal(h.machine.pendingCount, 0);
  assert.equal(h.machine.incoming, incoming, "przychodzaca oferta zostaje do swiadomej decyzji");
  assert.deepEqual(h.machine.rxReject(), { kind: "ignored" });
});

test("awaria persist cofa nowa oferte i nie zwraca ramki", OPTS, () => {
  const h = harness([keypair("offer-persist")], { persistResult: false });
  const result = h.machine.clickPair();
  assert.equal(result.ok, false);
  assert.match(result.reason, /zapisu/);
  assert.equal("frame" in result, false);
  assert.equal(h.machine.pendingCount, 0);
  assert.equal(h.machine.state, "niesparowany");
});

test("snapshot z wieloma wlasnymi ofertami jest odrzucany atomowo", OPTS, () => {
  const offers = [keypair("stored-a"), keypair("stored-b")].map((kp) => ({
    pub: Buffer.from(kp.pub).toString("base64"),
    priv: Buffer.from(kp.priv).toString("base64"),
  }));
  const value = {
    version: 1,
    state: "oczekuje",
    verified: false,
    pending: offers,
    incoming: null,
    fp8: null,
    peerCaps: 0,
    session: { kSend: null, kRecv: null, nextSend: 0, lastRecv: -1 },
  };
  const parsed = parseMachineSnapshot2(value, (field) => new Uint8Array(Buffer.from(field, "base64")));
  assert.equal(parsed.ok, false);
  assert.equal("snapshot" in parsed, false);
});

test("UI sprawdza wynik oferty, a anulowanie nie zawiera transportu", OPTS, () => {
  const pair = functionSource("doPairClick");
  const offer = pair.indexOf("c.machine.clickPair()");
  const check = pair.indexOf("if (!offer.ok)", offer);
  const transport = pair.indexOf("sendFrameLines", offer);
  assert.ok(offer >= 0 && check > offer && transport > check, "blad oferty musi poprzedzac transport");
  const cancel = functionSource("doCancelPairOfferClick");
  assert.match(cancel, /cancelPairOffer\(\)/);
  assert.match(cancel, /if \(!result.ok\)/);
  assert.doesNotMatch(cancel, /sendFrameLines|sendConsciousCommand|command\.send/);
  assert.match(functionSource("renderBanner"), /m\.pendingCount > 0/);
});
