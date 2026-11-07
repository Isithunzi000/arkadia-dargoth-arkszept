import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ContactMachine2, parseFrame2, x25519Base } from "../wire.js";

const OPTS = { timeout: 20000 };
const indexSource = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
const wireSource = readFileSync(new URL("../wire.js", import.meta.url), "utf8");

function keypair(label) {
    const priv = createHash("sha256").update(label).digest();
    return { priv: new Uint8Array(priv), pub: x25519Base(new Uint8Array(priv)) };
}

function persistedMachine(keys) {
    const queue = keys.slice();
    const control = {
        fail: false,
        writes: 0,
        machine: null,
    };
    control.machine = new ContactMachine2({
        generateKeyPair() {
            assert.ok(queue.length > 0, "nieoczekiwany keygen");
            return queue.shift();
        },
        persist() {
            control.writes += 1;
            return !control.fail;
        },
        setTimeoutFn: () => 1,
        clearTimeoutFn: () => {},
    });
    return control;
}

async function paired(label) {
    const a = persistedMachine([keypair(label + "-a")]);
    const b = persistedMachine([keypair(label + "-b")]);
    const offer = a.machine.clickPair();
    assert.equal(offer.ok, true);
    b.machine.rxOffer(parseFrame2(offer.frame).pub);
    const accepted = await b.machine.clickAccept();
    assert.equal(accepted.ok, true);
    const frame = parseFrame2(accepted.frame);
    await a.machine.rxAccept(frame.pub, frame.echo);
    assert.equal(a.machine.state, "sparowany");
    assert.equal(b.machine.state, "sparowany");
    return { a, b };
}

function functionSource(source, name) {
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

function classMethodSource(source, name) {
    const match = new RegExp("^    (?:async )?" + name + "\\(", "m").exec(source);
    assert.ok(match, `brak metody ${name}`);
    const open = source.indexOf("{", match.index);
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
        if (source[i] === "{") depth += 1;
        else if (source[i] === "}") {
            depth -= 1;
            if (depth === 0) return source.slice(match.index, i + 1);
        }
    }
    assert.fail(`niezamknieta metoda ${name}`);
}

function loadUi(name, machine, overrides = {}) {
    const statuses = [];
    const commands = [];
    const history = [];
    let renders = 0;
    const contact = { name: "KontaktA", machine, desync: true };
    const body = functionSource(indexSource, name)
        .replace(/: Promise<void>/g, "")
        .replace(/: void/g, "")
        .replace(/: SendOperationRef/g, "");
    const factory = new Function("deps", `
        const {
            apiRef, activeContact, gateForms, bearerOf, setBusy, setStatus,
            humanizeSealReason, refreshPairUi, renderPairZone, renderHistory,
            appendHistory, printGame, buildPairRejectFrame, registerControlEcho,
            msgIdOfMsgFrame, sendFrameLines, controlEcho, ctlKey,
            captureCharacterOperation, characterOperationCurrent,
        } = deps;
        let lastSentAt = -1e15;
        let lastSentRef = null;
        let sasViewOpen = false;
        ${body}
        return ${name};
    `);
    const run = factory({
        apiRef: {},
        captureCharacterOperation: () => ({}),
        characterOperationCurrent: (operation) => !!operation,
        activeContact: () => contact,
        gateForms: () => true,
        bearerOf: () => "szept",
        setBusy: () => {},
        setStatus: (...args) => statuses.push(args),
        humanizeSealReason: (reason) => reason,
        refreshPairUi: () => { renders += 1; },
        renderPairZone: () => { renders += 1; },
        renderHistory: () => { renders += 1; },
        appendHistory: (_contact, entry) => history.push(entry),
        printGame: () => {},
        buildPairRejectFrame: () => new Uint8Array([5]),
        registerControlEcho: () => 7,
        msgIdOfMsgFrame: () => "AAA",
        sendFrameLines: async () => {
            commands.push("komenda");
            return { ok: true, status: "wyslano", sentLines: 1, totalLines: 1 };
        },
        controlEcho: { discard: () => {} },
        ctlKey: (value) => value,
        ...overrides,
    });
    return {
        run,
        statuses,
        commands,
        history,
        contact,
        get renders() { return renders; },
    };
}

test("akceptacja przy bledzie zapisu zwraca ok:false i zachowuje caly stan", OPTS, async () => {
    const b = persistedMachine([keypair("accept-persist")]);
    b.machine.rxOffer(keypair("accept-peer").pub);
    const before = b.machine.snapshot();
    const writes = b.writes;
    b.fail = true;
    const result = await b.machine.clickAccept();
    assert.equal(result.ok, false);
    assert.match(result.reason, /zapisu/);
    assert.equal("frame" in result, false);
    assert.deepEqual(b.machine.snapshot(), before);
    assert.equal(b.writes, writes + 1, "dokladnie jedna proba zapisu kandydata");
});

test("odrzucenie oferty przy bledzie zapisu nie usuwa incoming", OPTS, () => {
    const b = persistedMachine([]);
    b.machine.rxOffer(keypair("reject-persist").pub);
    const incoming = b.machine.incoming;
    b.fail = true;
    const result = b.machine.clearIncomingOffer();
    assert.equal(result.ok, false);
    assert.match(result.reason, /zapisu/);
    assert.equal(b.machine.incoming, incoming);
});

