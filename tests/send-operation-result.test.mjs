import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
const OPTS = { timeout: 20000 };

function fnBody(name) {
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
    assert.fail(`niezamknięta funkcja ${name}`);
}

test("blad gry jest zapisany w referencji konkretnej operacji", OPTS, () => {
    const body = fnBody("handleSendError");
    assert.match(body, /const operation = sendErrors\.matchError\(bearer\)/);
    assert.match(body, /operation\.failed = true/);
    assert.ok(body.indexOf("operation.failed = true") < body.indexOf("lastSentRef = null"));
    assert.doesNotMatch(source, /pairCtrlSendFailed/);
});

test("blad jednej operacji nie czysci korelacji pozostalych", OPTS, () => {
    const body = fnBody("handleSendError");
    assert.match(body, /const operation = sendErrors\.matchError\(bearer\)/);
    assert.doesNotMatch(body, /sendErrors\.clear\(\)/);
});

test("tekst rejestruje atrybucje przed transportem i nie nadpisuje bledu", OPTS, () => {
    const body = fnBody("sendText");
    const sent = body.indexOf("const sentRef = noteSent(c.name, entry)");
    const transport = body.indexOf("const result = await sendFrameLines");
    assert.ok(sent >= 0 && transport > sent, "noteSent musi poprzedzac transport szyfrowany");
    assert.match(body, /if \(sentRef\.failed\) \{\s*discardPending\(\);\s*return;\s*\}/);
    const plainSent = body.indexOf("const plainSentRef = noteSent(c.name, plainEntry)");
    const plainTransport = body.indexOf("const plainSent = await sendConsciousCommand");
    assert.ok(plainSent >= 0 && plainTransport > plainSent, "noteSent musi poprzedzac transport jawny");
    assert.match(body, /if \(!plainSentRef\.failed && plainSent/);
});

test("multicast rejestruje atrybucje przed transportem i nie nadpisuje bledu", OPTS, () => {
    const body = fnBody("sendMulticastLeg");
    const sent = body.indexOf("const sentRef = noteSent(rc.name, entry, leg)");
    const transport = body.indexOf("const result = await sendFrameLines");
    assert.ok(sent >= 0 && transport > sent);
    assert.match(body, /if \(sentRef\.failed\) \{\s*discardPending\(\);\s*resolve\(\);\s*return;\s*\}/);
});

test("jawna noga multicast ma atrybucje przed transportem", OPTS, () => {
    const body = fnBody("sendMulticast");
    const sent = body.indexOf("const plainSentRef = noteSent(rc.name, entry, leg)");
    const transport = body.indexOf("const plainSent = await sendConsciousCommand");
    assert.ok(sent >= 0 && transport > sent);
    assert.match(body, /if \(plainSentRef\.failed\) continue;/);
});

test("kazda kontrolka sprawdza blad wlasnej operacji po await", OPTS, () => {
    for (const name of [
        "doPairClick", "doAcceptClick", "doRejectClick", "doUnpairClick",
        "doResetNotifyClick", "runWipe", "doDeleteRemote", "mcDeleteLeg", "sendReactionQueued",
    ]) {
        const body = fnBody(name);
        assert.match(body, /const sentRef: SendOperationRef = \{/, `${name}: brak lokalnej referencji`);
        const guard = name === "sendReactionQueued"
            ? /if \(sentRef\.failed\) \{\s*rollback\(\);\s*return;\s*\}/
            : /if \(sentRef\.failed\) return(?: false)?;/;
        assert.match(body, guard, `${name}: brak ochrony wyniku`);
    }
});

test("blad szeptu rozpoznaje brak argumentow i nieznana postac", OPTS, () => {
    const declaration = source.match(/^const ERR_WHISPER_RE = (.+);$/m);
    assert.ok(declaration, "brak deklaracji ERR_WHISPER_RE");
    const pattern = new Function(`return (${declaration[1]});`)();
    assert.equal(pattern.test("Szepnij komu co?"), true);
    assert.equal(pattern.test("Nie widzisz takiej postaci."), true);
    assert.equal(pattern.test("Nie widzisz zadnego wyjscia."), false);
    assert.equal(pattern.test("Slucham?"), false, "telepatia ma osobny trigger");
});


function pairRollbackHarness() {
    const contact = {
        name: "KontaktTest",
        history: [],
        machine: {
            clickPair: () => ({ ok: true, frame: new Uint8Array([1]) }),
            clickPairFailed: () => { contact.rollbacks += 1; },
        },
        rollbacks: 0,
    };
    const statuses = [];
    let operation = null;
    const pair = fnBody("doPairClick")
        .replace("async function doPairClick(): Promise<void> {", "async function doPairClick() {")
        .replace("        let frame: Uint8Array;", "        let frame;")
        .replace("const sentRef: SendOperationRef =", "const sentRef =");
    const failure = fnBody("handleSendError")
        .replace("function handleSendError(line: AnsiAwareBuffer, errKind: SendErrorKind, bearer: Bearer): AnsiAwareBuffer | null {", "function handleSendError(line, errKind, bearer) {");
    const factory = new Function("deps", `
        const {
            contact, statuses, setOperation, getOperation,
        } = deps;
        const apiRef = {};
        const activeContactName = contact.name;
        const contacts = new Map([[contact.name, contact]]);
        const ui = null;
        let lastSentAt = -1;
        let lastSentRef = null;
        const activeContact = () => contact;
        const captureCharacterOperation = () => ({});
        const characterOperationCurrent = () => true;
        const gateForms = () => true;
        const hasSubtle = () => true;
        const setBusy = () => undefined;
        const humanizeSealReason = String;
        const registerControlEcho = () => 7;
        const sendFrameLines = async (_c, _frame, _msgId, _bearer, sentRef) => {
            setOperation(sentRef);
            return { ok: true };
        };
        const appendHistory = (c, entry) => { c.history.push(entry); };
        const removeEntry = (c, entry) => { c.history = c.history.filter((item) => item !== entry); };
        const printGame = () => undefined;
        const setStatus = (...args) => { statuses.push(args); };
        const renderHistory = () => undefined;
        const renderPairZone = () => undefined;
        const controlEcho = { discard: () => undefined };
        const ctlKey = (value) => value;
        const isWindowOpen = () => false;
        const sendErrors = { matchError: () => getOperation() };
        ${pair}
        ${failure}
        return { pair: doPairClick, fail: () => handleSendError({}, "generic", "szept") };
    `);
    return {
        ...factory({
            contact, statuses,
            setOperation: (value) => { operation = value; },
            getOperation: () => operation,
        }),
        contact,
        statuses,
    };
}

test("pozny blad oferty usuwa wczesniejszy optymistyczny sukces", OPTS, async () => {
    const h = pairRollbackHarness();
    await h.pair();
    assert.deepEqual(h.contact.history.map((entry) => entry.text), [
        "Wysłano ofertę parowania dla KontaktTest",
    ]);
    assert.equal(h.fail(), null);
    assert.equal(h.contact.rollbacks, 1);
    assert.deepEqual(h.contact.history.map((entry) => entry.text), [
        "Nie wysłano oferty parowania do KontaktTest — spróbuj ponownie",
    ]);
    assert.deepEqual(h.statuses.at(-1), [
        "Nie wysłano oferty parowania do KontaktTest — spróbuj ponownie",
        "error",
    ]);
});
