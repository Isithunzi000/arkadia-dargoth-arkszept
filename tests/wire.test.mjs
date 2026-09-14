// Testy logiki drutu secret_whisper (node:test, zero deps).
// wire.js to czyste funkcje/maszyna stanu - bez DOM, bez plugin-api.
// Uruchomienie z repo root: node --test tests/wire.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    ALPHA,
    INNER_TEXT,
    INNER_WIPE,
    MARKER,
    MAX_PARTS,
    Reassembler,
    base32Decode,
    base32Encode,
    buildReqInner,
    buildTextInner,
    dec2,
    enc2,
    matchSecretHeader,
    stripNonAlpha,
} from "../wire.js";

test("base32 round-trip: losowe bajty 0..255, rozne dlugosci", () => {
    for (let len = 0; len <= 64; len++) {
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) bytes[i] = (i * 37 + len * 11) & 0xff;
        const enc = base32Encode(bytes);
        assert.match(enc, /^[A-Z2-7]*$/, "alfabet base32 bez paddingu");
        assert.deepEqual([...base32Decode(enc)], [...bytes], `round-trip len=${len}`);
    }
});

test("base32Decode toleruje male litery i smieci", () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const enc = base32Encode(bytes).toLowerCase();
    assert.deepEqual([...base32Decode("  " + enc + "!!")], [...bytes]);
});

test("enc2/dec2 granice zakresu", () => {
    for (const n of [0, 1, 31, 32, 500, MAX_PARTS]) {
        assert.equal(dec2(enc2(n)), n, `round-trip ${n}`);
    }
    assert.equal(dec2("!!"), -1);
    assert.equal(dec2("1A"), -1);
    assert.equal(enc2(0), ALPHA[0] + ALPHA[0]);
});

test("stripNonAlpha: upper + tylko A-Z2-7", () => {
    assert.equal(stripNonAlpha("ab c!2-7xyz"), "ABC27XYZ");
});

test("matchSecretHeader: poprawna linia fragmentu", () => {
    const frag = "ABCXYZ";
    const line = `  ${MARKER}qWe${enc2(3)}${enc2(7)}${frag.toLowerCase()} `;
    const h = matchSecretHeader(line);
    assert.equal(h.kind, "ok");
    assert.equal(h.msgId, "QWE");
    assert.equal(h.partIdx, 3);
    assert.equal(h.partCount, 7);
    assert.equal(h.fragment, frag);
});

test("matchSecretHeader: linie bez markera i zdeformowane", () => {
    assert.equal(matchSecretHeader("zwykly szept").kind, "none");
    assert.equal(matchSecretHeader("").kind, "none");
    // marker ale za krotko
    assert.equal(matchSecretHeader(MARKER + "AB").kind, "invalid");
    // partIdx poza partCount
    assert.equal(matchSecretHeader(MARKER + "ABC" + enc2(5) + enc2(2) + "XX").kind, "invalid");
    // partCount 0 i ponad MAX_PARTS
    assert.equal(matchSecretHeader(MARKER + "ABC" + enc2(1) + enc2(0) + "XX").kind, "invalid");
    assert.equal(matchSecretHeader(MARKER + "ABC" + enc2(1) + enc2(MAX_PARTS + 1) + "XX").kind, "invalid");
});

test("buildTextInner: bajt typu + utf8", () => {
    const inner = buildTextInner("hej zażółć");
    assert.equal(inner[0], INNER_TEXT);
    assert.equal(new TextDecoder().decode(inner.slice(1)), "hej zażółć");
});

test("buildReqInner: 5 bajtow, typ + reqId", () => {
    const reqId = new Uint8Array([9, 8, 7, 6]);
    const inner = buildReqInner(INNER_WIPE, reqId);
    assert.equal(inner.length, 5);
    assert.equal(inner[0], INNER_WIPE);
    assert.deepEqual([...inner.slice(1)], [9, 8, 7, 6]);
});

function makeReassembler(overrides = {}) {
    const calls = { completed: [], timedOut: [], cleared: 0 };
    let timerId = 0;
    const timers = new Map();
    const r = new Reassembler({
        timeoutMs: 1000,
        setTimeoutFn: (cb) => { timerId += 1; timers.set(timerId, cb); return timerId; },
        clearTimeoutFn: (id) => { calls.cleared += 1; timers.delete(id); },
        onComplete: (key, full, metas) => calls.completed.push({ key, full, metas }),
        onTimeout: (key, parts, metas) => calls.timedOut.push({ key, parts, metas }),
        ...overrides,
    });
    return { r, calls, fireAll: () => { for (const cb of [...timers.values()]) cb(); timers.clear(); } };
}

