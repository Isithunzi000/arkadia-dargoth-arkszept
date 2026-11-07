import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const OPTS = { timeout: 20000 };
const sourcePath = process.env.ARKSZEPT_TEST_INDEX
    ? resolve(process.env.ARKSZEPT_TEST_INDEX)
    : new URL("../index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");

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

function assertRegisteredBeforeTransport(name, transport, registration) {
    const body = functionSource(name);
    const sent = body.indexOf(registration);
    const wire = body.indexOf(transport);
    assert.ok(sent >= 0, `${name}: brak rejestracji ${registration}`);
    assert.ok(wire > sent, `${name}: transport musi nastepowac po rejestracji`);
    const ref = body.indexOf("lastSentRef = sentRef");
    assert.ok(ref >= 0 && ref < wire, `${name}: atrybucja bledu musi poprzedzac await transportu`);
}

test("kazda kontrolka rejestruje pelna operacje przed await transportu", OPTS, () => {
    const cases = [
        ["doPairClick", "await sendFrameLines(c, frame", "registerControlEcho("],
        ["doAcceptClick", "await sendFrameLines(c, r.frame", "registerControlEcho("],
        ["doRejectClick", "await sendFrameLines(c, frame", "registerControlEcho("],
        ["doUnpairClick", "await sendFrameLines(c, frame", "registerControlEcho("],
        ["doResetNotifyClick", "await sendFrameLines(c, frame", "registerControlEcho("],
        ["runWipe", "await sendFrameLines(c, sealed.frame", "registerControlEcho("],
        ["doDeleteRemote", "await sendFrameLines(c, sealed.frame", "registerControlEcho("],
        ["mcDeleteLeg", "await sendFrameLines(rc, sealed.frame", "registerControlEcho("],
        ["sendReactionQueued", "await sendFrameLines(c, sealed.frame", "registerControlEcho("],
    ];
    for (const item of cases) assertRegisteredBeforeTransport(...item);
});

test("tekst 1:1 ma jedno konto operacji przed pierwszym await obu transportow", OPTS, () => {
    const body = functionSource("sendText");
    const plainRegistration = body.indexOf("const plainSentRef = noteSent(c.name, plainEntry)");
    const plainTransport = body.indexOf("await sendConsciousCommand(plainOperation");
    assert.ok(plainRegistration >= 0 && plainTransport > plainRegistration);
    const registration = body.indexOf("const sentRef = noteSent(c.name, entry)");
    const pending = body.indexOf("registerPendingSend(pKey");
    const transport = body.indexOf("await sendFrameLines(c, sealed.frame");
    assert.ok(registration >= 0 && pending > registration && transport > pending);
    assert.ok(body.indexOf("lastSentRef = sentRef") < 0, "noteSent jest jedynym miejscem ustawienia referencji tekstu");
    assert.match(body, /if \(sentRef\.failed\) \{\s*discardPending\(\);\s*return;\s*\}/);
});

