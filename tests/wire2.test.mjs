// Testy rdzenia WIRE-v2 (node:test, zero deps) - paczka F2a.
// Wektory known-answer z docs/WIRE-v2.md pkt. 15 (TV-1, TV-2, TV-5, TV-6a/b).
// Uruchomienie z repo root: node --test tests/wire2.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
    MARKER2,
    FRAME_PAIR_OFFER,
    FRAME_PAIR_ACCEPT,
    FRAME_MSG,
    FRAME_RESET_NOTIFY,
    INNER2_WIPE_HISTORY,
    INNER2_UNPAIR,
    msgIdFromCounter,
    x25519,
    x25519Base,
    buildPairOfferFrame,
    buildPairAcceptFrame,
    buildMsgFrame,
    buildResetNotifyFrame,
    buildWipeHistoryInner,
    buildUnpairInner,
    parseFrame2,
    armorPayload,
    matchHeader2,
    base32Decode,
    hkdfExtract2,
    hkdfExpand2,
    deriveSessionKeys2,
    sasFromFp8,
    nonceFromCounter2,
    aadFromCounter2,
    encryptMsg2,
    decryptMsg2,
} from "../wire.js";

// Lokalny builder ramki tekstowej v2: [INNER2_TEXT(0x00), ...utf8]
// (po czystym cieciu v1 wire.js nie eksportuje juz buildera tekstu).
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

// --- TV-1: X25519, RFC 7748 pkt. 6.1 ---

const TV1_ALICE_PRIV = "77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a";
const TV1_ALICE_PUB = "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a";
const TV1_BOB_PRIV = "5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb";
const TV1_BOB_PUB = "de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f";
const TV1_SHARED = "4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742";

test("TV-1: scalarmult z baza (pubkey) i shared obiema stronami", () => {
    assert.equal(hexs(x25519Base(hex(TV1_ALICE_PRIV))), TV1_ALICE_PUB);
    assert.equal(hexs(x25519Base(hex(TV1_BOB_PRIV))), TV1_BOB_PUB);
    assert.equal(hexs(x25519(hex(TV1_ALICE_PRIV), hex(TV1_BOB_PUB))), TV1_SHARED);
    assert.equal(hexs(x25519(hex(TV1_BOB_PRIV), hex(TV1_ALICE_PUB))), TV1_SHARED);
});

// --- TV-2: efemeryczne klucze testowe ---

const TV2_PRIVA = "3c9c5c8efa63311aa4feacac1be8896e5bc99869b41e01c113e4965717d93be9";
const TV2_PRIVB = "bdb470fece107e89397617dbf82cdbffd924e00a798e5f19c663ac102700795d";
const TV2_PUBA = "37a77b756410336f01aa90752ae9d02a73c66c02eef67538ab62494c220aef24";
const TV2_PUBB = "a780273fb75779136f2274db232d6a7ab22fb4f2f609e23fcaa0127051edf965";
const TV2_SHARED = "efa2426a3c3b2042eb619e91d0f8028fa323a363f1acb95d70e1cb9ca15fd039";

test("TV-2: skalary testowe = SHA256 ustalonych napisow", () => {
    assert.equal(createHash("sha256").update("arkszept v2 test scalar A").digest("hex"), TV2_PRIVA);
    assert.equal(createHash("sha256").update("arkszept v2 test scalar B").digest("hex"), TV2_PRIVB);
});

test("TV-2: puby i shared zgodne ze specyfikacja", () => {
    assert.equal(hexs(x25519Base(hex(TV2_PRIVA))), TV2_PUBA);
    assert.equal(hexs(x25519Base(hex(TV2_PRIVB))), TV2_PUBB);
    assert.equal(hexs(x25519(hex(TV2_PRIVA), hex(TV2_PUBB))), TV2_SHARED);
    assert.equal(hexs(x25519(hex(TV2_PRIVB), hex(TV2_PUBA))), TV2_SHARED);
    // pubA < pubB leksykograficznie -> LO = A, HI = B (kotwica dla F2b)
    assert.ok(Buffer.compare(Buffer.from(hex(TV2_PUBA)), Buffer.from(hex(TV2_PUBB))) < 0);
});

test("x25519: dlugosci wejscia walidowane", () => {
    assert.throws(() => x25519(new Uint8Array(31), hex(TV2_PUBB)), /32/);
    assert.throws(() => x25519(hex(TV2_PRIVA), new Uint8Array(33)), /32/);
});

// --- marker i msgId ---

test("MARKER2 = 123ABD (odroznienie protokolow na drucie)", () => {
    assert.equal(MARKER2, "123ABD");
});

test("msgIdFromCounter: dolne 15 bitow licznika, 3 znaki base32", () => {
    assert.equal(msgIdFromCounter(0), "AAA");
    assert.equal(msgIdFromCounter(7), "AAH"); // kotwica TV-5
    assert.equal(msgIdFromCounter(32767), "777");
    assert.equal(msgIdFromCounter(32768), "AAA", "zawiniecie 2^15");
    assert.equal(msgIdFromCounter(32768 + 7), "AAH");
});

// --- ramki zewnetrzne ---

test("buildPairOfferFrame: typ 0x01 + pub 32B + caps 1B (v3)", () => {
    const f = buildPairOfferFrame(hex(TV2_PUBA), 0x09);
    assert.equal(f.length, 34);
    assert.equal(f[0], FRAME_PAIR_OFFER);
    assert.equal(hexs(f.slice(1, 33)), TV2_PUBA);
    assert.equal(f[33], 0x09);
    assert.throws(() => buildPairOfferFrame(new Uint8Array(31), 0x09), /32/);
});

test("buildPairAcceptFrame: typ 0x02 + pub 32B + echo 8B + caps 1B (v3)", () => {
    const echo = hex(TV2_PUBA).slice(0, 8);
    const f = buildPairAcceptFrame(hex(TV2_PUBB), echo, 0x09);
    assert.equal(f.length, 42);
    assert.equal(f[0], FRAME_PAIR_ACCEPT);
    assert.equal(hexs(f.slice(1, 33)), TV2_PUBB);
    assert.equal(hexs(f.slice(33, 41)), "37a77b756410336f");
    assert.equal(f[41], 0x09);
    assert.throws(() => buildPairAcceptFrame(hex(TV2_PUBB), new Uint8Array(7)), /8/);
});

test("buildMsgFrame: typ 0x03 + licznik 8B BE + ct+tag", () => {
    const ctTag = hex("baad0b1f4c4c88b395eb626de1f778d8e1b1b9111245ec147abe007dd3ec9cfa9ec249eedcf2ffeca4bdc5");
    const f = buildMsgFrame(7, ctTag);
    assert.equal(f.length, 1 + 8 + ctTag.length);
    assert.equal(f[0], FRAME_MSG);
    assert.equal(hexs(f.slice(1, 9)), "0000000000000007");
    assert.equal(hexs(f.slice(9)), hexs(ctTag));
});

test("buildResetNotifyFrame: dokladnie 1 bajt 0x04", () => {
    const f = buildResetNotifyFrame();
    assert.equal(f.length, 1);
    assert.equal(f[0], FRAME_RESET_NOTIFY);
});

test("ramki wewnetrzne kontrolne: 1 bajt, bez reqId (roznia sie od v1)", () => {
    assert.deepEqual([...buildWipeHistoryInner()], [INNER2_WIPE_HISTORY]);
    assert.deepEqual([...buildUnpairInner()], [INNER2_UNPAIR]);
    assert.equal(INNER2_WIPE_HISTORY, 0x01);
    assert.equal(INNER2_UNPAIR, 0x02);
});

// --- parseFrame2 ---