test("Reassembler: sklada fragmenty nie po kolei", () => {
    const { r, calls } = makeReassembler();
    r.ingest("AAA", 2, 3, "DRUGA", "m2");
    r.ingest("AAA", 1, 3, "PIERWSZA", "m1");
    assert.equal(calls.completed.length, 0);
    r.ingest("AAA", 3, 3, "TRZECIA", "m3");
    assert.equal(calls.completed.length, 1);
    assert.equal(calls.completed[0].full, "PIERWSZADRUGATRZECIA");
    assert.deepEqual(calls.completed[0].metas, ["m1", "m2", "m3"]);
});

test("Reassembler: duplikat fragmentu ignorowany (pierwszy wygrywa)", () => {
    const { r, calls } = makeReassembler();
    r.ingest("AAA", 1, 2, "ORYGINAL", "m1");
    r.ingest("AAA", 1, 2, "PODMIANKA", "mx");
    r.ingest("AAA", 2, 2, "KONIEC", "m2");
    assert.equal(calls.completed[0].full, "ORYGINALKONIEC");
});

test("Reassembler: niespojny partCount ignorowany", () => {
    const { r, calls } = makeReassembler();
    r.ingest("AAA", 1, 2, "JEDEN", "m1");
    r.ingest("AAA", 2, 5, "ZLYCOUNT", "mx");
    r.ingest("AAA", 2, 2, "DWA", "m2");
    assert.equal(calls.completed[0].full, "JEDENDWA");
});

test("Reassembler: fragment poza zakresem ignorowany", () => {
    const { r, calls } = makeReassembler();
    r.ingest("AAA", 0, 1, "ZERO", "m0");
    r.ingest("AAA", 2, 1, "POZA", "m2");
    r.ingest("AAA", 1, 1, "OK", "m1");
    assert.equal(calls.completed[0].full, "OK");
});

test("Reassembler: timeout zwraca zachowane fragmenty i czysci bufor", () => {
    const { r, calls, fireAll } = makeReassembler();
    r.ingest("AAA", 1, 3, "CZESC", "m1");
    fireAll();
    assert.equal(calls.timedOut.length, 1);
    assert.equal(calls.timedOut[0].key, "AAA");
    assert.equal(calls.timedOut[0].parts.get(1), "CZESC");
    // po timeout bufor pusty - nowy fragment zaczyna nowy bufor
    r.ingest("AAA", 1, 1, "NOWY", "m9");
    assert.equal(calls.completed.length, 1);
    assert.equal(calls.completed[0].full, "NOWY");
});

test("Reassembler: zlozenie czysci timer; clear() gasi wszystko", () => {
    const { r, calls, fireAll } = makeReassembler();
    r.ingest("AAA", 1, 1, "X", "m1");
    assert.ok(calls.cleared >= 1, "timer skasowany po zlozeniu");
    r.ingest("BBB", 1, 2, "Y", "m2");
    r.clear();
    fireAll();
    assert.equal(calls.timedOut.length, 0, "po clear() timeout juz nie strzela");
});

// --- Fala 2: kluczowanie per nadawca + cap historii ---

test("bufferKey: nadawca izoluje bufory przy tym samym msgId", async () => {
    const { bufferKey } = await import("../wire.js");
    const k1 = bufferKey("Adam", "ABC");
    const k2 = bufferKey("Ewa", "ABC");
    assert.notEqual(k1, k2, "kolizja: dwoje nadawcow, jeden msgId");
    assert.equal(bufferKey("Adam", "ABC"), k1, "deterministyczny");
    // izolacja w praktyce: dwoje nadawcow, ten sam msgId, ta sama liczba czesci
    const { r, calls } = makeReassembler();
    r.ingest(k1, 1, 2, "A1", null);
    r.ingest(k2, 1, 2, "E1", null);
    r.ingest(k1, 2, 2, "A2", null);
    r.ingest(k2, 2, 2, "E2", null);
    const fulls = calls.completed.map((c) => c.full).sort();
    assert.deepEqual(fulls, ["A1A2", "E1E2"], "bufory nie moga sie mieszac");
});

test("pushCapped: cap historii odrzuca najstarsze", async () => {
    const { pushCapped, HISTORY_CAP } = await import("../wire.js");
    assert.equal(HISTORY_CAP, 500);
    const arr = [];
    for (let i = 0; i < 500; i++) assert.equal(pushCapped(arr, i, HISTORY_CAP), 0);
    assert.equal(arr.length, 500);
    assert.equal(pushCapped(arr, 500, HISTORY_CAP), 1, "jeden odrzucony");
    assert.equal(arr.length, 500);
    assert.equal(arr[0], 1, "najstarszy (0) wypadl");
    assert.equal(arr[arr.length - 1], 500);
});

// --- Fala 3: EchoTracker (delivered wiadomosci kontrolnych po echu serwera) ---

async function makeEchoTracker() {
    const { EchoTracker } = await import("../wire.js");
    const calls = { delivered: [], timedOut: [] };
    let timerId = 0;
    const timers = new Map();
    const t = new EchoTracker({
        timeoutMs: 5000,
        setTimeoutFn: (cb) => { timerId += 1; timers.set(timerId, cb); return timerId; },
        clearTimeoutFn: (id) => { timers.delete(id); },
        onDelivered: (meta) => calls.delivered.push(meta),
        onTimeout: (meta) => calls.timedOut.push(meta),
    });
    return { t, calls, fireAll: () => { for (const cb of [...timers.values()]) cb(); timers.clear(); } };
}

