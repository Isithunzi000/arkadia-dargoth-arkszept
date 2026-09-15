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
} from "../wire.js";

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

const TV2_PRIVA = "ff5b079701bfb3141eba97aac99bb78a86f2b58d29783b381c9cde5556592a6a";
const TV2_PRIVB = "ae1ea76e424c521fa5dd66c906f39be19cfac5d75c86ccfbb78936b8223bfc00";
const TV2_PUBA = "102a03fa5778c811ac33c8552f157c86434a50d8797316541e83b9a7221bb263";
const TV2_PUBB = "795e4105f960fe8584741bca9e0a486066955345e860bf7eb3ca4407660aca1b";
const TV2_SHARED = "3f900516c38a42d47befff38317565740073c1c46f8666e0603889a028358a59";

test("TV-2: skalary testowe = SHA256 ustalonych napisow", () => {
    assert.equal(createHash("sha256").update("secret_whisper v2 test scalar A").digest("hex"), TV2_PRIVA);
    assert.equal(createHash("sha256").update("secret_whisper v2 test scalar B").digest("hex"), TV2_PRIVB);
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

test("buildPairOfferFrame: typ 0x01 + pub 32B", () => {
    const f = buildPairOfferFrame(hex(TV2_PUBA));
    assert.equal(f.length, 33);
    assert.equal(f[0], FRAME_PAIR_OFFER);
    assert.equal(hexs(f.slice(1)), TV2_PUBA);
    assert.throws(() => buildPairOfferFrame(new Uint8Array(31)), /32/);
});

test("buildPairAcceptFrame: typ 0x02 + pub 32B + echo 8B", () => {
    const echo = hex(TV2_PUBA).slice(0, 8);
    const f = buildPairAcceptFrame(hex(TV2_PUBB), echo);
    assert.equal(f.length, 41);
    assert.equal(f[0], FRAME_PAIR_ACCEPT);
    assert.equal(hexs(f.slice(1, 33)), TV2_PUBB);
    assert.equal(hexs(f.slice(33)), "102a03fa5778c811");
    assert.throws(() => buildPairAcceptFrame(hex(TV2_PUBB), new Uint8Array(7)), /8/);
});

test("buildMsgFrame: typ 0x03 + licznik 8B BE + ct+tag", () => {
    const ctTag = hex("34430cd38e1dbf0ba96bb60b429cd99a180c09330b06f5b6af2d0e1fa0ba048f8227765779111510106ef0");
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
    const offer = parseFrame2(buildPairOfferFrame(hex(TV2_PUBA)));
    assert.equal(offer.type, "offer");
    assert.equal(hexs(offer.pub), TV2_PUBA);

    const accept = parseFrame2(buildPairAcceptFrame(hex(TV2_PUBB), hex(TV2_PUBA).slice(0, 8)));
    assert.equal(accept.type, "accept");
    assert.equal(hexs(accept.pub), TV2_PUBB);
    assert.equal(hexs(accept.echo), "102a03fa5778c811");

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

test("TV-6a: payload PAIR_OFFER bit w bit", () => {
    const lines = armorPayload(buildPairOfferFrame(hex(TV2_PUBA)), "AAA");
    assert.equal(lines.length, 1);
    assert.equal(lines[0], "123ABDAAAABABAEICUA72K54MQENMGPEFKLYVPSDEGSSQ3B4XGFSUD2B3TJZCDOZGG");
    assert.equal(lines[0].length, 66);
});

test("TV-6b: payload PAIR_ACCEPT bit w bit", () => {
    const lines = armorPayload(buildPairAcceptFrame(hex(TV2_PUBB), hex(TV2_PUBA).slice(0, 8)), "AAA");
    assert.equal(lines.length, 1);
    assert.equal(lines[0], "123ABDAAAABABAJ4V4QIF7FQP5BMEOQN4VHQKJBQGNFKTIXUGBP36WPFEIB3GBLFBWEBKAP5FO6GICE");
    assert.equal(lines[0].length, 79);
});

test("TV-5: payload MSG licznik=7 bit w bit (bez krypto - z gotowego ct+tag)", () => {
    const ctTag = hex("34430cd38e1dbf0ba96bb60b429cd99a180c09330b06f5b6af2d0e1fa0ba048f8227765779111510106ef0");
    const lines = armorPayload(buildMsgFrame(7, ctTag), msgIdFromCounter(7));
    assert.equal(lines.length, 1);
    assert.equal(lines[0],
        "123ABDAAHABABAMAAAAAAAAAAABZUIMGNHDQ5X4F2S25WBNBJZWM2DAGASMYLA323NLZNBYP2BOQER6BCO5SXPEIRKEAQN3YA");
    assert.equal(lines[0].length, 97);
});

test("armorPayload: fragmentacja >1800 znakow base32", () => {
    const big = new Uint8Array(2000); // 2000B -> 3200 znakow base32 -> 2 fragmenty
    for (let i = 0; i < big.length; i++) big[i] = i & 0xff;
    const lines = armorPayload(big, "ABC");
    assert.equal(lines.length, 2);
    for (const [i, line] of lines.entries()) {
        assert.ok(line.startsWith("123ABDABC"), "naglowek: marker + msgId");
        assert.equal(line.slice(9, 11), ["AB", "AC"][i], "partIdx od 1");
        assert.equal(line.slice(11, 13), "AC", "partCount = 2");
        assert.ok(line.length <= 13 + 1800, "fragment <= CHUNK_SIZE");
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
