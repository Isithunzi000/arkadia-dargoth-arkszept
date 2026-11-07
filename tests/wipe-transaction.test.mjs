import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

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

function loadWipe({ seal, transport, onTransport } = {}) {
    const originalText = { ts: 1, dir: "in", text: "stary tekst" };
    const originalVoice = { ts: 2, dir: "in", text: "glos", voice: { bitstream: new Uint8Array([1]) } };
    const originalImage = { ts: 3, dir: "in", text: "obraz", image: { url: "blob:stary" } };
    const contact = {
        name: "KontaktA",
        history: [originalText, originalVoice, originalImage],
        unseenCount: 2,
        machine: {
            session: {
                active: true,
                seal: seal || (async () => ({ ok: true, frame: new Uint8Array([1]) })),
            },
        },
    };
    const statuses = [];
    const purges = [];
    const revoked = [];
    const overlayCloses = [];
    const iosAborts = [];
    const transports = [];
    const discards = [];
    let renders = 0;
    const body = functionSource("runWipe")
        .replace(/: Promise<void>/g, "")
        .replace(/: SendOperationRef/g, "");
    const release = source.includes("function releaseContactImageUrls(")
        ? functionSource("releaseContactImageUrls").replace(/: Contact/g, "").replace(/: void/g, "")
        : "";
    const commit = source.includes("function commitWipeLocal(")
        ? functionSource("commitWipeLocal").replace(/: Contact/g, "").replace(/: void/g, "")
        : "";
    const factory = new Function("deps", `
        const {
            cancelInline, apiRef, activeContactName, contacts, gateForms, bearerOf,
            vosPurgeContact, isWindowOpen, ui, renderHistory, renderBackBadge,
            renderNewBelow, renderContactList, setStatus, buildWipeHistoryInner,
            msgIdOfMsgFrame, registerControlEcho, sendFrameLines: sendFrameLinesTransport, controlEcho,
            ctlKey, humanizeSealReason, sealErrorMessage, revokeImageUrl,
            iosCloseOverlay, iosAbort, captureCharacterOperation, characterOperationCurrent,
        } = deps;
        let lastSentAt = -1e15;
        let lastSentRef = null;
        async function sendFrameLines(...args) {
            const result = await sendFrameLinesTransport(...args);
            if (result.recognizedError) {
                lastSentRef.failed = true;
                setStatus("Nie wysłano wyczyszczenia do KontaktA", "error");
            }
            return result;
        }
        ${release}
        ${commit}
        ${body}
        return runWipe;
    `);
    const run = factory({
        cancelInline: () => {},
        captureCharacterOperation: () => ({}),
        characterOperationCurrent: (operation) => !!operation,
        apiRef: {},
        activeContactName: contact.name,
        contacts: new Map([[contact.name, contact]]),
        gateForms: () => true,
        bearerOf: () => "szept",
        vosPurgeContact: (name) => purges.push(name),
        isWindowOpen: () => true,
        ui: {},
        renderHistory: () => { renders += 1; },
        renderBackBadge: () => {},
        renderNewBelow: () => {},
        renderContactList: () => {},
        setStatus: (...args) => statuses.push(args),
        buildWipeHistoryInner: () => new Uint8Array([1]),
        msgIdOfMsgFrame: () => "AAA",
        registerControlEcho: () => 1,
        sendFrameLines: async (...args) => {
            transports.push(args);
            if (onTransport) onTransport(contact);
            const result = transport ? await transport() : {
                ok: true, status: "wyslano", sentLines: 1, totalLines: 1,
            };
            return result;
        },
        controlEcho: { discard: (...args) => discards.push(args) },
        ctlKey: (value) => value,
        humanizeSealReason: (reason) => reason,
        sealErrorMessage: (reason) => reason,
        revokeImageUrl: (entry) => { if (entry.image?.url) revoked.push(entry); },
        iosCloseOverlay: (value) => overlayCloses.push(value),
        iosAbort: () => iosAborts.push(1),
    });
    return {
        run,
        contact,
        originalText,
        originalVoice,
        originalImage,
        statuses,
        purges,
        revoked,
        overlayCloses,
        iosAborts,
        transports,
        discards,
        get renders() { return renders; },
    };
}