test("parseFrame2: roundtrip wszystkich typow", () => {
    const offer = parseFrame2(buildPairOfferFrame(hex(TV2_PUBA), 0x09));
    assert.equal(offer.type, "offer");
    assert.equal(hexs(offer.pub), TV2_PUBA);
    assert.equal(offer.caps, 0x09);

    const accept = parseFrame2(buildPairAcceptFrame(hex(TV2_PUBB), hex(TV2_PUBA).slice(0, 8), 0x09));
    assert.equal(accept.type, "accept");
    assert.equal(hexs(accept.pub), TV2_PUBB);
    assert.equal(hexs(accept.echo), "37a77b756410336f");
    assert.equal(accept.caps, 0x09);

    const ctTag = new Uint8Array(20);
    const msg = parseFrame2(buildMsgFrame(258, ctTag)); // 0x102 - test BE
    assert.equal(msg.type, "msg");
    assert.equal(msg.counter, 258);
    assert.equal(msg.ctTag.length, 20);

    assert.equal(parseFrame2(buildResetNotifyFrame()).type, "reset");
});

test("parseFrame2: odrzuca nieznane typy i uciete ramki", () => {
    assert.equal(parseFrame2(new Uint8Array([0x00])), null);
    assert.equal(parseFrame2(new Uint8Array([0x7f, 1, 2, 3])), null);
    assert.equal(parseFrame2(new Uint8Array(0)), null);
    assert.equal(parseFrame2(new Uint8Array([0x01, ...new Uint8Array(31)])), null, "offer za krotki");
    assert.equal(parseFrame2(new Uint8Array([0x02, ...new Uint8Array(39)])), null, "accept za krotki");
    assert.equal(parseFrame2(new Uint8Array([0x03, ...new Uint8Array(8), ...new Uint8Array(15)])), null, "msg bez tagu");
    assert.equal(parseFrame2(new Uint8Array([0x04, 0x00])), null, "reset musi byc pusty");
});

// --- opancerzenie (armor) ---

test("TV-6a: payload PAIR_OFFER bit w bit (v3, caps = 0x0F)", () => {
    const lines = armorPayload(buildPairOfferFrame(hex(TV2_PUBA), 0x0f), "AAA");
    assert.equal(lines.length, 1);
    assert.equal(lines[0], "123ABDAAAABABAE32O63VMQIDG3YBVKIHKKXJ2AVHHRTMALXPM5JYVNRESTBCBLXSIDY");
    assert.equal(lines[0].length, 68);
});

test("TV-6b: payload PAIR_ACCEPT bit w bit (v3, caps = 0x0F)", () => {
    const lines = armorPayload(buildPairAcceptFrame(hex(TV2_PUBB), hex(TV2_PUBA).slice(0, 8), 0x0f), "AAA");
    assert.equal(lines.length, 1);
    assert.equal(lines[0], "123ABDAAAABABAKTYAJZ7W5LXSE3PEJ2NWIZNNJ5LEL5U6L3ATYR7ZKQBE4CR5X4WKN5HPN2WIEBTN4HQ");
    assert.equal(lines[0].length, 81);
});

test("TV-5: payload MSG licznik=7 bit w bit (bez krypto - z gotowego ct+tag)", () => {
    const ctTag = hex("baad0b1f4c4c88b395eb626de1f778d8e1b1b9111245ec147abe007dd3ec9cfa9ec249eedcf2ffeca4bdc5");
    const lines = armorPayload(buildMsgFrame(7, ctTag), msgIdFromCounter(7));
    assert.equal(lines.length, 1);
    assert.equal(lines[0],
        "123ABDAAHABABAMAAAAAAAAAAAB52VUFR6TCMRCZZL23CNXQ7O6GY4GY3SEISIXWBI6V6AB65H3E47KPMESPO3TZP73FEXXCQ");
    assert.equal(lines[0].length, 97);
});

test("armorPayload: fragmentacja >3736 znakow base32 (v3)", () => {
    const big = new Uint8Array(2400); // 2400B -> 3840 znakow base32 -> 2 fragmenty
    for (let i = 0; i < big.length; i++) big[i] = i & 0xff;
    const lines = armorPayload(big, "ABC");
    assert.equal(lines.length, 2);
    for (const [i, line] of lines.entries()) {
        assert.ok(line.startsWith("123ABDABC"), "naglowek: marker + msgId");
        assert.equal(line.slice(9, 11), ["AB", "AC"][i], "partIdx od 1");
        assert.equal(line.slice(11, 13), "AC", "partCount = 2");
        assert.ok(line.length <= 13 + 3736, "fragment <= CHUNK_SIZE (v3)");
    }
});

test("armorPayload: msgId walidowane", () => {
    assert.throws(() => armorPayload(new Uint8Array(1), "ABCD"), /3/);
    assert.throws(() => armorPayload(new Uint8Array(1), "ab1"), /base32/i);
});

// --- matchHeader2 (strona odbiorcza naglowka) ---

test("matchHeader2: poprawna linia v2", () => {
    const h = matchHeader2("123ABDAAHABACFRAGMENTX");
    assert.equal(h.kind, "ok");
    assert.equal(h.msgId, "AAH");
    assert.equal(h.partIdx, 1);
    assert.equal(h.partCount, 2);
    assert.equal(h.fragment, "FRAGMENTX");
});

test("matchHeader2: marker v1 NIE jest linia v2", () => {
    assert.equal(matchHeader2("123ABCAAHABACFRAGMENTX").kind, "none");
});

test("matchHeader2: brak markera i zdeformowane", () => {
    assert.equal(matchHeader2("zwykly szept").kind, "none");
    assert.equal(matchHeader2("").kind, "none");
    assert.equal(matchHeader2("123ABDAB").kind, "invalid");
    assert.equal(matchHeader2("123ABDABC" + "AC" + "AB" + "XX").kind, "invalid", "partIdx > partCount");
    assert.equal(matchHeader2("123ABDABC" + "AB" + "AA" + "XX").kind, "invalid", "partCount 0");
});

// ===========================================================================
// F2b: HKDF-SHA256, wyprowadzenie kluczy, SAS, AES-256-GCM (WIRE-v2 pkt. 5, 8)
// ===========================================================================

// --- TV-7: HKDF-SHA256, RFC 5869 Test Case 1 (kontrola implementacji) ---

test("TV-7: hkdfExtract2 + hkdfExpand2 zgodne z RFC 5869 TC1", async () => {
    const ikm = new Uint8Array(22).fill(0x0b);
    const salt = hex("000102030405060708090a0b0c");
    const info = hex("f0f1f2f3f4f5f6f7f8f9");
    const prk = await hkdfExtract2(salt, ikm);
    assert.equal(hexs(prk), "077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5");
    const okm = await hkdfExpand2(prk, info, 42);
    assert.equal(hexs(okm),
        "3cb25f25faacd57a90434f64d0362f2a" +
        "2d2d0a90cf1a5a4c5db02d56ecc4c5bf" +
        "34007208d5b887185865");
});

test("hkdfExpand2: granice dlugosci", async () => {
    const prk = new Uint8Array(32);
    const okm = await hkdfExpand2(prk, new Uint8Array(0), 32);
    assert.equal(okm.length, 32);
    await assert.rejects(() => hkdfExpand2(prk, new Uint8Array(0), 255 * 32 + 1), /255/);
    await assert.rejects(() => hkdfExpand2(prk, new Uint8Array(0), 0), /255/);
});

// --- TV-3: wyprowadzenie kluczy sesji (pkt. 5.2) ---

const TV3_KLO2HI = "d8fdf5171be489bbcbef750b15182990597c8467e09d471ac60c6d33664088a3";
const TV3_KHI2LO = "8570661a7d8c9ead02bf449f59f43378d1c2e17d8e5805cee557592231f8bdd4";
const TV4_FP8 = "85de34495df33b9e";

test("TV-3: strona A (LO) - kSend = kLO2HI, kRecv = kHI2LO", async () => {
    const keys = await deriveSessionKeys2(hex(TV2_PRIVA), hex(TV2_PUBA), hex(TV2_PUBB));
    assert.equal(keys.role, "lo");
    assert.equal(hexs(keys.kSend), TV3_KLO2HI);
    assert.equal(hexs(keys.kRecv), TV3_KHI2LO);
    assert.equal(hexs(keys.fp8), TV4_FP8);
});

