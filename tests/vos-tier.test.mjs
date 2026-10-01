// ---------------------------------------------------------------------------
// Fala W2 (spec v1.8, 2026-10-01): VoS-6linie — budzet glosu per tier,
// pickCodec zbudzetem per tier, cutVoiceCap per tryb (30 s solo / 10 s
// multicast). RED udowodniony lokalnie na baseline 3.9.4 (wire.js/vos.js
// z tagu v3.9.4): importy voiceBudgetBytes/VOICE_TIER_LINES nie istnieja
// i pickCodec odrzuca nagrania > 10 s niezaleznie od budzetu.
// ---------------------------------------------------------------------------
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
    voiceBudgetBytes,
    buildVoiceInner,
    VOICE_MAX_DURATION_MS,
    VOICE_MAX_BODY,
} from "../wire.js";
import {
    VOICE_HARD_STOP_MS,
    VOICE_HARD_STOP_SOLO_MS,
    VOICE_TIER_LINES,
    voiceTierLines,
    pickCodec,
    cutVoiceCap,
    codec2Bytes,
    planMulticastVariants,
} from "../vos.js";

describe("W2: stale v1.8 (tiery, sufit czasu)", () => {
    test("V2: sufit duration 30 000 ms (solo; multicast 10 s = VOICE_HARD_STOP_MS)", () => {
        assert.equal(VOICE_MAX_DURATION_MS, 30000);
        assert.equal(VOICE_HARD_STOP_MS, 10000); // multicast (V5)
        assert.equal(VOICE_HARD_STOP_SOLO_MS, 30000);
    });

    test("tiery N->L twarde (floor): 1->6, 2->3, 3->2, >=4->1", () => {
        assert.deepEqual(VOICE_TIER_LINES, { 1: 6, 2: 3, 3: 2 });
        assert.equal(voiceTierLines(1), 6);
        assert.equal(voiceTierLines(2), 3);
        assert.equal(voiceTierLines(3), 2);
        assert.equal(voiceTierLines(4), 1);
        assert.equal(voiceTierLines(8), 1);
    });
});

describe("W2: voiceBudgetBytes (pkt 16.1)", () => {
    test("L*2335 - 30 per tier; L=1 zgodne z v1.7 (2305)", () => {
        assert.equal(voiceBudgetBytes(1), 2305);
        assert.equal(voiceBudgetBytes(2), 4640);
        assert.equal(voiceBudgetBytes(3), 6975);
        assert.equal(voiceBudgetBytes(6), 13980);
        assert.equal(voiceBudgetBytes(1), VOICE_MAX_BODY);
    });

    test("L poza 1..6 odrzucane (V1: partCount max 6)", () => {
        assert.throws(() => voiceBudgetBytes(0));
        assert.throws(() => voiceBudgetBytes(7));
        assert.throws(() => voiceBudgetBytes(1.5));
    });
});

describe("W2: pickCodec zbudzetem per tier (16.5 v1.8)", () => {
    test("20 s per tiery (caps 0x21, bez diet): 6 linii -> 3200, 3 -> 2400, 2 -> 1300, 1 -> null", () => {
        const caps = 0x21;
        assert.equal(codec2Bytes(0, 20000), 8000); // 1000 ramek x 8 B
        assert.equal(codec2Bytes(1, 20000), 6000);
        assert.equal(codec2Bytes(2, 20000), 3500);
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(6), durationMs: 20000, captionLen: 0, dietBytes: null, peerCaps: caps }), 0);
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(3), durationMs: 20000, captionLen: 0, dietBytes: null, peerCaps: caps }), 1);
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(2), durationMs: 20000, captionLen: 0, dietBytes: null, peerCaps: caps }), 2);
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(1), durationMs: 20000, captionLen: 0, dietBytes: null, peerCaps: caps }), null);
    });

    test("nagranie 20 s NIE jest odrzucane po czasie, tylko po budzecie (sufit 30 s)", () => {
        // na starym kodzie: null juz przy > 10 s — regresja celowa
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(6), durationMs: 20000, captionLen: 0, dietBytes: null, peerCaps: 0x21 }), 0);
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(6), durationMs: 30000, captionLen: 0, dietBytes: null, peerCaps: 0x21 }), 0); // 3200: 12 000 <= 13 980
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(6), durationMs: 30001, captionLen: 0, dietBytes: null, peerCaps: 0x21 }), null);
    });

    test("diet na szczycie per tier: Opus gdy sie miesci w budzecie tieru", () => {
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(6), durationMs: 20000, captionLen: 0, dietBytes: 1500, peerCaps: 0x21 }), 6);
        // diet za duzy nawet w 6 liniach -> spadek na Codec2
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(6), durationMs: 20000, captionLen: 0, dietBytes: 20000, peerCaps: 0x21 }), 0);
        // caption zjada budzet tieru
        assert.equal(pickCodec({ budgetBytes: voiceBudgetBytes(3), durationMs: 20000, captionLen: 100, dietBytes: null, peerCaps: 0x21 }), 1);
    });

    test("bez budgetBytes = budzet v1.7 (2305) — kompatybilnosc wywolan", () => {
        assert.equal(pickCodec({ durationMs: 2000, captionLen: 0, dietBytes: 1300, peerCaps: 0x21 }), 6);
        assert.equal(pickCodec({ durationMs: 10000, captionLen: 0, dietBytes: null, peerCaps: 0x21 }), 2);
        // 10 001 ms @ budzet 2305: 1300 miesci (1757 B) — ponad 30 s dopiero null
        assert.equal(pickCodec({ durationMs: 10001, captionLen: 0, dietBytes: null, peerCaps: 0x21 }), 2);
        assert.equal(pickCodec({ durationMs: 20000, captionLen: 0, dietBytes: null, peerCaps: 0x21 }), null);
    });
});

