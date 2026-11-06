import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  ContactMachine2,
  Session2,
  createWebCryptoCrypt,
  parseFrame2,
} from "../wire.js";

const OPTS = { timeout: 20000 };

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

function textInner(text) {
  const body = new TextEncoder().encode(text);
  const inner = new Uint8Array(1 + body.length);
  inner[0] = 0x00;
  inner.set(body, 1);
  return inner;
}

function blockFirst(method) {
  const base = createWebCryptoCrypt();
  const gate = deferred();
  const started = deferred();
  const calls = { hmacSha256: 0, aesGcmEncrypt: 0, aesGcmDecrypt: 0, sha256: 0 };
  async function invoke(name, args) {
    calls[name] += 1;
    if (name === method && calls[name] === 1) {
      started.resolve();
      await gate.promise;
    }
    return base[name](...args);
  }
  return {
    calls,
    started: started.promise,
    release: gate.resolve,
    crypt: {
      hmacSha256: (...args) => invoke("hmacSha256", args),
      aesGcmEncrypt: (...args) => invoke("aesGcmEncrypt", args),
      aesGcmDecrypt: (...args) => invoke("aesGcmDecrypt", args),
      sha256: (...args) => invoke("sha256", args),
    },
  };
}

function makeSession(key, crypt = createWebCryptoCrypt(), persist = () => true) {
  return new Session2({
    kSend: key,
    kRecv: key,
    persist,
    crypt,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
  });
}

function makeMachine(crypt) {
  return new ContactMachine2({
    generateKeyPair: () => ({
      pub: new Uint8Array(32).fill(1),
      priv: new Uint8Array(32).fill(2),
    }),
    persist: () => true,
    crypt,
    setTimeoutFn: () => 1,
    clearTimeoutFn: () => {},
  });
}

async function drain() {
  await new Promise((resolve) => setImmediate(resolve));
}

test("seal serializuje klucz i counter przy dwoch rownoleglych operacjach", OPTS, async () => {
  const blocked = blockFirst("aesGcmEncrypt");
  const snapshots = [];
  const session = makeSession(new Uint8Array(32).fill(7), blocked.crypt, (snapshot) => {
    snapshots.push({ nextSend: snapshot.nextSend, kSend: snapshot.kSend.slice() });
    return true;
  });
  const first = session.seal(textInner("pierwsza"));
  await blocked.started;
  const second = session.seal(textInner("druga"));
  await drain();
  const callsBeforeRelease = blocked.calls.aesGcmEncrypt;
  blocked.release();
  const [r1, r2] = await Promise.all([first, second]);
  assert.equal(callsBeforeRelease, 1, "drugi seal nie moze wejsc do krypto przed koncem pierwszego");
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(parseFrame2(r1.frame).counter, 0);
  assert.equal(parseFrame2(r2.frame).counter, 1);
  assert.notDeepEqual(r1.frame, r2.frame);
  assert.equal(session.nextSend, 2);
  assert.deepEqual(snapshots.map((s) => s.nextSend), [1, 2]);
});

test("open zachowuje kolejnosc commitow przy odwroconym zakonczeniu krypto", OPTS, async () => {
  const key = new Uint8Array(32).fill(7);
  const sender = makeSession(key);
  await sender.seal(textInner("zero"));
  const f1 = (await sender.seal(textInner("jeden"))).frame;
  const f2 = (await sender.seal(textInner("dwa"))).frame;
  const snapshots = [];
  const blocked = blockFirst("sha256");
  const receiver = makeSession(key, blocked.crypt, (snapshot) => {
    snapshots.push(snapshot.lastRecv);
    return true;
  });
  const first = receiver.open(f1);
  await blocked.started;
  const second = receiver.open(f2);
  await drain();
  const callsBeforeRelease = blocked.calls.sha256;
  blocked.release();
  const [r1, r2] = await Promise.all([first, second]);
  assert.equal(callsBeforeRelease, 1, "drugi open czeka na atomowy commit pierwszego");
  assert.equal(r1.kind, "ok");
  assert.equal(r2.kind, "ok");
  assert.equal(receiver.lastRecv, 2, "starsza kontynuacja nie moze cofnac lastRecv");
  assert.deepEqual(snapshots, [1, 2]);
});

