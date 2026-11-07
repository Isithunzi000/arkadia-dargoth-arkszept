import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { estimateMsgLines, telepathyCommand, whisperCommand } from "../wire.js";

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

function stripTypes(code) {
    return code
        .replace(/: Bearer/g, "")
        .replace(/: Contact/g, "")
        .replace(/: string/g, "")
        .replace(/: void/g, "");
}

function loadFunctions(names, dependencies = {}) {
    const parts = names.map((name) => stripTypes(functionSource(name))).join("\n");
    const factory = new Function("deps", `
        const { telepathyCommand, whisperCommand } = deps;
        ${parts}
        return { ${names.join(", ")} };
    `);
    return factory({ telepathyCommand, whisperCommand, ...dependencies });
}

function loadComposerMeta(value) {
    const classOperations = [];
    const lineCounter = {
        textContent: "",
        title: "",
        classList: { toggle: (...args) => classOperations.push(args) },
    };
    const contact = { name: "KontaktA", bearer: "telepatia" };
    const parts = [stripTypes(functionSource("renderComposerMeta"))];
    if (source.includes("function normalizeComposerText(")) {
        parts.push(stripTypes(functionSource("normalizeComposerText")));
    }
    const body = parts.join("\n");
    const ui = { textarea: { value }, lineCounter };
    const run = new Function("deps", "ui", `
        const {
            activeContact, bearerOf, renderDoBtn, loadTtlSec,
            estimateMsgLines, TELEPATHY_MAX_LINES,
        } = deps;
        ${body}
        renderComposerMeta();
    `);
    run({
        activeContact: () => contact,
        bearerOf: (c) => c.bearer,
        renderDoBtn: () => {},
        loadTtlSec: () => null,
        estimateMsgLines,
        TELEPATHY_MAX_LINES: 2,
    }, ui);
    return { lineCounter, classOperations };
}

function twoLineBoundary() {
    let bytes = 1;
    while (estimateMsgLines(bytes + 1, false) <= 2) bytes += 1;
    assert.equal(estimateMsgLines(bytes, false), 2);
    assert.equal(estimateMsgLines(bytes + 1, false), 3);
    return "x".repeat(bytes);
}

test("telepatia liczy te sama znormalizowana tresc w guardzie i wysylce", OPTS, () => {
    const base = twoLineBoundary();
    for (const suffix of [" ", "\n", " \n\t", "\r\n\n"]) {
        assert.equal(estimateMsgLines(new TextEncoder().encode(base).length, false), 2);
        const h = loadComposerMeta(base + suffix);
        assert.equal(h.lineCounter.textContent, "linie: 2/2");
        assert.equal(h.lineCounter.title, "Szacunkowa liczba linii przekazu telepatycznego");
    }
    const normalized = loadFunctions(["normalizeComposerText"]);
    for (const suffix of [" ", "\n", " \n\t", "\r\n\n"]) {
        assert.equal(normalized.normalizeComposerText(base + suffix), base);
    }
    for (const name of ["updateControlsEnabled", "renderComposerMeta", "sendText"]) {
        assert.ok(
            functionSource(name).includes("normalizeComposerText(ui.textarea.value)"),
            `${name}: guard musi uzyc wspolnej normalizacji`,
        );
    }
});

test("normalizacja usuwa tylko koncowe biale znaki i odrzuca pusta tresc", OPTS, () => {
    const { normalizeComposerText } = loadFunctions(["normalizeComposerText"]);
    assert.equal(normalizeComposerText("  dwa  wyrazy\nsrodek  \n"), "  dwa  wyrazy\nsrodek");
    for (const value of ["", " ", "\n\t\r\n"]) {
        assert.equal(normalizeComposerText(value), "");
    }
});

test("wspolny nośnik kanonizuje payload i nie wypuszcza pustej komendy", OPTS, () => {
    const names = ["bearerCommandFor"];
    if (source.includes("function normalizeComposerText(")) names.push("normalizeComposerText");
    const { bearerCommandFor } = loadFunctions(names);
    const contact = { dative: "KontaktowiA", genitive: "KontaktaA Drugiego" };
    assert.equal(
        bearerCommandFor("szept", contact, "jawna tresc  \n"),
        "szepnij KontaktowiA jawna tresc",
    );
    assert.equal(
        bearerCommandFor("telepatia", contact, "123ABDAAA01PAYLOAD"),
        "pomysl do KontaktaA Drugiego 123ABDAAA01PAYLOAD",
    );
    assert.equal(
        bearerCommandFor("telepatia", contact, "123ABDAAA01PAYLOAD  \n"),
        "pomysl do KontaktaA Drugiego 123ABDAAA01PAYLOAD",
    );
    for (const bearer of ["szept", "telepatia"]) {
        for (const payload of ["", " ", "\n\t"]) {
            assert.throws(() => bearerCommandFor(bearer, contact, payload), /pusty payload/);
        }
    }
    assert.equal(whisperCommand(contact.dative, "czesc"), "szepnij KontaktowiA czesc");
    assert.equal(telepathyCommand(contact.genitive, "czesc"), "pomysl do KontaktaA Drugiego czesc");
});