test("TV-3: strona B (HI) - lustrzanie, fp8 identyczny", async () => {
    const keys = await deriveSessionKeys2(hex(TV2_PRIVB), hex(TV2_PUBB), hex(TV2_PUBA));
    assert.equal(keys.role, "hi");
    assert.equal(hexs(keys.kSend), TV3_KHI2LO);
    assert.equal(hexs(keys.kRecv), TV3_KLO2HI);
    assert.equal(hexs(keys.fp8), TV4_FP8);
});

test("TV-3: re-pair nowymi kluczami efemerycznymi = inne klucze sesji", async () => {
    const privA2 = createHash("sha256").update("arkszept v2 test scalar A2").digest();
    const pubA2 = x25519Base(privA2);
    const k1 = await deriveSessionKeys2(hex(TV2_PRIVA), hex(TV2_PUBA), hex(TV2_PUBB));
    const k2 = await deriveSessionKeys2(privA2, pubA2, hex(TV2_PUBB));
    assert.notEqual(hexs(k2.kSend), hexs(k1.kSend), "nowa para efemeryczna = nowe klucze");
    assert.notEqual(hexs(k2.fp8), hexs(k1.fp8), "nowy ctx = nowy SAS");
});

// --- TV-4: SAS (pkt. 8) ---

test("TV-4: fp8 -> 4 grupy po 4 cyfry", () => {
    assert.equal(sasFromFp8(hex(TV4_FP8)), "4270 3385 4051 5262");
});

test("sasFromFp8: kazda grupa u16BE mod 10000, zero-padding", () => {
    // 0x0000 -> "0000", 0x270F=9999 -> "9999", 0x2710=10000 -> "0000"
    assert.equal(sasFromFp8(hex("0000270f27100000")), "0000 9999 0000 0000");
});

// --- nonce i AAD z licznika (pkt. 5.3) ---

test("nonceFromCounter2: 12B BE licznika", () => {
    assert.equal(hexs(nonceFromCounter2(0)), "000000000000000000000000");
    assert.equal(hexs(nonceFromCounter2(7)), "000000000000000000000007");
    assert.equal(hexs(nonceFromCounter2(258)), "000000000000000000000102");
    assert.throws(() => nonceFromCounter2(-1), /licznik/);
    assert.throws(() => nonceFromCounter2(2 ** 53), /licznik/);
});

test("aadFromCounter2: 0x02 || 0x03 || licznik 8B BE", () => {
    assert.equal(hexs(aadFromCounter2(7)), "02030000000000000007");
    assert.equal(hexs(aadFromCounter2(0)), "02030000000000000000");
});

// --- TV-5: pelna sciezka MSG z krypto (pkt. 5.3) ---

const TV5_CTTAG = "baad0b1f4c4c88b395eb626de1f778d8e1b1b9111245ec147abe007dd3ec9cfa9ec249eedcf2ffeca4bdc5";

test("TV-5: encryptMsg2(kLO2HI, 7, TEXT zazolc) bit w bit", async () => {
    const inner = textInner("zażółć gęślą jaźń");
    assert.equal(hexs(inner), "007a61c5bcc3b3c582c4872067c499c59b6cc485206a61c5bac584",
        "kotwica: ramka wewnetrzna UTF-8");
    const ctTag = await encryptMsg2(hex(TV3_KLO2HI), 7, inner);
    assert.equal(hexs(ctTag), TV5_CTTAG);
});

test("TV-5: decryptMsg2 odzyskuje plaintext (roundtrip UTF-8)", async () => {
    const inner = textInner("zażółć gęślą jaźń");
    const ctTag = await encryptMsg2(hex(TV3_KLO2HI), 7, inner);
    assert.equal(hexs(ctTag), TV5_CTTAG);
    const pt = await decryptMsg2(hex(TV3_KLO2HI), 7, ctTag);
    assert.notEqual(pt, null);
    assert.equal(hexs(pt), hexs(inner));
    assert.equal(new TextDecoder().decode(pt.slice(1)), "zażółć gęślą jaźń");
});

test("TV-5: end-to-end A->B po drucie (armor -> parse -> decrypt)", async () => {
    const keysA = await deriveSessionKeys2(hex(TV2_PRIVA), hex(TV2_PUBA), hex(TV2_PUBB));
    const keysB = await deriveSessionKeys2(hex(TV2_PRIVB), hex(TV2_PUBB), hex(TV2_PUBA));
    const inner = textInner("zażółć gęślą jaźń");
    const ctTag = await encryptMsg2(keysA.kSend, 7, inner);
    const lines = armorPayload(buildMsgFrame(7, ctTag), msgIdFromCounter(7));
    assert.equal(lines[0],
        "123ABDAAHABABAMAAAAAAAAAAAB52VUFR6TCMRCZZL23CNXQ7O6GY4GY3SEISIXWBI6V6AB65H3E47KPMESPO3TZP73FEXXCQ");
    // strona B: header -> fragment -> base32 -> ramka -> decrypt
    const h = matchHeader2(lines[0]);
    assert.equal(h.kind, "ok");
    const frame = parseFrame2(base32Decode(h.fragment));
    assert.equal(frame.type, "msg");
    assert.equal(frame.counter, 7);
    const pt = await decryptMsg2(keysB.kRecv, frame.counter, frame.ctTag);
    assert.equal(new TextDecoder().decode(pt.slice(1)), "zażółć gęślą jaźń");
});

// --- odmowa deszyfracji (sciezki desync z pkt. 5.6/12) ---

test("decryptMsg2: zly licznik / zly klucz / uszkodzony tag -> null", async () => {
    const inner = textInner("tajne");
    const ctTag = await encryptMsg2(hex(TV3_KLO2HI), 7, inner);

    assert.equal(await decryptMsg2(hex(TV3_KLO2HI), 8, ctTag), null, "zly licznik (inny nonce+AAD)");
    assert.equal(await decryptMsg2(hex(TV3_KHI2LO), 7, ctTag), null, "zly kierunek klucza");

    const badTag = ctTag.slice();
    badTag[badTag.length - 1] ^= 0x01;
    assert.equal(await decryptMsg2(hex(TV3_KLO2HI), 7, badTag), null, "uszkodzony tag");

    const badCt = ctTag.slice();
    badCt[0] ^= 0x01;
    assert.equal(await decryptMsg2(hex(TV3_KLO2HI), 7, badCt), null, "uszkodzony ciphertext");
});

test("encryptMsg2/decryptMsg2: pusta tresc wewnetrzna (ramka kontrolna 1B)", async () => {
    const ctTag = await encryptMsg2(hex(TV3_KHI2LO), 0, buildWipeHistoryInner());
    const pt = await decryptMsg2(hex(TV3_KHI2LO), 0, ctTag);
    assert.deepEqual([...pt], [INNER2_WIPE_HISTORY]);
});

// ===========================================================================
// F2c: sesja MSG — twarde liczniki (WIRE-v2 pkt. 5.4), okno grace (pkt. 5.6),
// inwariant zmiany kluczy (pkt. 5.5)
// ===========================================================================

import { Session2 } from "../wire.js";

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

test("seal: licznik od 0, zapis PRZED wyslaniem (persist widzi nextSend)", async () => {
    const { a, persistA } = await makeSessionPair();
    const r0 = await a.seal(textInner("zero"));
    assert.equal(r0.ok, true);
    assert.equal(parseFrame2(r0.frame).counter, 0);
    assert.equal(persistA.calls.length, 1);
    assert.equal(persistA.calls[0].nextSend, 1, "zapis stanu nastapil zanim ramka powstala");
    const r1 = await a.seal(textInner("jeden"));
    assert.equal(parseFrame2(r1.frame).counter, 1);
    assert.equal(persistA.calls[1].nextSend, 2);
});

test("seal: awaria zapisu PRZERYWA wysylke, licznik nie zuzyty", async () => {
    const { a, b, persistA } = await makeSessionPair();
    await a.seal(textInner("zero"));
    persistA.setFail(true);
    const r = await a.seal(textInner("jeden"));
    assert.equal(r.ok, false);
    assert.match(r.reason, /zapis/i);
    persistA.setFail(false);
    const r2 = await a.seal(textInner("jeden-retry"));
    assert.equal(parseFrame2(r2.frame).counter, 1, "ponowiona wysylka bierze ten sam, nieuzyty licznik");
    // i ramka deszyfruje sie u B
    const opened = await b.open(r2.frame);
    assert.equal(opened.kind, "ok");
});

