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

function transportSource() {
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

function transportHarness({ lines = ["A", "B", "C"], failAt = null, armorError = false, bearer = "szept" } = {}) {
    const attempts = [];
    const fn = transportSource()
        .replace(/^async function sendFrameLines\([\s\S]*?\n\): Promise<[\s\S]*?> \{/, "async function sendFrameLines(c, frame, msgId, forceBearer, sentRef) {")
        .replace("    let lines: string[];", "    let lines;");
    const factory = new Function("deps", `
        const { apiRef, captureCharacterOperation, sendConsciousCommand, armorPayload, bearerCommandFor, TELEPATHY_MAX_LINES } = deps;
        // 4.7.0-dev.1: dziennik ramek — w harnessie transportu tylko sygnatura
        const recordSentFrame = () => undefined;
        const bearerOf = (c) => c.bearer;
        ${fn}
        return sendFrameLines;
    `);
    const send = factory({
        apiRef: {},
        captureCharacterOperation: () => ({}),
        armorPayload: () => {
            if (armorError) throw new Error("za duzo");
            return lines;
        },
        bearerCommandFor: (_bearer, _c, line) => "komenda " + line,
        TELEPATHY_MAX_LINES: 2,
        sendConsciousCommand: async (_operation, command) => {
            attempts.push(command);
            return failAt === null || attempts.length !== failAt;
        },
    });
    return {
        attempts,
        run: () => send({ bearer, genitive: "testa", dative: "testowi" }, new Uint8Array([1]), "AAA"),
    };
}

test("multipart caly: kazda linia dokladnie raz i wynik wyslano", OPTS, async () => {
    const h = transportHarness();
    const result = await h.run();
    assert.deepEqual(h.attempts, ["komenda A", "komenda B", "komenda C"]);
    assert.deepEqual(result, { ok: true, status: "wyslano", sentLines: 3, totalLines: 3 });
});

test("multipart blad pierwszej linii: zero skutecznych i brak kolejnych prob", OPTS, async () => {
    const h = transportHarness({ failAt: 1 });
    const result = await h.run();
    assert.deepEqual(h.attempts, ["komenda A"]);
    assert.equal(result.ok, false);
    assert.equal(result.status, "nie-wyslano");
    assert.equal(result.sentLines, 0);
    assert.equal(result.totalLines, 3);
    assert.match(result.reason, /Błąd wysyłki/);
});

test("multipart blad srodkowej linii: czesciowy wynik i natychmiastowy stop", OPTS, async () => {
    const h = transportHarness({ failAt: 2 });
    const result = await h.run();
    assert.deepEqual(h.attempts, ["komenda A", "komenda B"]);
    assert.equal(result.ok, false);
    assert.equal(result.status, "wyslano-czesciowo");
    assert.equal(result.sentLines, 1);
    assert.equal(result.totalLines, 3);
});

test("multipart blad ostatniej linii: dokladnie jedna proba kazdej linii", OPTS, async () => {
    const h = transportHarness({ failAt: 3 });
    const result = await h.run();
    assert.deepEqual(h.attempts, ["komenda A", "komenda B", "komenda C"]);
    assert.equal(result.status, "wyslano-czesciowo");
    assert.equal(result.sentLines, 2);
    assert.equal(result.totalLines, 3);
});

test("blad przygotowania i limit telepatii nie wykonuja zadnej komendy", OPTS, async () => {
    const armor = transportHarness({ armorError: true });
    const armorResult = await armor.run();
    assert.equal(armor.attempts.length, 0);
    assert.equal(armorResult.status, "nie-wyslano");
    assert.equal(armorResult.sentLines, 0);
    const capped = transportHarness({ bearer: "telepatia" });
    const cappedResult = await capped.run();
    assert.equal(capped.attempts.length, 0);
    assert.equal(cappedResult.status, "nie-wyslano");
    assert.equal(cappedResult.sentLines, 0);
    assert.equal(cappedResult.totalLines, 3);
});

test("tekst i wspolna noga mediow zachowuja czesciowy wynik bez TTL i czyszczenia szkicu", OPTS, () => {
    const text = functionSource("sendText");
    assert.match(text, /entry\.status = result\.status/);
    const partial = text.indexOf('result.status === "wyslano-czesciowo"');
    const clear = text.indexOf("clearDraftIfCurrent(draft)", partial);
    assert.ok(partial >= 0, "tekst musi rozrozniac czesciowa awarie");
    assert.ok(clear > partial, "czyszczenie szkicu musi byc poza galezia czesciowej awarii");
    const ttl = text.indexOf("entry.expiresAt = Date.now()");
    assert.ok(ttl > partial, "TTL startuje dopiero w pelnym sukcesie");
    const failure = text.slice(partial, Math.min(clear, ttl));
    assert.doesNotMatch(failure, /clearDraftIfCurrent/);
    const leg = functionSource("sendMulticastLeg");
    assert.match(leg, /leg\.status = result\.status/);
    assert.match(leg, /result\.sentLines/);
    assert.match(leg, /result\.totalLines/);
});

test("multicast i VoS zglaszaja niepelny wynik, a TTL i szkic czekaja na pelny sukces", OPTS, () => {
    const multicast = functionSource("sendMulticast");
    const finalAggregate = multicast.lastIndexOf("mcAggregate(entry);");
    const ttl = multicast.indexOf("entry.expiresAt = Date.now()");
    const clear = multicast.indexOf("clearDraftIfCurrent(draft)");
    assert.ok(finalAggregate >= 0 && ttl > finalAggregate, "TTL multicastu startuje dopiero po agregacji");
    assert.ok(clear > ttl, "szkic multicastu jest czyszczony dopiero przy pelnym sukcesie");
    assert.match(multicast, /if \(entry\.status === "wyslano"\)/);
    assert.match(multicast, /if \(leg\.status !== "wyslano"\) failed\.push/);
    assert.match(multicast, /Niepełny wynik: /);

    const voice = functionSource("sendVosPreview");
    assert.match(voice, /if \(leg\.status !== "wyslano"\) failed\.push/);
    assert.match(voice, /Niepełny wynik: /);
    assert.match(voice, /leg\.status !== "nie-wyslano" && !vosCdStarted/);
});

test("IoS ustawia TTL tylko po calosci, zglasza czesc i startuje cooldown po pierwszym fragmencie", OPTS, () => {
    const image = functionSource("sendIosPreview");
    const transport = image.indexOf("await sendMulticastLeg");
    const full = image.indexOf('if (leg.status === "wyslano")');
    const ttl = image.indexOf("entry.expiresAt = Date.now()");
    assert.ok(transport >= 0 && full > transport && ttl > full, "TTL obrazu nie moze poprzedzac pelnego sukcesu");
    assert.match(image, /leg\.status === "wyslano-czesciowo"/);
    assert.match(image, /leg\.status !== "nie-wyslano" \? await iosCooldownStart\(\) : true/);
});
