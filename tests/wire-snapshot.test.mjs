import { test } from "node:test";
import assert from "node:assert/strict";
import * as wire from "../wire.js";

const { ContactMachine2, EntropyPool2 } = wire;
const decode = (value) => new Uint8Array(Buffer.from(value, "base64"));
const b64 = (length, fill = 1) => Buffer.from(new Uint8Array(length).fill(fill)).toString("base64");

function parseSnapshot(value) {
    assert.equal(typeof wire.parseMachineSnapshot2, "function", "brak schematycznego parsera snapshotu");
    return wire.parseMachineSnapshot2(value, decode);
}

function validPaired() {
    return {
        version: 1,
        state: "sparowany",
        verified: true,
        pending: [{ pub: b64(32, 7), priv: b64(32, 8) }],
        incoming: null,
        fp8: b64(8, 3),
        peerCaps: 0x37,
        session: {
            kSend: b64(32, 4),
            kRecv: b64(32, 5),
            nextSend: 7,
            lastRecv: 6,
        },
    };
}

function invalidCases() {
    const cases = [];
    const add = (name, mutate) => {
        const value = validPaired();
        mutate(value);
        cases.push([name, value]);
    };
    for (const [name, value] of [
        ["null", null],
        ["tablica", []],
        ["tekst", "snapshot"],
        ["liczba", 1],
    ]) cases.push([name, value]);
    for (const version of [0, 2, "1", null, 1.5]) add("wersja " + String(version), (v) => { v.version = version; });
    add("brak verified", (v) => { delete v.verified; });
    add("verified nieboolean", (v) => { v.verified = "true"; });
    add("pending niearray", (v) => { v.pending = {}; });
    add("ponadlimitowe oferty", (v) => {
        v.pending = Array.from({ length: 9 }, () => ({ pub: b64(32, 7), priv: b64(32, 8) }));
    });
    add("oferta null", (v) => { v.pending = [null]; });
    add("uciety pub oferty", (v) => { v.pending[0].pub = b64(31); });
    add("uciety priv oferty", (v) => { v.pending[0].priv = b64(31); });
    add("pub niebase64", (v) => { v.pending[0].pub = "!!!!"; });
    add("incoming zlego typu", (v) => { v.incoming = 1; });
    add("uciety incoming", (v) => { v.incoming = b64(31); });
    add("fp8 zlego typu", (v) => { v.fp8 = true; });
    add("fp8 zlej dlugosci", (v) => { v.fp8 = b64(9); });
    add("brak peerCaps w wersji 1", (v) => { delete v.peerCaps; });
    add("peerCaps ujemny", (v) => { v.peerCaps = -1; });
    add("peerCaps nieobslugiwane bity", (v) => { v.peerCaps = 0x40; });
    add("peerCaps ulamkowy", (v) => { v.peerCaps = 1.5; });
    add("brak session", (v) => { delete v.session; });
    add("session tablica", (v) => { v.session = []; });
    add("uciety kSend", (v) => { v.session.kSend = b64(31); });
    add("uciety kRecv", (v) => { v.session.kRecv = b64(31); });
    add("kSend null w sparowany", (v) => { v.session.kSend = null; });
    add("kRecv null w sparowany", (v) => { v.session.kRecv = null; });
    for (const value of [-1, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, "0", null]) {
        add("nextSend " + String(value), (v) => { v.session.nextSend = value; });
    }
    for (const value of [-2, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "0", null]) {
        add("lastRecv " + String(value), (v) => { v.session.lastRecv = value; });
    }
    add("niesparowany z aktywnymi kluczami", (v) => { v.state = "niesparowany"; });
    add("oczekuje z aktywnymi kluczami", (v) => { v.state = "oczekuje"; });
    add("sparowany bez fp8", (v) => { v.fp8 = null; });
    add("niesparowany verified", (v) => {
        v.state = "niesparowany";
        v.pending = [];
        v.fp8 = null;
        v.session = { kSend: null, kRecv: null, nextSend: 0, lastRecv: -1 };
    });
    add("niesparowany z pending", (v) => {
        v.state = "niesparowany";
        v.fp8 = null;
        v.session = { kSend: null, kRecv: null, nextSend: 0, lastRecv: -1 };
    });
    add("oczekuje bez pending", (v) => {
        v.state = "oczekuje";
        v.pending = [];
        v.verified = false;
        v.fp8 = null;
        v.session = { kSend: null, kRecv: null, nextSend: 0, lastRecv: -1 };
    });
    add("niesparowany z niezerowymi licznikami", (v) => {
        v.state = "niesparowany";
        v.pending = [];
        v.verified = false;
        v.fp8 = null;
        v.session = { kSend: null, kRecv: null, nextSend: 1, lastRecv: 0 };
    });
    add("nieznany stan", (v) => { v.state = "inny"; });
    return cases;
}

