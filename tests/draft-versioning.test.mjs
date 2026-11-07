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

function compileDraftHelpers() {
    const names = [
        "draftKey", "captureDraftOperation", "claimDraft", "releaseDraft",
        "noteDraftInput", "noteDraftContact", "clearDraftIfCurrent", "normalizeComposerText",
    ];
    const snippet = names.map(functionSource).join("\n")
        .replaceAll(": DraftOperation", "")
        .replaceAll(": string", "")
        .replaceAll(": boolean", "")
        .replaceAll(": void", "");
    const growCalls = [];
    const controlCalls = [];
    const textarea = {
        value: "pierwsza",
        selectionStart: 4,
        selectionEnd: 8,
        focused: true,
        focus() { this.focused = true; },
        setSelectionRange(start, end) {
            this.selectionStart = start;
            this.selectionEnd = end;
        },
    };
    const document = { activeElement: textarea };
    const factory = new Function("deps", `
        const { document, autoGrowTextarea, updateControlsEnabled } = deps;
        let ui = { textarea: deps.textarea };
        let activeContactName = "KontaktA";
        let draftContactName = null;
        let draftVersion = 0;
        const claimedDrafts = new Set();
        ${snippet}
        return {
            captureDraftOperation, claimDraft, releaseDraft, noteDraftInput,
            noteDraftContact, clearDraftIfCurrent,
            switchContact(name) { noteDraftContact(name); activeContactName = name; },
            state: () => ({ draftContactName, draftVersion, claimedDrafts }),
        };
    `);
    const h = factory({
        textarea,
        document,
        autoGrowTextarea: () => growCalls.push(1),
        updateControlsEnabled: () => controlCalls.push(1),
    });
    return { ...h, textarea, growCalls, controlCalls };
}

