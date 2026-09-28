// Testy adaptera krypto (opts.crypt): maszyna, sesja i pula entropii musza
// dzialac na platformie BEZ WebCrypto, gdy dostarczony jest adapter przez
// opts.crypt. Adapter w tym tescie jest celowo NIE-kryptograficzny
// (deterministyczny ekspander) - dowodzi przeplywu przez seam i spojnosci
// stron (identyczne wejscia = identyczne wyjscia), nie bezpieczenstwa.
// Uruchomienie z repo root: node --test tests/wire-crypt-adapter.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    ContactMachine2,
    EntropyPool2,
    parseFrame2,
    x25519Base,
} from "../wire.js";

function fakeCrypt() {
    const calls = { hmacSha256: 0, aesGcmEncrypt: 0, aesGcmDecrypt: 0, sha256: 0 };
    const expand = (bytes, outLen) => {
        const out = new Uint8Array(outLen);
        for (let i = 0; i < outLen; i++) {
            let h = (0x811c9dc5 ^ i) >>> 0;
            for (let j = 0; j < bytes.length; j++) {
                h = Math.imul(h ^ bytes[j], 0x01000193) >>> 0;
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
        aesGcmEncrypt: async (key, iv, aad, plaintext) => {
            calls.aesGcmEncrypt++;
            const out = new Uint8Array(plaintext.length + 16);
            out.set(plaintext, 0);
            out.fill(0x2a, plaintext.length);
            return out;
        },
        aesGcmDecrypt: async (key, iv, aad, ctTag) => {
            calls.aesGcmDecrypt++;
            return ctTag.slice(0, ctTag.length - 16);
        },
        sha256: async (bytes) => {
            calls.sha256++;
            return expand(bytes, 32);
        },
    };
}

function keypairFromSeed(byte) {
    const priv = new Uint8Array(32).fill(byte);
    return { priv, pub: x25519Base(priv) };
}

function mkMachine(kp, caps, crypt) {
    return new ContactMachine2({
        generateKeyPair: () => kp,
        persist: () => true,
        caps,
        crypt,
    });
}

test("maszyna: parowanie i seal/open bez WebCrypto (wstrzykniety adapter)", async (t) => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
    t.after(() => { Object.defineProperty(globalThis, "crypto", desc); });

    const cryptA = fakeCrypt();
    const cryptB = fakeCrypt();
    const A = mkMachine(keypairFromSeed(11), 0x37, cryptA);
    const B = mkMachine(keypairFromSeed(22), 0x37, cryptB);

    const offer = parseFrame2(A.clickPair().frame);
    B.rxOffer(offer.pub, offer.caps);
    const accept = parseFrame2((await B.clickAccept()).frame);
    await A.rxAccept(accept.pub, accept.echo, accept.caps);
    assert.equal(A.state, "sparowany");
    assert.equal(B.state, "sparowany");

    const sealed = await A.session.seal(new Uint8Array([1, 2, 3]));
    assert.equal(sealed.ok, true);
    const opened = await B.session.open(sealed.frame);
    assert.equal(opened.kind, "ok");
    assert.deepEqual([...opened.inner], [1, 2, 3]);

    assert.ok(cryptA.calls.hmacSha256 > 0, "HKDF przez adapter");
    assert.ok(cryptA.calls.aesGcmEncrypt >= 1, "seal przez adapter");
    assert.ok(cryptB.calls.aesGcmDecrypt >= 1, "open przez adapter");
});

test("pula entropii: addEvent/draw bez WebCrypto (wstrzykniety adapter)", async (t) => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
    t.after(() => { Object.defineProperty(globalThis, "crypto", desc); });

    const crypt = fakeCrypt();
    const pool = new EntropyPool2({ persist: () => true, crypt });
    for (let i = 0; i < 64; i++) await pool.addEvent(new Uint8Array([i, 1, 2]));
    assert.equal(pool.canDraw(), true);
    const d1 = await pool.draw();
    const d2 = await pool.draw();
    assert.equal(d1.length, 32);
    assert.notDeepEqual([...d1], [...d2], "pobory roznia sie (licznik draw)");
    assert.ok(crypt.calls.sha256 >= 66, "mieszanie i pobory przez adapter");
});