for (const action of ["removePairingLocally", "clickResetNotify"]) {
    test(action + ": blad zapisu zachowuje klucze i nie zwraca ramki", OPTS, async () => {
        const { a } = await paired(action + "-persist");
        const before = a.machine.snapshot();
        a.fail = true;
        const result = a.machine[action]();
        assert.equal(result.ok, false);
        assert.match(result.reason, /zapisu/);
        assert.equal("frame" in result, false);
        assert.deepEqual(a.machine.snapshot(), before);
    });
}

test("weryfikacja przy bledzie zapisu nie ustawia flagi i zwraca ok:false", OPTS, async () => {
    const { a } = await paired("verify-persist");
    a.fail = true;
    const result = a.machine.markVerified();
    assert.equal(result.ok, false);
    assert.match(result.reason, /zapisu/);
    assert.equal(a.machine.verified, false);
});

test("UI odrzucenia: lokalne ok:false blokuje transport i sukces", OPTS, async () => {
    const h = loadUi("doRejectClick", {
        incoming: new Uint8Array(32).fill(1),
        clearIncomingOffer: () => ({ ok: false, reason: "odrzucenie-test" }),
    });
    await h.run();
    assert.equal(h.commands.length, 0);
    assert.equal(h.history.length, 0);
    assert.deepEqual(h.statuses.at(-1), ["Nie wysłano: odrzucenie-test", "error"]);
});

test("UI resetu: lokalne ok:false blokuje transport i sukces", OPTS, async () => {
    const h = loadUi("doResetNotifyClick", {
        clickResetNotify: () => ({ ok: false, reason: "reset-test" }),
    });
    await h.run();
    assert.equal(h.commands.length, 0);
    assert.equal(h.history.length, 0);
    assert.deepEqual(h.statuses.at(-1), ["Nie wysłano: reset-test", "error"]);
});

test("UI lokalnego UNPAIR: ok:false nie pokazuje usuniecia", OPTS, () => {
    const h = loadUi("doUnpairLocalClick", {
        removePairingLocally: () => ({ ok: false, reason: "usuniecie-test" }),
    });
    h.run();
    assert.equal(h.commands.length, 0);
    assert.equal(h.history.length, 0);
    assert.equal(h.contact.desync, true);
    assert.deepEqual(h.statuses.at(-1), ["Nie usunięto parowania: usuniecie-test", "error"]);
});

test("UI weryfikacji: ok:false nie pokazuje zweryfikowanego kontaktu", OPTS, () => {
    const h = loadUi("doVerifyClick", {
        markVerified: () => ({ ok: false, reason: "weryfikacja-test" }),
    });
    h.run();
    assert.equal(h.renders, 1, "UI odswieza rzeczywisty, niezapisany stan");
    assert.deepEqual(h.statuses.at(-1), ["Nie zapisano weryfikacji: weryfikacja-test", "error"]);
});

test("UI zdalnego UNPAIR: po transporcie blad zapisu nie jest sukcesem", OPTS, async () => {
    const h = loadUi("doUnpairClick", {
        clickUnpair: async () => ({ ok: true, frame: new Uint8Array([1]) }),
        removePairingLocally: () => ({ ok: false, reason: "finalizacja-test" }),
    });
    await h.run();
    assert.equal(h.commands.length, 1, "ramka zostala swiadomie wyslana");
    assert.equal(h.history.length, 0);
    assert.deepEqual(h.statuses.at(-1), [
        "Wysłano żądanie usunięcia parowania, ale nie zapisano stanu lokalnego: finalizacja-test",
        "error",
    ]);
});

test("statyczna tabela kontrolek sprawdza kazdy lokalny wynik", OPTS, () => {
    const expected = new Map([
        ["doPairClick", ["if (!offer.ok)"]],
        ["doCancelPairOfferClick", ["if (!result.ok)"]],
        ["doAcceptClick", ["if (!r.ok)"]],
        ["doRejectClick", ["if (!cleared.ok)"]],
        ["doUnpairClick", ["if (!prepared.ok)", "if (!removed.ok)"]],
        ["doUnpairLocalClick", ["if (!removed.ok)"]],
        ["doResetNotifyClick", ["if (!prepared.ok)"]],
        ["doVerifyClick", ["if (!verified.ok)"]],
        ["runWipe", ["if (!sealed.ok)"]],
        ["doDeleteRemote", ["if (!sealed.ok)"]],
        ["mcDeleteLeg", ["if (!sealed.ok)"]],
        ["sendReactionQueued", ["if (!sealed.ok)"]],
        ["sendText", ["if (!sealed.ok)"]],
        ["sendMulticastLeg", ["if (!sealed.ok)"]],
    ]);
    for (const [name, fragments] of expected) {
        const body = functionSource(indexSource, name);
        for (const fragment of fragments) assert.ok(body.includes(fragment), `${name}: brak ${fragment}`);
    }
    for (const name of ["clearIncomingOffer", "removePairingLocally", "clickResetNotify", "markVerified"]) {
        const body = classMethodSource(wireSource, name);
        assert.match(body, /ok: false|persistFailure\(\)/, `${name}: brak wspolnego wyniku bledu`);
    }
});
