// U6c: ramka wewnetrzna REACTION 0x07 (reakcje emoji na wiadomosci) +
// caps bit4 (rozumiem reakcje). Cele jak DELETE (F10): licznik ramki MSG
// + epoka sesji po stronie UI; biezacy format: 0x07 || emoji_id(1) ||
// counter(4B BE). Odbiorca nie odpowiada (zero auto-send).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
    INNER2_REACTION, REACTION_EMOJIS,
    buildReactionInner, ContactMachine2, x25519Base,
    buildPairOfferFrame,
} from "../wire.js";

describe("U6c: ramka REACTION", () => {
    test("typ 0x07, layout: emoji_id(1) || counter(4B BE)", () => {
        assert.equal(INNER2_REACTION, 0x07);
        const inner = buildReactionInner(2, 300);
        assert.equal(inner[0], 0x07);
        assert.equal(inner[1], 2); // serduszko
        assert.equal(((inner[2] << 24) | (inner[3] << 16) | (inner[4] << 8) | inner[5]) >>> 0, 300);
        assert.equal(inner.length, 6);
    });

    test("rozszerzony layout przenosi kierunek wpisu reagujacego", () => {
        const kp = { priv: new Uint8Array(32).fill(5) };
        kp.pub = x25519Base(kp.priv);
        const m = new ContactMachine2({ generateKeyPair: () => kp, persist: () => true, caps: 0x1f });
        const inner = buildReactionInner(2, 300, "in");
        assert.equal(inner.length, 7);
        assert.equal(inner[6], 1);
        const r = m.applyInner(inner);
        assert.deepEqual({ kind: r.kind, emoji: r.emoji, counter: r.counter, dir: r.dir },
            { kind: "reaction", emoji: 2, counter: 300, dir: "in" });
        assert.equal(m.applyInner(buildReactionInner(2, 300, "out")).dir, "out");
        assert.throws(() => buildReactionInner(2, 300, "info"));
        assert.equal(m.applyInner(new Uint8Array([0x07, 2, 0, 0, 1, 44, 2])).kind, "unknown");
    });

    test("walidacja: emoji_id poza zakresem i counter poza uint32 odrzucane", () => {
        assert.throws(() => buildReactionInner(-1, 1));
        assert.throws(() => buildReactionInner(REACTION_EMOJIS.length, 1));
        assert.throws(() => buildReactionInner(0, -1));
        assert.throws(() => buildReactionInner(0, 0x100000000));
    });

    test("paleta protokolu: 5 emoji, kolejnosc stabilna (id = indeks)", () => {
        assert.deepEqual(REACTION_EMOJIS, ["👍", "👎", "❤️", "🙂", "🙁"]);
    });

    test("applyInner rozpoznaje reaction; nieznany typ dalej cicho (stary peer)", () => {
        const kp = { priv: new Uint8Array(32).fill(5) };
        kp.pub = x25519Base(kp.priv);
        const m = new ContactMachine2({
            generateKeyPair: () => kp,
            persist: () => true,
            caps: 0x1f,
        });
        const r = m.applyInner(buildReactionInner(4, 7));
        assert.deepEqual({ kind: r.kind, emoji: r.emoji, counter: r.counter },
            { kind: "reaction", emoji: 4, counter: 7 });
        // uszkodzona ramka reaction -> unknown (cicho w UI)
        assert.equal(m.applyInner(new Uint8Array([0x07, 0])).kind, "unknown");
        assert.equal(m.applyInner(new Uint8Array([0x09, 1])).kind, "unknown");
    });

    test("caps W6: 0x3F legalne (bit5 diet), 0x40+ odrzucane", () => {
        const pub = new Uint8Array(32).fill(9);
        assert.equal(buildPairOfferFrame(pub, 0x1f).length, 34);
        assert.equal(buildPairOfferFrame(pub, 0x3f).length, 34);
        assert.throws(() => buildPairOfferFrame(pub, 0x40));
    });
});
