import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ContactMachine2, parseFrame2, x25519Base } from "../wire.js";

const OPTS = { timeout: 20000 };
const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function keypair(label) {
    const priv = createHash("sha256").update(label).digest();
    return { priv: new Uint8Array(priv), pub: x25519Base(new Uint8Array(priv)) };
}

function machine(queue) {
    const keys = queue.slice();
    return new ContactMachine2({
        generateKeyPair() {
            assert.ok(keys.length > 0, "nieoczekiwany keygen");
            return keys.shift();
        },
        persist: () => true,
        setTimeoutFn: () => 1,
        clearTimeoutFn: () => {},
    });
}

async function paired(label) {
    const a = machine([keypair(label + "-a")]);
    const b = machine([keypair(label + "-b")]);
    const offer = a.clickPair();
    assert.equal(offer.ok, true);
    b.rxOffer(parseFrame2(offer.frame).pub);
    const accepted = await b.clickAccept();
    await a.rxAccept(parseFrame2(accepted.frame).pub, parseFrame2(accepted.frame).echo);
    assert.equal(a.state, "sparowany");
    assert.equal(a.session.active, true);
    return { a, b };
}

function functionSource(name) {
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

function loadUnpairUi(contact, sendResult, commands) {
    const statuses = [];
    const history = [];
    let finalizations = 0;
    let active = true;
    let prepares = 0;
    let transports = 0;
    contact.machine = {
        async clickUnpair() {
            prepares += 1;
            if (!active) return { ok: false, reason: "sesja zamknieta" };
            if (sendResult.prepareError) return { ok: false, reason: sendResult.prepareError };
            return { ok: true, frame: new Uint8Array([1, 2, 3]) };
        },
        removePairingLocally() {
            finalizations += 1;
            active = false;
            return { ok: true };
        },
    };
    const body = functionSource("doUnpairClick")
        .replace("async function doUnpairClick(): Promise<void> {", "async function doUnpairClick() {")
        .replace("const sentRef: SendOperationRef =", "const sentRef =");
    const factory = new Function("deps", `
        const {
            apiRef, activeContact, gateForms, bearerOf, setBusy, msgIdOfMsgFrame,
            registerControlEcho, sendFrameLines, controlEcho, ctlKey, setStatus,
            humanizeSealReason, renderPairZone, appendHistory,
            captureCharacterOperation, characterOperationCurrent,
        } = deps;
        let lastSentAt = -1e15;
        let lastSentRef = null;
        let sasViewOpen = false;
        ${body}
        return doUnpairClick;
    `);
    const run = factory({
        apiRef: {},
        captureCharacterOperation: () => ({}),
        characterOperationCurrent: (operation) => !!operation,
        activeContact: () => contact,
        gateForms: () => true,
        bearerOf: () => "szept",
        setBusy: () => {},
        msgIdOfMsgFrame: () => "AAA",
        registerControlEcho: () => 1,
        sendFrameLines: async () => {
            transports += 1;
            const count = sendResult.ok ? sendResult.lines : sendResult.sentLines;
            commands.push(...Array.from({ length: count }, (_, i) => "komenda-" + i));
            const totalLines = sendResult.lines ?? sendResult.sentLines;
            return sendResult.ok
                ? { ok: true, status: "wyslano", sentLines: totalLines, totalLines }
                : {
                    ok: false,
                    status: sendResult.sentLines > 0 ? "wyslano-czesciowo" : "nie-wyslano",
                    sentLines: sendResult.sentLines,
                    totalLines,
                    reason: "Błąd wysyłki",
                };
        },
        controlEcho: { discard: () => {} },
        ctlKey: (value) => value,
        setStatus: (...args) => statuses.push(args),
        humanizeSealReason: (reason) => reason,
        renderPairZone: () => {},
        appendHistory: (_contact, entry) => history.push(entry),
    });
    return {
        run,
        statuses,
        history,
        get finalizations() { return finalizations; },
        get active() { return active; },
        get prepares() { return prepares; },
        get transports() { return transports; },
    };
}

test("blad seal zachowuje aktywna sesje i zwraca przyczyne", OPTS, async () => {
    const { a } = await paired("unpair-seal");
    const key = a.session.kSend.slice();
    const counter = a.session.nextSend;
    a.session.seal = async () => ({ ok: false, reason: "seal-test" });
    const result = await a.clickUnpair();
    assert.deepEqual(result, { ok: false, reason: "seal-test" });
    assert.equal(a.state, "sparowany");
    assert.equal(a.session.active, true);
    assert.equal(a.session.nextSend, counter);
    assert.deepEqual(a.session.kSend, key);
});

test("blad persist przy seal zachowuje sesje, klucz i counter", OPTS, async () => {
    const { a } = await paired("unpair-persist");
    const key = a.session.kSend.slice();
    const counter = a.session.nextSend;
    a.session.persistFn = () => false;
    const result = await a.clickUnpair();
    assert.equal(result.ok, false);
    assert.match(result.reason, /zapisu/);
    assert.equal("frame" in result, false);
    assert.equal(a.state, "sparowany");
    assert.equal(a.session.active, true);
    assert.equal(a.session.nextSend, counter);
    assert.deepEqual(a.session.kSend, key);
});

test("przygotowanie UNPAIR nie kasuje kluczy przed wynikiem transportu", OPTS, async () => {
    const { a } = await paired("unpair-prepare");
    const result = await a.clickUnpair();
    assert.equal(result.ok, true);
    assert.ok(result.frame instanceof Uint8Array);
    assert.equal(a.state, "sparowany");
    assert.equal(a.session.active, true);

    const removed = a.removePairingLocally();
    assert.deepEqual(removed, { ok: true });
    assert.equal(a.state, "niesparowany");
    assert.equal(a.session.active, false);
    assert.equal(a.session.kSend, null);
});

test("lokalne usuniecie nie zwraca ramki, a powtorny zdalny klik jest bledem", OPTS, async () => {
    const { a } = await paired("unpair-local");
    const removed = a.removePairingLocally();
    assert.deepEqual(removed, { ok: true });
    assert.equal("frame" in removed, false);
    const repeated = await a.clickUnpair();
    assert.equal(repeated.ok, false);
    assert.equal("frame" in repeated, false);
});

test("UI pokazuje blad przygotowania i nie zglasza sukcesu", OPTS, async () => {
    for (const prepareError of ["seal-test", "awaria zapisu stanu — wysylka przerwana"]) {
        const commands = [];
        const h = loadUnpairUi({ name: "KontaktA" }, { ok: false, sentLines: 0, prepareError }, commands);
        await h.run();
        assert.equal(h.transports, 0);
        assert.equal(h.finalizations, 0);
        assert.equal(h.active, true);
        assert.equal(commands.length, 0);
        assert.equal(h.history.length, 0);
        assert.deepEqual(h.statuses.at(-1), ["Nie wysłano: " + prepareError, "error"]);
    }
});

test("UI kasuje klucze dopiero po sukcesie transportu 0/1/N linii", OPTS, async () => {
    const cases = [
        { ok: false, sentLines: 0, expectedCommands: 0, expectedFinalizations: 0 },
        { ok: false, sentLines: 1, lines: 3, expectedCommands: 1, expectedFinalizations: 0 },
        { ok: true, lines: 1, expectedCommands: 1, expectedFinalizations: 1 },
        { ok: true, lines: 3, expectedCommands: 3, expectedFinalizations: 1 },
    ];
    for (const item of cases) {
        const commands = [];
        const h = loadUnpairUi({ name: "KontaktA" }, item, commands);
        await h.run();
        assert.equal(commands.length, item.expectedCommands);
        assert.equal(h.transports, 1);
        assert.equal(h.finalizations, item.expectedFinalizations);
        assert.equal(h.active, item.expectedFinalizations === 0);
        assert.equal(h.history.length, item.expectedFinalizations);
    }
});

test("powtorny klik po sukcesie nie wysyla drugiego UNPAIR", OPTS, async () => {
    const commands = [];
    const h = loadUnpairUi({ name: "KontaktA" }, { ok: true, lines: 1 }, commands);
    await h.run();
    await h.run();
    assert.equal(h.prepares, 2);
    assert.equal(h.transports, 1);
    assert.equal(h.finalizations, 1);
    assert.equal(commands.length, 1);
    assert.deepEqual(h.statuses.at(-1), ["Nie wysłano: sesja zamknieta", "error"]);
});

test("osobna akcja lokalna nie zawiera transportu ani oczekiwania na echo", OPTS, () => {
    const local = functionSource("doUnpairLocalClick");
    assert.match(local, /removePairingLocally\(\)/);
    assert.doesNotMatch(local, /clickUnpair\(|sendFrameLines|sendConsciousCommand|command\.send|registerControlEcho/);
    assert.match(functionSource("doUnpairClick"), /removePairingLocally\(\)/);
    assert.match(source, /Usuń parowanie lokalnie/);
});
