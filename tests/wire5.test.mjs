// Fala 4.0.9/2 — testy rollbacku oferty parowania (clickPairFailed).
// Czerwony test: clickPairFailed NIE ISTNIEJE w wire.js → metody brak.
// Symetria z rxReject: po bledzie serwera ("Szepnij komu co?") maszyna
// cofa wlasna oferte tak, jak rxReject cofa oferte odrzucona przez peer.
// Uruchomienie z repo root: node --test tests/wire5.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { ContactMachine2, x25519Base, parseFrame2 } from "../wire.js";

function keypairFromLabel(label) {
    const priv = createHash("sha256").update(label).digest();
    return { priv, pub: x25519Base(priv) };
}

const KP_A = keypairFromLabel("arkszept v2 test scalar A");
const KP_B = keypairFromLabel("arkszept v2 test scalar B");

/** Skryptowalny generator par kluczy (jak w wire2.test.mjs). */
function makeGen(queue) {
    const q = queue.slice();
    return () => {
        if (!q.length) throw new Error("generator: pusta kolejka");
        return q.shift();
    };
}

function makeMachine(gen) {
    const persistCalls = [];
    const persist = { calls: persistCalls, fn: (s) => { persistCalls.push(s); return true; } };
    const timers = { setTimeoutFn: () => 1, clearTimeoutFn: () => {} };
    const m = new ContactMachine2({
        generateKeyPair: gen,
        persist: persist.fn,
        setTimeoutFn: timers.setTimeoutFn,
        clearTimeoutFn: timers.clearTimeoutFn,
    });
    return { m, persist, timers };
}

test("clickPairFailed: jedna oferta w kolejce → oczekuje → niesparowany", () => {
    const { m, persist } = makeMachine(makeGen([KP_A]));
    m.clickPair();
    assert.equal(m.state, "oczekuje");
    assert.equal(m.pending.length, 1);
    m.clickPairFailed();
    assert.equal(m.state, "niesparowany", "stan ma wrocic do niesparowany");
    assert.equal(m.pending.length, 0, "kolejka ofert ma byc pusta");
    assert.ok(persist.calls.length >= 2, "persist() po kliku i po rollbacku");
});

test("clickPairFailed: druga oferta jest zablokowana, rollback czysci jedyna", () => {
    const { m } = makeMachine(makeGen([KP_A, KP_A]));
    m.clickPair();
    const second = m.clickPair();
    assert.equal(second.ok, false);
    assert.equal(m.pending.length, 1);
    assert.equal(m.state, "oczekuje");
    m.clickPairFailed();
    assert.equal(m.pending.length, 0, "rollback usuwa jedyna oczekujaca oferte");
    assert.equal(m.state, "niesparowany");
});

test("clickPairFailed: sparowany → stan nietkniety", async () => {
    const A = makeMachine(makeGen([KP_A]));
    const B = makeMachine(makeGen([KP_B]));
    const offer = A.m.clickPair();
    const pubA = parseFrame2(offer.frame).pub;
    B.m.rxOffer(pubA);
    const acc = await B.m.clickAccept();
    assert.equal(acc.ok, true);
    const pa = parseFrame2(acc.frame);
    const done = await A.m.rxAccept(pa.pub, pa.echo);
    assert.equal(done.kind, "paired");
    assert.equal(A.m.state, "sparowany");
    A.m.clickPairFailed();
    assert.equal(A.m.state, "sparowany", "sparowany nie jest ruszany przez rollback");
    assert.equal(A.m.pending.length, 0, "kolejka i tak pusta po parowaniu");
});