test("kazde czyszczenie szkicu po wysylce przechodzi przez straznik wersji", OPTS, () => {
    const direct = /ui\.textarea\.value\s*=\s*["']["']/;
    assert.doesNotMatch(functionSource("sendText"), direct);
    assert.doesNotMatch(functionSource("sendMulticast"), direct);
    assert.equal((functionSource("sendText").match(/clearDraftIfCurrent\(draft\)/g) || []).length, 2);
    assert.equal((functionSource("sendMulticast").match(/clearDraftIfCurrent\(draft\)/g) || []).length, 1);
    assert.doesNotMatch(functionSource("sendText"), /setBusy\(/);
    assert.doesNotMatch(functionSource("sendMulticast"), /setBusy\(/);
});

test("sukces czysci tylko zazadana wersje i zachowuje fokus", OPTS, () => {
    const h = compileDraftHelpers();
    const draft = h.captureDraftOperation("KontaktA");
    assert.equal(h.claimDraft(draft), true);
    assert.equal(h.claimDraft(draft), false, "ta sama wersja nie moze byc wyslana dwa razy");
    assert.equal(h.clearDraftIfCurrent(draft), true);
    h.releaseDraft(draft);
    assert.equal(h.textarea.value, "");
    assert.equal(h.textarea.focused, true);
    assert.equal(h.textarea.selectionStart, 0);
    assert.equal(h.textarea.selectionEnd, 0);
    assert.equal(h.growCalls.length, 1);
    assert.equal(h.controlCalls.length, 1);
    assert.equal(h.state().claimedDrafts.size, 0);
});

test("nowa edycja podczas starej operacji zachowuje tresc selection i fokus", OPTS, () => {
    const h = compileDraftHelpers();
    const draft = h.captureDraftOperation("KontaktA");
    assert.equal(h.claimDraft(draft), true);
    h.textarea.value = "nowa wiadomosc";
    h.textarea.selectionStart = 3;
    h.textarea.selectionEnd = 7;
    h.noteDraftInput();
    assert.equal(h.clearDraftIfCurrent(draft), false);
    h.releaseDraft(draft);
    assert.equal(h.textarea.value, "nowa wiadomosc");
    assert.equal(h.textarea.selectionStart, 3);
    assert.equal(h.textarea.selectionEnd, 7);
    assert.equal(h.textarea.focused, true);
    assert.equal(h.growCalls.length, 0);
    assert.equal(h.controlCalls.length, 0);
    const next = h.captureDraftOperation("KontaktA");
    assert.ok(next.version > draft.version);
    assert.equal(h.claimDraft(next), true, "nowa edycja moze byc swiadomie wyslana");
});

test("zakonczenie operacji starego kontaktu nie rusza szkicu nowego", OPTS, () => {
    const h = compileDraftHelpers();
    const draft = h.captureDraftOperation("KontaktA");
    assert.equal(h.claimDraft(draft), true);
    h.switchContact("KontaktB");
    h.textarea.value = "szkic innej rozmowy";
    h.textarea.selectionStart = 2;
    h.textarea.selectionEnd = 5;
    h.noteDraftInput();
    assert.equal(h.clearDraftIfCurrent(draft), false);
    h.releaseDraft(draft);
    assert.equal(h.textarea.value, "szkic innej rozmowy");
    assert.equal(h.textarea.selectionStart, 2);
    assert.equal(h.textarea.selectionEnd, 5);
    assert.equal(h.textarea.focused, true);
});

test("blad operacji zwalnia wersje bez kasowania niezmienionego szkicu", OPTS, () => {
    const h = compileDraftHelpers();
    const draft = h.captureDraftOperation("KontaktA");
    assert.equal(h.claimDraft(draft), true);
    h.releaseDraft(draft);
    assert.equal(h.textarea.value, "pierwsza");
    assert.equal(h.claimDraft(draft), true, "po bledzie mozna swiadomie powtorzyc przygotowana operacje");
    h.releaseDraft(draft);
    assert.equal(h.state().claimedDrafts.size, 0);
});

function sendTextHarness() {
    const helperNames = [
        "draftKey", "captureDraftOperation", "claimDraft", "releaseDraft",
        "noteDraftInput", "noteDraftContact", "clearDraftIfCurrent", "normalizeComposerText",
    ];
    const helpers = helperNames.map(functionSource).join("\n")
        .replaceAll(": DraftOperation", "")
        .replaceAll(": string", "")
        .replaceAll(": boolean", "")
        .replaceAll(": void", "");
    const body = functionSource("sendText")
        .replace("async function sendText(): Promise<void> {", "async function sendText() {")
        .replace("    let inner: Uint8Array;", "    let inner;")
        .replace("const plainEntry: HistoryEntry = {", "const plainEntry = {")
        .replace("let sealed: { ok: true; frame: Uint8Array } | { ok: false; reason: string };", "let sealed;")
        .replace("const entry: HistoryEntry = {", "const entry = {");
    const textarea = {
        value: "pierwsza",
        selectionStart: 0,
        selectionEnd: 0,
        focused: true,
        focus() { this.focused = true; },
        setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    };
    let nextCounter = 0;
    const contact = {
        name: "KontaktA",
        encryptOut: true,
        bearer: "szept",
        history: [],
        unseenCount: 0,
        machine: {
            fp8: new Uint8Array(8),
            session: {
                active: true,
                seal: async () => ({ ok: true, frame: new Uint8Array([nextCounter++]) }),
            },
        },
    };
    const transports = [];
    const timers = new Map();
    let nextTimer = 0;
    const factory = new Function("deps", `
        const {
            apiRef, contacts, bearerOf, gateForms, mcMode, loadTtlSec, INNER2_TEXT,
            captureCharacterOperation, characterOperationCurrent, isWindowOpen,
            setStatus, msgIdOfMsgFrame, parseFrame2, fp8Hex, HISTORY_CAP,
            pushCapped, noteSent, sendFrameLines, pendingKey, pendingSends, window,
            SEND_ECHO_TIMEOUT_MS, sealErrorMessage, humanizeSealReason,
            autoGrowTextarea, updateControlsEnabled, document,
        } = deps;
        let ui = deps.ui;
        let activeContactName = "KontaktA";
        const revokeImageUrl = () => undefined;
        let draftContactName = null;
        let draftVersion = 0;
        const claimedDrafts = new Set();
        function registerPendingSend(key, record) { pendingSends.set(key, record); return true; }
        ${helpers}
        ${body}
        return {
            sendText,
            edit(value, start, end) {
                ui.textarea.value = value;
                ui.textarea.selectionStart = start;
                ui.textarea.selectionEnd = end;
                noteDraftInput();
            },
        };
    `);
    const h = factory({
        apiRef: {},
        ui: { textarea },
        contacts: new Map([[contact.name, contact]]),
        bearerOf: () => "szept",
        gateForms: () => true,
        mcMode: "current",
        loadTtlSec: () => null,
        INNER2_TEXT: 0,
        captureCharacterOperation: () => ({}),
        characterOperationCurrent: () => true,
        isWindowOpen: () => false,
        setStatus: () => {},
        msgIdOfMsgFrame: (frame) => "ID" + frame[0],
        parseFrame2: (frame) => ({ type: "msg", counter: frame[0] }),
        fp8Hex: () => "0000000000000000",
        HISTORY_CAP: 100,
        pushCapped: (history, entry) => history.push(entry),
        noteSent: (contactName, entry) => ({ contactName, entry }),
        sendFrameLines: (c, frame) => new Promise((resolve) => {
            transports.push({ counter: frame[0], resolve });
        }),
        pendingKey: (name, id) => name + ":" + id,
        pendingSends: new Map(),
        window: {
            setTimeout: (cb) => { const id = ++nextTimer; timers.set(id, cb); return id; },
            clearTimeout: (id) => timers.delete(id),
        },
        SEND_ECHO_TIMEOUT_MS: 5000,
        sealErrorMessage: String,
        humanizeSealReason: String,
        autoGrowTextarea: () => {},
        updateControlsEnabled: () => {},
        document: { activeElement: textarea },
    });
    return { ...h, contact, textarea, transports };
}

async function flushSendStart() {
    await new Promise((resolve) => setImmediate(resolve));
}

test("dwie swiadome wysylki zachowuja kolejnosc i nowy szkic do sukcesu drugiej", OPTS, async () => {
    const h = sendTextHarness();
    const first = h.sendText();
    await flushSendStart();
    assert.equal(h.transports.length, 1);
    h.edit("druga", 2, 6);
    const second = h.sendText();
    await flushSendStart();
    assert.deepEqual(h.transports.map((t) => t.counter), [0, 1]);
    h.transports[0].resolve({ ok: true, status: "wyslano", sentLines: 1, totalLines: 1 });
    await first;
    assert.equal(h.textarea.value, "druga");
    assert.equal(h.textarea.selectionStart, 2);
    assert.equal(h.textarea.selectionEnd, 6);
    assert.equal(h.textarea.focused, true);
    h.transports[1].resolve({ ok: true, status: "wyslano", sentLines: 1, totalLines: 1 });
    await second;
    assert.deepEqual(h.contact.history.map((e) => e.status), ["wyslano", "wyslano"]);
    assert.equal(h.textarea.value, "");
    assert.equal(h.textarea.selectionStart, 0);
    assert.equal(h.textarea.selectionEnd, 0);
});

test("blad pierwszej i sukces drugiej nie cofaja nowej edycji", OPTS, async () => {
    const h = sendTextHarness();
    const first = h.sendText();
    await flushSendStart();
    h.edit("druga", 1, 4);
    const second = h.sendText();
    await flushSendStart();
    h.transports[0].resolve({ ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 1, reason: "blad testowy" });
    await first;
    assert.equal(h.textarea.value, "druga");
    assert.equal(h.textarea.selectionStart, 1);
    assert.equal(h.textarea.selectionEnd, 4);
    h.transports[1].resolve({ ok: true, status: "wyslano", sentLines: 1, totalLines: 1 });
    await second;
    assert.deepEqual(h.contact.history.map((e) => e.status), ["nie-wyslano", "wyslano"]);
    assert.equal(h.textarea.value, "");
    assert.equal(h.textarea.focused, true);
});
