import { test } from "node:test";
import assert from "node:assert/strict";

const storageModule = await import("../storage.js").catch(() => null);

function adapterFor(backend) {
    assert.ok(storageModule, "brak wspolnego adaptera storage");
    assert.equal(typeof storageModule.createStorageAdapter, "function");
    return storageModule.createStorageAdapter(backend);
}

test("setSync akceptuje wylacznie natychmiastowo potwierdzony zapis", async () => {
    for (const [result, expected] of [[undefined, true], [true, true], [false, false]]) {
        const adapter = adapterFor({ setItem: () => result, removeItem: () => true });
        assert.equal(adapter.setSync("k", "v"), expected);
    }
    let rejected = adapterFor({
        setItem: () => Promise.reject(new Error("storage")),
        removeItem: () => true,
    });
    assert.equal(rejected.setSync("k", "v"), false, "reject nie moze byc trybem crypto w RAM");
    let resolved = adapterFor({
        setItem: () => Promise.resolve(true),
        removeItem: () => true,
    });
    assert.equal(resolved.setSync("k", "v"), false, "resolve pozniej nie potwierdza zapisu przed seal");
    const thrown = adapterFor({ setItem: () => { throw new Error("storage"); }, removeItem: () => true });
    assert.equal(thrown.setSync("k", "v"), false);
    await new Promise((resolve) => setImmediate(resolve));
});

test("async set obsluguje throw false resolve i reject", async () => {
    for (const [operation, expected] of [
        [() => undefined, true],
        [() => true, true],
        [() => false, false],
        [() => Promise.resolve(undefined), true],
        [() => Promise.resolve(false), false],
        [() => Promise.reject(new Error("storage")), false],
        [() => { throw new Error("storage"); }, false],
    ]) {
        const adapter = adapterFor({ setItem: operation, removeItem: () => true });
        assert.equal(await adapter.set("k", "v"), expected);
    }
});

test("removeSync i async remove maja ten sam kontrakt", async () => {
    for (const [operation, expected] of [
        [() => undefined, true],
        [() => false, false],
        [() => Promise.resolve(true), false],
        [() => Promise.reject(new Error("storage")), false],
        [() => { throw new Error("storage"); }, false],
    ]) {
        const adapter = adapterFor({ setItem: () => true, removeItem: operation });
        assert.equal(adapter.removeSync("k"), expected);
        await new Promise((resolve) => setImmediate(resolve));
    }
    for (const [operation, expected] of [
        [() => undefined, true],
        [() => Promise.resolve(false), false],
        [() => Promise.reject(new Error("storage")), false],
        [() => { throw new Error("storage"); }, false],
    ]) {
        const adapter = adapterFor({ setItem: () => true, removeItem: operation });
        assert.equal(await adapter.remove("k"), expected);
    }
});

test("adapter przekazuje klucz i wartosc bez dodatkowych zapisow", async () => {
    const calls = [];
    const adapter = adapterFor({
        setItem: (...args) => { calls.push(["set", ...args]); },
        removeItem: (...args) => { calls.push(["remove", ...args]); },
    });
    assert.equal(adapter.setSync("a", "1"), true);
    assert.equal(await adapter.set("b", "2"), true);
    assert.equal(adapter.removeSync("c"), true);
    assert.equal(await adapter.remove("d"), true);
    assert.deepEqual(calls, [
        ["set", "a", "1"],
        ["set", "b", "2"],
        ["remove", "c"],
        ["remove", "d"],
    ]);
});