function assertUnchanged(h) {
    assert.deepEqual(h.contact.history, [h.originalText, h.originalVoice, h.originalImage]);
    assert.equal(h.contact.unseenCount, 2);
    assert.equal(h.purges.length, 0, "kolejka VoS nie moze zniknac przy porazce");
    assert.equal(h.revoked.length, 0, "URL-e IoS nie moga zniknac przy porazce");
    assert.equal(h.overlayCloses.length, 0);
    assert.equal(h.iosAborts.length, 0, "porazka nie moze usuwac aktywnego podgladu");
}

for (const item of [
    {
        name: "odrzucenie seal",
        options: { seal: async () => ({ ok: false, reason: "seal-test" }) },
        status: "seal-test",
    },
    {
        name: "wyjatek seal",
        options: { seal: async () => { throw new Error("seal-test"); } },
        status: "Błąd wysyłki żądania",
    },
    {
        name: "blad pierwszej linii",
        options: { transport: () => ({ ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 3, reason: "transport-test" }) },
        statusPart: "transport-test",
    },
    {
        name: "blad kolejnej linii i wynik czesciowy",
        options: { transport: () => ({ ok: false, status: "wyslano-czesciowo", sentLines: 1, totalLines: 3, reason: "transport-test" }) },
        statusPart: "1 z 3 linii",
    },
    {
        name: "rozpoznany blad gry",
        options: { transport: () => ({ recognizedError: true }) },
        status: "Nie wysłano wyczyszczenia do KontaktA",
    },
]) {
    test("WIPE: " + item.name + " zachowuje historie i zasoby", async () => {
        const h = loadWipe(item.options);
        await h.run();
        assertUnchanged(h);
        assert.equal(h.transports.length, item.name.includes("seal") ? 0 : 1);
        const last = h.statuses.at(-1);
        assert.equal(last[1], "error");
        if (item.status) assert.equal(last[0], item.status);
        else assert.ok(last[0].includes(item.statusPart), last[0]);
        if (item.name.includes("czesciowy")) {
            assert.match(last[0], /nie ponowiono/i);
            assert.match(last[0], /bez zmian/i);
        }
    });
}

test("WIPE: pelny sukces bez echa czysci historie, VoS i IoS dokladnie raz", async () => {
    const h = loadWipe();
    await h.run();
    assert.deepEqual(h.contact.history, []);
    assert.equal(h.contact.unseenCount, 0);
    assert.deepEqual(h.purges, ["KontaktA"]);
    assert.deepEqual(h.revoked, [h.originalImage]);
    assert.deepEqual(h.overlayCloses, [false]);
    assert.equal(h.iosAborts.length, 1, "sukces zwalnia takze aktywny podglad");
    assert.equal(h.transports.length, 1);
    assert.deepEqual(h.statuses.at(-1), ["Wysłano żądanie wyczyszczenia do rozmówcy", "success"]);
    assert.equal(h.discards.length, 0, "sukces nie zalezy od echa ani jego timeoutu");
});

test("WIPE: wpis odebrany podczas porazki zostaje razem z poprzednia historia", async () => {
    const arrived = { ts: 4, dir: "in", text: "nowy" };
    const h = loadWipe({
        onTransport(contact) { contact.history.push(arrived); },
        transport: () => ({ ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 1, reason: "blad" }),
    });
    await h.run();
    assert.deepEqual(h.contact.history, [h.originalText, h.originalVoice, h.originalImage, arrived]);
    assert.equal(h.purges.length, 0);
});

test("WIPE: wpis odebrany podczas pelnego sukcesu objety jest jednym commitowym czyszczeniem", async () => {
    const arrived = { ts: 4, dir: "in", text: "nowy", image: { url: "blob:nowy" } };
    const h = loadWipe({
        onTransport(contact) { contact.history.push(arrived); },
    });
    await h.run();
    assert.deepEqual(h.contact.history, []);
    assert.deepEqual(h.revoked, [h.originalImage, arrived]);
    assert.equal(h.transports.length, 1, "brak automatycznej ponownej wysylki");
});
