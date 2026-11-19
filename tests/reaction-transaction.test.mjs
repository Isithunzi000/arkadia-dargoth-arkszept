import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function functionSource(name) {
    const match = new RegExp("(?:async )?function " + name + "\\(").exec(source);
    assert.ok(match, `brak funkcji ${name}`);
    const parametersOpen = source.indexOf("(", match.index);
    let parentheses = 0;
    let parametersClose = -1;
    for (let i = parametersOpen; i < source.length; i += 1) {
        if (source[i] === "(") parentheses += 1;
        else if (source[i] === ")") {
            parentheses -= 1;
            if (parentheses === 0) {
                parametersClose = i;
                break;
            }
        }
    }
    assert.ok(parametersClose >= 0, `niezamkniete parametry ${name}`);
    const open = source.indexOf("{", parametersClose);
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

function stripTypes(code) {
    return code
        .replace("let sealed: { ok: true; frame: Uint8Array } | { ok: false; reason: string };", "let sealed;")
        .replace(/: \{ emoji: number; from: string \} \| null/g, "")
        .replace(/: Promise<void>/g, "")
        .replace(/: unknown/g, "")
        .replace(/: SendOperationRef/g, "")
        .replace(/: HistoryEntry/g, "")
        .replace(/: Contact/g, "")
        .replace(/: number/g, "")
        .replace(/: string/g, "")
        .replace(/: "in" \| "out" \| undefined/g, "")
        .replace(/: void/g, "")
        .replace(/: \{ emoji: number; from: string \} \| null/g, "")
        .replace("let sealed: { ok: true; frame: Uint8Array } | { ok: false; reason: string };", "let sealed;");
}

function deferred() {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
}

function loadReaction({ seal, transport, onTransport } = {}) {
    const remote = { emoji: 4, from: "KontaktA" };
    const entry = { ts: 1, dir: "in", text: "cel", counter: 7, reactions: [remote] };
    const contact = {
        name: "KontaktA",
        history: [entry],
        machine: {
            session: {
                seal: seal || (async () => ({ ok: true, frame: new Uint8Array([1]) })),
            },
        },
    };
    const statuses = [];
    const transports = [];
    const sealedEmojis = [];
    const discards = [];
    let renders = 0;
    const parts = ["toggleReactionLocal", "rollbackReactionLocal", "sendReactionQueued", "sendReaction"]
        .filter((name) => source.includes("function " + name + "("))
        .map((name) => stripTypes(functionSource(name)))
        .join("\n");
    const factory = new Function("deps", `
        const {
            apiRef, gateForms, bearerOf, buildReactionInner, msgIdOfMsgFrame,
            registerControlEcho, sendFrameLines: sendFrameLinesTransport,
            controlEcho, ctlKey, setStatus, humanizeSealReason, sealErrorMessage,
            renderHistory, captureCharacterOperation, characterOperationCurrent,
        } = deps;
        let reactPickerFor = null;
        let lastSentAt = -1e15;
        let lastSentRef = null;
        const reactionQueues = new WeakMap();
        async function sendFrameLines(...args) {
            const result = await sendFrameLinesTransport(...args);
            if (result.recognizedError) {
                lastSentRef.failed = true;
                setStatus("Nie wysłano reakcji do KontaktA", "error");
            }
            return result;
        }
        ${parts}
        return sendReaction;
    `);
    const run = factory({
        apiRef: {},
        captureCharacterOperation: () => ({}),
        characterOperationCurrent: (operation) => !!operation,
        gateForms: () => true,
        bearerOf: () => "szept",
        buildReactionInner: (emoji) => {
            sealedEmojis.push(emoji);
            return new Uint8Array([emoji]);
        },
        msgIdOfMsgFrame: () => "AAA",
        registerControlEcho: () => 1,
        sendFrameLines: async (...args) => {
            transports.push(args);
            if (onTransport) await onTransport(contact, entry, transports.length);
            return transport ? await transport(transports.length) : {
                ok: true, status: "wyslano", sentLines: 1, totalLines: 1,
            };
        },
        controlEcho: { discard: (...args) => discards.push(args) },
        ctlKey: (value) => value,
        setStatus: (...args) => statuses.push(args),
        humanizeSealReason: (reason) => reason,
        sealErrorMessage: (reason) => reason,
        renderHistory: () => { renders += 1; },
    });
    return {
        run: (emoji) => run(contact, entry, emoji),
        contact,
        entry,
        remote,
        statuses,
        transports,
        sealedEmojis,
        discards,
        get renders() { return renders; },
    };
}

function own(h) {
    return (h.entry.reactions || []).filter((r) => r.from === "ja");
}

function assertRemotePreserved(h) {
    assert.ok(h.entry.reactions.includes(h.remote), "reakcja rozmowcy nie moze zniknac");
}

for (const item of [
    {
        name: "seal zwraca ok:false",
        options: { seal: async () => ({ ok: false, reason: "seal-test" }) },
        transports: 0,
        status: "seal-test",
    },
    {
        name: "persist zwraca ok:false",
        options: { seal: async () => ({ ok: false, reason: "awaria zapisu stanu — wysylka przerwana" }) },
        transports: 0,
        statusPart: "zapisu",
    },
    {
        name: "transport nie wysyla zadnej linii",
        options: { transport: () => ({ ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 2, reason: "transport-test" }) },
        transports: 1,
        statusPart: "transport-test",
    },
    {
        name: "transport jest czesciowy",
        options: { transport: () => ({ ok: false, status: "wyslano-czesciowo", sentLines: 1, totalLines: 2, reason: "transport-test" }) },
        transports: 1,
        statusPart: "transport-test",
    },
    {
        name: "gra zwraca rozpoznany blad",
        options: { transport: () => ({ recognizedError: true }) },
        transports: 1,
        status: "Nie wysłano reakcji do KontaktA",
    },
]) {
    test("REACTION: " + item.name + " cofa tylko wlasny toggle", async () => {
        const h = loadReaction(item.options);
        await h.run(0);
        assert.deepEqual(own(h), []);
        assertRemotePreserved(h);
        assert.equal(h.transports.length, item.transports);
        const last = h.statuses.at(-1);
        assert.equal(last[1], "error");
        if (item.status) assert.equal(last[0], item.status);
        else assert.ok(last[0].includes(item.statusPart), last[0]);
    });
}

test("REACTION: pelny sukces bez echa zachowuje toggle i nie ma rollbacku", async () => {
    const h = loadReaction();
    await h.run(0);
    assert.deepEqual(own(h), [{ emoji: 0, from: "ja" }]);
    assertRemotePreserved(h);
    assert.equal(h.discards.length, 0);
    assert.deepEqual(h.statuses.at(-1), ["Wysłano reakcję", "success"]);
});

test("REACTION: dwie szybkie akcje sa szeregowe, a blad drugiej zachowuje sukces pierwszej", async () => {
    const gate = deferred();
    const firstTransportStarted = deferred();
    const h = loadReaction({
        onTransport(_contact, _entry, index) {
            if (index === 1) firstTransportStarted.resolve();
        },
        transport: async (index) => {
            if (index === 1) {
                await gate.promise;
                return { ok: true, status: "wyslano", sentLines: 1, totalLines: 1 };
            }
            return { ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 1, reason: "druga-porazka" };
        },
    });
    const first = h.run(0);
    const second = h.run(1);
    await firstTransportStarted.promise;
    const beforeRelease = h.transports.length;
    gate.resolve();
    await Promise.all([first, second]);
    assert.equal(beforeRelease, 1, "druga operacja nie moze wyprzedzic pierwszej");
    assert.deepEqual(h.sealedEmojis, [0, 1]);
    assert.deepEqual(own(h), [{ emoji: 0, from: "ja" }]);
    assertRemotePreserved(h);
});

test("REACTION: porazka dwoch szybkich akcji wraca do stanu sprzed obu", async () => {
    const h = loadReaction({
        transport: () => ({ ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 1, reason: "blad" }),
    });
    await Promise.all([h.run(0), h.run(1)]);
    assert.deepEqual(own(h), []);
    assertRemotePreserved(h);
    assert.deepEqual(h.sealedEmojis, [0, 1]);
});

test("REACTION: rollback podczas operacji zachowuje nowa reakcje rozmowcy", async () => {
    const laterRemote = { emoji: 2, from: "KontaktA" };
    const h = loadReaction({
        onTransport(_contact, entry) { entry.reactions.push(laterRemote); },
        transport: () => ({ ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 1, reason: "blad" }),
    });
    await h.run(0);
    assert.deepEqual(own(h), []);
    assert.ok(h.entry.reactions.includes(laterRemote));
});

test("REACTION: usuniecie lub TTL celu podczas porazki nie reanimuje wpisu", async () => {
    const h = loadReaction({
        onTransport(contact, entry) { contact.history = contact.history.filter((e) => e !== entry); },
        transport: () => ({ ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 1, reason: "blad" }),
    });
    await h.run(0);
    assert.deepEqual(h.contact.history, []);
    assert.equal(h.transports.length, 1);
});


test("REACTION: przychodzaca reakcja nie trafia we wlasny wpis o tym samym liczniku", () => {
    const outgoing = { dir: "out", counter: 7, sessionFp: "epoka", reactions: [] };
    const incoming = { dir: "in", counter: 7, sessionFp: "epoka", reactions: [] };
    const contact = {
        name: "KontaktA",
        history: [outgoing, incoming],
        machine: { fp8: new Uint8Array(8) },
    };
    const parts = ["toggleReactionLocal", "reactionIncoming"]
        .map((name) => stripTypes(functionSource(name))).join("\n");
    const factory = new Function("deps", `
        const { fp8Hex, isWindowOpen, toggleReactionLeg } = deps;
        const contacts = new Map();
        const ui = null;
        const activeContactName = null;
        ${parts}
        return { reactionIncoming, contacts };
    `);
    const h = factory({
        fp8Hex: () => "epoka",
        isWindowOpen: () => false,
        toggleReactionLeg: () => assert.fail("nie ma nog multicastu"),
    });
    h.contacts.set(contact.name, contact);
    h.reactionIncoming(contact, 3, 7, "out");
    assert.deepEqual(incoming.reactions, [{ emoji: 3, from: "KontaktA" }]);
    assert.deepEqual(outgoing.reactions, [], "wlasny wpis nie jest celem reakcji rozmowcy");

    const ownTarget = { dir: "out", counter: 7, sessionFp: "epoka", reactions: [] };
    contact.history = [ownTarget];
    h.reactionIncoming(contact, 4, 7, "in");
    assert.deepEqual(ownTarget.reactions, [{ emoji: 4, from: "KontaktA" }],
        "reakcja odbiorcy trafia we wlasna wiadomosc nadawcy");
});
