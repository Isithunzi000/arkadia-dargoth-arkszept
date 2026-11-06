import { test } from "node:test";
import assert from "node:assert/strict";
import { makeKeygen2, x25519Base } from "../wire.js";

test("keygen uzywa wylacznie CSPRNG i nigdy nie siega po pule zastepcza", async () => {
    let draws = 0;
    const pool = { draw: async () => { draws++; return new Uint8Array(32).fill(9); } };
    const missing = makeKeygen2({ randomBytes: () => null, pool });
    await assert.rejects(() => missing(), /CSPRNG/);
    assert.equal(draws, 0);

    const failing = makeKeygen2({ randomBytes: () => { throw new Error("brak generatora"); }, pool });
    await assert.rejects(() => failing(), /CSPRNG/);
    assert.equal(draws, 0);
});

test("keygen wymaga dokladnie 32 bajtow z CSPRNG", async () => {
    for (const size of [0, 31, 33]) {
        const keygen = makeKeygen2({ randomBytes: () => new Uint8Array(size) });
        await assert.rejects(() => keygen(), /32 bajt/);
    }
    const priv = new Uint8Array(32).fill(7);
    const keygen = makeKeygen2({ randomBytes: (n) => n === 32 ? priv : null });
    const pair = await keygen();
    assert.deepEqual(pair.priv, priv);
    assert.deepEqual(pair.pub, x25519Base(priv));
});
