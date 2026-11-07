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

function resolutionHarness(contactList, pendingKeys = []) {
    const contacts = new Map(contactList.map((contact) => [contact.name, contact]));
    const pendingSends = new Map(pendingKeys.map((key) => [key, {}]));
    const names = ["pendingKey", "findByGenitive", "findByDative", "resolvePendingKey", "findContactCi"];
    const functions = names.map(functionSource).join("\n")
        .replace(/function pendingKey\([^)]*\): string \{/, "function pendingKey(name, msgId) {")
        .replace(/function findByGenitive\([^)]*\): Contact\[\] \{/, "function findByGenitive(genitive) {")
        .replace(/function findByDative\([^)]*\): Contact\[\] \{/, "function findByDative(dative) {")
        .replace(/function resolvePendingKey\([^)]*\): string \| null \{/, "function resolvePendingKey(msgId, echoTarget) {")
        .replace(/function findContactCi\([^)]*\): Contact \| null \{/, "function findContactCi(name) {")
        .replaceAll("    const out: Contact[] = [];", "    const out = [];")
        .replace("    let owner: string | null = null;", "    let owner = null;")
        .replace("    const hits: string[] = [];", "    const hits = [];");
    const factory = new Function("deps", `
        const { contacts, pendingSends, trimEdges } = deps;
        ${functions}
        return { resolvePendingKey, findContactCi, findByGenitive, findByDative };
    `);
    return factory({ contacts, pendingSends, trimEdges: (value) => value.trim() });
}

const a = { name: "KontaktA", genitive: "wspolna", dative: "pierwszemu" };
const b = { name: "KontaktB", genitive: "druga", dative: "wspolnemu" };

test("wspolny dopelniacz nie wybiera ostatniego pending", OPTS, () => {
    const second = { ...b, genitive: "wspolna" };
    const h = resolutionHarness([a, second], ["KontaktB:AAA"]);
    assert.equal(h.resolvePendingKey("AAA", "wspolna"), null);
});

test("wspolny celownik nie wybiera ostatniego pending", OPTS, () => {
    const first = { ...a, genitive: "pierwsza", dative: "wspolnemu" };
    const h = resolutionHarness([first, b], ["KontaktB:AAA"]);
    assert.equal(h.resolvePendingKey("AAA", "wspolnemu"), null);
});

test("kolizja dopelniacza i celownika dwoch kontaktow jest nierozstrzygnieta", OPTS, () => {
    const first = { ...a, genitive: "wspolna", dative: "pierwszemu" };
    const second = { ...b, genitive: "druga", dative: "wspolna" };
    const h = resolutionHarness([first, second], ["KontaktA:AAA", "KontaktB:AAA"]);
    assert.equal(h.resolvePendingKey("AAA", "wspolna"), null);
});

test("jednoznaczna forma ignoruje wielkosc liter i brzegowe biale znaki", OPTS, () => {
    const h = resolutionHarness([a, b], ["KontaktA:AAA"]);
    assert.equal(h.resolvePendingKey("AAA", "  WSPOLNA  "), "KontaktA:AAA");
});

test("brak formy zachowuje wylacznie jednoznaczny fallback pending", OPTS, () => {
    const unique = resolutionHarness([a, b], ["KontaktA:AAA"]);
    assert.equal(unique.resolvePendingKey("AAA", "nieznana"), "KontaktA:AAA");
    const ambiguous = resolutionHarness([a, b], ["KontaktA:AAA", "KontaktB:AAA"]);
    assert.equal(ambiguous.resolvePendingKey("AAA", "nieznana"), null);
});

test("duplikat mianownika nie zwraca pierwszego kontaktu", OPTS, () => {
    const duplicate = { ...b, name: "KONTAKTA" };
    const h = resolutionHarness([a, duplicate]);
    assert.equal(h.findContactCi("kontakta"), null);
});

test("jednoznaczny mianownik zachowuje normalizacje", OPTS, () => {
    const h = resolutionHarness([a, b]);
    assert.equal(h.findContactCi("  KONTAKTB  "), b);
    assert.equal(h.findContactCi("nieznany"), null);
});