test("EchoTracker: echo = delivered, powtorka nie strzela", async () => {
    const { t, calls } = await makeEchoTracker();
    t.register("ABC", { kind: "wipe", contactName: "Adam" });
    assert.equal(t.has("ABC"), true);
    assert.equal(t.matchEcho("ABC"), true);
    assert.deepEqual(calls.delivered, [{ kind: "wipe", contactName: "Adam" }]);
    assert.equal(t.matchEcho("ABC"), false, "drugi raz to juz obce echo");
    assert.equal(t.has("ABC"), false);
});

test("EchoTracker: obce echo niepasujace do rejestru", async () => {
    const { t, calls } = await makeEchoTracker();
    assert.equal(t.matchEcho("ZZZ"), false);
    assert.equal(calls.delivered.length, 0);
});

test("EchoTracker: timeout = brak potwierdzenia; clear() gasi timery", async () => {
    const { t, calls, fireAll } = await makeEchoTracker();
    t.register("ABC", { kind: "wipe", contactName: "Adam" });
    fireAll();
    assert.equal(calls.timedOut.length, 1);
    assert.equal(t.has("ABC"), false);
    t.register("DEF", { kind: "wipe", contactName: "Ewa" });
    t.clear();
    fireAll();
    assert.equal(calls.timedOut.length, 1, "po clear() zadnych nowych timeoutow");
});

// --- Fala 4: notki "tajemnicza wiadomosc" + TtlSet (tlumienie ech per msgId) ---

test("noticeIncoming: A szepcze do Ciebie tajemnicza wiadomosc", async () => {
    const { noticeIncoming } = await import("../wire.js");
    assert.equal(noticeIncoming("Adam"), "Adam szepcze do Ciebie tajemnicza wiadomosc");
    assert.equal(noticeIncoming("Ewa"), "Ewa szepcze do Ciebie tajemnicza wiadomosc");
});

test("noticeEcho: Szepczesz do A tajemnicza wiadomosc", async () => {
    const { noticeEcho } = await import("../wire.js");
    assert.equal(noticeEcho("Adamowi"), "Szepczesz do Adamowi tajemnicza wiadomosc");
    assert.equal(noticeEcho("Ewie"), "Szepczesz do Ewie tajemnicza wiadomosc");
});

async function makeTtlSet(ttlMs) {
    const { TtlSet } = await import("../wire.js");
    let timerId = 0;
    const timers = new Map();
    const s = new TtlSet({
        ttlMs: ttlMs,
        setTimeoutFn: (cb) => { timerId += 1; timers.set(timerId, cb); return timerId; },
        clearTimeoutFn: (id) => { timers.delete(id); },
    });
    return {
        s,
        timers,
        fireAll: () => { for (const cb of [...timers.values()]) cb(); timers.clear(); },
    };
}

test("TtlSet: add/has - raz dodane tlumi do czasu TTL", async () => {
    const { s, fireAll } = await makeTtlSet(30000);
    assert.equal(s.has("ABC"), false);
    s.add("ABC");
    assert.equal(s.has("ABC"), true);
    s.add("DEF");
    assert.equal(s.has("DEF"), true);
    fireAll();
    assert.equal(s.has("ABC"), false, "po TTL wpis wygasa");
    assert.equal(s.has("DEF"), false);
});

test("TtlSet: ponowne add odswieza TTL (stary timer nie wygasza)", async () => {
    const { s, timers } = await makeTtlSet(30000);
    s.add("ABC");
    const firstSize = timers.size;
    s.add("ABC");
    assert.equal(timers.size, firstSize, "stary timer skasowany, nowy zalozony");
    for (const cb of [...timers.values()]) cb();
    assert.equal(s.has("ABC"), false);
});

test("TtlSet: clear() gasi wszystko", async () => {
    const { s, fireAll } = await makeTtlSet(30000);
    s.add("ABC");
    s.add("DEF");
    s.clear();
    assert.equal(s.has("ABC"), false);
    assert.equal(s.has("DEF"), false);
    fireAll();
    assert.equal(s.has("ABC"), false, "martwe timery nie wskrzeszaja wpisow");
});

// --- Fala 5: checkbox "Szyfruj szepty" - jawna komenda szeptu ---

test("whisperCommand: format komendy szeptu", async () => {
    const { whisperCommand } = await import("../wire.js");
    assert.equal(whisperCommand("Adamowi", "czesc"), "szepnij Adamowi czesc");
    assert.equal(whisperCommand("Ewie", "123ABCXYZ"), "szepnij Ewie 123ABCXYZ");
    assert.equal(whisperCommand("Adamowi", "dwa wyrazy"), "szepnij Adamowi dwa wyrazy");
});