test("seal: odmowa przy przepelnieniu licznika (limit implementacji 2^32)", async () => {
    const keysA = await deriveSessionKeys2(hex(TV2_PRIVA), hex(TV2_PUBA), hex(TV2_PUBB));
    const s = new Session2({
        kSend: keysA.kSend, kRecv: keysA.kRecv,
        nextSend: Number.MAX_SAFE_INTEGER, persist: () => true,
    });
    const r = await s.seal(textInner("x"));
    assert.equal(r.ok, false);
    assert.match(r.reason, /licznik/i);
});

test("open: tylko licznik > ostatnio zaakceptowany; dziura legalna; replay/dup odrzucony", async () => {
    const { a, b } = await makeSessionPair();
    const frames = [];
    for (let i = 0; i < 5; i++) frames.push((await b.seal(textInner("m" + i))).frame);
    assert.equal((await a.open(frames[0])).kind, "ok");
    assert.equal((await a.open(frames[1])).kind, "ok");
    assert.equal((await a.open(frames[1])).kind, "dup", "duplikat");
    assert.equal((await a.open(frames[4])).kind, "ok", "dziura 2-3 legalna");
    assert.equal((await a.open(frames[2])).kind, "dup", "2 <= 4: za stary");
    assert.equal((await a.open(frames[3])).kind, "dup", "3 <= 4: za stary");
});

test("open: recv_counter persistowany po akceptacji", async () => {
    const { a, b, persistA } = await makeSessionPair();
    const f = (await b.seal(textInner("m"))).frame;
    await a.open(f);
    const last = persistA.calls[persistA.calls.length - 1];
    assert.equal(last.lastRecv, 0);
});

test("open: zla ramka / uszkodzony tag -> badtag (sciezka desync)", async () => {
    const { a, b } = await makeSessionPair();
    assert.equal((await a.open(new Uint8Array([0x01, 2, 3]))).kind, "badframe", "nie-MSG");
    const f = (await b.seal(textInner("m"))).frame.slice();
    f[f.length - 1] ^= 1;
    assert.equal((await a.open(f)).kind, "badtag");
});

test("roundtrip obu kierunkow: tekst i ramki kontrolne", async () => {
    const { a, b } = await makeSessionPair();
    const f1 = (await a.seal(textInner("zażółć gęślą jaźń"))).frame;
    const o1 = await b.open(f1);
    assert.equal(new TextDecoder().decode(o1.inner.slice(1)), "zażółć gęślą jaźń");
    const f2 = (await b.seal(buildWipeHistoryInner())).frame;
    const o2 = await a.open(f2);
    assert.deepEqual([...o2.inner], [INNER2_WIPE_HISTORY]);
});

test("restart: sesja odtworzona ze snapshotu kontynuuje liczniki", async () => {
    const { a, b, persistA } = await makeSessionPair();
    await a.seal(textInner("zero"));
    const snap = persistA.calls[persistA.calls.length - 1];
    const a2 = new Session2({
        kSend: snap.kSend, kRecv: snap.kRecv, nextSend: snap.nextSend, lastRecv: snap.lastRecv,
        persist: () => true,
    });
    const r = await a2.seal(textInner("po restarcie"));
    assert.equal(parseFrame2(r.frame).counter, 1, "brak reuse licznika po restarcie");
    assert.equal((await b.open(r.frame)).kind, "ok");
});

// --- okno grace (pkt. 5.6) ---

async function deriveAltKeys() {
    const privA2 = createHash("sha256").update("arkszept v2 test scalar A2").digest();
    const privB2 = createHash("sha256").update("arkszept v2 test scalar B2").digest();
    const pubA2 = x25519Base(privA2);
    const pubB2 = x25519Base(privB2);
    return {
        a: await deriveSessionKeys2(privA2, pubA2, pubB2),
        b: await deriveSessionKeys2(privB2, pubB2, pubA2),
    };
}

test("grace: rekey — stary odbiorczy zyje do 120 s, potem badtag", async () => {
    const { a, b, timersB } = await makeSessionPair();
    // wiadomosci "w locie" zaszyfrowane STARYM kluczem A
    const inFlight0 = (await a.seal(textInner("stary-0"))).frame;
    const inFlight1 = (await a.seal(textInner("stary-1"))).frame;
    // B robi rekey na nowe klucze (jak po re-pair)
    const alt = await deriveAltKeys();
    b.rekey(alt.b.kSend, alt.b.kRecv);
    assert.equal(timersB.size(), 1, "timer grace zalozony");
    // w locie deszyfruja sie przez grace
    const o0 = await b.open(inFlight0);
    assert.equal(o0.kind, "ok");
    assert.equal(o0.via, "grace");
    assert.equal((await b.open(inFlight1)).kind, "ok");
    // po 120 s — juz nie
    timersB.fireAll();
    assert.equal((await b.open(inFlight1)).kind, "badtag", "po oknie grace klucz umarl");
});

test("grace: glebokosc 1 — druga rotacja zabija pierwszy klucz grace", async () => {
    const { a, b } = await makeSessionPair();
    const old1 = (await a.seal(textInner("klucze-1"))).frame;
    const alt = await deriveAltKeys();
    b.rekey(alt.b.kSend, alt.b.kRecv);
    // A tez przechodzi na klucze 2 i wysyla
    a.rekey(alt.a.kSend, alt.a.kRecv);
    const mid = (await a.seal(textInner("klucze-2"))).frame;
    // trzecia para: B rotuje jeszcze raz
    const privB3 = createHash("sha256").update("arkszept v2 test scalar B3").digest();
    const pubB3 = x25519Base(privB3);
    const privA3 = createHash("sha256").update("arkszept v2 test scalar A3").digest();
    const pubA3 = x25519Base(privA3);
    const keys3b = await deriveSessionKeys2(privB3, pubB3, pubA3);
    b.rekey(keys3b.kSend, keys3b.kRecv);
    // zyje tylko najnowszy grace (klucze-2); najstarszy umarl natychmiast
    assert.equal((await b.open(old1)).kind, "badtag", "glebokosc 1: pierwszy grace nadpisany");
    assert.equal((await b.open(mid)).kind, "ok", "drugi grace zywy");
});

test("grace: wlasny licznik monotoniczny (replay na grace odrzucony)", async () => {
    const { a, b } = await makeSessionPair();
    const f0 = (await a.seal(textInner("s0"))).frame;
    const f1 = (await a.seal(textInner("s1"))).frame;
    const f2 = (await a.seal(textInner("s2"))).frame;
    await b.open(f0);
    await b.open(f1);
    const alt = await deriveAltKeys();
    b.rekey(alt.b.kSend, alt.b.kRecv);
    assert.equal((await b.open(f1)).kind, "dup", "f1 juz zaakceptowany przed rekey");
    assert.equal((await b.open(f2)).kind, "ok", "f2 nowy — grace kontynuuje licznik");
    assert.equal((await b.open(f2)).kind, "dup");
});

// --- inwariant zmiany kluczy (pkt. 5.5) + UNPAIR⊗UNPAIR (pkt. 12/5) ---

test("inwariant 5.5: po retireKeys nie da sie juz nic wyslac (ramka UNPAIR musi powstasc PRZED)", async () => {
    const { a } = await makeSessionPair();
    const unpair = await a.seal(buildUnpairInner());
    assert.equal(unpair.ok, true, "najpierw ramka...");
    a.retireKeys();
    const after = await a.seal(textInner("za pozno"));
    assert.equal(after.ok, false, "...potem kasowanie — odwrotna kolejnosc niemozliwa");
});

test("UNPAIR⊗UNPAIR: skrzyzowane UNPAIR-e deszyfruja sie w grace, obie strony czyste", async () => {
    const { a, b } = await makeSessionPair();
    const ua = (await a.seal(buildUnpairInner())).frame;
    const ub = (await b.seal(buildUnpairInner())).frame;
    a.retireKeys();
    b.retireKeys();
    const oa = await a.open(ub);
    const ob = await b.open(ua);
    assert.equal(oa.kind, "ok");
    assert.equal(oa.via, "grace");
    assert.deepEqual([...oa.inner], [INNER2_UNPAIR]);
    assert.equal(ob.kind, "ok");
    assert.deepEqual([...ob.inner], [INNER2_UNPAIR]);
    assert.equal(a.active, false);
    assert.equal(b.active, false);
});

