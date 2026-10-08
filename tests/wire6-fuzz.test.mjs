import test from "node:test";
import assert from "node:assert/strict";
import { Reassembler } from "../wire.js";

// Deterministyczny generator liczb pseudolosowych (mulberry32) — test zawsze
// wykonuje IDENTYCZNĄ sekwencję na każdej maszynie, a bugi dalej wychwytuje
// (inny seed = inna sekwencja, ale seed jest zasztywniony w teście).
function lcg(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffle(rng, arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

test("fuzz: Reassembler złoża z dowolnej kolejności + duplikaty = bajtowo identyczna wiadomość", () => {
    const rand = lcg(40909);
    const ROUNDS = 300;

    for (let round = 0; round < ROUNDS; round++) {
        const completed = [];
        const timedOut = [];
        const r = new Reassembler({
            timeoutMs: 60000,
            setTimeoutFn: () => 1, // zawsze "aktywny" — timeout nigdy nie ma odpalic w tym bloku
            clearTimeoutFn: () => {},
            onComplete: (key, full, metas) => completed.push({ key, full, metas }),
            onTimeout: (key) => timedOut.push(key),
            maxBuffersPerBucket: 64,
        });

        const partCount = 1 + Math.floor(rand() * 12);
        const parts = [];
        for (let i = 0; i < partCount; i++) {
            // Fragmenty zawierające także znaki specjalne / nowe linie —
            // żeby concat nie mogl "skleić" sąsiednich fragmentów w sposób
            // niewykrywalny.
            parts.push(`<${round}:${i}>${"x".repeat(Math.floor(rand() * 40))}\n`);
        }
        const expected = parts.join("");

        // Kolejność: losowa permutacja indeksów 1..N, plus wtryskiwane duplikaty
        // i NIELEGALNE ramki (poza zakresem / złą liczbą części) — muszą być
        // ignorowane bez psucia bufora.
        const order = shuffle(rand, Array.from({ length: partCount }, (_, i) => i + 1));
        const frames = [];
        for (const idx of order) frames.push({ idx, count: partCount, frag: parts[idx - 1] });
        // Duplikaty: ~30% szans na powtórkę każdego fragmentu.
        for (const idx of order) {
            if (rand() < 0.3) frames.push({ idx, count: partCount, frag: parts[idx - 1] });
        }
        // Śmieci: partIdx 0, ujemne, > partCount — Reassembler MUSI je odrzucić
        // PRZED utworzeniem bufora (A6), inaczej psują wynik.
        frames.push({ idx: 0, count: partCount, frag: "ŚMIEC-0" });
        frames.push({ idx: -3, count: partCount, frag: "ŚMIEC-NEG" });
        frames.push({ idx: partCount + 1, count: partCount, frag: "ŚMIEC-ZA-DALEKO" });
        // UWAGA: ramka z INNĄ partCount po zamknięciu bufora jest legalnym
        // otwarciem NOWEJ wiadomości pod tym samym kluczem (nadawca+msgId
        // są częścią klucza, nie payloadu) — celowo NIE wtryskujemy jej tu.

        const shuffled = shuffle(rand, frames);
        // Ramki po zamknięciu bufora są nierozróżnialne od nowej wiadomości
        // pod tym samym kluczem (dedup retransmitów jest warstwą wyżej, nie
        // Reassemblera) — przerywamy wtrysk w momencie pierwszego onComplete,
        // co modeluje kanał, w którym nadawca kończy wysyłkę po złożeniu.
        for (const f of shuffled) {
            // Ramki nielegalne (poza zakresem / złą liczbą części) MUSZĄ być
            // cicho odrzucone — własność testowana dalej: kompletna wiadomość
            // składa się BAJTOWO IDENTYCZNE mimo wtrysku śmieci.
            r.ingest("k" + round, f.idx, f.count, f.frag, { partIdx: f.idx });
            if (completed.length > 0) break;
        }

        assert.equal(completed.length, 1, `runda ${round}: dokładnie jedno onComplete (partCount=${partCount})`);
        assert.equal(completed[0].key, "k" + round);
        assert.equal(completed[0].full, expected, `runda ${round}: bajtowo identyczna wiadomość po złożeniu`);
        assert.equal(completed[0].metas.length, partCount, `runda ${round}: metas dla każdego fragmentu`);
        assert.deepEqual(timedOut, [], `runda ${round}: timeout nie odpalil się dla kompletnej wiadomości`);
        assert.equal(r.size, 0, `runda ${round}: bufor zwolniony po złożeniu`);
    }
});

test("fuzz: timeout niekompletnego złoża — onTimeout z mapami dostarczonych części", () => {
    const completed = [];
    const timedOut = [];
    let timers = [];
    const r = new Reassembler({
        timeoutMs: 5000,
        setTimeoutFn: (fn, ms) => { const id = timers.length; timers.push({ fn, ms }); return id; },
        clearTimeoutFn: (id) => { if (timers[id]) timers[id].cleared = true; },
        onComplete: (key, full) => completed.push({ key, full }),
        onTimeout: (key, parts, metas) => timedOut.push({ key, parts, metas }),
    });

    const rand = lcg(777);
    // Dostarcz 3 z 5 fragmentów — NIGDY nie dojdzie do onComplete.
    const delivered = shuffle(rand, [1, 2, 3, 4, 5]).slice(0, 3);
    for (const idx of delivered) {
        r.ingest("klucz-timeout", idx, 5, `frag-${idx}`, { partIdx: idx });
    }
    assert.equal(completed.length, 0);
    assert.equal(timedOut.length, 0);
    assert.equal(timers.length, 1, "jeden timer dla jednego bufora");

    // Uplynięcie czasu.
    timers[0].fn();
    assert.equal(completed.length, 0, "timeout NIE składa wiadomości");
    assert.equal(timedOut.length, 1, "timeout zgłoszony");
    assert.equal(timedOut[0].key, "klucz-timeout");
    assert.equal(timedOut[0].parts.size, 3, "dostarczone części w mapie");
    for (const idx of delivered) {
        assert.ok(timedOut[0].parts.has(idx), `fragment ${idx} w timeout`);
    }
    assert.equal(r.size, 0, "bufor zwolniony po timeout");
});