describe("W2: buildVoiceInner parametryczny budzetem (V3 v1.8)", () => {
    const caption = new Uint8Array(0);

    test("wielolinijkowy VOICE: 5 KB bitstream miesci sie w tierze 6 linii", () => {
        const big = new Uint8Array(5000).fill(0xab);
        const inner = buildVoiceInner(0, 20000, caption, big, voiceBudgetBytes(6));
        assert.equal(inner.length, 5 + 5000);
        // ten sam ladunek przy budzecie 1 linii odrzucany (V3)
        assert.throws(() => buildVoiceInner(0, 20000, caption, big));
    });

    test("duration 20 s legalne konstrukcyjnie (V2 v1.8: sufit 30 s)", () => {
        const bs = new Uint8Array(100).fill(1);
        const inner = buildVoiceInner(0, 20000, caption, bs);
        assert.equal(inner[2] | (inner[3] << 8), 20000);
        assert.throws(() => buildVoiceInner(0, 30001, caption, bs));
    });
});

describe("W2: cutVoiceCap per tryb (30 s solo / 10 s multicast)", () => {
    const pcm20s = new Int16Array(20 * 8000).fill(100); // 20 s @ 8 kHz

    test("tryb solo: 20 s nie jest ciety", () => {
        const r = cutVoiceCap(pcm20s, 8000, "solo");
        assert.equal(r.cut, false);
        assert.equal(r.pcm.length, 160000);
    });

    test("tryb multi: 20 s ciety do 10 s z notka", () => {
        const r = cutVoiceCap(pcm20s, 8000, "multi");
        assert.equal(r.cut, true);
        assert.equal(r.pcm.length, 80000);
    });

    test("domyslny tryb = multi (kompatybilnosc)", () => {
        const r = cutVoiceCap(pcm20s, 8000);
        assert.equal(r.cut, true);
    });
});

describe("W2: planMulticastVariants liczy budzet od N (tier v1.8)", () => {
    const rec = (name, caps) => ({ name, caps });

    test("N=2 -> tier 3 linie: 20 s w 2400 miesci sie", () => {
        const plan = planMulticastVariants({
            durationMs: 20000, captionLen: 0, dietBytes: null,
            recipients: [rec("Adam", 0x21), rec("Bartek", 0x21)],
        });
        assert.equal(plan.variants.length, 1);
        assert.equal(plan.variants[0].codecId, 1); // 2400: 6000 <= 6975
        assert.equal(plan.skipped.length, 0);
    });

    test("N=6 -> tier 1 linia: 20 s nie miesci sie — pomijani z powodem", () => {
        const recipients = ["Adam", "Bartek", "Ewa", "Ala", "Bob", "Celina"].map(n => rec(n, 0x21));
        const plan = planMulticastVariants({
            durationMs: 20000, captionLen: 0, dietBytes: null, recipients,
        });
        assert.equal(plan.variants.length, 0);
        assert.equal(plan.skipped.length, 6);
        assert.match(plan.skipped[0].reason, /budżecie|budzecie/);
    });

    test("odbiorca bez caps bit0 skipowany jak dziś (tier liczony od N)", () => {
        const plan = planMulticastVariants({
            durationMs: 20000, captionLen: 0, dietBytes: null,
            recipients: [rec("Adam", 0x21), rec("Bartek", 0x20)], // bit0=0
        });
        assert.equal(plan.variants.length, 1);
        assert.equal(plan.skipped.length, 1);
        assert.match(plan.skipped[0].reason, /brak głosu/);
    });
});