test("MSG⊗UNPAIR: wiadomosc w locie z kierunku przeciwnego dochodzi w oknie grace", async () => {
    const { a, b, timersB } = await makeSessionPair();
    const inFlight = (await a.seal(textInner("jeszcze dojdzie"))).frame;
    const ub = (await b.seal(buildUnpairInner())).frame;
    b.retireKeys(); // B skonczyl, ale A jeszcze nie wie
    assert.equal((await b.open(inFlight)).kind, "ok", "grace zamyka wyscig");
    timersB.fireAll();
    assert.equal((await b.open(inFlight)).kind, "badtag", "po oknie — sciezka desync");
});

// ===========================================================================
// F2d: maszyna stanow kontaktu N/O/P (WIRE-v2 pkt. 6, 7, 12) — ceremonia
// parowania, LO-priority w silniku, echo 8B, pending offers <=8, self-pair
// ===========================================================================

import { ContactMachine2 } from "../wire.js";

function keypairFromLabel(label) {
    const priv = createHash("sha256").update(label).digest();
    return { priv, pub: x25519Base(priv) };
}

const KP_A = keypairFromLabel("arkszept v2 test scalar A");
const KP_B = keypairFromLabel("arkszept v2 test scalar B");
// kotwica: pubA < pubB -> A jest LO, B jest HI (patrz TV-2)
assert.equal(hexs(KP_A.pub), TV2_PUBA);
assert.equal(hexs(KP_B.pub), TV2_PUBB);

/** Skryptowalny generator par kluczy (w produkcji: entropia, F2e). */
function makeGen(queue) {
    const q = queue.slice();
    return () => {
        if (!q.length) throw new Error("generator: pusta kolejka");
        return q.shift();
    };
}

function makeMachine(gen, extra = {}) {
    const persist = makePersist();
    const timers = makeFakeTimers();
    const m = new ContactMachine2({
        generateKeyPair: gen,
        persist: persist.fn,
        setTimeoutFn: timers.setTimeoutFn,
        clearTimeoutFn: timers.clearTimeoutFn,
        ...extra,
    });
    return { m, persist, timers };
}

test("szczescie: A oferuje -> B akceptuje -> A domyka; sesje gadaja, fp8 zgodny", async () => {
    const A = makeMachine(makeGen([KP_A]));
    const B = makeMachine(makeGen([KP_B]));
    assert.equal(A.m.state, "niesparowany");

    const offer = A.m.clickPair();
    assert.equal(A.m.state, "oczekuje");
    assert.equal(parseFrame2(offer.frame).type, "offer");

    const pubA = parseFrame2(offer.frame).pub;
    const rxB = B.m.rxOffer(pubA);
    assert.equal(rxB.kind, "offer");
    assert.equal(rxB.canAccept, true);
    assert.equal(B.m.state, "niesparowany", "rxOffer nie zmienia stanu — czeka na klik");

    const acc = await B.m.clickAccept();
    assert.equal(acc.ok, true);
    assert.equal(B.m.state, "sparowany");
    const pa = parseFrame2(acc.frame);
    assert.equal(pa.type, "accept");
    assert.equal(hexs(pa.echo), hexs(pubA.slice(0, 8)), "echo = 8B pubu oferty");

    const done = await A.m.rxAccept(pa.pub, pa.echo);
    assert.equal(done.kind, "paired");
    assert.equal(A.m.state, "sparowany");

    // sesje gadaja w obu kierunkach
    const f1 = (await A.m.session.seal(textInner("czesc B"))).frame;
    const o1 = await B.m.session.open(f1);
    assert.equal(new TextDecoder().decode(o1.inner.slice(1)), "czesc B");
    const f2 = (await B.m.session.seal(textInner("czesc A"))).frame;
    const o2 = await A.m.session.open(f2);
    assert.equal(new TextDecoder().decode(o2.inner.slice(1)), "czesc A");
    // fp8 zgodny z TV-4 (te same klucze efemeryczne co TV)
    assert.equal(sasFromFp8(A.m.fp8), "4270 3385 4051 5262");
    assert.equal(sasFromFp8(B.m.fp8), "4270 3385 4051 5262");
});

test("ponowny klik Sparuj wymaga anulowania; nowa oferta domyka sie po echu", async () => {
    const KP_A2 = keypairFromLabel("arkszept v2 test scalar A2");
    const A = makeMachine(makeGen([KP_A, KP_A2]));
    const B = makeMachine(makeGen([KP_B]));

    const offer1 = A.m.clickPair();
    const pub1 = parseFrame2(offer1.frame).pub;
    B.m.rxOffer(pub1);
    const blocked = A.m.clickPair();
    assert.equal(blocked.ok, false, "druga oferta nie zastepuje pierwszej");
    assert.equal(A.m.pendingCount, 1);
    assert.equal(A.m.cancelPairOffer().ok, true);
    const offer2 = A.m.clickPair();
    assert.equal(offer2.ok, true);
    const pub2 = parseFrame2(offer2.frame).pub;
    B.m.rxOffer(pub2);

    const acc = await B.m.clickAccept();
    const pa = parseFrame2(acc.frame);
    assert.equal(hexs(pa.echo), hexs(pub2.slice(0, 8)));
    const done = await A.m.rxAccept(pa.pub, pa.echo);
    assert.equal(done.kind, "paired", "echo dopasowuje jedyna oczekujaca oferte");
    const f = (await A.m.session.seal(textInner("x"))).frame;
    assert.equal((await B.m.session.open(f)).kind, "ok");
});

test("PA z nieznanym echem ignorowany; podwojny PA idempotentny", async () => {
    const A = makeMachine(makeGen([KP_A]));
    const B = makeMachine(makeGen([KP_B]));
    A.m.clickPair();
    B.m.rxOffer(parseFrame2(A.m.lastOfferFrame).pub);

    const unknown = await A.m.rxAccept(KP_B.pub, new Uint8Array(8).fill(0xee));
    assert.equal(unknown.kind, "ignored");
    assert.equal(A.m.state, "oczekuje");

    const acc = await B.m.clickAccept();
    const pa = parseFrame2(acc.frame);
    await A.m.rxAccept(pa.pub, pa.echo);
    assert.equal(A.m.state, "sparowany");
    const again = await A.m.rxAccept(pa.pub, pa.echo);
    assert.equal(again.kind, "ignored", "duplikat PA ignorowany — bez rekey");
    // sesja nietknieta: licznik dalej od 0
    const f = (await A.m.session.seal(textInner("x"))).frame;
    assert.equal(parseFrame2(f).counter, 0);
});

test("skrzyzowane oferty: LO NIE moze zaakceptowac (silnik), HI tak; PA nosi pub oferty HI", async () => {
    const A = makeMachine(makeGen([KP_A])); // LO
    const B = makeMachine(makeGen([KP_B])); // HI
    const offerA = A.m.clickPair();
    const offerB = B.m.clickPair();

    const rxA = A.m.rxOffer(parseFrame2(offerB.frame).pub);
    assert.equal(rxA.crossed, true);
    assert.equal(rxA.canAccept, false, "strona LO czeka — regula w silniku");
    const refuse = await A.m.clickAccept();
    assert.equal(refuse.ok, false, "silnik odmawia mimo klikniecia");

    const rxB = B.m.rxOffer(parseFrame2(offerA.frame).pub);
    assert.equal(rxB.crossed, true);
    assert.equal(rxB.canAccept, true, "strona HI moze");
    const acc = await B.m.clickAccept();
    assert.equal(acc.ok, true);
    const pa = parseFrame2(acc.frame);
    assert.equal(hexs(pa.pub), TV2_PUBB, "PA nosi pub z wlasnej wiszacej oferty HI (nie swiezy keypair)");
    assert.equal(B.m.pendingCount, 0, "oferta HI skonsumowana — nic nie wisi");

    const done = await A.m.rxAccept(pa.pub, pa.echo);
    assert.equal(done.kind, "paired");
    const f = (await A.m.session.seal(textInner("po skrzyzowaniu"))).frame;
    assert.equal((await B.m.session.open(f)).kind, "ok");
});

