// Estymata liczby linii przekazu (UI-v3 pkt 7.1, fala U2) - wektory
// znajomoodpowiedziowe wobec armorPayload: estimateMsgLines MUSI zwracac
// dokladnie tyle linii, ile armorPayload wyprodukuje na drucie, dla
// kazdego rozmiaru plaintextu i obu wariantow ramki (TEXT / TEXT_TIMED).
// Estymata jest czysta arytmetyka - NIGDY przez seal() (konsumuje licznik).
// Uruchomienie z repo root: node --test tests/wire-estimate.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    armorPayload,
    buildMsgFrame,
    estimateMsgLines,
    CHUNK_SIZE,
} from "../wire.js";

// ramka MSG o dlugosci jak dla plaintextu n bajtow: 9B naglowek MSG
// (typ + licznik u64) + inner (1B typ [+ 4B ttl] + tresc) + 16B tag GCM
// (nonce z licznika - zero bajtow na drucie)
function frameLenFor(textBytes, timed) {
    return 9 + (timed ? 5 : 1) + textBytes + 16;
}

function realLines(textBytes, timed) {
    const frame = buildMsgFrame(
        0,
        new Uint8Array((timed ? 5 : 1) + textBytes + 16) // ctTag = inner + tag
    );
    assert.equal(frame.length, frameLenFor(textBytes, timed));
    return armorPayload(frame, "AAA").length;
}

test("estymata == drut: pelne pokrycie 0..5200 B, TEXT i TEXT_TIMED", () => {
    for (let n = 0; n <= 5200; n++) {
        for (const timed of [false, true]) {
            assert.equal(
                estimateMsgLines(n, timed),
                realLines(n, timed),
                `n=${n} timed=${timed}`
            );
        }
    }
});

test("estymata: granice kubelkow CHUNK_SIZE (b32 = k * 1800)", () => {
    // b32 = ceil(8 * frameLen / 5); granica linii gdy b32 przekracza k*1800
    for (const timed of [false, true]) {
        const overhead = frameLenFor(0, timed);
        // znajdz n przy ktorym b32 przechodzi przez 1800 i 3600
        for (const k of [1, 2]) {
            // n_just_below: ceil(8*(overhead+n)/5) <= k*1800
            // n_just_above: > k*1800
            let nBelow = -1;
            for (let n = 0; n < 5200; n++) {
                const b32 = Math.ceil((8 * (overhead + n)) / 5);
                if (b32 <= k * CHUNK_SIZE) nBelow = n;
            }
            assert.equal(estimateMsgLines(nBelow, timed), k, `k=${k} below timed=${timed}`);
            assert.equal(estimateMsgLines(nBelow + 1, timed), k + 1, `k=${k} above timed=${timed}`);
        }
    }
});

test("estymata liczy bajty UTF-8, nie znaki (wywolanie z UI)", () => {
    // 1200 x "ą" = 2400 B UTF-8; liczenie znakow daloby 1 linie zamiast 2
    // (budzet linii 2335 B przy CHUNK_SIZE 3736, v3)
    const bytes = new TextEncoder().encode("ą".repeat(1200)).length;
    assert.equal(bytes, 2400);
    assert.equal(estimateMsgLines(bytes, false), realLines(bytes, false));
    assert.equal(estimateMsgLines(bytes, false), 2);
});
