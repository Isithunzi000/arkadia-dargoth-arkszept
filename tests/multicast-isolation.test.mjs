import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { SendErrorTracker } from "../wire.js";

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

function transportFunctionSource() {
    const match = /async function sendFrameLines\(/.exec(source);
    assert.ok(match, "brak sendFrameLines");
    const open = source.indexOf("> {", match.index) + 1;
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
        if (source[i] === "{") depth += 1;
        else if (source[i] === "}") {
            depth -= 1;
            if (depth === 0) return source.slice(match.index, i + 1);
        }
    }
    assert.fail("niezamkniety sendFrameLines");
}

function deferred() {
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    return { promise, resolve };
}

function concurrentTransportHarness() {
    const refs = [];
    const firstStarted = deferred();
    const releaseFirst = deferred();
    const conscious = functionSource("sendConsciousCommand")
        .replace(/^async function sendConsciousCommand\([\s\S]*?\): Promise<boolean> \{/, "async function sendConsciousCommand(operation, command, sentRef) {")
        .replace("    let errorCorrelation: unknown = null;", "    let errorCorrelation = null;");
    const transport = transportFunctionSource()
        .replace(/^async function sendFrameLines\([\s\S]*?\n\): Promise<[\s\S]*?> \{/, "async function sendFrameLines(c, frame, msgId, forceBearer, sentRef) {")
        .replace("    let lines: string[];", "    let lines;");
    const factory = new Function("deps", `
        const {
            captureCharacterOperation, characterOperationCurrent, syncCharacterContext,
            refs, firstStarted, releaseFirst, SendErrorTracker,
        } = deps;
        const sendErrors = new SendErrorTracker({ timeoutMs: 3000, now: () => 1000 });
        let lastSentRef = null;
        const apiRef = { command: { async send(command) {
            refs.push(lastSentRef);
            if (command === "A1") {
                firstStarted.resolve();
                await releaseFirst.promise;
            }
        } } };
        ${conscious}
        const bearerOf = (c) => c.bearer;
        // 4.7.0-dev.1: dziennik ramek — w harnessie transportu tylko sygnatura
        const recordSentFrame = () => undefined;
        const armorPayload = (_frame, msgId) => msgId === "AAA" ? ["A1", "A2"] : ["B1"];
        const bearerCommandFor = (_bearer, _c, line) => line;
        const TELEPATHY_MAX_LINES = 2;
        ${transport}
        return {
            sendFrameLines,
            setLastSentRef(value) { lastSentRef = value; },
        };
    `);
    const api = factory({
        captureCharacterOperation: (c) => ({ contact: c }),
        characterOperationCurrent: () => true,
        syncCharacterContext: () => true,
        refs, firstStarted, releaseFirst, SendErrorTracker,
    });
    return { api, refs, firstStarted, releaseFirst };
}

test("kazda linia odzyskuje atrybucje wlasnej operacji po przeplataniu transportow", OPTS, async () => {
    const h = concurrentTransportHarness();
    const refA = { contactName: "KontaktA" };
    const refB = { contactName: "KontaktB" };
    const a = { name: "KontaktA", bearer: "szept", dative: "a", genitive: "a" };
    const b = { name: "KontaktB", bearer: "szept", dative: "b", genitive: "b" };
    h.api.setLastSentRef(refA);
    const pendingA = h.api.sendFrameLines(a, new Uint8Array([1]), "AAA", undefined, refA);
    await h.firstStarted.promise;
    h.api.setLastSentRef(refB);
    const resultB = await h.api.sendFrameLines(b, new Uint8Array([2]), "BBB", undefined, refB);
    h.releaseFirst.resolve();
    const resultA = await pendingA;
    assert.equal(resultA.status, "wyslano");
    assert.equal(resultB.status, "wyslano");
    assert.deepEqual(h.refs, [refA, refB, refA]);
});

function echoHarness() {
    const contactA = { name: "KontaktA", genitive: "a", dative: "a" };
    const contactB = { name: "KontaktB", genitive: "b", dative: "b" };
    const contacts = new Map([[contactA.name, contactA], [contactB.name, contactB]]);
    const pendingSends = new Map([["KontaktA:AAA", {
        contactName: "KontaktA", entry: {}, timer: 1,
    }]]);
    const noticedEchoes = new Set();
    const ambiguousPendingSends = new Set();
    const notices = [];
    const names = ["pendingKey", "findByGenitive", "findByDative", "dativeByGenitive", "resolvePendingKey", "handleEcho"];
    const functions = names.map(functionSource).join("\n")
        .replace("function pendingKey(name: string, msgId: string): string {", "function pendingKey(name, msgId) {")
        .replace("function findByGenitive(genitive: string): Contact[] {", "function findByGenitive(genitive) {")
        .replace("function findByDative(dative: string): Contact[] {", "function findByDative(dative) {")
        .replace("function dativeByGenitive(genitiveRaw: string): string {", "function dativeByGenitive(genitiveRaw) {")
        .replace("function resolvePendingKey(msgId: string, echoTarget: string): string | null {", "function resolvePendingKey(msgId, echoTarget) {")
        .replace(/^(?:async )?function handleEcho\([\s\S]*?\): AnsiAwareBuffer \| null \{/m, "function handleEcho(line, matches, bearer) {")
        .replaceAll("    const out: Contact[] = [];", "    const out = [];")
        .replace("    let owner: string | null = null;", "    let owner = null;")
        .replace("    const hits: string[] = [];", "    const hits = [];");
    const factory = new Function("deps", `
        const {
            apiRef, contacts, pendingSends, noticedEchoes, ambiguousPendingSends, window, controlEcho,
            trimEdges, MARKER2, ctlKey, isWindowOpen, renderHistory, printGame,
            colorWhole, noticeEcho, noticeTelepathyEcho, SendErrorTracker,
        } = deps;
        const sendErrors = new SendErrorTracker({ timeoutMs: 3000, now: () => 1000 });
        let activeContactName = null;
        ${functions}
        return handleEcho;
    `);
    const handle = factory({
        apiRef: {}, contacts, pendingSends, noticedEchoes, ambiguousPendingSends,
        window: { clearTimeout: () => {} },
        controlEcho: { matchEcho: () => false },
        trimEdges: (value) => value.trim(), MARKER2: "123ABD", ctlKey: (id) => "ctl:" + id,
        isWindowOpen: () => false, renderHistory: () => {},
        printGame: (text) => notices.push(text), colorWhole: (line) => ({ colored: line }),
        noticeEcho: (target) => "notka " + target,
        noticeTelepathyEcho: (target) => "notka telepatii " + target,
        SendErrorTracker,
    });
    return { handle, notices, pendingSends, noticedEchoes };
}

test("notki ech sa izolowane per kontakt przy zgodnym msgId", OPTS, () => {
    const h = echoHarness();
    const lineA = { id: "A1" };
    const lineB = { id: "B1" };
    assert.equal(h.handle(lineA, ["", "a", "123ABDAAA-jeden"], "szept"), null);
    assert.equal(h.handle({ id: "A2" }, ["", "a", "123ABDAAA-dwa"], "szept"), null);
    const foreign = h.handle(lineB, ["", "b", "123ABDAAA-jeden"], "szept");
    assert.deepEqual(foreign, { colored: lineB }, "echo innego kontaktu nie moze zniknac po nocie A");
    assert.deepEqual(h.notices, ["notka a"]);
});

test("kolizja pending nie nadpisuje rekordu i blokuje niejednoznaczna korelacje", OPTS, () => {
    const body = functionSource("registerPendingSend")
        .replace("function registerPendingSend(key: string, record: PendingSend): boolean {", "function registerPendingSend(key, record) {");
    const pendingSends = new Map();
    const ambiguousPendingSends = new Set();
    const cleared = [];
    const factory = new Function("deps", `
        const { pendingSends, ambiguousPendingSends, window } = deps;
        ${body}
        return registerPendingSend;
    `);
    const register = factory({
        pendingSends, ambiguousPendingSends,
        window: { clearTimeout: (id) => cleared.push(id) },
    });
    const first = { contactName: "KontaktA", entry: { id: 1 }, timer: 1 };
    const second = { contactName: "KontaktA", entry: { id: 2 }, timer: 2 };
    assert.equal(register("KontaktA:AAA", first), true);
    assert.equal(register("KontaktA:AAA", second), false);
    assert.equal(pendingSends.size, 0);
    assert.equal(ambiguousPendingSends.has("KontaktA:AAA"), true);
    assert.deepEqual(cleared.sort(), [1, 2]);
    assert.doesNotMatch(functionSource("sendText"), /pendingSends\.set\(/);
    assert.doesNotMatch(functionSource("sendMulticastLeg"), /pendingSends\.set\(/);
});

test("transport uzywa nosnika przechwyconego dla operacji", OPTS, () => {
    const text = functionSource("sendText");
    assert.match(text, /sendFrameLines\(c, sealed\.frame, msgId, bearer, sentRef\)/);
    const leg = functionSource("sendMulticastLeg");
    assert.match(leg, /const bearer = forceBearer \|\| bearerOf\(rc\)/);
    assert.match(leg, /sendFrameLines\(rc, sealed\.frame, msgId, bearer, sentRef\)/);
});

function multicastHarness(options = {}) {
    const host = { name: "KontaktA", history: [], unseenCount: 1 };
    const targets = [
        { name: "KontaktB", encryptOut: true },
        { name: "KontaktC", encryptOut: true },
    ];
    const attempts = [];
    const statuses = [];
    let clearCount = 0;
    const body = functionSource("sendMulticast")
        .replace("async function sendMulticast(host: Contact, m: string, draft: DraftOperation): Promise<void> {", "async function sendMulticast(host, m, draft) {")
        .replace("    const skipped: { name: string; reason: string }[] = [];", "    const skipped = [];")
        .replace("    const targets: Contact[] = [];", "    const targets = [];")
        .replace("    const legs: McLeg[] = targets.map((t) => ({ name: t.name, status: \"pending\" as SendStatus }));", "    const legs = targets.map((t) => ({ name: t.name, status: \"pending\" }));")
        .replace("    const entry: HistoryEntry = {", "    const entry = {")
        .replace("    const failed: { name: string; reason: string }[] = [];", "    const failed = [];")
        .replace("    const parts: string[] = [];", "    const parts = [];")
        .replaceAll(" as string", "");
    const aggregate = functionSource("mcAggregate")
        .replace("function mcAggregate(entry: HistoryEntry): void {", "function mcAggregate(entry) {");
    const factory = new Function("deps", `
        const {
            apiRef, ui, mcSortedContacts, mcPicked, isPaired, setStatus,
            humanizeSealReason, loadTtlSec, pushCapped, HISTORY_CAP, isWindowOpen,
            clearDraftIfCurrent, captureCharacterOperation, noteSent,
            sendConsciousCommand, bearerCommandFor, characterOperationCurrent,
            gateForms, sendMulticastLeg, mcTextInner,
        } = deps;
        let activeContactName = "KontaktA";
        const revokeImageUrl = () => undefined;
        ${aggregate}
        ${body}
        return sendMulticast;
    `);
    const send = factory({
        apiRef: {}, ui: {}, mcSortedContacts: () => targets, mcPicked: new Set(targets.map((c) => c.name)),
        isPaired: () => true, setStatus: (...args) => statuses.push(args), humanizeSealReason: String,
        loadTtlSec: () => 120, pushCapped: (history, entry) => history.push(entry), HISTORY_CAP: 100,
        isWindowOpen: () => false, clearDraftIfCurrent: () => { clearCount += 1; return true; },
        captureCharacterOperation: () => ({}), noteSent: () => ({}),
        sendConsciousCommand: async () => true, bearerCommandFor: () => "", characterOperationCurrent: () => true,
        gateForms: () => true, mcTextInner: () => new Uint8Array([1]),
        sendMulticastLeg: async (_host, rc, entry, leg) => {
            attempts.push(rc.name);
            if (rc.name === "KontaktB" && options.lateFirstFailure) {
                leg.status = "wyslano";
                return;
            }
            if (rc.name === "KontaktC" && options.lateFirstFailure) {
                entry.recipients[0].status = "nie-wyslano";
                entry.recipients[0].reason = "zła forma albo offline";
            }
            if (rc.name === "KontaktB") throw new Error("awaria testowa nogi");
            leg.status = "wyslano";
        },
    });
    return {
        run: () => send(host, "test", { contactName: host.name, value: "test", version: 1 }),
        host, attempts, statuses,
        get clearCount() { return clearCount; },
    };
}

test("awaria jednej nogi nie zatrzymuje pozostalych i nie czysci szkicu", OPTS, async () => {
    const h = multicastHarness();
    let thrown;
    try {
        await h.run();
    } catch (error) {
        thrown = error;
    }
    assert.equal(thrown, undefined, "awaria jednej nogi nie moze przerwac calej grupy");
    assert.deepEqual(h.attempts, ["KontaktB", "KontaktC"]);
    const entry = h.host.history[0];
    assert.deepEqual(entry.recipients.map((leg) => leg.status), ["nie-wyslano", "wyslano"]);
    assert.equal(entry.status, "wyslano-czesciowo");
    assert.equal(entry.expiresAt, undefined);
    assert.equal(h.clearCount, 0);
    assert.equal(h.statuses.at(-1)[1], "error");
});


test("pozny blad pierwszej nogi wraca do koncowego komunikatu multicastu", OPTS, async () => {
    const h = multicastHarness({ lateFirstFailure: true });
    await h.run();
    const entry = h.host.history[0];
    assert.deepEqual(entry.recipients.map((leg) => leg.status), ["nie-wyslano", "wyslano"]);
    assert.equal(entry.status, "wyslano-czesciowo");
    assert.equal(h.clearCount, 0, "czesciowy wynik nie moze wyczyscic szkicu");
    assert.deepEqual(h.statuses.at(-1), [
        "Nie wysłano do KontaktB (zła forma albo offline)",
        "error",
    ]);
});