test("self-pair zakazany: silnik odmawia, zero ramki", async () => {
    const A = makeMachine(makeGen([KP_A]));
    const rx = A.m.rxOffer(KP_A.pub); // "oferta" z wlasnym pubem
    // w N wlasny pub jeszcze nie istnieje — silnik wykrywa self-pair
    // dopiero przy generowaniu kluczy (zero ramki na drut)
    assert.equal(rx.canAccept, true);
    const acc = await A.m.clickAccept();
    assert.equal(acc.ok, false);
    assert.match(acc.reason, /self/i);
    assert.equal("frame" in acc, false, "zadnej ramki na drut");
    // PA z pubem rownym wlasnej ofercie tez ignorowany
    const B = makeMachine(makeGen([KP_A]));
    B.m.clickPair();
    const r = await B.m.rxAccept(KP_A.pub, KP_A.pub.slice(0, 8));
    assert.equal(r.kind, "ignored");
});

test("bufor oczekujacych ofert ma cap 1; echo obcej oferty nie dziala", async () => {
    const A = makeMachine(makeGen([KP_A]));
    A.m.clickPair();
    const ownEcho = A.m.pending[0].pub.slice(0, 8);
    const foreignEcho = KP_B.pub.slice(0, 8);
    const rejected = A.m.clickPair();
    assert.equal(rejected.ok, false);
    assert.equal(A.m.pendingCount, 1);
    const unknown = await A.m.rxAccept(KP_B.pub, foreignEcho);
    assert.equal(unknown.kind, "ignored", "obce echo nie rusza jedynej oferty");
    const accepted = await A.m.rxAccept(KP_B.pub, ownEcho);
    assert.equal(accepted.kind, "paired", "wlasciwe echo domyka jedyna oferte");
});

test("re-pair w P: stara sesja dziala do PA, potem rekey; flaga kasowana; liczniki od 0", async () => {
    const KP_A2 = keypairFromLabel("arkszept v2 test scalar A2");
    const KP_B2 = keypairFromLabel("arkszept v2 test scalar B2");
    const A = makeMachine(makeGen([KP_A, KP_A2]));
    const B = makeMachine(makeGen([KP_B, KP_B2]));
    A.m.clickPair();
    B.m.rxOffer(parseFrame2(A.m.lastOfferFrame).pub);
    const acc0 = await B.m.clickAccept();
    const pa0 = parseFrame2(acc0.frame);
    await A.m.rxAccept(pa0.pub, pa0.echo);
    A.m.markVerified();
    assert.equal(A.m.verified, true);

    // re-pair: A klika Sparuj w stanie P — stara sesja musi dzialac
    const offer2 = A.m.clickPair();
    assert.equal(A.m.state, "sparowany", "stan zewnetrznie dalej P (O_repair wewnatrz)");
    const still = (await A.m.session.seal(textInner("stara sesja zyje"))).frame;
    assert.equal((await B.m.session.open(still)).kind, "ok");

    B.m.rxOffer(parseFrame2(offer2.frame).pub);
    const acc2 = await B.m.clickAccept();
    const pa2 = parseFrame2(acc2.frame);
    assert.equal(B.m.verified, false, "flaga kasowana u akceptujacego");
    const done = await A.m.rxAccept(pa2.pub, pa2.echo);
    assert.equal(done.kind, "repaired");
    assert.equal(A.m.verified, false, "flaga kasowana u oferujacego");
    // liczniki od zera po obu stronach
    const f = (await A.m.session.seal(textInner("nowa sesja"))).frame;
    assert.equal(parseFrame2(f).counter, 0);
    assert.equal((await B.m.session.open(f)).kind, "ok");
});

test("UNPAIR: ramka PRZED kasowaniem; obie strony w N; skrzyzowane UNPAIR-e zbiezne", async () => {
    const A = makeMachine(makeGen([KP_A]));
    const B = makeMachine(makeGen([KP_B]));
    A.m.clickPair();
    B.m.rxOffer(parseFrame2(A.m.lastOfferFrame).pub);
    const acc = await B.m.clickAccept();
    const pa = parseFrame2(acc.frame);
    await A.m.rxAccept(pa.pub, pa.echo);

    // skrzyzowane UNPAIR-e (pkt. 12/5): dopiero pomyslny transport
    // uprawnia do lokalnego kasowania; tutaj oba transporty udane.
    const ua = await A.m.clickUnpair();
    const ub = await B.m.clickUnpair();
    assert.equal(ua.ok, true);
    assert.equal(ub.ok, true);
    assert.equal(A.m.state, "sparowany", "przygotowanie nie kasuje sesji");
    assert.equal(B.m.state, "sparowany", "przygotowanie nie kasuje sesji");
    A.m.removePairingLocally();
    B.m.removePairingLocally();
    assert.equal(A.m.state, "niesparowany");
    assert.equal(B.m.state, "niesparowany");
    const oa = await A.m.session.open(ub.frame);
    assert.equal(oa.kind, "ok", "UNPAIR od B dochodzi w grace");
    assert.deepEqual([...oa.inner], [INNER2_UNPAIR]);
    A.m.applyInner(oa.inner);
    const ob = await B.m.session.open(ua.frame);
    assert.equal(ob.kind, "ok");
    B.m.applyInner(ob.inner);
    assert.equal(A.m.session.active, false);
    assert.equal(B.m.session.active, false);
});

test("applyInner: TEXT/WIPE_HISTORY/UNPAIR rozrozniane; UNPAIR kasuje stan", async () => {
    const A = makeMachine(makeGen([KP_A]));
    const B = makeMachine(makeGen([KP_B]));
    A.m.clickPair();
    B.m.rxOffer(parseFrame2(A.m.lastOfferFrame).pub);
    const acc = await B.m.clickAccept();
    await A.m.rxAccept(parseFrame2(acc.frame).pub, parseFrame2(acc.frame).echo);

    assert.equal(A.m.applyInner(textInner("hej")).kind, "text");
    assert.equal(A.m.applyInner(buildWipeHistoryInner()).kind, "wipe");
    assert.equal(A.m.state, "sparowany", "WIPE nie rusza kluczy (semantyka v1)");
    assert.equal(A.m.applyInner(buildUnpairInner()).kind, "unpair");
    assert.equal(A.m.state, "niesparowany", "UNPAIR -> N");
    assert.equal(A.m.pendingCount, 0, "oczekujace oferty umieraja ze stanem");
});

test("RESET_NOTIFY: w P kasuje sesje -> N; w N no-op; clickResetNotify daje ramke", async () => {
    const A = makeMachine(makeGen([KP_A]));
    const B = makeMachine(makeGen([KP_B]));
    A.m.clickPair();
    B.m.rxOffer(parseFrame2(A.m.lastOfferFrame).pub);
    const acc = await B.m.clickAccept();
    await A.m.rxAccept(parseFrame2(acc.frame).pub, parseFrame2(acc.frame).echo);

    const r = A.m.rxResetNotify();
    assert.equal(r.kind, "reset");
    assert.equal(A.m.state, "niesparowany");
    assert.equal(A.m.session.active, false);
    const noop = A.m.rxResetNotify();
    assert.equal(noop.kind, "noop", "drugi RESET_NOTIFY = no-op (skrzyzowanie 8)");

    const rn = B.m.clickResetNotify(); // B tez kasuje lokalny stan i powiadamia
    assert.equal(parseFrame2(rn.frame).type, "reset");
    assert.equal(B.m.state, "niesparowany");
});

test("MSG w stanie N: brak sesji = sciezka desync (UI + reset), zero auto-send", async () => {
    const A = makeMachine(makeGen([KP_A]));
    assert.equal(A.m.state, "niesparowany");
    assert.equal(A.m.session.active, false, "adapter: desync UI + przycisk reset");
    // maszyna sama z siebie nic nie wysyla — rx* nigdy nie zwraca ramki
    const rx = A.m.rxOffer(KP_B.pub);
    assert.equal("frame" in rx, false);
});