test("rownolegly duplikat open ma dokladnie jeden skutek", OPTS, async () => {
  const key = new Uint8Array(32).fill(7);
  const sender = makeSession(key);
  const frame = (await sender.seal(textInner("jedna"))).frame;
  let persists = 0;
  const blocked = blockFirst("aesGcmDecrypt");
  const receiver = makeSession(key, blocked.crypt, () => { persists += 1; return true; });
  const first = receiver.open(frame);
  await blocked.started;
  const second = receiver.open(frame);
  blocked.release();
  const [r1, r2] = await Promise.all([first, second]);
  assert.deepEqual([r1.kind, r2.kind], ["ok", "dup"]);
  assert.equal(receiver.lastRecv, 0);
  assert.equal(persists, 1);
});

test("open zakonczony po rekey nie nadpisuje nowej epoki", OPTS, async () => {
  const oldKey = new Uint8Array(32).fill(7);
  const newKey = new Uint8Array(32).fill(9);
  const sender = makeSession(oldKey);
  const frame = (await sender.seal(textInner("stara"))).frame;
  const blocked = blockFirst("aesGcmDecrypt");
  const receiver = makeSession(oldKey, blocked.crypt);
  const pending = receiver.open(frame);
  await blocked.started;
  receiver.rekey(newKey, newKey);
  blocked.release();
  const result = await pending;
  assert.equal(result.kind, "inactive");
  assert.equal(receiver.lastRecv, -1);
  assert.equal(receiver.nextSend, 0);
  assert.deepEqual(receiver.kRecv, newKey);
  assert.deepEqual(receiver.kSend, newKey);
});

test("dwa kliki Akceptuj daja dokladnie jedna akceptacje", OPTS, async () => {
  const blocked = blockFirst("hmacSha256");
  const machine = makeMachine(blocked.crypt);
  machine.rxOffer(new Uint8Array(32).fill(3));
  const first = machine.clickAccept();
  await blocked.started;
  const second = machine.clickAccept();
  blocked.release();
  const settled = await Promise.allSettled([first, second]);
  assert.ok(settled.every((r) => r.status === "fulfilled"), "spozniona akceptacja konczy sie bez bledu");
  const results = settled.map((r) => r.value);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.equal(results.filter((r) => !r.ok).length, 1);
  assert.equal(machine.state, "sparowany");
  assert.equal(machine.incoming, null);
});

test("akceptacja starej oferty nie wygrywa z nowa oferta", OPTS, async () => {
  const blocked = blockFirst("hmacSha256");
  const machine = makeMachine(blocked.crypt);
  machine.rxOffer(new Uint8Array(32).fill(3));
  const pending = machine.clickAccept();
  await blocked.started;
  const newer = new Uint8Array(32).fill(5);
  machine.rxOffer(newer);
  blocked.release();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(machine.incoming, newer);
  assert.equal(machine.state, "niesparowany");
  assert.equal(machine.fp8, null);
  assert.equal(machine.session.active, false);
});

test("rxAccept po reject nie tworzy sesji z usunietej oferty", OPTS, async () => {
  const blocked = blockFirst("hmacSha256");
  const machine = makeMachine(blocked.crypt);
  machine.clickPair();
  const own = machine.pending[0];
  const pending = machine.rxAccept(new Uint8Array(32).fill(3), own.pub.slice(0, 8), 0x0f);
  await blocked.started;
  machine.rxReject();
  blocked.release();
  const result = await pending;
  assert.equal(result.kind, "ignored");
  assert.equal(machine.state, "niesparowany");
  assert.equal(machine.fp8, null);
  assert.equal(machine.session.active, false);
  assert.equal(machine.pendingCount, 0);
});

test("seal i accept uzywaja tej samej kolejki sesji", OPTS, async () => {
  const blocked = blockFirst("hmacSha256");
  const machine = makeMachine(blocked.crypt);
  machine.rxOffer(new Uint8Array(32).fill(3));
  const accepting = machine.clickAccept();
  await blocked.started;
  const sealing = machine.session.seal(textInner("po akceptacji"));
  blocked.release();
  const accepted = await accepting;
  const sealed = await sealing;
  assert.equal(accepted.ok, true);
  assert.equal(sealed.ok, true);
  assert.equal(parseFrame2(sealed.frame).counter, 0);
});

test("adapter odbioru konczy uniewazniona operacje bez fallbacku", OPTS, () => {
  const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
  const start = source.indexOf("async function decodeAndDispatch(");
  const end = source.indexOf("// Trigger callbacks", start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const body = source.slice(start, end);
  const guards = body.match(/if \(r\.kind === "inactive"\) return;/g) || [];
  assert.equal(guards.length, 2, "primary i kandydat maja konczyc inactive bez deszyfracji innych kluczy");
});