test("nogi multicastu rejestruja odbiorce przed transportem szyfrowanym i jawnym", OPTS, () => {
    const encrypted = functionSource("sendMulticastLeg");
    const registration = encrypted.indexOf("const sentRef = noteSent(rc.name, entry, leg)");
    const pending = encrypted.indexOf("registerPendingSend(legKey");
    const transport = encrypted.indexOf("await sendFrameLines(rc, sealed.frame");
    assert.ok(registration >= 0 && pending > registration && transport > pending);
    assert.match(encrypted, /if \(sentRef\.failed\)/);
    assert.match(functionSource("noteSent"), /lastSentRef = operation/);
    const body = functionSource("sendMulticast");
    const plainRegistration = body.indexOf("const plainSentRef = noteSent(rc.name, entry, leg)");
    const plainTransport = body.indexOf("await sendConsciousCommand(plainOperation");
    assert.ok(plainRegistration >= 0 && plainTransport > plainRegistration);
    assert.match(body, /await sendMulticastLeg\(/);
});

test("timeout echa jedynie sprzata korelacje, a sukces nie zalezy od odpowiedzi", OPTS, () => {
    const body = functionSource("sendText");
    const result = body.indexOf("entry.status = result.status");
    const transport = body.indexOf("await sendFrameLines(c, sealed.frame");
    assert.ok(result > transport, "wynik lokalny powstaje po transporcie, nie po echu");
    const timer = body.indexOf("const timer = window.setTimeout");
    const timerBody = body.slice(timer, timer + 300);
    assert.match(timerBody, /pendingSends\.delete\(pKey\)/);
    assert.doesNotMatch(timerBody, /\.status/);
    assert.doesNotMatch(functionSource("handleEcho"), /\.status\s*=/);
});

function sendTextHarness(transport) {
    const contact = {
        name: "KontaktA",
        encryptOut: true,
        bearer: "szept",
        history: [],
        unseenCount: 0,
        machine: {
            fp8: new Uint8Array(8),
            session: { active: true, seal: async () => ({ ok: true, frame: new Uint8Array([3]) }) },
        },
    };
    const pendingSends = new Map();
    const operations = [];
    const timers = new Map();
    const statuses = [];
    let nextTimer = 0;
    const body = functionSource("sendText")
        .replace("async function sendText(): Promise<void> {", "async function sendText() {")
        .replace("    let inner: Uint8Array;", "    let inner;")
        .replace("        const plainEntry: HistoryEntry = {", "        const plainEntry = {")
        .replace("    let sealed: { ok: true; frame: Uint8Array } | { ok: false; reason: string };", "    let sealed;")
        .replace("    const entry: HistoryEntry = {", "    const entry = {");
    const factory = new Function("deps", `
        const {
            apiRef, ui, activeContactName, contacts, bearerOf, gateForms, mcMode,
            loadTtlSec, INNER2_TEXT, captureCharacterOperation, characterOperationCurrent,
            isWindowOpen, setStatus, msgIdOfMsgFrame, parseFrame2, fp8Hex, HISTORY_CAP,
            pushCapped, noteSent, sendFrameLines, pendingKey, pendingSends, window,
            SEND_ECHO_TIMEOUT_MS, sealErrorMessage, humanizeSealReason,
            captureDraftOperation, claimDraft, releaseDraft, clearDraftIfCurrent,
            normalizeComposerText,
        } = deps;
        const revokeImageUrl = () => undefined;
        function registerPendingSend(key, record) { pendingSends.set(key, record); return true; }
        ${body}
        return sendText;
    `);
    const run = factory({
        apiRef: {},
        normalizeComposerText: (value) => value.replace(/\s+$/, ""),
        captureDraftOperation: (contactName) => ({ contactName, value: "test", version: 1 }),
        claimDraft: () => true,
        releaseDraft: () => {},
        clearDraftIfCurrent: () => true,
        ui: { textarea: { value: "test" } },
        activeContactName: contact.name,
        contacts: new Map([[contact.name, contact]]),
        bearerOf: () => "szept",
        gateForms: () => true,
        mcMode: "current",
        loadTtlSec: () => null,
        INNER2_TEXT: 0,
        captureCharacterOperation: () => ({}),
        characterOperationCurrent: () => true,
        isWindowOpen: () => false,
        setStatus: (...args) => statuses.push(args),
        msgIdOfMsgFrame: () => "AAA",
        parseFrame2: () => ({ type: "msg", counter: 0 }),
        fp8Hex: () => "0000000000000000",
        HISTORY_CAP: 100,
        pushCapped: (history, entry) => history.push(entry),
        noteSent: (contactName, entry, mcLeg) => {
            const operation = { contactName, entry, mcLeg };
            operations.push(operation);
            return operation;
        },
        sendFrameLines: transport,
        pendingKey: (name, id) => name + ":" + id,
        pendingSends,
        window: {
            setTimeout: (cb) => { const id = ++nextTimer; timers.set(id, cb); return id; },
            clearTimeout: (id) => { timers.delete(id); },
        },
        SEND_ECHO_TIMEOUT_MS: 5000,
        sealErrorMessage: (reason) => "Błąd szyfrowania: " + reason,
        humanizeSealReason: (reason) => reason,
    });
    return { contact, pendingSends, operations, timers, statuses, run };
}

test("opozniony transport ma pending przed await, a bez echa konczy sie sukcesem", OPTS, async () => {
    let release;
    const h = sendTextHarness(() => new Promise((resolve) => { release = resolve; }));
    const pendingRun = h.run();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.pendingSends.size, 1);
    assert.equal(h.contact.history[0].status, "pending");
    release({ ok: true, status: "wyslano", sentLines: 1, totalLines: 1 });
    await pendingRun;
    assert.equal(h.contact.history[0].status, "wyslano");
    assert.equal(h.pendingSends.size, 1, "brak echa nie jest bledem");
    for (const cb of h.timers.values()) cb();
    assert.equal(h.pendingSends.size, 0);
    assert.equal(h.contact.history[0].status, "wyslano", "timeout nie zmienia wyniku");
});

test("natychmiastowe echo znajduje rekord i nie psuje pozniejszego wyniku", OPTS, async () => {
    const h = sendTextHarness(async () => {
        const pending = h.pendingSends.get("KontaktA:AAA");
        assert.ok(pending, "echo przyszlo przed rejestracja");
        h.pendingSends.delete("KontaktA:AAA");
        h.timers.clear();
        return { ok: true, status: "wyslano", sentLines: 1, totalLines: 1 };
    });
    await h.run();
    assert.equal(h.operations.length, 1);
    assert.equal(h.contact.history[0].status, "wyslano");
    assert.equal(h.pendingSends.size, 0);
});

test("blad pierwszej komendy sprzata pending i nie zostawia sukcesu", OPTS, async () => {
    const h = sendTextHarness(async () => {
        assert.equal(h.pendingSends.size, 1);
        return { ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 1, reason: "Błąd wysyłki" };
    });
    await h.run();
    assert.equal(h.pendingSends.size, 0);
    assert.equal(h.timers.size, 0);
    assert.equal(h.contact.history[0].status, "nie-wyslano");
    assert.deepEqual(h.statuses.at(-1), ["Nie wysłano: Błąd wysyłki", "error"]);
});

test("rozpoznany blad operacji nie jest nadpisany pozniejszym await", OPTS, async () => {
    const h = sendTextHarness(async () => {
        h.operations[0].failed = true;
        h.operations[0].entry.status = "nie-wyslano";
        h.pendingSends.clear();
        return { ok: true, status: "wyslano", sentLines: 1, totalLines: 1 };
    });
    await h.run();
    assert.equal(h.operations[0].failed, true);
    assert.equal(h.contact.history[0].status, "nie-wyslano");
    assert.equal(h.pendingSends.size, 0);
    assert.equal(h.timers.size, 0);
});