test("restart w O: oczekujaca oferta persistowana, domyka sie po restarcie", async () => {
    const A = makeMachine(makeGen([KP_A]));
    const B = makeMachine(makeGen([KP_B]));
    A.m.clickPair();
    B.m.rxOffer(parseFrame2(A.m.lastOfferFrame).pub);
    const acc = await B.m.clickAccept();
    const pa = parseFrame2(acc.frame);

    // "restart" A: nowa maszyna ze snapshotu persist
    const snap = A.persist.calls[A.persist.calls.length - 1];
    const A2 = makeMachine(makeGen([]), { snapshot: snap });
    assert.equal(A2.m.state, "oczekuje");
    assert.equal(A2.m.pendingCount, 1);
    const done = await A2.m.rxAccept(pa.pub, pa.echo);
    assert.equal(done.kind, "paired", "oferta domknieta po restarcie (pkt. 12/13)");
    const f = (await A2.m.session.seal(textInner("x"))).frame;
    assert.equal((await B.m.session.open(f)).kind, "ok");
});

// ===========================================================================
// F2e1: entropia (WIRE-v2 pkt. 9) + cap 32 buforow reassembly na kontakt
// (pkt. 3.1, anty-flood RAM)
// ===========================================================================

import { EntropyPool2, makeKeygen2, ENTROPY_MIN_EVENTS, Reassembler } from "../wire.js";

test("prog odmowy: pula nie wydaje keygenu przed 64 zdarzeniami", async () => {
    assert.equal(ENTROPY_MIN_EVENTS, 64);
    const pool = new EntropyPool2({ persist: () => true });
    for (let i = 0; i < 63; i++) await pool.addEvent(new Uint8Array([i]));
    assert.equal(pool.canDraw(), false);
    assert.equal(await pool.draw(), null, "odmowa przed progiem");
    await pool.addEvent(new Uint8Array([63]));
    assert.equal(pool.canDraw(), true);
    const d = await pool.draw();
    assert.equal(d.length, 32);
});

test("pula addytywna: known-answer SHA-256(pula || skladnik), pobor z numerem", async () => {
    const pool = new EntropyPool2({ persist: () => true });
    let expected = Buffer.alloc(32); // start: 32 zera
    for (let i = 0; i < 64; i++) {
        const ev = new Uint8Array([i, (i * 7) & 0xff]);
        await pool.addEvent(ev);
        expected = createHash("sha256").update(expected).update(ev).digest();
    }
    const num1 = Buffer.alloc(8);
    num1.writeBigUInt64BE(1n);
    const expectedDraw1 = createHash("sha256").update(expected).update(num1).digest("hex");
    const d1 = await pool.draw();
    assert.equal(hexs(d1), expectedDraw1, "pobor = SHA-256(pula || numer_poboru 8B BE)");
});

test("pobory unikalne (numer) i niedestrukcyjne; zdarzenie po poborze zmienia przyszle", async () => {
    const mk = async () => {
        const p = new EntropyPool2({ persist: () => true });
        for (let i = 0; i < 64; i++) await p.addEvent(new Uint8Array([i]));
        return p;
    };
    const p1 = await mk();
    const p2 = await mk();
    const a1 = await p1.draw();
    const b1 = await p2.draw();
    assert.equal(hexs(a1), hexs(b1), "identyczna historia = identyczny pobor");
    await p2.addEvent(new Uint8Array([0xff]));
    const a2 = await p1.draw();
    const b2 = await p2.draw();
    assert.notEqual(hexs(a2), hexs(b2), "dodatkowe zdarzenie zmienia przyszle pobory");
    assert.notEqual(hexs(a2), hexs(a1), "numer poboru czyni kazdy pobor unikalnym");
});

test("pula: snapshot/restore kontynuuje liczniki — brak reuse po restarcie", async () => {
    const snaps = [];
    const p = new EntropyPool2({ persist: (s) => { snaps.push(s); return true; } });
    for (let i = 0; i < 64; i++) await p.addEvent(new Uint8Array([i]));
    const d1 = await p.draw();
    const restored = new EntropyPool2({ persist: () => true, snapshot: snaps[snaps.length - 1] });
    assert.equal(restored.canDraw(), true);
    const d2 = await restored.draw();
    assert.notEqual(hexs(d2), hexs(d1), "numer poboru kontynuuje po restarcie");
});

test("keygen: CSPRNG albo odmowa — pula nie jest zrodlem kluczy", async () => {
    const fixed = new Uint8Array(32).fill(7);
    const keygenCsprng = makeKeygen2({ randomBytes: (n) => (n === 32 ? fixed : null), pool: null });
    const kp = await keygenCsprng();
    assert.equal(hexs(kp.priv), hexs(fixed));
    assert.equal(hexs(kp.pub), hexs(x25519Base(fixed)));

    const pool = new EntropyPool2({ persist: () => true });
    for (let i = 0; i < 64; i++) await pool.addEvent(new Uint8Array([i, 255 - i]));
    const keygenPool = makeKeygen2({ randomBytes: () => null, pool });
    await assert.rejects(() => keygenPool(), /CSPRNG/, "nawet pelna pula nie zastepuje CSPRNG");
});

// --- cap 32 buforow reassembly na kontakt (pkt. 3.1) ---

function makeReassembler2(overrides = {}) {
    const calls = { completed: [], timedOut: [] };
    let timerId = 0;
    const timers = new Map();
    const r = new Reassembler({
        timeoutMs: 1000,
        setTimeoutFn: (cb) => { timerId += 1; timers.set(timerId, cb); return timerId; },
        clearTimeoutFn: (id) => { timers.delete(id); },
        onComplete: (key, full) => calls.completed.push({ key, full }),
        onTimeout: (key) => calls.timedOut.push(key),
        ...overrides,
    });
    return { r, calls, fireAll: () => { for (const cb of [...timers.values()]) cb(); timers.clear(); } };
}

test("reassembly: twardy cap 32 otwartych buforow na kontakt", () => {
    const { r, calls } = makeReassembler2({ maxBuffersPerBucket: 32 });
    for (let i = 0; i < 32; i++) r.ingest("Adam:MSG" + i, 1, 2, "F" + i, null);
    // 33. bufor Adama — ignorowany (anty-flood)
    r.ingest("Adam:FLOOD", 1, 2, "X1", null);
    r.ingest("Adam:FLOOD", 2, 2, "X2", null);
    assert.equal(calls.completed.length, 0, "33. bufor nigdy nie powstal");
    // inny kontakt ma swoj limit
    r.ingest("Ewa:A", 1, 1, "OK", null);
    assert.equal(calls.completed.length, 1);
    // zlozenie zwalnia miejsce
    r.ingest("Adam:MSG0", 2, 2, "G0", null);
    assert.equal(calls.completed.length, 2);
    r.ingest("Adam:FLOOD", 1, 1, "TERAZ", null);
    assert.equal(calls.completed.length, 3, "po zwolnieniu bufor znowu przyjmowany");
});

test("reassembly: timeout zwalnia miejsce w capie", () => {
    const { r, calls, fireAll } = makeReassembler2({ maxBuffersPerBucket: 1 });
    r.ingest("Adam:A", 1, 2, "F", null);
    r.ingest("Adam:B", 1, 1, "X", null); // odrzucone — cap 1
    fireAll(); // timeout bufora A
    assert.equal(calls.timedOut.length, 1);
    r.ingest("Adam:B", 1, 1, "X", null);
    assert.equal(calls.completed.length, 1, "po timeout bufor przyjmowany");
});

test("reassembly: bez opcji capu zachowanie jak v1 (brak limitu)", () => {
    const { r, calls } = makeReassembler2();
    for (let i = 0; i < 40; i++) r.ingest("Adam:M" + i, 1, 1, "F" + i, null);
    assert.equal(calls.completed.length, 40);
});

