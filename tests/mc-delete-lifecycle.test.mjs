import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function loadMcDelLegDelivered(state) {
    const start = source.indexOf("function mcDelLegDelivered(");
    const end = source.indexOf("\n// ---------------------------------------------------------------------------\n// Sending text", start);
    assert.ok(start >= 0 && end > start, "nie znaleziono produkcyjnego mcDelLegDelivered");
    const functionSource = source.slice(start, end).replace(
        /^function mcDelLegDelivered\(meta: [\s\S]*?\): boolean \{/,
        "function mcDelLegDelivered(meta) {",
    );
    assert.ok(functionSource.startsWith("function mcDelLegDelivered(meta) {"),
        "nie udało się przygotować funkcji do wykonania");

    const factory = new Function(
        "contacts", "isWindowOpen", "ui", "activeContactName", "renderHistory",
        "mcAggregate", "removeEntry",
        `${functionSource}\nreturn mcDelLegDelivered;`,
    );
    const host = {history: [state.entry]};
    return factory(
        new Map([["Host", host]]),
        () => false,
        null,
        null,
        () => { state.renders += 1; },
        (entry) => {
            assert.equal(entry, state.entry);
            state.aggregates += 1;
        },
        (_contact, entry) => {
            assert.equal(entry, state.entry);
            state.removals += 1;
        },
    );
}

function makeState(statuses) {
    const entry = {
        recipients: statuses.map(([name, status]) => ({name, status, deleted: false})),
    };
    return {entry, aggregates: 0, removals: 0, renders: 0};
}

test("DELETE nogi nie usuwa całego wpisu, gdy inna noga jest jeszcze pending", () => {
    const state = makeState([["B", "delivered"], ["C", "pending"]]);
    const delivered = loadMcDelLegDelivered(state);
    const [legB, legC] = state.entry.recipients;

    delivered({hostName: "Host", entry: state.entry, leg: legB});

    assert.equal(legB.deleted, true);
    assert.equal(legC.deleted, false);
    assert.equal(state.aggregates, 1);
    assert.equal(state.removals, 0, "oczekująca noga musi blokować usunięcie całego wpisu");
});

test("wpis znika dopiero po DELETE wszystkich dostarczonych nóg", () => {
    const state = makeState([["B", "delivered"], ["C", "delivered"]]);
    const delivered = loadMcDelLegDelivered(state);
    const [legB, legC] = state.entry.recipients;

    delivered({hostName: "Host", entry: state.entry, leg: legB});
    assert.equal(state.removals, 0);
    delivered({hostName: "Host", entry: state.entry, leg: legC});
    assert.equal(state.removals, 1);
});

test("noga failed nie blokuje usunięcia po DELETE dostarczonych nóg", () => {
    const state = makeState([["B", "delivered"], ["C", "failed"]]);
    const delivered = loadMcDelLegDelivered(state);
    const [legB, legC] = state.entry.recipients;

    delivered({hostName: "Host", entry: state.entry, leg: legB});

    assert.equal(legB.deleted, true);
    assert.equal(legC.deleted, false);
    assert.equal(state.removals, 1);
});