test("aktualny snapshot jest odczytywany scisle i bez koercji", () => {
    const result = parseSnapshot(validPaired());
    assert.equal(result.ok, true);
    assert.equal(result.migrated, false);
    assert.equal(result.snapshot.state, "sparowany");
    assert.equal(result.snapshot.verified, true);
    assert.equal(result.snapshot.peerCaps, 0x37);
    assert.equal(result.snapshot.pending.length, 1);
    assert.equal(result.snapshot.pending[0].pub.length, 32);
    assert.equal(result.snapshot.fp8.length, 8);
    assert.equal(result.snapshot.session.nextSend, 7);
    assert.equal(result.snapshot.session.lastRecv, 6);
});

test("poprawny stary zapis migruje z wersja dziedziczona i peerCaps=0", () => {
    const legacy = validPaired();
    delete legacy.version;
    delete legacy.peerCaps;
    const result = parseSnapshot(legacy);
    assert.equal(result.ok, true);
    assert.equal(result.migrated, true);
    assert.equal(result.snapshot.peerCaps, 0);
    assert.equal(result.snapshot.session.kSend.length, 32);
});

test("macierz uszkodzonych snapshotow jest odrzucana deterministycznie", () => {
    assert.ok(invalidCases().length >= 40);
    for (const [name, value] of invalidCases()) {
        const first = parseSnapshot(value);
        const second = parseSnapshot(value);
        assert.deepEqual(first, second, name + ": wynik musi byc deterministyczny");
        assert.equal(first.ok, false, name + ": wpis musi zostac odrzucony");
        assert.equal(typeof first.reason, "string", name + ": powod bez tresci wpisu");
        assert.equal("snapshot" in first, false, name + ": brak czesciowo znormalizowanego stanu");
    }
});

test("uszkodzony snapshot nie tworzy sesji i nie dopuszcza wysylki", async () => {
    for (const [name, value] of invalidCases()) {
        const parsed = parseSnapshot(value);
        assert.equal(parsed.ok, false, name);
        const sent = [];
        const machine = new ContactMachine2({
            generateKeyPair: () => { throw new Error("keygen nie moze byc potrzebny"); },
            persist: () => true,
            setTimeoutFn: () => 0,
            clearTimeoutFn: () => {},
            snapshot: parsed.ok ? parsed.snapshot : undefined,
        });
        const sealed = await machine.session.seal(new Uint8Array([0]));
        assert.equal(sealed.ok, false, name + ": sesja ma pozostac zamknieta");
        assert.equal(sent.length, 0, name + ": zero ramek transportowych");
    }
});

test("decoder zglaszajacy blad nie wyrywa sie z parsera", () => {
    const value = validPaired();
    const result = wire.parseMachineSnapshot2
        ? wire.parseMachineSnapshot2(value, () => { throw new Error("decoder"); })
        : parseSnapshot(value);
    assert.equal(result.ok, false);
    assert.equal(typeof result.reason, "string");
    assert.equal("snapshot" in result, false);
});

test("fuzz pol snapshotu nigdy nie daje wyjatku ani czesciowego wyniku", () => {
    let state = 0x12345678;
    const random = () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
    };
    const paths = ["version", "state", "verified", "pending", "incoming", "fp8", "peerCaps", "session"];
    const values = [null, undefined, true, false, -1, 0, 1.5, NaN, Infinity, "1", "", [], {}, b64(1)];
    for (let i = 0; i < 300; i++) {
        const value = validPaired();
        value[paths[random() % paths.length]] = values[random() % values.length];
        let result;
        assert.doesNotThrow(() => { result = parseSnapshot(value); }, "mutacja " + i);
        assert.equal(typeof result.ok, "boolean");
        if (result.ok) assert.ok(result.snapshot && typeof result.snapshot === "object");
        else assert.equal("snapshot" in result, false);
    }
});

test("pula entropii odrzuca nieprawidlowe klucze i liczniki snapshotu", () => {
    const valid = { pool: new Uint8Array(32), events: 64, draws: 0 };
    const invalid = [
        null,
        [],
        {},
        { ...valid, pool: new Uint8Array(31) },
        { ...valid, pool: "32" },
        { ...valid, events: -1 },
        { ...valid, events: 1.5 },
        { ...valid, events: NaN },
        { ...valid, events: Number.MAX_SAFE_INTEGER + 1 },
        { ...valid, draws: -1 },
        { ...valid, draws: 1.5 },
        { ...valid, draws: Infinity },
        { ...valid, draws: Number.MAX_SAFE_INTEGER + 1 },
    ];
    for (const snapshot of invalid) {
        assert.throws(
            () => new EntropyPool2({ persist: () => true, snapshot }),
            /nieprawidlowy snapshot/
        );
    }
    const restored = new EntropyPool2({ persist: () => true, snapshot: valid });
    assert.equal(restored.canDraw(), true);
    assert.equal(restored.draws, 0);
});