// --- F2e2: compareBytes eksportowane dla adaptera (UI: przycisk Akceptuj ---
// tylko gdy silnik pozwala — regula LO-priority liczona w warstwie UI) ---

test("compareBytes: porzadek leksykograficzny bajt po bajcie", async () => {
    const { compareBytes } = await import("../wire.js");
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([1, 2, 4]);
    const c = new Uint8Array([1, 2, 3]);
    assert.ok(compareBytes(a, b) < 0, "a < b");
    assert.ok(compareBytes(b, a) > 0, "b > a");
    assert.equal(compareBytes(a, c), 0, "rowne daja 0");
    // krotszy prefiks przegrywa z dluzszym (jak w silniku)
    assert.ok(compareBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 0])) < 0);
});

// ===========================================================================
// F9: znikajace wiadomosci — ramka wewnetrzna TEXT_TIMED (0x05 od v3):
// [0x05, ttl 4B uint32 BE sekundy, ...utf8]. applyInner zwraca
// {kind:"text", text, ttlSec}; ttl poza zakresem presetow -> unknown
// (konwencja: nieznane/nieprawidlowe kindy po cichu ignorowane).
// ===========================================================================

test("F9/U4a: INNER2_TEXT_TIMED = 0x05 (0x03 zarezerwowane dla VOICE, cesura v3)", async () => {
    const { INNER2_TEXT_TIMED } = await import("../wire.js");
    assert.equal(INNER2_TEXT_TIMED, 0x05);
});

test("F9: buildTextTimedInner: [0x05, ttl 4B BE, utf8] (v3) + roundtrip A->B z ttlSec", async () => {
    const { INNER2_TEXT_TIMED, buildTextTimedInner } = await import("../wire.js");
    const inner = buildTextTimedInner(120, "hej tam");
    assert.equal(inner[0], INNER2_TEXT_TIMED);
    assert.equal(((inner[1] << 24) | (inner[2] << 16) | (inner[3] << 8) | inner[4]) >>> 0,
                 120, "ttl jako uint32 big-endian");
    assert.equal(inner.length, 5 + new TextEncoder().encode("hej tam").length,
                 "naglowek 5B + tresc");

    const A = makeMachine(makeGen([KP_A]));
    const B = makeMachine(makeGen([KP_B]));
    A.m.clickPair();
    B.m.rxOffer(parseFrame2(A.m.lastOfferFrame).pub);
    const acc = await B.m.clickAccept();
    await A.m.rxAccept(parseFrame2(acc.frame).pub, parseFrame2(acc.frame).echo);

    const sealed = await A.m.session.seal(inner);
    const opened = await B.m.session.open(sealed.frame);
    assert.equal(opened.kind, "ok");
    const r = B.m.applyInner(opened.inner);
    assert.equal(r.kind, "text");
    assert.equal(r.text, "hej tam");
    assert.equal(r.ttlSec, 120, "metadana czasu zycia przechodzi przez applyInner");
});

test("F9: TEXT_TIMED: serializer i parser maja zgodne granice ttl; TEXT bez ttlSec", async () => {
    const { buildTextTimedInner } = await import("../wire.js");
    const A = makeMachine(makeGen([KP_A]));
    // ttl = 0 nie moze zostac zserializowane; reczna ramka rowniez jest odrzucana.
    assert.throws(() => buildTextTimedInner(0, "x"), /TTL/);
    const zero = new Uint8Array([0x05, 0x00, 0x00, 0x00, 0x00, 0x78]);
    assert.equal(A.m.applyInner(zero).kind, "unknown", "ttl 0 odrzucone");
    // ttl powyzej najdluzszego presetu (1 h) — poza kontraktem UI -> unknown
    const tooBig = new Uint8Array([0x05, 0x00, 0x00, 0x0E, 0x11, 0x78]); // 3601 + 'x'
    assert.equal(A.m.applyInner(tooBig).kind, "unknown", "ttl > 3600 odrzucone");
    // zwykly TEXT nie niesie metadanych czasu (nieretroaktywnosc po stronie
    // odbiorcy: stare wiadomosci = zwykle ramki 0x00)
    const plain = A.m.applyInner(textInner("hej"));
    assert.equal(plain.kind, "text");
    assert.equal("ttlSec" in plain, false, "zwykly TEXT bez metadanych czasu");
});

// ===========================================================================
// F10: usuwanie wiadomosci — ramka wewnetrzna DELETE (0x06 od v3):
// [0x04, count u8, N x 4B uint32 BE liczniki]. applyInner zwraca
// {kind:"delete", counters}; zdeformowana dlugosc / count 0 -> unknown.
// open() doklada licznik ramki do wyniku ok (mapowanie wpisow historii).
// ===========================================================================

test("F10/U4a: INNER2_DELETE = 0x06 (0x04 zarezerwowane dla IMAGE, cesura v3)", async () => {
    const { INNER2_DELETE } = await import("../wire.js");
    assert.equal(INNER2_DELETE, 0x06);
});

test("F10: buildDeleteInner: [0x06, count, liczniki 4B BE] (v3) + roundtrip applyInner", async () => {
    const { INNER2_DELETE, buildDeleteInner } = await import("../wire.js");
    const inner = buildDeleteInner([5, 300]);
    assert.equal(inner[0], INNER2_DELETE);
    assert.equal(inner[1], 2, "count u8");
    assert.equal(inner.length, 2 + 2 * 4);
    assert.equal(((inner[2] << 24) | (inner[3] << 16) | (inner[4] << 8) | inner[5]) >>> 0, 5);
    assert.equal(((inner[6] << 24) | (inner[7] << 16) | (inner[8] << 8) | inner[9]) >>> 0, 300);

    const A = makeMachine(makeGen([KP_A]));
    const r = A.m.applyInner(inner);
    assert.equal(r.kind, "delete");
    assert.deepEqual(r.counters, [5, 300]);
});

test("F10: buildDeleteInner: walidacja (pusto / >64 / licznik > 2^32-1)", async () => {
    const { buildDeleteInner } = await import("../wire.js");
    assert.throws(() => buildDeleteInner([]), /pusta/);
    assert.throws(() => buildDeleteInner(Array.from({ length: 65 }, (_, i) => i)), /64/);
    assert.throws(() => buildDeleteInner([0x100000000]), /32/);
});

test("F10: applyInner DELETE: zdeformowana dlugosc i count 0 -> unknown", async () => {
    const A = makeMachine(makeGen([KP_A]));
    // count=2, ale tylko 1 licznik
    assert.equal(A.m.applyInner(new Uint8Array([0x04, 2, 0, 0, 0, 5])).kind, "unknown");
    // count=0
    assert.equal(A.m.applyInner(new Uint8Array([0x04, 0])).kind, "unknown");
    // ucieci w pol licznika
    assert.equal(A.m.applyInner(new Uint8Array([0x04, 1, 0, 0])).kind, "unknown");
});

test("F10: Session2.open doklada licznik ramki do wyniku ok (kRecv i grace)", async () => {
    const A = makeMachine(makeGen([KP_A]));
    const B = makeMachine(makeGen([KP_B]));
    A.m.clickPair();
    B.m.rxOffer(parseFrame2(A.m.lastOfferFrame).pub);
    const acc = await B.m.clickAccept();
    await A.m.rxAccept(parseFrame2(acc.frame).pub, parseFrame2(acc.frame).echo);

    const f0 = (await A.m.session.seal(textInner("zero"))).frame;
    const f1 = (await A.m.session.seal(textInner("jeden"))).frame;
    const o0 = await B.m.session.open(f0);
    assert.equal(o0.kind, "ok");
    assert.equal(o0.counter, 0, "licznik ramki w wyniku ok");
    // grace: stary klucz odbiorczy degradowany do grace (rotacja kluczy);
    // demoteRecvToGrace sam nie zeruje kRecv - robi to rotacja, symulujemy
    B.m.session.demoteRecvToGrace();
    B.m.session.kRecv = null;
    const o1 = await B.m.session.open(f1);
    assert.equal(o1.kind, "ok");
    assert.equal(o1.via, "grace");
    assert.equal(o1.counter, 1, "licznik tez na sciezce grace");
});
