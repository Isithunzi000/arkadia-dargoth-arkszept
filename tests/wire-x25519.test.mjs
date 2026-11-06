import { test } from "node:test";
import assert from "node:assert/strict";
import {
    ContactMachine2,
    deriveSessionKeys2,
    parseFrame2,
    x25519Base,
} from "../wire.js";

const ZERO_PUB = new Uint8Array(32);

function keypairFromSeed(seed) {
    const priv = new Uint8Array(32).fill(seed);
    return { priv, pub: x25519Base(priv) };
}

function fakeCrypt() {
    const calls = { hmacSha256: 0 };
    const expand = (bytes, outLen) => {
        const out = new Uint8Array(outLen);
        for (let i = 0; i < outLen; i++) {
            let h = (0x811c9dc5 ^ i) >>> 0;
            for (const byte of bytes) {
                h = Math.imul(h ^ byte, 0x01000193) >>> 0;
                h = (h + ((h << 13) >>> 0)) >>> 0;
            }
            out[i] = h & 0xff;
        }
        return out;
    };
    return {
        calls,
        hmacSha256: async (key, data) => {
            calls.hmacSha256++;
            const both = new Uint8Array(key.length + data.length);
            both.set(key, 0);
            both.set(data, key.length);
            return expand(both, 32);
        },
        aesGcmEncrypt: async () => { throw new Error("nieuzywane w tym tescie"); },
        aesGcmDecrypt: async () => { throw new Error("nieuzywane w tym tescie"); },
        sha256: async (bytes) => expand(bytes, 32),
    };
}

function makeMachine(keypairs, crypt = fakeCrypt()) {
    const queue = keypairs.slice();
    const machine = new ContactMachine2({
        generateKeyPair: () => {
            assert.ok(queue.length > 0, "generator par kluczy ma zapasowy wektor");
            return queue.shift();
        },
        persist: () => true,
        setTimeoutFn: () => 0,
        clearTimeoutFn: () => {},
        crypt,
    });
    return { machine, crypt };
}

async function pairedMachine() {
    const A = makeMachine([keypairFromSeed(11), keypairFromSeed(13), keypairFromSeed(15)]);
    const B = makeMachine([keypairFromSeed(22)]);
    const offer = parseFrame2(A.machine.clickPair().frame);
    B.machine.rxOffer(offer.pub, 0x11);
    const accept = parseFrame2((await B.machine.clickAccept()).frame);
    const result = await A.machine.rxAccept(accept.pub, accept.echo, 0x22);
    assert.equal(result.kind, "paired");
    A.machine.clickPair();
    return A;
}

test("deriveSessionKeys2 odrzuca all-zero przed pierwszym HKDF", async () => {
    const own = keypairFromSeed(1);
    const crypt = fakeCrypt();
    await assert.rejects(
        deriveSessionKeys2(own.priv, own.pub, ZERO_PUB, crypt),
        /all-zero shared secret/
    );
    assert.equal(crypt.calls.hmacSha256, 0, "HKDF nie moze wystartowac");
});

test("deriveSessionKeys2 zachowuje poprawny wektor kontrolny", async () => {
    const own = keypairFromSeed(1);
    const peer = keypairFromSeed(2);
    const crypt = fakeCrypt();
    const keys = await deriveSessionKeys2(own.priv, own.pub, peer.pub, crypt);
    assert.equal(keys.kSend.length, 32);
    assert.equal(keys.kRecv.length, 32);
    assert.equal(keys.fp8.length, 8);
    assert.ok(keys.role === "lo" || keys.role === "hi");
    assert.ok(crypt.calls.hmacSha256 > 0, "poprawny shared secret przechodzi do HKDF");
});

test("swiadoma akceptacja all-zero zachowuje oferte i dotychczasowa sesje", async () => {
    const A = await pairedMachine();
    A.machine.rxOffer(ZERO_PUB, 0x33);
    const before = structuredClone(A.machine.snapshot());
    const hmacBefore = A.crypt.calls.hmacSha256;

    const result = await A.machine.clickAccept();

    assert.deepEqual(result, { ok: false, reason: "invalid-peer-key" });
    assert.equal("frame" in result, false, "zero ramki do transportu");
    assert.deepEqual(A.machine.snapshot(), before, "caly stan kontaktu pozostaje bez zmian");
    assert.equal(A.crypt.calls.hmacSha256, hmacBefore, "brak HKDF dla all-zero");
});

test("skrzyzowana akceptacja all-zero nie konsumuje wlasnej oferty", async () => {
    const A = makeMachine([keypairFromSeed(17)]);
    A.machine.clickPair();
    A.machine.rxOffer(ZERO_PUB, 0x44);
    const before = structuredClone(A.machine.snapshot());

    const result = await A.machine.clickAccept();

    assert.deepEqual(result, { ok: false, reason: "invalid-peer-key" });
    assert.equal(A.machine.pendingCount, 1, "wlasna oferta nadal oczekuje");
    assert.deepEqual(A.machine.snapshot(), before);
});

test("odebrana akceptacja all-zero jest invalid i nie zmienia sesji ani caps", async () => {
    const A = await pairedMachine();
    const ownPending = A.machine.pending[A.machine.pending.length - 1];
    const before = structuredClone(A.machine.snapshot());
    const hmacBefore = A.crypt.calls.hmacSha256;

    const result = await A.machine.rxAccept(ZERO_PUB, ownPending.pub.slice(0, 8), 0x7f);

    assert.deepEqual(result, { kind: "invalid", reason: "invalid-peer-key" });
    assert.equal("frame" in result, false, "rxAccept nigdy nie zwraca ramki");
    assert.equal(A.machine.pendingCount, 1, "oferta nie zostaje skonsumowana");
    assert.equal(A.machine.peerCaps, before.peerCaps, "caps peera pozostaja bez zmian");
    assert.deepEqual(A.machine.snapshot(), before);
    assert.equal(A.crypt.calls.hmacSha256, hmacBefore);
});
