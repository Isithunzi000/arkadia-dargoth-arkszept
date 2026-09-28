// Testy ratcheta symetrycznego ArkSzept v2 (docs/ARKSZEPT-v2.md pkt 6.7/6.8).
// Uruchomienie z repo root: node --test tests/wire-ratchet.test.mjs
//
// Konwencja stanu (6.7): kSend = klucz licznika nextSend; kRecv = klucz
// ostatnio zaakceptowanego licznika (dla lastRecv = -1: k_0 licznika 0).
// Krok ratcheta do licznika c: steps = c - max(lastRecv, 0).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    Session2,
    buildMsgFrame,
    parseFrame2,
    deriveSessionKeys2,
    encryptMsg2,
    decryptMsg2,
    ratchetForward,
    MAX_SKIP,
    x25519Base,
} from "../wire.js";

const sha256 = (b) => new Uint8Array(createHash("sha256").update(b).digest());

function textInner(text) {
    const body = new TextEncoder().encode(text);
    const inner = new Uint8Array(1 + body.length);
    inner[0] = 0x00;
    inner.set(body, 1);
    return inner;
}

function hex(s) {
    const b = new Uint8Array(s.length / 2);
    for (let i = 0; i < b.length; i++) b[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
    return b;
}
const hexs = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const eq = (a, b) => hexs(a) === hexs(b);

// --- TV-2: stale efemeryczne pary testowej (te same co w wire2) ---

const TV2_PRIVA = "77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a";
const TV2_PUBA = "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a";
const TV2_PRIVB = "5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb";
const TV2_PUBB = "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f";

function makeFakeTimers() {
    let nextId = 0;
    const timers = new Map();
    return {
        setTimeoutFn: (cb) => { nextId += 1; timers.set(nextId, cb); return nextId; },
        clearTimeoutFn: (id) => { timers.delete(id); },
        fireAll: () => { for (const cb of [...timers.values()]) cb(); timers.clear(); },
        size: () => timers.size,
    };
}

function makePersist() {
    const calls = [];
    let fail = false;
    return {
        calls,
        setFail: (v) => { fail = v; },
        fn: (snapshot) => { calls.push(snapshot); return !fail; },
    };
}

async function makeSessionPair() {
    const keysA = await deriveSessionKeys2(hex(TV2_PRIVA), hex(TV2_PUBA), hex(TV2_PUBB));
    const keysB = await deriveSessionKeys2(hex(TV2_PRIVB), hex(TV2_PUBB), hex(TV2_PUBA));
    const timersA = makeFakeTimers();
    const timersB = makeFakeTimers();
    const persistA = makePersist();
    const persistB = makePersist();
    const a = new Session2({
        kSend: keysA.kSend, kRecv: keysA.kRecv,
        persist: persistA.fn, setTimeoutFn: timersA.setTimeoutFn, clearTimeoutFn: timersA.clearTimeoutFn,
    });
    const b = new Session2({
        kSend: keysB.kSend, kRecv: keysB.kRecv,
        persist: persistB.fn, setTimeoutFn: timersB.setTimeoutFn, clearTimeoutFn: timersB.clearTimeoutFn,
    });
    return { a, b, timersA, timersB, persistA, persistB, keysA, keysB };
}

// --- ratchetForward: czysta funkcja (6.7.1) ---

test("ratchetForward: 0 krokow = identycznosc, n krokow = SHA256^n", async () => {
    const k = hex("00112233445566778899aabbccddeeff0123456789abcdeffedcba9876543210");
    assert.ok(eq(await ratchetForward(k, 0), k), "0 krokow zwraca klucz bez zmian");
    let expect = k;
    for (let n = 1; n <= 4; n++) {
        expect = sha256(expect);
        assert.ok(eq(await ratchetForward(k, n), expect), `krok ${n} = SHA256^${n}(k)`);
    }
});

test("ratchetForward: kwestia liczby krokow (ujemna / niecalkowita) odrzucona", async () => {
    const k = new Uint8Array(32);
    await assert.rejects(() => ratchetForward(k, -1), /krok/);
    await assert.rejects(() => ratchetForward(k, 1.5), /krok/);
});

test("MAX_SKIP = 4096 (6.7.6)", () => {
    assert.equal(MAX_SKIP, 4096);
});

// --- rotacja klucza nadawcy (6.7.4) ---

test("seal: ta sama tresc szyfrowana roznymi kluczami = rozne ramki", async () => {
    const { a } = await makeSessionPair();
    const inner = textInner("ta sama wiadomosc");
    const seen = new Set();
    for (let i = 0; i < 4; i++) {
        const r = await a.seal(inner);
        assert.equal(r.ok, true);
        seen.add(hexs(r.frame));
    }
    assert.equal(seen.size, 4, "kazdy licznik = inny klucz = inny ciphertext");
});

// --- roundtrip i dup wylacznie po liczniku (6.8.3) ---

test("roundtrip: 6 wiadomosci jednym kierunkiem, kazda odszyfrowana", async () => {
    const { a, b } = await makeSessionPair();
    const frames = [];
    for (let i = 0; i < 6; i++) frames.push((await a.seal(textInner("m" + i))).frame);
    for (let i = 0; i < 6; i++) {
        const o = await b.open(frames[i]);
        assert.equal(o.kind, "ok", `ramka ${i} odszyfrowana`);
        assert.equal(o.counter, i);
        assert.equal(new TextDecoder().decode(o.inner.slice(1)), "m" + i);
    }
    assert.equal((await b.open(frames[5])).kind, "dup");
});

test("open: dup wylacznie po liczniku — podmieniony ct dawnej ramki = dup, nie badtag", async () => {
    const { a, b } = await makeSessionPair();
    const f = (await b.seal(textInner("oryginal"))).frame;
    assert.equal((await a.open(f)).kind, "ok");
    const f2 = f.slice();
    f2[f2.length - 5] ^= 0xff; // inna tresc, ten sam licznik
    const o = await a.open(f2);
    assert.equal(o.kind, "dup", "stary licznik: dup bez deszyfracji (6.8.3)");
});

test("open: dziura na poczatku lancucha nadrobiona (first message z licznikiem > 0)", async () => {
    const { a, b } = await makeSessionPair();
    const frames = [];
    for (let i = 0; i < 3; i++) frames.push((await a.seal(textInner("w" + i))).frame);
    const o2 = await b.open(frames[2]);
    assert.equal(o2.kind, "ok", "licznik 2 jako pierwszy: k_2 od k_0 w 2 krokach");
    assert.equal((await b.open(frames[0])).kind, "dup", "0 <= 2: za stary");
    assert.equal((await b.open(frames[1])).kind, "dup", "1 <= 2: za stary");
});

// --- gap recovery i MAX_SKIP (6.7.5, 6.7.6) ---

test("open: gap recovery w srodku lancucha", async () => {
    const { a, b } = await makeSessionPair();
    const frames = [];
    for (let i = 0; i < 5; i++) frames.push((await a.seal(textInner("g" + i))).frame);
    assert.equal((await b.open(frames[0])).kind, "ok");
    assert.equal((await b.open(frames[1])).kind, "ok");
    const o4 = await b.open(frames[4]);
    assert.equal(o4.kind, "ok", "dziura 2-3: k_4 = SHA256^3(k_1)");
    assert.equal((await b.open(frames[2])).kind, "dup", "2 <= 4");
    assert.equal((await b.open(frames[3])).kind, "dup", "3 <= 4");
});

test("open: granica MAX_SKIP przepuszczona, ponad MAX_SKIP = badtag bez zmiany stanu", async () => {
    const { keysA, keysB, b, persistB } = await makeSessionPair();
    const f0 = buildMsgFrame(0, await encryptMsg2(keysA.kSend, 0, textInner("zero")));
    assert.equal((await b.open(f0)).kind, "ok");
    const k0Recv = keysB.kRecv; // b.kRecv = k_0 (klucz zaakceptowanego licznika 0)
    const before = { kRecv: hexs(b.kRecv), lastRecv: b.lastRecv };
    const persisted = persistB.calls.length;
    // ponad limit: poprawnie zaszyfrowana ramka k_{MAX_SKIP+1} — odrzut mimo
    // dobrego tagu, bo koszt odtworzenia lancucha przekroczylby MAX_SKIP
    const kOver = await ratchetForward(k0Recv, MAX_SKIP + 1);
    const fOver = buildMsgFrame(MAX_SKIP + 1, await encryptMsg2(kOver, MAX_SKIP + 1, textInner("za daleko")));
    assert.equal((await b.open(fOver)).kind, "badtag", "luka > MAX_SKIP: odrzut");
    assert.equal(hexs(b.kRecv), before.kRecv, "stan klucza nietkniety po odrzucie");
    assert.equal(b.lastRecv, before.lastRecv, "lastRecv nietkniety po odrzucie");
    // granica: dokladnie MAX_SKIP krokow od k_0 — legalna
    const kMax = await ratchetForward(k0Recv, MAX_SKIP);
    const fMax = buildMsgFrame(MAX_SKIP, await encryptMsg2(kMax, MAX_SKIP, textInner("granica")));
    assert.equal((await b.open(fMax)).kind, "ok", "luka == MAX_SKIP: legalna");
    assert.ok(persistB.calls.length > persisted, "akceptacja granicy persistowana");
    assert.equal((await b.open(fMax)).kind, "dup", "replay granicy: dup po liczniku");
});

// --- rollback nadawcy (6.8.4) ---

test("seal: awaria persistu cofa klucz i licznik; retry daje ten sam stan co bez awarii", async () => {
    const { a, b, persistA } = await makeSessionPair();
    const r0 = await a.seal(textInner("zero"));
    assert.equal(r0.ok, true);
    const kSendAfter0 = a.kSend.slice();
    persistA.setFail(true);
    const rFail = await a.seal(textInner("jeden"));
    assert.equal(rFail.ok, false);
    assert.ok(eq(a.kSend, kSendAfter0), "klucz cofniety do stanu sprzed proby");
    assert.equal(a.nextSend, 1, "licznik cofniety");
    persistA.setFail(false);
    const r1 = await a.seal(textInner("jeden"));
    assert.equal(parseFrame2(r1.frame).counter, 1);
    assert.equal((await b.open(r1.frame)).kind, "ok", "retry deszyfruje sie u odbiorcy");
    assert.equal((await b.open(r0.frame)).kind, "dup", "ramka 0 juz zaakceptowana");
});

// --- grace x ratchet (6.7.7) ---

test("grace po rekey: lancuch grace winduje do przodu RAM-only, bez persistu", async () => {
    const { a, b, persistB, timersB } = await makeSessionPair();
    const inFlight0 = (await a.seal(textInner("stary-0"))).frame;
    const inFlight1 = (await a.seal(textInner("stary-1"))).frame;
    const privA2 = createHash("sha256").update("arkszept v2 test scalar A2").digest();
    const privB2 = createHash("sha256").update("arkszept v2 test scalar B2").digest();
    const pubA2 = x25519Base(privA2);
    const pubB2 = x25519Base(privB2);
    const altB = await deriveSessionKeys2(privB2, pubB2, pubA2);
    b.rekey(altB.kSend, altB.kRecv);
    const persisted = persistB.calls.length;
    const o0 = await b.open(inFlight0);
    assert.equal(o0.kind, "ok");
    assert.equal(o0.via, "grace");
    const o1 = await b.open(inFlight1);
    assert.equal(o1.kind, "ok", "grace windnie do przodu: licznik 1 po 0");
    assert.equal(o1.via, "grace");
    assert.equal(persistB.calls.length, persisted, "grace RAM-only (6.7.7)");
    timersB.fireAll();
    assert.equal((await b.open(inFlight1)).kind, "badtag", "po oknie grace lancuch umarl");
});

// --- bit-identycznosc pierwszej wiadomosci z v1 (6.8.7) ---

test("pierwsza wiadomosc kierunku bit-identyczna z konstrukcja v1", async () => {
    const { a, keysA } = await makeSessionPair();
    const inner = textInner("v1-compat");
    const r = await a.seal(inner);
    const manual = buildMsgFrame(0, await encryptMsg2(keysA.kSend, 0, inner));
    assert.ok(eq(r.frame, manual), "seal(0) == buildMsgFrame(0, encryptMsg2(k_0, 0, inner))");
});

// --- restart ze snapshotu (6.8.9) ---

test("restart ze snapshotu: lancuch kontynuuje bez reuse licznika i klucza", async () => {
    const { a, b, persistA } = await makeSessionPair();
    await a.seal(textInner("s0"));
    await a.seal(textInner("s1"));
    const snap = persistA.calls[persistA.calls.length - 1];
    const a2 = new Session2({
        kSend: snap.kSend, kRecv: snap.kRecv, nextSend: snap.nextSend, lastRecv: snap.lastRecv,
        persist: () => true,
    });
    const r = await a2.seal(textInner("po restarcie"));
    assert.equal(r.ok, true);
    assert.equal(parseFrame2(r.frame).counter, 2, "brak reuse licznika po restarcie");
    const o = await b.open(r.frame);
    assert.equal(o.kind, "ok", "odbiorca nadrowyl dziure 0-1 po restarcie nadawcy");
    assert.equal(o.counter, 2);
});

// --- PFS: stara wiadomosc nie deszyfruje sie biezacym kluczem (6.8.10) ---

test("PFS: biezacy kRecv nie odszyfruje starszych wiadomosci", async () => {
    const { a, b, keysB } = await makeSessionPair();
    const frames = [];
    for (let i = 0; i < 4; i++) frames.push((await a.seal(textInner("p" + i))).frame);
    for (let i = 0; i < 4; i++) assert.equal((await b.open(frames[i])).kind, "ok");
    // b.kRecv = k_3 (klucz ostatnio zaakceptowanego licznika)
    for (let i = 0; i < 3; i++) {
        const ctTag = parseFrame2(frames[i]).ctTag;
        const pt = await decryptMsg2(b.kRecv, i, ctTag);
        assert.equal(pt, null, `k_3 nie deszyfruje wiadomosci ${i} (potrzebny k_${i})`);
    }
    const k0Again = await ratchetForward(keysB.kRecv, 0);
    assert.ok(eq(k0Again, keysB.kRecv), "start lancucha odbiorcy = k_0 z deriveSessionKeys2");
});
