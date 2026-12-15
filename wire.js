/**
 * wire.js - pure ArkSzept wire logic (zero DOM, zero plugin API).
 * Split out of index.ts for unit tests (node --test) and readability.
 * The plugin editor bundler resolves "./wire.js" when importing the ZIP.
 */

import { arkadiaProfile } from "./profile.js";

export const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const NON_ALPHA_RE = /[^A-Z2-7]/g;

export const MAX_PARTS = 1023;

/**
 * @param {Uint8Array} bytes
 * @returns {string} base32 (ALPHA alphabet), no padding
 */
export function base32Encode(bytes) {
    let bits = 0;
    let value = 0;
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
        value = (value << 8) | bytes[i];
        bits += 8;
        while (bits >= 5) {
            out += ALPHA[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
    }
    if (bits > 0) {
        out += ALPHA[(value << (5 - bits)) & 31];
    }
    return out;
}

/**
 * Tolerant decode: letter case and characters outside the alphabet are ignored.
 * @param {string} s
 * @returns {Uint8Array}
 */
export function base32Decode(s) {
    const clean = s.toUpperCase().replace(NON_ALPHA_RE, "");
    let bits = 0;
    let value = 0;
    const out = [];
    for (let i = 0; i < clean.length; i++) {
        const idx = ALPHA.indexOf(clean[i]);
        if (idx < 0) continue;
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 0xff);
            bits -= 8;
        }
    }
    return new Uint8Array(out);
}

/**
 * Number 0..1023 as two base32 characters.
 * @param {number} n
 * @returns {string}
 */
export function enc2(n) {
    return ALPHA[(n >> 5) & 31] + ALPHA[n & 31];
}

/**
 * Two base32 characters to a number; -1 when a character is outside the alphabet.
 * @param {string} s
 * @returns {number}
 */
export function dec2(s) {
    const a = ALPHA.indexOf(s[0]);
    const b = ALPHA.indexOf(s[1]);
    if (a < 0 || b < 0) return -1;
    return a * 32 + b;
}

/**
 * @param {string} s
 * @returns {string} upper-case, alphabet characters only
 */
export function stripNonAlpha(s) {
    return s.toUpperCase().replace(NON_ALPHA_RE, "");
}

/**
 * Reassembly of multi-part messages. Pure state machine:
 * timers and clock injected, fragment metadata (meta) stored
 * opaquely and returned on completion/timeout.
 *
 * Rules (1:1 with the previous behavior):
 *  - the first fragment sets the buffer partCount; inconsistent partCount ignored,
 *  - partIdx outside 1..partCount ignored,
 *  - duplicate fragment ignored (first one wins),
 *  - timeout drops the buffer and reports kept parts via onTimeout.
 */
export class Reassembler {
    /**
     * @param {{timeoutMs: number,
     *          setTimeoutFn: (cb: () => void, ms: number) => any,
     *          clearTimeoutFn: (id: any) => void,
     *          onComplete: (key: string, full: string, metas: any[]) => void,
     *          onTimeout: (key: string, parts: Map<number, string>, metas: Map<number, any>) => void}} opts
     */
    constructor(opts) {
        this.timeoutMs = opts.timeoutMs;
        this.setTimeoutFn = opts.setTimeoutFn;
        this.clearTimeoutFn = opts.clearTimeoutFn;
        this.onComplete = opts.onComplete;
        this.onTimeout = opts.onTimeout;
        // per-contact buffer cap (WIRE-v2 sec. 3.1, anti-flood RAM);
        // buffer key is "sender:msgId", so the bucket is the part before ":"
        this.maxBuffersPerBucket = opts.maxBuffersPerBucket || 0; // 0 = no cap (v1)
        /** @type {Map<string, {partCount: number, parts: Map<number, string>, metas: Map<number, any>, timer: any}>} */
        this.buffers = new Map();
    }

    bucketOf(key) {
        const i = String(key).indexOf(":");
        return i < 0 ? String(key) : String(key).slice(0, i);
    }

    bucketSize(bucket) {
        let n = 0;
        for (const k of this.buffers.keys()) if (this.bucketOf(k) === bucket) n++;
        return n;
    }

    /**
     * @param {string} key buffer key (message)
     * @param {number} partIdx 1..partCount
     * @param {number} partCount
     * @param {string} fragment
     * @param {any} meta fragment metadata (e.g. line record)
     */
    ingest(key, partIdx, partCount, fragment, meta) {
        // A6: validation BEFORE buffer creation - a corrupted first
        // fragment used to open a buffer with a timer and hold RAM until timeout
        if (partCount < 1) return;
        if (partIdx < 1 || partIdx > partCount) return;
        let buf = this.buffers.get(key);
        if (!buf) {
            if (this.maxBuffersPerBucket > 0 &&
                this.bucketSize(this.bucketOf(key)) >= this.maxBuffersPerBucket) {
                return; // anti-flood: above the per-contact buffer cap - ignore
            }
            buf = {
                partCount: partCount,
                parts: new Map(),
                metas: new Map(),
                timer: this.setTimeoutFn(() => {
                    this.buffers.delete(key);
                    this.onTimeout(key, buf.parts, buf.metas);
                }, this.timeoutMs),
            };
            this.buffers.set(key, buf);
        }
        if (partCount !== buf.partCount) return;
        if (partIdx > buf.partCount) return;
        if (buf.parts.has(partIdx)) return;

        buf.parts.set(partIdx, fragment);
        buf.metas.set(partIdx, meta);

        if (buf.parts.size === buf.partCount) {
            this.clearTimeoutFn(buf.timer);
            this.buffers.delete(key);
            let full = "";
            const metas = [];
            for (let i = 1; i <= buf.partCount; i++) {
                const p = buf.parts.get(i);
                if (p === undefined) return;
                full += p;
                metas.push(buf.metas.get(i));
            }
            this.onComplete(key, full, metas);
        }
    }

    /** Gasi wszystkie timery i czysci bufory (bez onTimeout). */
    clear() {
        for (const buf of this.buffers.values()) {
            this.clearTimeoutFn(buf.timer);
        }
        this.buffers.clear();
    }

    /** Gasi timery i usuwa wylacznie bufory spelniajace predykat. */
    clearWhere(predicate) {
        let removed = 0;
        for (const [key, buf] of Array.from(this.buffers.entries())) {
            if (!predicate(key)) continue;
            this.clearTimeoutFn(buf.timer);
            this.buffers.delete(key);
            removed += 1;
        }
        return removed;
    }

    /** @returns {number} liczba otwartych buforow */
    get size() {
        return this.buffers.size;
    }
}

/** Maksymalna liczba wpisow historii per kontakt (RAM-only). */
export const HISTORY_CAP = 500;

/**
 * Reassembly buffer key: sender, optional owner, epoch and carrier,
 * with msgId at the end. Sender stays the first field of the per-contact cap.
 * @param {string} sender
 * @param {string} msgId
 * @param {{owner: number|string, epoch: number|string, bearer: string}} [context]
 * @returns {string}
 */
export function bufferKey(sender, msgId, context) {
    if (!context) return String(sender) + ":" + String(msgId);
    return String(sender) + ":" + String(context.owner) + ":" + String(context.epoch) +
        ":" + String(context.bearer) + ":" + String(msgId);
}

/**
 * Push with a cap: after the cap is exceeded, the oldest entries are dropped.
 * @param {any[]} arr
 * @param {any} entry
 * @param {number} cap
 * @returns {number} number of dropped oldest entries
 */
export function pushCapped(arr, entry, cap, onEvict) {
    arr.push(entry);
    let dropped = 0;
    while (arr.length > cap) {
        const evicted = arr.shift();
        dropped += 1;
        // F-4c (W8 audit): hook for evictions (e.g. image blob URL revoke);
        // the callback must not interrupt cap cleanup
        if (onEvict) { try { onEvict(evicted); } catch { /* ignore */ } }
    }
    return dropped;
}

/**
 * Technical correlation of operation echoes. Many operations can share one msgId;
 * matching requires the full payload, recipient and carrier and at most
 * one current candidate. Timeout only cleans up the correlation.
 */
export class EchoTracker {
    /**
     * @param {{timeoutMs: number,
     *          setTimeoutFn: (cb: () => void, ms: number) => any,
     *          clearTimeoutFn: (id: any) => void,
     *          onMatch?: (meta: any) => void,
     *          onTimeout?: (meta: any) => void}} opts
     */
    constructor(opts) {
        this.timeoutMs = opts.timeoutMs;
        this.setTimeoutFn = opts.setTimeoutFn;
        this.clearTimeoutFn = opts.clearTimeoutFn;
        this.onMatch = opts.onMatch || null;
        this.onTimeout = opts.onTimeout || null;
        /** @type {Map<string, Map<number, {meta: any, timer: any}>>} */
        this.pending = new Map();
        this.nextOperationId = 1;
    }

    remove(id, operationId) {
        const bucket = this.pending.get(id);
        if (!bucket) return null;
        const entry = bucket.get(operationId);
        if (!entry) return null;
        this.clearTimeoutFn(entry.timer);
        bucket.delete(operationId);
        if (bucket.size === 0) this.pending.delete(id);
        return entry;
    }

    /**
     * @param {string} id msgId of the control frame
     * @param {any} meta full operation context
     * @returns {number} operation identifier for selective discard
     */
    register(id, meta) {
        const operationId = this.nextOperationId++;
        const storedMeta = Object.assign({}, meta, { operationId });
        let bucket = this.pending.get(id);
        if (!bucket) {
            bucket = new Map();
            this.pending.set(id, bucket);
        }
        const timer = this.setTimeoutFn(() => {
            const entry = this.remove(id, operationId);
            if (entry && this.onTimeout) this.onTimeout(entry.meta);
        }, this.timeoutMs);
        bucket.set(operationId, { meta: storedMeta, timer });
        return operationId;
    }

    /**
     * @param {string} id
     * @param {{payload: string, recipient: string, bearer: string}} expected
     * @param {(meta: any) => boolean} [isCurrent] epoch/owner check
     * @returns {boolean} true only on exactly one match
     */
    matchEcho(id, expected, isCurrent) {
        const bucket = this.pending.get(id);
        if (!bucket) return false;
        const recipient = String(expected.recipient).trim().toLowerCase();
        // game auto-correct (character option): the echo may end with a sentence
        // dot that base32 armor never carries - the comparison allows one
        // trailing dot on the echo side. Without this, our own control frame
        // fell into the "foreign echo" path and the ciphertext landed on screen.
        const expectedRaw = String(expected.payload).trim();
        const expectedPayload = expectedRaw.endsWith(".") ? expectedRaw.slice(0, -1) : expectedRaw;
        const hits = [];
        for (const [operationId, entry] of bucket) {
            const meta = entry.meta;
            if (meta.payload !== expectedRaw && meta.payload !== expectedPayload) continue;
            if (String(meta.recipient).trim().toLowerCase() !== recipient) continue;
            if (meta.bearer !== expected.bearer) continue;
            if (isCurrent && !isCurrent(meta)) continue;
            hits.push(operationId);
        }
        if (hits.length !== 1) return false;
        const entry = this.remove(id, hits[0]);
        if (!entry) return false;
        if (this.onMatch) this.onMatch(entry.meta);
        return true;
    }

    /** @param {string} id @returns {boolean} */
    has(id) {
        const bucket = this.pending.get(id);
        return !!bucket && bucket.size > 0;
    }

    /**
     * Selective deregistration without onTimeout. Without an identifier only
     * an unambiguous entry may be removed; an ambiguous group is left untouched.
     * @param {string} id
     * @param {number} [operationId]
     * @returns {boolean}
     */
    discard(id, operationId) {
        const bucket = this.pending.get(id);
        if (!bucket) return false;
        if (operationId === undefined) {
            if (bucket.size !== 1) return false;
            operationId = bucket.keys().next().value;
        }
        return this.remove(id, operationId) !== null;
    }

    /** Gasi wszystkie timery (bez onTimeout). */
    clear() {
        for (const bucket of this.pending.values()) {
            for (const entry of bucket.values()) this.clearTimeoutFn(entry.timer);
        }
        this.pending.clear();
    }
}

/**
 * Correlation of game replies with successive commands of one operation or many
 * operations. An error without a recipient picks the oldest pending command of the
 * given carrier; an echo removes only the record with matching recipient and payload.
 * The registry does not store the operation result and never changes it on timeout.
 */
export class SendErrorTracker {
    /**
     * @param {{timeoutMs: number, now: () => number,
     *          profile?: object}} opts
     */
    constructor(opts) {
        this.timeoutMs = opts.timeoutMs;
        this.now = opts.now;
        // host rules for bearer-specific echo normalization (echoAppendsDot);
        // hosts with other bearers pass their own profile via opts.profile
        this.profile = opts.profile || arkadiaProfile;
        /** @type {Array<{operation: any, sentAt: number, recipient: string,
         * payload: string, bearer: string}>} */
        this.records = [];
    }

    prune() {
        const current = this.now();
        this.records = this.records.filter((record) => current - record.sentAt <= this.timeoutMs);
    }

    /**
     * @param {any} operation
     * @param {{recipient: string, payload: string, bearer: string}} context
     * @returns {any} token for selective discard after local rejection
     */
    register(operation, context) {
        this.prune();
        const record = {
            operation,
            sentAt: this.now(),
            recipient: String(context.recipient).trim().toLowerCase(),
            payload: String(context.payload).trim(),
            bearer: context.bearer,
        };
        this.records.push(record);
        return record;
    }

    /** @param {any} token @returns {boolean} */
    discard(token) {
        const index = this.records.indexOf(token);
        if (index < 0) return false;
        this.records.splice(index, 1);
        return true;
    }

    /**
     * @param {{recipient: string, payload: string, bearer: string}} echo
     * @returns {boolean} true only on exactly one match
     */
    matchEcho(echo) {
        this.prune();
        const recipient = String(echo.recipient).trim().toLowerCase();
        const payload = String(echo.payload).trim();
        const hits = [];
        // game auto-correct (character option): the echo may end with a sentence
        // dot that base32 armor never carries - the comparison allows one
        // trailing dot on the echo side for every carrier. Without this,
        // a dotted echo would never close the correlation and a later game error
        // would hit the wrong operation.
        const dotted = payload.endsWith(".") ? payload.slice(0, -1) : payload;
        for (let i = 0; i < this.records.length; i += 1) {
            const record = this.records[i];
            if (record.bearer !== echo.bearer || record.recipient !== recipient) continue;
            let expected = record.payload;
            const carrier = this.profile.carriers[record.bearer];
            if (carrier && carrier.echoAppendsDot && !expected.endsWith(".")) expected += ".";
            if (record.payload !== payload && expected !== payload && record.payload !== dotted) continue;
            hits.push(i);
        }
        if (hits.length !== 1) return false;
        this.records.splice(hits[0], 1);
        return true;
    }

    /**
     * @param {string} bearer
     * @returns {any|null} operation of the oldest pending command of the carrier
     */
    matchError(bearer) {
        this.prune();
        const index = this.records.findIndex((record) => record.bearer === bearer);
        if (index < 0) return null;
        return this.records.splice(index, 1)[0].operation;
    }

    clear() {
        this.records.length = 0;
    }
}

/**
 * On-screen note on the recipient side (instead of the ciphertext line).
 * Deliberately without the word "encrypted" - output.print lands in session logs.
 * @param {string} sender sender name from the game regex
 * @param {object} [profile] host profile (default: arkadiaProfile)
 * @returns {string}
 */
export function noticeIncoming(sender, profile = arkadiaProfile) {
    return profile.notices.incoming(sender);
}

/**
 * On-screen note on the sender side (instead of ciphertext echoes).
 * @param {string} genitive genitive from the game regex ("Szepczesz do X:")
 * @param {object} [profile] host profile (default: arkadiaProfile)
 * @returns {string}
 */
export function noticeEcho(genitive, profile = arkadiaProfile) {
    return profile.notices.echo(genitive);
}

/**
 * On-screen note on the telepathy recipient side (instead of the
 * ciphertext line). Separate content from noticeIncoming - the game itself never
 * prints "Telepatia od ...", so the note does not pretend to be a game line.
 * @param {string} sender sender name (contact nominative)
 * @param {object} [profile] host profile (default: arkadiaProfile)
 * @returns {string}
 */
export function noticeTelepathy(sender, profile = arkadiaProfile) {
    return profile.notices.telepathyIncoming(sender);
}

/**
 * On-screen note for the sender after a telepathy echo (instead of the
 * ciphertext echo "Myslisz do X: ..."). Does not pretend to be a game line -
 * the game always appends a colon and content after "Myslisz do X:".
 * @param {string} genitive genitive from the game regex ("Myslisz do X:")
 * @param {object} [profile] host profile (default: arkadiaProfile)
 * @returns {string}
 */
export function noticeTelepathyEcho(genitive, profile = arkadiaProfile) {
    return profile.notices.telepathyEcho(genitive);
}

/**
 * Note shown when a telepathy frame with partCount > TELEPATHY_MAX_LINES is rejected
 * (carrier defense: telepathy carries only 1-2 line messages; more
 * lines = a forged or corrupted message). No plaintext content
 * or ciphertext structure.
 * @param {string} sender sender nominative
 * @param {object} [profile] host profile (default: arkadiaProfile)
 * @returns {string}
 */
export function noticeTelepathyInvalid(sender, profile = arkadiaProfile) {
    return profile.notices.telepathyInvalid(sender);
}

/**
 * A set of identifiers with TTL: an entry expires after ttlMs. Pure state machine
 * (timers injected). Used to suppress repeated echoes of fragments of one
 * message - the note is printed only for the first echo.
 */
export class TtlSet {
    /**
     * @param {{ttlMs: number,
     *          setTimeoutFn: (cb: () => void, ms: number) => any,
     *          clearTimeoutFn: (id: any) => void}} opts
     */
    constructor(opts) {
        this.ttlMs = opts.ttlMs;
        this.setTimeoutFn = opts.setTimeoutFn;
        this.clearTimeoutFn = opts.clearTimeoutFn;
        /** @type {Map<string, any>} */
        this.entries = new Map();
    }

    /**
     * Adds id; re-adding refreshes the TTL (old timer cancelled).
     * @param {string} id
     */
    add(id) {
        const existing = this.entries.get(id);
        if (existing !== undefined) this.clearTimeoutFn(existing);
        const timer = this.setTimeoutFn(() => {
            this.entries.delete(id);
        }, this.ttlMs);
        this.entries.set(id, timer);
    }

    /** @param {string} id @returns {boolean} */
    has(id) {
        return this.entries.has(id);
    }

    /** Gasi wszystkie timery i czysci zbior. */
    clear() {
        for (const t of this.entries.values()) {
            this.clearTimeoutFn(t);
        }
        this.entries.clear();
    }

    /** @returns {number} liczba aktywnych wpisow */
    get size() {
        return this.entries.size;
    }
}

/**
 * Canonicalization of composer text entered deliberately. Removes only
 * trailing whitespace; the beginning and interior stay byte-untouched.
 * Raw command serializers and frame builders do not apply this function.
 * @param {string} value composer content
 * @returns {string}
 */
export function normalizeComposerText(value) {
    return String(value).replace(/\s+$/, "");
}

/**
 * Game whisper command ("szepnij <dative> <content>", game help:
 * szepnij <komu> - dative, e.g. "szepnij andrzejowi"). Used both for
 * the ciphertext (payload with marker) and for a plaintext whisper
 * (checkbox "Szyfruj szepty" OFF).
 * @param {string} dative recipient in the dative case
 * @param {string} payload content (plaintext or ciphertext with marker)
 * @param {object} [profile] host profile (default: arkadiaProfile)
 * @returns {string}
 */
export function whisperCommand(dative, payload, profile = arkadiaProfile) {
    return profile.commandWhisper(String(dative), String(payload));
}

/**
 * Telepathy command ("pomysl do <genitive> <content>" - pattern
 * verified on the live game). The game confirms with the echo
 * "Myslisz do <Genitive>: <content>." (it capitalizes the form and appends
 * a dot) - delivery is tracked as for a whisper.
 * @param {string} genitive recipient in the genitive case
 * @param {string} payload content (plaintext or ciphertext with marker)
 * @param {object} [profile] host profile (default: arkadiaProfile)
 * @returns {string}
 */
export function telepathyCommand(genitive, payload, profile = arkadiaProfile) {
    return profile.commandTelepathy(String(genitive), String(payload));
}

// ===========================================================================
// ArkSzept v1 (spec: docs/ARKSZEPT-v1.md; historical draft: docs/WIRE-v2.md)
// - pure addition; the v1 API above stays
// untouched until phase F2e (index.ts rewiring and clean v1 cut).
// ===========================================================================

/** Marker protokolu v2 na drucie (v1: 123ABC). */
export const MARKER2 = "123ABD";

/** Fragment opancerzenia <= 1800 znakow base32 (jak v1). */
// ArkSzept v1 sec. 4: command ceiling 3800 chars (measured Arkadia input limit
// 4096 B with margin for the dative), fragment = 3736 chars of base32
// = 2335 B/line (decision 15). WIRE-v2 had 1800 - protocol cut.
export const CHUNK_SIZE = 3736;

// External frame types (WIRE-v2 sec. 4)
export const FRAME_PAIR_OFFER = 0x01;
export const FRAME_PAIR_ACCEPT = 0x02;
export const FRAME_MSG = 0x03;
export const FRAME_RESET_NOTIFY = 0x04;
export const FRAME_PAIR_REJECT = 0x05; // v3.2: explicit rejection of an offer (B6)

// Internal frame types (plaintext inside MSG) - ArkSzept v1 sec. 5:
// 0x03/0x04 reserved by spec for VOICE/IMAGE; TEXT_TIMED and DELETE
// (phases F9/F10, WIRE-v2) renumbered at the protocol cut
export const INNER2_TEXT = 0x00;
export const INNER2_WIPE_HISTORY = 0x01;
export const INNER2_UNPAIR = 0x02;
export const INNER2_VOICE = 0x03;
export const INNER2_IMAGE = 0x04;
export const INNER2_TEXT_TIMED = 0x05;
export const INNER2_DELETE = 0x06;
export const INNER2_REACTION = 0x07;

// U6c: reaction palette (id = index, stable - protocol). Targets: the MSG frame
// counter + session epoch on the UI side (as DELETE, F10)
export const REACTION_EMOJIS = ["👍", "👎", "❤️", "🙂", "🙁"];

// VoS (ArkSzept v1 sec. 16): hard wire rules
// V2 (v1.8): duration ceiling 30 000 ms (solo); the 10 s multicast limit is
// enforced by vos.js (VOICE_HARD_STOP_MS) and guard V5 in index.ts
export const VOICE_MAX_DURATION_MS = 30000;
export const VOICE_MAX_CAPTION_BYTES = 100; // sec. 16.2
export const VOICE_MAX_BODY = 2305; // V3 for tier L=1: caption + bitstream (line budget 2335 - 30 B overhead)
// v1.8 (wave W): voice budget per tier L (sec. 16.1): L x 2335 - 30 B;
// L in 1..6 (V1: partCount max 6). L=1 gives 2305 B = VOICE_MAX_BODY.
export const VOICE_TIER_MAX_LINES = 6; // V1 v1.8
export function voiceBudgetBytes(lines) {
    if (!Number.isInteger(lines) || lines < 1 || lines > VOICE_TIER_MAX_LINES) {
        throw new Error("ASK_VOICE_TIER_RANGE: line tier must be 1..6 (V1)");
    }
    return lines * 2335 - 30;
}
// 0-3 = Codec2 (3 = 700C, supported on the wire and at decode;
// the sender ladder in vos.js selects only 0/1/2), 6 = Opus/diet;
// 4 = legacy Opus/WebM REMOVED in 3.8.0
// (owner decision 2026-09-27: no backward compatibility, no
// users) - codec_id 4 frames are treated as an unknown codec;
// 5 reserved for MELP (not implemented)
export const VOICE_KNOWN_CODECS = [0, 1, 2, 3, 6];

/**
 * msgId on the wire: 3 base32 characters = low 15 bits of the message counter
 * (WIRE-v2 sec. 3.1). Frames outside a session (PAIR_*, RESET_NOTIFY) use
 * the fixed "AAA".
 * @param {number} counter message counter (0..2^53-1)
 * @returns {string}
 */
export function msgIdFromCounter(counter) {
    const n = counter & 0x7fff;
    return ALPHA[(n >> 10) & 31] + ALPHA[(n >> 5) & 31] + ALPHA[n & 31];
}

// ---------------------------------------------------------------------------
// X25519 (RFC 7748) - 1:1 port of the docs/f0-spike/x25519.lua reference
// (16 limbs of 16 bits; arithmetic on doubles <= 2^53, as in Lua 5.1;
// reference verified against the RFC 7748 sec. 6.1 vectors, F0: GO).
// ---------------------------------------------------------------------------

function gf() {
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}

function car25519(o) {
    let c = 1;
    for (let i = 0; i < 16; i++) {
        const v = o[i] + c + 65535;
        c = Math.floor(v / 65536);
        o[i] = v - c * 65536;
    }
    o[0] = o[0] + c - 1 + 37 * (c - 1);
}

function sel25519(p, q, b) {
    if (b === 1) {
        for (let i = 0; i < 16; i++) {
            const tmp = p[i];
            p[i] = q[i];
            q[i] = tmp;
        }
    }
}

function add25519(o, a, b) {
    for (let i = 0; i < 16; i++) o[i] = a[i] + b[i];
}

function sub25519(o, a, b) {
    for (let i = 0; i < 16; i++) o[i] = a[i] - b[i];
}

function mul25519(o, a, b) {
    const t = new Array(31).fill(0);
    for (let i = 0; i < 16; i++) {
        const ai = a[i];
        for (let j = 0; j < 16; j++) {
            t[i + j] = t[i + j] + ai * b[j];
        }
    }
    for (let i = 0; i < 15; i++) t[i] = t[i] + 38 * t[i + 16];
    for (let i = 0; i < 16; i++) o[i] = t[i];
    car25519(o);
    car25519(o);
}

function sqr25519(o, a) {
    mul25519(o, a, a);
}

function inv25519(o, inp) {
    const c = gf();
    for (let i = 0; i < 16; i++) c[i] = inp[i];
    for (let a = 253; a >= 0; a--) {
        sqr25519(c, c);
        if (a !== 2 && a !== 4) mul25519(c, c, inp);
    }
    for (let i = 0; i < 16; i++) o[i] = c[i];
}

function unpack25519(o, n) {
    // n: 32 bytes little-endian -> 16 16-bit limbs
    for (let i = 0; i < 16; i++) {
        o[i] = n[2 * i] + n[2 * i + 1] * 256;
    }
}

// Lua 5.1: the % operator is true modulo (divisor sign), JS % is fmod
// (dividend sign). In pack25519 subtraction produces negative limbs, so the port
// must use true modulo - otherwise the result differs from the reference.
function tmod(a, n) {
    return ((a % n) + n) % n;
}

function pack25519(o, n) {
    const m = gf();
    const t = gf();
    for (let i = 0; i < 16; i++) t[i] = n[i];
    car25519(t);
    car25519(t);
    car25519(t);
    for (let j = 0; j < 2; j++) {
        m[0] = t[0] - 0xffed;
        for (let i = 1; i < 15; i++) {
            m[i] = t[i] - 0xffff - tmod(Math.floor(m[i - 1] / 65536), 2);
            m[i - 1] = tmod(m[i - 1], 65536);
        }
        m[15] = t[15] - 0x7fff - tmod(Math.floor(m[14] / 65536), 2);
        const b = tmod(Math.floor(m[15] / 65536), 2);
        m[14] = tmod(m[14], 65536);
        sel25519(t, m, 1 - b);
    }
    for (let i = 0; i < 16; i++) {
        o[2 * i] = tmod(t[i], 256);
        o[2 * i + 1] = tmod(Math.floor(t[i] / 256), 256);
    }
}

const A24 = gf();
A24[0] = 121665;

function scalarmult(q, n, p) {
    const z = new Array(32);
    for (let i = 0; i < 32; i++) z[i] = n[i];
    z[0] = z[0] & 248;
    z[31] = (z[31] & 127) | 64;
    const x = gf();
    unpack25519(x, p);
    const a = gf();
    const b = gf();
    const c = gf();
    const d = gf();
    for (let i = 0; i < 16; i++) b[i] = x[i];
    a[0] = 1;
    d[0] = 1;
    const e = gf();
    const f = gf();
    for (let i = 254; i >= 0; i--) {
        const byte = z[i >> 3];
        const bit = Math.floor(byte / (1 << (i & 7))) % 2;
        sel25519(a, b, bit);
        sel25519(c, d, bit);
        add25519(e, a, c);
        sub25519(a, a, c);
        add25519(c, b, d);
        sub25519(b, b, d);
        sqr25519(d, e);
        sqr25519(f, a);
        mul25519(a, c, a);
        mul25519(c, b, e);
        add25519(e, a, c);
        sub25519(a, a, c);
        sqr25519(b, a);
        sub25519(c, d, f);
        mul25519(a, c, A24);
        add25519(a, a, d);
        mul25519(c, c, a);
        mul25519(a, d, f);
        mul25519(d, b, x);
        sqr25519(b, e);
        sel25519(a, b, bit);
        sel25519(c, d, bit);
    }
    inv25519(c, c);
    mul25519(a, a, c);
    pack25519(q, a);
}

const BASE_POINT = new Uint8Array(32);
BASE_POINT[0] = 9;

/**
 * X25519(priv, pub) -> shared 32B (RFC 7748).
 * @param {Uint8Array} scalar 32 bytes
 * @param {Uint8Array} point 32 bytes
 * @returns {Uint8Array}
 */
export function x25519(scalar, point) {
    if (scalar.length !== 32 || point.length !== 32) {
        throw new Error("ASK_X25519_LEN: scalar and point must be 32 bytes each");
    }
    const q = new Uint8Array(32);
    scalarmult(q, scalar, point);
    return q;
}

/**
 * X25519 public key for the given private key (scalarmult with base point 9).
 * @param {Uint8Array} scalar 32 bytes
 * @returns {Uint8Array}
 */
export function x25519Base(scalar) {
    if (scalar.length !== 32) {
        throw new Error("ASK_X25519_SCALAR_LEN: scalar must be 32 bytes");
    }
    const q = new Uint8Array(32);
    scalarmult(q, scalar, BASE_POINT);
    return q;
}

// ---------------------------------------------------------------------------
// External frames (WIRE-v2 sec. 4)
// ---------------------------------------------------------------------------

/**
 * Caps (ArkSzept v1 sec. 5): bit0 VoS, bit1 IoS, bit2 IoS-AVIF,
 * bit3 VoS-Opus (legacy WebM), bit4 reactions (U6c), bit5 VoS-Opus-diet;
 * bits 6-7 reserved - sender zeroes them.
 */
function checkCaps(caps) {
    // bits 0-3: VoS/IoS/IoS-AVIF/VoS-Opus (spec); bit4: reactions (U6c,
    // spec correction); bit5: diet container (W6 2026-09-26);
    // bits 6-7 reserved - sender zeroes them
    if (!Number.isInteger(caps) || caps < 0 || caps > 0x3f) {
        throw new Error("ASK_CAPS_BYTE: capability byte 0x00-0x3F (bits 6-7 zeroed)");
    }
}

/**
 * PAIR_OFFER (v3): 0x01 || pub(32B) || caps(1B).
 * @param {Uint8Array} pub 32 bytes
 * @param {number} caps capability byte (0x00-0x0F)
 * @returns {Uint8Array}
 */
export function buildPairOfferFrame(pub, caps) {
    if (pub.length !== 32) throw new Error("ASK_OFFER_PUB_LEN: pub must be 32 bytes");
    checkCaps(caps);
    const f = new Uint8Array(34);
    f[0] = FRAME_PAIR_OFFER;
    f.set(pub, 1);
    f[33] = caps;
    return f;
}

/**
 * PAIR_ACCEPT (v3): 0x02 || pub(32B) || echo(8B) || caps(1B).
 * echo = first 8 bytes of the accepted offer pub (routing, not crypto).
 * @param {Uint8Array} pub 32 bytes
 * @param {Uint8Array} echo 8 bytes
 * @param {number} caps capability byte (0x00-0x0F)
 * @returns {Uint8Array}
 */
export function buildPairAcceptFrame(pub, echo, caps) {
    if (pub.length !== 32) throw new Error("ASK_ACCEPT_PUB_LEN: pub must be 32 bytes");
    if (echo.length !== 8) throw new Error("ASK_ACCEPT_ECHO_LEN: echo must be 8 bytes");
    checkCaps(caps);
    const f = new Uint8Array(42);
    f[0] = FRAME_PAIR_ACCEPT;
    f.set(pub, 1);
    f.set(echo, 33);
    f[41] = caps;
    return f;
}

/**
 * MSG: 0x03 || counter(8B BE) || ct || tag(16B).
 * Counter: unsigned, <= Number.MAX_SAFE_INTEGER (2^53-1). The sender refuses
 * to send above it - a stronger limit than the specified 2^63
 * (WIRE-v2 sec. 5.4), so it is compliant.
 * @param {number} counter
 * @param {Uint8Array} ctTag ciphertext || GCM tag
 * @returns {Uint8Array}
 */
export function buildMsgFrame(counter, ctTag) {
    if (!Number.isSafeInteger(counter) || counter < 0) {
        throw new Error("ASK_MSG_COUNTER_RANGE: counter must be an integer >= 0 and <= 2^53-1");
    }
    const f = new Uint8Array(9 + ctTag.length);
    f[0] = FRAME_MSG;
    let n = counter;
    for (let i = 8; i >= 1; i--) {
        f[i] = n % 256;
        n = Math.floor(n / 256);
    }
    f.set(ctTag, 9);
    return f;
}

/**
 * RESET_NOTIFY: 0x04, empty (plaintext - sent when there are NO keys).
 * @returns {Uint8Array}
 */
export function buildResetNotifyFrame() {
    return new Uint8Array([FRAME_RESET_NOTIFY]);
}

/**
 * PAIR_REJECT (v3.2): 0x05, empty - explicit rejection of a pairing offer.
 * @returns {Uint8Array}
 */
export function buildPairRejectFrame() {
    return new Uint8Array([FRAME_PAIR_REJECT]);
}

/**
 * WIPE_HISTORY (internal frame): 1 byte 0x01. Both sides' history,
 * keys untouched (v1 semantics). No reqId, unlike v1.
 * @returns {Uint8Array}
 */
export function buildWipeHistoryInner() {
    return new Uint8Array([INNER2_WIPE_HISTORY]);
}

/**
 * UNPAIR (internal frame): 1 byte 0x02. Key material erased
 * on both sides; history untouched.
 * @returns {Uint8Array}
 */
export function buildUnpairInner() {
    return new Uint8Array([INNER2_UNPAIR]);
}

/** Najdluzszy dozwolony czas zycia znikajacej wiadomosci (1 h). */
export const TIMED_TEXT_MAX_TTL_SEC = 3600;

/**
 * TEXT_TIMED (internal frame): 0x05 + ttl 4B uint32 BE (seconds)
 * + UTF-8 content. Disappearing message: the recipient sees a placeholder until
 * click, the countdown starts on read (UI layer).
 * ttl must be in the range 1..TIMED_TEXT_MAX_TTL_SEC.
 * @param {number} ttlSec lifetime in seconds
 * @param {string} text content
 * @returns {Uint8Array}
 */
export function buildTextTimedInner(ttlSec, text) {
    if (!Number.isSafeInteger(ttlSec) || ttlSec < 1 || ttlSec > TIMED_TEXT_MAX_TTL_SEC) {
        throw new Error("ASK_TIMED_TTL_RANGE: TTL must be 1..3600");
    }
    const body = new TextEncoder().encode(String(text));
    const inner = new Uint8Array(5 + body.length);
    inner[0] = INNER2_TEXT_TIMED;
    inner[1] = (ttlSec >>> 24) & 0xff;
    inner[2] = (ttlSec >>> 16) & 0xff;
    inner[3] = (ttlSec >>> 8) & 0xff;
    inner[4] = ttlSec & 0xff;
    inner.set(body, 5);
    return inner;
}

/** Maksymalnie tyle licznikow w jednej ramce DELETE. */
export const DELETE_MAX_COUNTERS = 64;

/**
 * DELETE (internal frame): 0x04 + count u8 + N x 4B uint32 BE counters
 * of messages to delete at the recipient. The recipient replaces the entry with a tombstone;
 * a missing entry or a different session epoch = silently ignored (idempotent).
 * @param {number[]} counters message counters (1..64, each <= 2^32-1)
 * @returns {Uint8Array}
 */
export function buildDeleteInner(counters) {
    if (!Array.isArray(counters) || counters.length === 0) {
        throw new Error("ASK_DELETE_EMPTY: empty counter list");
    }
    if (counters.length > DELETE_MAX_COUNTERS) {
        throw new Error("ASK_DELETE_MAX: at most 64 counters per frame");
    }
    for (const n of counters) {
        if (!Number.isSafeInteger(n) || n < 0 || n > 0xffffffff) {
            throw new Error("ASK_DELETE_COUNTER_RANGE: counter outside uint32");
        }
    }
    const inner = new Uint8Array(2 + counters.length * 4);
    inner[0] = INNER2_DELETE;
    inner[1] = counters.length & 0xff;
    counters.forEach((n, i) => {
        inner[2 + i * 4] = (n >>> 24) & 0xff;
        inner[3 + i * 4] = (n >>> 16) & 0xff;
        inner[4 + i * 4] = (n >>> 8) & 0xff;
        inner[5 + i * 4] = n & 0xff;
    });
    return inner;
}

/**
 * VOICE (internal frame, ArkSzept v1 sec. 16.2):
 * 0x03 || codec_id(1) || duration_ms(2 LE) || caption_len(1) || caption || bitstream.
 * Hard rules (sec. 16.3): V2 duration <= 10 000 ms, V3 caption +
 * bitstream <= 2305 B - the sender guarantees this by construction (ladder 16.5);
 * V1 (partCount = 1) and V4 (caps bit0) are enforced outside this function.
 * @param {number} codecId 0-3 Codec2, 6 Opus/diet
 * @param {number} durationMs speech length after trimming (1..30000; the
 *   10 s multicast limit is enforced by vos.js / guard V5)
 * @param {Uint8Array} caption UTF-8, <= 100 B (0 = no caption)
 * @param {Uint8Array} bitstream
 * @param {number} [budgetBytes] V3 budget (default VOICE_MAX_BODY = tier 1 line)
 * @returns {Uint8Array}
 */
export function buildVoiceInner(codecId, durationMs, caption, bitstream, budgetBytes = VOICE_MAX_BODY) {
    if (!VOICE_KNOWN_CODECS.includes(codecId)) {
        throw new Error("ASK_VOICE_CODEC: unknown codec_id (0-3 Codec2, 6 Opus/diet)");
    }
    if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > VOICE_MAX_DURATION_MS) {
        throw new Error("ASK_VOICE_DURATION_RANGE: duration_ms must be 1..30000 (V2)");
    }
    if (caption.length > VOICE_MAX_CAPTION_BYTES) {
        throw new Error("ASK_VOICE_CAPTION_MAX: caption over 100 B (sec. 16.2)");
    }
    if (caption.length + bitstream.length > budgetBytes) {
        throw new Error("ASK_VOICE_BUDGET: caption + bitstream over the tier budget (V3)");
    }
    const inner = new Uint8Array(5 + caption.length + bitstream.length);
    inner[0] = INNER2_VOICE;
    inner[1] = codecId;
    inner[2] = durationMs & 0xff;
    inner[3] = (durationMs >>> 8) & 0xff;
    inner[4] = caption.length;
    inner.set(caption, 5);
    inner.set(bitstream, 5 + caption.length);
    return inner;
}

/**
 * VOICE record parser (recipient side). Returns null for: a structurally
 * broken record, duration > 30 000 (V2 v1.8), caption_len
 * inconsistent with the length, codec_id outside the known set.
 * @param {Uint8Array} inner plaintext inside MSG (including the type byte)
 * @returns {null | {codecId: number, durationMs: number,
 *   caption: Uint8Array, bitstream: Uint8Array}}
 */
export function parseVoiceInner(inner) {
    if (inner.length < 5 + 0 + 1) return null; // type + codec + dur + cap_len + min. 1 B of bitstream
    if (inner[0] !== INNER2_VOICE) return null;
    const codecId = inner[1];
    if (!VOICE_KNOWN_CODECS.includes(codecId)) return null;
    const durationMs = inner[2] | (inner[3] << 8);
    if (durationMs < 1 || durationMs > VOICE_MAX_DURATION_MS) return null; // V2
    const capLen = inner[4];
    if (inner.length < 5 + capLen + 1) return null;
    return {
        codecId,
        durationMs,
        caption: inner.slice(5, 5 + capLen),
        bitstream: inner.slice(5 + capLen),
    };
}

// ---------------------------------------------------------------------------
// IoS (ArkSzept v1 sec. 15): internal IMAGE frame
// ---------------------------------------------------------------------------

// I4: format whitelist; on the wire really avif(3)/webp(0) - jpeg/png
// (1/2) only as re-encode input, but the parser accepts them (defense
// in depth: do not reject valid frames of other implementations)
export const IMAGE_KNOWN_FORMATS = [0, 1, 2, 3];
export const IMAGE_MAX_DIM_WIRE = 1024; // I3
export const IMAGE_CAPTION_MAX_BYTES_WIRE = 100; // sec. 15.2

/**
 * REACTION (U6c): 0x07 || emoji_id(1) || counter(4B BE) || [dir(1)].
 * dir=0/1 means out/in on the reacting side and resolves collisions of
 * independent direction counters. The 6 B format without dir stays readable.
 * Toggle (same emoji = removal) is handled by the UI. The recipient NEVER replies.
 * @param {number} emojiId 0..REACTION_EMOJIS.length-1
 * @param {number} counter target MSG frame counter (uint32)
 * @param {"out"|"in"} [dir] entry direction on the reacting side
 * @returns {Uint8Array}
 */
export function buildReactionInner(emojiId, counter, dir) {
    if (!Number.isInteger(emojiId) || emojiId < 0 || emojiId >= REACTION_EMOJIS.length) {
        throw new Error("ASK_REACTION_EMOJI_ID: emoji_id outside the palette");
    }
    if (!Number.isSafeInteger(counter) || counter < 0 || counter > 0xffffffff) {
        throw new Error("ASK_REACTION_COUNTER_RANGE: counter outside uint32");
    }
    if (dir !== undefined && dir !== "out" && dir !== "in") {
        throw new Error("ASK_REACTION_DIR: direction outside the range");
    }
    const inner = new Uint8Array(dir === undefined ? 6 : 7);
    inner[0] = INNER2_REACTION;
    inner[1] = emojiId;
    inner[2] = (counter >>> 24) & 0xff;
    inner[3] = (counter >>> 16) & 0xff;
    inner[4] = (counter >>> 8) & 0xff;
    inner[5] = counter & 0xff;
    if (dir !== undefined) inner[6] = dir === "in" ? 1 : 0;
    return inner;
}

/**
 * IMAGE (ArkSzept v1 sec. 15.2 + TTL extension from phase U5):
 * 0x04 || format(1) || width(2 LE) || height(2 LE) || ttl_flag(1)
 *      || [ttl_sec(4 BE) when flag] || caption_len(1) || caption || bytes.
 * TTL extension: spec 15.6 item 3 orders TTL usage as for text, but the
 * spec frame has no time field - correction from U5 (protocol v3, cut).
 * I1 (partCount <= 6) is enforced by the budget in ios.js; I2 cooldown in the UI.
 */
export function buildImageInner({ format, width, height, ttlSec, caption, bytes }) {
    if (!IMAGE_KNOWN_FORMATS.includes(format)) {
        throw new Error("ASK_IMAGE_FORMAT: format outside the whitelist (I4)");
    }
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width > IMAGE_MAX_DIM_WIRE || height > IMAGE_MAX_DIM_WIRE) {
        throw new Error("ASK_IMAGE_DIM: dimensions outside 1..1024 (I3)");
    }
    if (ttlSec !== null && (!Number.isSafeInteger(ttlSec) || ttlSec < 1 || ttlSec > 0xffffffff)) {
        throw new Error("ASK_IMAGE_TTL_RANGE: ttlSec outside uint32");
    }
    if (caption.length > IMAGE_CAPTION_MAX_BYTES_WIRE) {
        throw new Error("ASK_IMAGE_CAPTION_MAX: caption over 100 B (sec. 15.2)");
    }
    if (bytes.length === 0) {
        throw new Error("ASK_IMAGE_EMPTY: empty image bytes");
    }
    const ttlLen = ttlSec !== null ? 4 : 0;
    const inner = new Uint8Array(8 + ttlLen + caption.length + bytes.length);
    inner[0] = INNER2_IMAGE;
    inner[1] = format;
    inner[2] = width & 0xff;
    inner[3] = (width >>> 8) & 0xff;
    inner[4] = height & 0xff;
    inner[5] = (height >>> 8) & 0xff;
    inner[6] = ttlSec !== null ? 1 : 0;
    let o = 7;
    if (ttlSec !== null) {
        inner[7] = (ttlSec >>> 24) & 0xff;
        inner[8] = (ttlSec >>> 16) & 0xff;
        inner[9] = (ttlSec >>> 8) & 0xff;
        inner[10] = ttlSec & 0xff;
        o = 11;
    }
    inner[o] = caption.length;
    inner.set(caption, o + 1);
    inner.set(bytes, o + 1 + caption.length);
    return inner;
}

/**
 * IMAGE record parser (recipient side). null for: broken
 * header, reserved format (128+), dims >1024 (I3), ttl_flag other
 * than 0/1, inconsistent caption_len, empty image bytes.
 */
export function parseImageInner(inner) {
    if (inner.length < 9) return null; // header + min. 1 B of image
    if (inner[0] !== INNER2_IMAGE) return null;
    const format = inner[1];
    if (!IMAGE_KNOWN_FORMATS.includes(format)) return null;
    const width = inner[2] | (inner[3] << 8);
    const height = inner[4] | (inner[5] << 8);
    if (width < 1 || height < 1 || width > IMAGE_MAX_DIM_WIRE || height > IMAGE_MAX_DIM_WIRE) {
        return null;
    }
    let o = 7;
    let ttlSec = null;
    if (inner[6] === 1) {
        if (inner.length < 12) return null;
        ttlSec = (((inner[7] << 24) | (inner[8] << 16) | (inner[9] << 8) | inner[10]) >>> 0);
        if (ttlSec < 1) return null;
        o = 11;
    } else if (inner[6] !== 0) {
        return null;
    }
    const capLen = inner[o];
    if (capLen > IMAGE_CAPTION_MAX_BYTES_WIRE) return null; // sec. 15.2
    if (inner.length <= o + 1 + capLen) return null;
    return {
        format,
        width,
        height,
        ttlSec,
        caption: inner.slice(o + 1, o + 1 + capLen),
        bytes: inner.slice(o + 1 + capLen),
    };
}

/**
 * Parses an assembled v3 frame (after base32 decode). Hard cut: PAIR frames
 * without the caps byte (33 B / 41 B, WIRE-v2 format) are rejected (null).
 * @param {Uint8Array} bytes
 * @returns {null | {type: "offer", pub: Uint8Array, caps: number}
 *   | {type: "accept", pub: Uint8Array, echo: Uint8Array, caps: number}
 *   | {type: "msg", counter: number, ctTag: Uint8Array}
 *   | {type: "reset"}
 *   | {type: "reject"}} null when the frame is invalid.
 */
export function parseFrame2(bytes) {
    if (bytes.length === 0) return null;
    const type = bytes[0];
    if (type === FRAME_PAIR_OFFER) {
        if (bytes.length !== 34) return null; // hard cut: 33 B (WIRE-v2) rejected
        return { type: "offer", pub: bytes.slice(1, 33), caps: bytes[33] };
    }
    if (type === FRAME_PAIR_ACCEPT) {
        if (bytes.length !== 42) return null; // hard cut: 41 B (WIRE-v2) rejected
        return { type: "accept", pub: bytes.slice(1, 33), echo: bytes.slice(33, 41), caps: bytes[41] };
    }
    if (type === FRAME_MSG) {
        if (bytes.length < 1 + 8 + 16) return null; // min. empty ct + tag
        let counter = 0;
        for (let i = 1; i <= 8; i++) counter = counter * 256 + bytes[i];
        return { type: "msg", counter, ctTag: bytes.slice(9) };
    }
    if (type === FRAME_RESET_NOTIFY) {
        if (bytes.length !== 1) return null;
        return { type: "reset" };
    }
    if (type === FRAME_PAIR_REJECT) {
        if (bytes.length !== 1) return null;
        return { type: "reject" };
    }
    return null;
}

// ---------------------------------------------------------------------------
// Armor: frame -> whisper lines; line header (recipient side)
// ---------------------------------------------------------------------------

/**
 * Armors frame bytes into v2 whisper lines:
 * MARKER2 + msgId + enc2(partIdx) + enc2(partCount) + base32 fragment,
 * fragment <= CHUNK_SIZE (WIRE-v2 sec. 3.1).
 * @param {Uint8Array} frameBytes
 * @param {string} msgId 3 base32 alphabet characters ("AAA" for frames outside a session)
 * @returns {string[]} payloads of successive whispers
 */
export function armorPayload(frameBytes, msgId) {
    if (typeof msgId !== "string" || msgId.length !== 3) {
        throw new Error("ASK_ARMOR_MSGID_LEN: msgId must have exactly 3 characters");
    }
    if (NON_ALPHA_RE.test(msgId)) {
        throw new Error("ASK_ARMOR_MSGID_ALPHA: msgId outside the base32 alphabet");
    }
    NON_ALPHA_RE.lastIndex = 0;
    const b32 = base32Encode(frameBytes);
    const partCount = Math.max(1, Math.ceil(b32.length / CHUNK_SIZE));
    if (partCount > MAX_PARTS) throw new Error("ASK_ARMOR_TOO_LONG: frame too long");
    const lines = [];
    for (let i = 1; i <= partCount; i++) {
        const frag = b32.slice((i - 1) * CHUNK_SIZE, i * CHUNK_SIZE);
        lines.push(MARKER2 + msgId + enc2(i) + enc2(partCount) + frag);
    }
    return lines;
}

/**
 * Arithmetic estimate of the number of message lines (UI-v3 sec 7.1, phase U2):
 * plaintext size + fixed frame overhead + base32 bucket rounding.
 * MSG frame: 9B header (type + u64 counter) + inner (1B type [+ 4B ttl]
 * + content) + 16B GCM tag (nonce from the counter - zero bytes on the wire);
 * b32 = ceil(8n/5); lines = ceil(b32 / CHUNK_SIZE).
 * Deterministic and exact (vectors: tests/wire-estimate.test.mjs).
 * NEVER through seal() - the estimate must not consume the session counter.
 * @param {number} textBytes plaintext size in UTF-8 bytes
 * @param {boolean} timed TEXT_TIMED frame (TTL enabled)
 * @returns {number} number of whisper lines on the wire
 */
export function estimateInnerLines(innerBytes) {
    if (!Number.isSafeInteger(innerBytes) || innerBytes < 0) {
        throw new Error("ASK_ESTIMATE_INNER_LEN: invalid inner length");
    }
    const frame = 9 + innerBytes + 16;
    const b32 = Math.ceil((frame * 8) / 5);
    return Math.max(1, Math.ceil(b32 / CHUNK_SIZE));
}

export function estimateMsgLines(textBytes, timed) {
    return estimateInnerLines((timed ? 5 : 1) + textBytes);
}

/**
 * Parses whisper text as a v2 fragment header (marker 123ABD).
 * v1 marker (123ABC) returns kind "none" - the protocols are separated on the wire.
 * @param {string} rawText
 * @returns {{kind: "none"} | {kind: "invalid"} | {kind: "ok", msgId: string, partIdx: number, partCount: number, fragment: string}}
 */
export function matchHeader2(rawText) {
    const tUpper = String(rawText).replace(/^\s+/, "").replace(/\s+$/, "").toUpperCase();
    if (tUpper.indexOf(MARKER2) !== 0) return { kind: "none" };
    if (tUpper.length < 13) return { kind: "invalid" };
    const msgId = tUpper.slice(6, 9);
    const partIdx = dec2(tUpper.slice(9, 11));
    const partCount = dec2(tUpper.slice(11, 13));
    const fragment = stripNonAlpha(tUpper.slice(13));
    if (partCount < 1 || partCount > MAX_PARTS) return { kind: "invalid" };
    if (partIdx < 1 || partIdx > partCount) return { kind: "invalid" };
    return { kind: "ok", msgId, partIdx, partCount, fragment };
}

// ---------------------------------------------------------------------------
// v2 session crypto: HKDF-SHA256 (RFC 5869) over HMAC + AES-256-GCM
// (WIRE-v2 sec. 5, 8). Async, because the default adapter (WebCrypto) is async.
// Primitives behind a common `crypt` interface - a seam for platforms without
// WebCrypto: opts.crypt in the machine / session / pool, or setDefaultCrypt()
// for the exported functions. Without injection the default WebCrypto adapter
// works (behavior byte-for-byte identical to the code from before the seam).
// ---------------------------------------------------------------------------

function strBytes(s) {
    return new TextEncoder().encode(s);
}

let defaultCrypt = createWebCryptoCrypt();

/**
 * Swaps the default crypto implementation for the exported functions
 * (called without an explicit opts.crypt). Use only in tests/alternative
 * environments; instances (machine/session/pool) prefer opts.crypt.
 * @param {object} crypt {hmacSha256, aesGcmEncrypt, aesGcmDecrypt, sha256}
 */
export function setDefaultCrypt(crypt) {
    defaultCrypt = crypt;
}

/**
 * Default crypto adapter: WebCrypto. The crypto.subtle sequences are identical
 * to the code from before the seam was introduced - zero behavior change on www.
 * @returns {object}
 */
export function createWebCryptoCrypt() {
    return {
        /**
         * @param {Uint8Array} keyBytes
         * @param {Uint8Array} data
         * @returns {Promise<Uint8Array>} 32B HMAC-SHA256
         */
        async hmacSha256(keyBytes, data) {
            const key = await crypto.subtle.importKey(
                "raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
            return new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
        },
        /**
         * @param {Uint8Array} rawKey 32B AES-256 key
         * @param {Uint8Array} iv 12B GCM nonce
         * @param {Uint8Array} aad additional authenticated data
         * @param {Uint8Array} plaintext
         * @returns {Promise<Uint8Array>} ct || tag(16B) as in the frame
         */
        async aesGcmEncrypt(rawKey, iv, aad, plaintext) {
            const key = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt"]);
            const ct = await crypto.subtle.encrypt(
                { name: "AES-GCM", iv, additionalData: aad }, key, plaintext);
            return new Uint8Array(ct); // WebCrypto appends the tag at the end
        },
        /**
         * @param {Uint8Array} rawKey 32B AES-256 key
         * @param {Uint8Array} iv 12B GCM nonce
         * @param {Uint8Array} aad additional authenticated data
         * @param {Uint8Array} ctTag ct || tag(16B)
         * @returns {Promise<Uint8Array|null>} plaintext or null on a bad tag
         */
        async aesGcmDecrypt(rawKey, iv, aad, ctTag) {
            try {
                const key = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["decrypt"]);
                const pt = await crypto.subtle.decrypt(
                    { name: "AES-GCM", iv, additionalData: aad }, key, ctTag);
                return new Uint8Array(pt);
            } catch {
                return null; // OperationError = failed GCM verification
            }
        },
        /**
         * @param {Uint8Array} bytes
         * @returns {Promise<Uint8Array>} 32B SHA-256
         */
        async sha256(bytes) {
            return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        },
    };
}

/**
 * HKDF-Extract(salt, ikm) = HMAC-SHA256(salt, ikm) - RFC 5869 sec. 2.2.
 * @param {Uint8Array} salt
 * @param {Uint8Array} ikm
 * @param {object} [crypt] crypto adapter (default WebCrypto)
 * @returns {Promise<Uint8Array>} PRK (32B)
 */
export async function hkdfExtract2(salt, ikm, crypt = defaultCrypt) {
    return crypt.hmacSha256(salt, ikm);
}

/**
 * HKDF-Expand(PRK, info, L) - RFC 5869 sec. 2.3.
 * @param {Uint8Array} prk 32 bytes
 * @param {Uint8Array} info
 * @param {number} length 1..8160 (255 SHA-256 blocks)
 * @param {object} [crypt] crypto adapter (default WebCrypto)
 * @returns {Promise<Uint8Array>}
 */
export async function hkdfExpand2(prk, info, length, crypt = defaultCrypt) {
    if (!Number.isInteger(length) || length < 1 || length > 255 * 32) {
        throw new Error("ASK_HKDF_LENGTH: length must be 1..8160 (255 blocks)");
    }
    const out = new Uint8Array(length);
    let t = new Uint8Array(0);
    let offset = 0;
    for (let i = 1; offset < length; i++) {
        const input = new Uint8Array(t.length + info.length + 1);
        input.set(t, 0);
        input.set(info, t.length);
        input[t.length + info.length] = i;
        t = await crypt.hmacSha256(prk, input);
        out.set(t.subarray(0, Math.min(32, length - offset)), offset);
        offset += 32;
    }
    return out;
}

/**
 * Session key derivation (WIRE-v2 sec. 5.2). Direction roles from the
 * lexicographic order of pubs - deterministic, race-resistant.
 * @param {Uint8Array} privOwn 32B
 * @param {Uint8Array} pubOwn 32B
 * @param {Uint8Array} pubPeer 32B
 * @param {object} [crypt] crypto adapter (default WebCrypto)
 * @returns {Promise<{role: "lo"|"hi", kSend: Uint8Array, kRecv: Uint8Array, fp8: Uint8Array}>}
 */
const X25519_ALL_ZERO_ERROR = "X25519: all-zero shared secret";

function validateSharedSecret2(shared) {
    let nonZero = 0;
    for (const byte of shared) nonZero |= byte;
    if (nonZero === 0) throw new Error(X25519_ALL_ZERO_ERROR);
}

function isAllZeroSharedSecretError(err) {
    return err instanceof Error && err.message === X25519_ALL_ZERO_ERROR;
}

export async function deriveSessionKeys2(privOwn, pubOwn, pubPeer, crypt = defaultCrypt) {
    const shared = x25519(privOwn, pubPeer);
    validateSharedSecret2(shared);
    const loFirst = compareBytes(pubOwn, pubPeer) < 0;
    const pubLO = loFirst ? pubOwn : pubPeer;
    const pubHI = loFirst ? pubPeer : pubOwn;
    const ctx = concatBytes(strBytes("AS2"), pubLO, pubHI);
    const prk = await hkdfExtract2(new Uint8Array(32), shared, crypt); // salt = 32 zero bytes
    const kLO2HI = await hkdfExpand2(prk, concatBytes(ctx, strBytes("lo2hi")), 32, crypt);
    const kHI2LO = await hkdfExpand2(prk, concatBytes(ctx, strBytes("hi2lo")), 32, crypt);
    const fp8 = await hkdfExpand2(prk, concatBytes(ctx, strBytes("verify")), 8, crypt);
    return {
        role: loFirst ? "lo" : "hi",
        kSend: loFirst ? kLO2HI : kHI2LO,
        kRecv: loFirst ? kHI2LO : kLO2HI,
        fp8,
    };
}

export function compareBytes(a, b) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
        if (a[i] !== b[i]) return a[i] - b[i];
    }
    return a.length - b.length;
}

function concatBytes(...parts) {
    const total = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const p of parts) {
        out.set(p, offset);
        offset += p.length;
    }
    return out;
}

/**
 * SAS verification numbers (WIRE-v2 sec. 8): fp8 -> 4 groups of 4 digits
 * (u16BE mod 10000, zero-padded), compared out of game.
 * @param {Uint8Array} fp8 8 bytes
 * @returns {string} e.g. "9556 1742 8281 4921"
 */
export function sasFromFp8(fp8) {
    if (fp8.length !== 8) throw new Error("ASK_SAS_FP8_LEN: fp8 must be 8 bytes");
    const groups = [];
    for (let i = 0; i < 4; i++) {
        const u16 = fp8[2 * i] * 256 + fp8[2 * i + 1];
        groups.push(String(u16 % 10000).padStart(4, "0"));
    }
    return groups.join(" ");
}

/**
 * GCM nonce: 12B = counter as a 96-bit big-endian number (sec. 5.3).
 * @param {number} counter 0..2^53-1
 * @returns {Uint8Array}
 */
export function nonceFromCounter2(counter) {
    if (!Number.isSafeInteger(counter) || counter < 0) {
        throw new Error("ASK_NONCE_COUNTER_RANGE: counter must be an integer >= 0 and <= 2^53-1");
    }
    const n = new Uint8Array(12);
    let v = counter;
    for (let i = 11; i >= 0; i--) {
        n[i] = v % 256;
        v = Math.floor(v / 256);
    }
    return n;
}

/**
 * GCM AAD: 0x02 || 0x03 || counter(8B BE) (sec. 5.3).
 * @param {number} counter 0..2^53-1
 * @returns {Uint8Array}
 */
export function aadFromCounter2(counter) {
    const nonce12 = nonceFromCounter2(counter); // shared counter validation
    const aad = new Uint8Array(10);
    aad[0] = 0x02;
    aad[1] = 0x03;
    aad.set(nonce12.slice(4), 2); // last 8B of the counter BE
    return aad;
}

/**
 * MSG encryption: AES-256-GCM with the directional key, nonce from the counter,
 * AAD as above (WIRE-v2 sec. 5.3). Returns ct || tag(16B) as in the frame.
 * @param {Uint8Array} kSend 32B
 * @param {number} counter
 * @param {Uint8Array} inner internal frame (plaintext)
 * @param {object} [crypt] crypto adapter (default WebCrypto)
 * @returns {Promise<Uint8Array>}
 */
export async function encryptMsg2(kSend, counter, inner, crypt = defaultCrypt) {
    // the adapter gets raw primitives; nonce/AAD logic stays in the core
    return crypt.aesGcmEncrypt(
        kSend, nonceFromCounter2(counter), aadFromCounter2(counter), inner);
}

/**
 * MSG decryption. Returns the internal frame plaintext or null on
 * a bad tag / wrong key / wrong counter - desync paths (sec. 5.6, 12).
 * @param {Uint8Array} kRecv 32B
 * @param {number} counter
 * @param {Uint8Array} ctTag ct || tag(16B)
 * @param {object} [crypt] crypto adapter (default WebCrypto)
 * @returns {Promise<Uint8Array|null>}
 */
export async function decryptMsg2(kRecv, counter, ctTag, crypt = defaultCrypt) {
    return crypt.aesGcmDecrypt(
        kRecv, nonceFromCounter2(counter), aadFromCounter2(counter), ctTag);
}

/**
 * Hard bound on the recipient-side cost of rebuilding the chain
 * (ARKSZEPT-v2.md sec 6.7.6): above MAX_SKIP SHA256 steps - the frame is rejected.
 */
export const MAX_SKIP = 4096;

/** Last counter that fits the DELETE/REACTION fields (uint32). */
export const MAX_SEND_COUNTER = 0xffffffff;

/**
 * Symmetric ratchet (ARKSZEPT-v2 sec 6.7.1): steps-fold application of
 * SHA256 to the key (k_{n+1} = SHA256(k_n)). A pure, stateless function -
 * no limit (the MAX_SKIP limit is enforced by Session2.open before the call),
 * no knowledge of counters. The first message of a direction (counter 0)
 * uses k_0 = key from deriveSessionKeys2 - bit-identity with v1 (6.8.7).
 * @param {Uint8Array} key 32B current key
 * @param {number} steps >= 0, integer; 0 = identity
 * @param {object} [crypt] crypto adapter (default WebCrypto)
 * @returns {Promise<Uint8Array>} key steps ahead in the chain
 */
export async function ratchetForward(key, steps, crypt = defaultCrypt) {
    if (!Number.isSafeInteger(steps) || steps < 0) {
        throw new Error("ASK_RATCHET_STEPS: steps must be a non-negative integer");
    }
    let k = key;
    for (let i = 0; i < steps; i++) k = await crypt.sha256(k);
    return k;
}

// ---------------------------------------------------------------------------
// v2 MSG session (WIRE-v2 sec. 5.4-5.6, 11): hard counters, persist before
// send, grace window for the old receive key (RAM, depth 1, 120 s).
// Pure logic - storage and timers injected by the adapter.
// ---------------------------------------------------------------------------

const GRACE_MS = 120 * 1000;

export class Session2 {
    /**
     * @param {object} opts
     * @param {Uint8Array|null} opts.kSend send key (null = session closed)
     * @param {Uint8Array|null} opts.kRecv receive key
     * @param {number} [opts.nextSend=0] next send counter (from a snapshot)
     * @param {number} [opts.lastRecv=-1] last accepted receive counter
     * @param {(snapshot: object) => boolean} opts.persist state save; false = failure
     * @param {(cb: () => void, ms: number) => any} [opts.setTimeoutFn]
     * @param {(id: any) => void} [opts.clearTimeoutFn]
     * @param {number} [opts.graceMs] grace window length (tests)
     * @param {object} [opts.crypt] crypto adapter {hmacSha256, aesGcmEncrypt,
     *   aesGcmDecrypt, sha256} - default WebCrypto
     * @param {(epoch: number) => void} [opts.onEpochChange] invalidates old-epoch resources
     */
    constructor(opts) {
        this.kSend = opts.kSend || null;
        this.kRecv = opts.kRecv || null;
        this.nextSend = opts.nextSend ?? 0;
        this.lastRecv = opts.lastRecv ?? -1;
        this.persistFn = opts.persist;
        this.setTimeoutFn = opts.setTimeoutFn || ((cb, ms) => setTimeout(cb, ms));
        this.clearTimeoutFn = opts.clearTimeoutFn || ((id) => clearTimeout(id));
        this.crypt = opts.crypt || defaultCrypt;
        this.onEpochChange = opts.onEpochChange || null;
        this.graceMs = opts.graceMs ?? GRACE_MS;
        /** @type {{kRecv: Uint8Array, lastRecv: number, timerId: any, token: object} | null} */
        this.grace = null;
        this.operationQueue = Promise.resolve();
        this.epoch = 0;
    }

    /** One session operation queue; the epoch invalidates stale continuations. */
    enqueue(operation) {
        const run = this.operationQueue.then(() => operation(this.epoch));
        this.operationQueue = run.then(() => undefined, () => undefined);
        return run;
    }

    epochCurrent(epoch) {
        return this.epoch === epoch;
    }

    get active() {
        return this.kSend !== null;
    }

    snapshot() {
        return {
            kSend: this.kSend,
            kRecv: this.kRecv,
            nextSend: this.nextSend,
            lastRecv: this.lastRecv,
        };
    }

    /** @returns {boolean} false = write failure (grace is NEVER persisted) */
    persist() {
        return this.persistFn(this.snapshot()) !== false;
    }

    /**
     * Encrypt and build a MSG frame. Ratchet v2 (ARKSZEPT-v2 sec 6.7.4):
     * encrypt with the kSend key (k_{nextSend}), then advance the key
     * (kSend <- SHA256(kSend)) i licznika, ZAPIS przed wysylka; awaria
     * write failure rolls back both fields and aborts the send (v1 rule 6.4 + v2 6.8.4).
     * @param {Uint8Array} inner internal frame
     * @returns {Promise<{ok: true, frame: Uint8Array} | {ok: false, reason: string}>}
     */
    seal(inner) {
        return this.enqueue(async (epoch) => {
            if (!this.active) return { ok: false, reason: "sesja zamknieta" };
            // DELETE/REACTION address targets as uint32. After the last counter is
            // used up the identifier must not wrap nor may another AES run happen.
            // A reset is possible only through a deliberate new pairing.
            if (this.nextSend > MAX_SEND_COUNTER) {
                return { ok: false, reason: "przepelnienie licznika wysylkowego" };
            }
            const counter = this.nextSend;
            const kSend = this.kSend;
            const ctTag = await encryptMsg2(kSend, counter, inner, this.crypt);
            if (!this.epochCurrent(epoch)) {
                return { ok: false, reason: "operacja uniewazniona przez zmiane sesji" };
            }
            const nextKey = await this.crypt.sha256(kSend);
            if (!this.epochCurrent(epoch)) {
                return { ok: false, reason: "operacja uniewazniona przez zmiane sesji" };
            }
            this.kSend = nextKey;
            this.nextSend = counter + 1;
            if (!this.persist()) {
                this.kSend = kSend; // nothing sent - key and counter free
                this.nextSend = counter;
                return { ok: false, reason: "awaria zapisu stanu — wysylka przerwana" };
            }
            return { ok: true, frame: buildMsgFrame(counter, ctTag) };
        });
    }

    /**
     * Decrypt a MSG frame with the v2 ratchet (ARKSZEPT-v2 sec 6.7.5): dup
     * solely by counter (counter <= lastRecv -> dup, no decryption,
     * rule 6.8.3); a gap of steps = counter - max(lastRecv, 0) is caught up
     * by ratchetForward, above MAX_SKIP -> badtag (6.7.6); the kRecv key holds
     * the key of the last accepted counter (for lastRecv = -1: k_0),
     * so for lastRecv >= 0 the steps are counter - lastRecv, and at chain
     * start = counter. State commit only after a verified tag
     * (6.8.5). On a bad tag - grace with its own chain tail (6.7.7),
     * wind forward RAM-only, without persisting.
     * @param {Uint8Array} frameBytes
     * @returns {Promise<{kind: "ok", inner: Uint8Array, counter: number, via?: "grace"}
     *   | {kind: "inactive"} | {kind: "dup"} | {kind: "badtag"} | {kind: "badframe"}>}
     */
    open(frameBytes) {
        return this.enqueue(async (epoch) => {
            const frame = parseFrame2(frameBytes);
            if (!frame) return { kind: "badframe" };
            if (frame.type !== "msg") return { kind: "badframe" };

            if (this.kRecv) {
                if (frame.counter <= this.lastRecv) return { kind: "dup" };
                const steps = frame.counter - Math.max(this.lastRecv, 0);
                if (steps > MAX_SKIP) return { kind: "badtag" };
                const candidate = await ratchetForward(this.kRecv, steps, this.crypt);
                if (!this.epochCurrent(epoch)) return { kind: "inactive" };
                const pt = await decryptMsg2(candidate, frame.counter, frame.ctTag, this.crypt);
                if (!this.epochCurrent(epoch)) return { kind: "inactive" };
                if (pt !== null) {
                    this.kRecv = candidate;
                    this.lastRecv = frame.counter;
                    this.persist(); // state after acceptance (sec. 11)
                    return { kind: "ok", inner: pt, counter: frame.counter };
                }
            }

            const grace = this.grace;
            if (grace) {
                if (frame.counter <= grace.lastRecv) return { kind: "dup" };
                const steps = frame.counter - Math.max(grace.lastRecv, 0);
                if (steps > MAX_SKIP) return { kind: "badtag" };
                const candidate = await ratchetForward(grace.kRecv, steps, this.crypt);
                if (!this.epochCurrent(epoch) || this.grace !== grace) {
                    return { kind: "inactive" };
                }
                const pt = await decryptMsg2(candidate, frame.counter, frame.ctTag, this.crypt);
                if (!this.epochCurrent(epoch) || this.grace !== grace) {
                    return { kind: "inactive" };
                }
                if (pt !== null) {
                    // grace RAM-only: wind forward the chain tail, no persist
                    grace.kRecv = candidate;
                    grace.lastRecv = frame.counter;
                    return { kind: "ok", inner: pt, counter: frame.counter, via: "grace" };
                }
            }
            return { kind: "badtag" };
        });
    }

    /** Move the current receive key to grace (depth 1, timer). */
    demoteRecvToGrace() {
        if (!this.kRecv) return;
        if (this.grace) this.clearTimeoutFn(this.grace.timerId); // depth 1
        const kRecv = this.kRecv;
        const lastRecv = this.lastRecv;
        // token instead of comparing kRecv: wind forward (6.7.7) swaps
        // the chain tail, but the grace window lives on until the end of graceMs
        const token = {};
        const timerId = this.setTimeoutFn(() => {
            if (this.grace && this.grace.token === token) this.grace = null;
        }, this.graceMs);
        this.grace = { kRecv, lastRecv, timerId, token };
    }

    /**
     * Key rotation (re-pair): the old send key dies immediately, the old
     * receive key goes to grace; counters from zero (sec. 5.4).
     * @param {Uint8Array} kSend
     * @param {Uint8Array} kRecv
     * @param {boolean} [persist] false when the candidate was persisted before the RAM change
     */
    rekey(kSend, kRecv, persist = true) {
        this.epoch += 1;
        if (this.onEpochChange) this.onEpochChange(this.epoch);
        this.demoteRecvToGrace();
        this.kSend = kSend;
        this.kRecv = kRecv;
        this.nextSend = 0;
        this.lastRecv = -1;
        if (persist) this.persist();
    }

    /**
     * Erasing keys (UNPAIR / RESET_NOTIFY): the old receive key in grace,
     * so that crossed control frames get through (sec. 5.6). Sending is
     * already impossible - invariant 5.5: the UNPAIR frame is built BEFORE retireKeys.
     */
    retireKeys(persist = true) {
        this.epoch += 1;
        if (this.onEpochChange) this.onEpochChange(this.epoch);
        this.demoteRecvToGrace();
        this.kSend = null;
        this.kRecv = null;
        this.nextSend = 0;
        this.lastRecv = -1;
        if (persist) this.persist();
    }
}

// ---------------------------------------------------------------------------
// Contact state machine v2 (WIRE-v2 sec. 6, 7, 12): N/O/P, two-frame
// pairing ceremony, LO-priority IN THE ENGINE, 8B echo, a single own offer.
// Zero auto-send: rx* methods never return frames; a frame is produced only
// by deliberate clicks (clickPair/clickAccept/clickUnpair/clickResetNotify).
// Key pair generator, storage and timers injected by the adapter.
// ---------------------------------------------------------------------------

const SNAPSHOT_PENDING_OFFERS_CAP = 1;

export const MACHINE_SNAPSHOT_VERSION = 1;

const STORAGE_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function isPlainRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function snapshotInvalid(reason) {
    return { ok: false, reason };
}

function decodeSnapshotField(value, expectedLength, nullable, decodeBase64) {
    if (value === null) {
        return nullable ? { ok: true, value: null } : snapshotInvalid("bytes");
    }
    if (typeof value !== "string" || !STORAGE_BASE64_RE.test(value)) {
        return snapshotInvalid("bytes");
    }
    let bytes;
    try {
        bytes = decodeBase64(value);
    } catch {
        return snapshotInvalid("bytes");
    }
    if (!(bytes instanceof Uint8Array) || bytes.length !== expectedLength) {
        return snapshotInvalid("bytes");
    }
    return { ok: true, value: bytes };
}

/**
 * The only read schema of the persisted machine. The input is the result of
 * JSON.parse, and an injected platform function decodes the bytes. Missing version
 * and peerCaps means a valid pre-v3 save; any other migration is
 * rejected. The function has no side effects and never returns partial state.
 */
export function parseMachineSnapshot2(value, decodeBase64) {
    try {
        if (!isPlainRecord(value)) return snapshotInvalid("schema");
        if (value.version !== undefined && value.version !== MACHINE_SNAPSHOT_VERSION) {
            return snapshotInvalid("version");
        }
        if (!["niesparowany", "oczekuje", "sparowany"].includes(value.state)) {
            return snapshotInvalid("state");
        }
        if (typeof value.verified !== "boolean") return snapshotInvalid("schema");
        if (!Array.isArray(value.pending) || value.pending.length > SNAPSHOT_PENDING_OFFERS_CAP) {
            return snapshotInvalid("pending");
        }
        const pending = [];
        for (const offer of value.pending) {
            if (!isPlainRecord(offer)) return snapshotInvalid("pending");
            const pub = decodeSnapshotField(offer.pub, 32, false, decodeBase64);
            if (!pub.ok) return snapshotInvalid("pending");
            const priv = decodeSnapshotField(offer.priv, 32, false, decodeBase64);
            if (!priv.ok) return snapshotInvalid("pending");
            pending.push({ pub: pub.value, priv: priv.value });
        }
        const incoming = decodeSnapshotField(value.incoming, 32, true, decodeBase64);
        if (!incoming.ok) return incoming;
        const fp8 = decodeSnapshotField(value.fp8, 8, true, decodeBase64);
        if (!fp8.ok) return fp8;
        if (!isPlainRecord(value.session)) return snapshotInvalid("session");
        const kSend = decodeSnapshotField(value.session.kSend, 32, true, decodeBase64);
        if (!kSend.ok) return kSend;
        const kRecv = decodeSnapshotField(value.session.kRecv, 32, true, decodeBase64);
        if (!kRecv.ok) return kRecv;
        const nextSend = value.session.nextSend;
        const lastRecv = value.session.lastRecv;
        if (!Number.isSafeInteger(nextSend) || nextSend < 0) return snapshotInvalid("counter");
        if (!Number.isSafeInteger(lastRecv) || lastRecv < -1) return snapshotInvalid("counter");
        if (value.version !== undefined && value.peerCaps === undefined) {
            return snapshotInvalid("schema");
        }
        const peerCaps = value.peerCaps === undefined ? 0 : value.peerCaps;
        if (!Number.isInteger(peerCaps) || peerCaps < 0 || peerCaps > 0x3f) {
            return snapshotInvalid("caps");
        }

        if (value.state === "sparowany") {
            if (!kSend.value || !kRecv.value || !fp8.value) return snapshotInvalid("relation");
        } else {
            if (kSend.value || kRecv.value || fp8.value || value.verified) {
                return snapshotInvalid("relation");
            }
            if (nextSend !== 0 || lastRecv !== -1) return snapshotInvalid("relation");
            if (value.state === "niesparowany" && pending.length !== 0) {
                return snapshotInvalid("relation");
            }
            if (value.state === "oczekuje" && pending.length === 0) {
                return snapshotInvalid("relation");
            }
        }

        return {
            ok: true,
            migrated: value.version === undefined,
            snapshot: {
                state: value.state,
                verified: value.verified,
                pending,
                incoming: incoming.value,
                fp8: fp8.value,
                peerCaps,
                session: {
                    kSend: kSend.value,
                    kRecv: kRecv.value,
                    nextSend,
                    lastRecv,
                },
            },
        };
    } catch {
        return snapshotInvalid("schema");
    }
}

function validateEntropyPoolSnapshot2(snapshot) {
    if (snapshot === undefined) return undefined;
    const valid = isPlainRecord(snapshot) &&
        snapshot.pool instanceof Uint8Array && snapshot.pool.length === 32 &&
        Number.isSafeInteger(snapshot.events) && snapshot.events >= 0 &&
        Number.isSafeInteger(snapshot.draws) && snapshot.draws >= 0;
    if (!valid) throw new Error("ASK_ENTROPY_SNAPSHOT: invalid snapshot");
    return snapshot;
}

function bytesEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

export class ContactMachine2 {
    /**
     * @param {object} opts
     * @param {() => {priv: Uint8Array, pub: Uint8Array}} opts.generateKeyPair
     * @param {(snapshot: object) => boolean} opts.persist
     * @param {(cb: () => void, ms: number) => any} [opts.setTimeoutFn]
     * @param {(id: any) => void} [opts.clearTimeoutFn]
     * @param {object} [opts.snapshot] state from persist (restart)
     * @param {number} [opts.caps] own capability byte (ArkSzept v1 sec. 5)
     * @param {object} [opts.crypt] crypto adapter {hmacSha256, aesGcmEncrypt,
     *   aesGcmDecrypt, sha256} - default WebCrypto (seam for ports)
     * @param {(epoch: number) => void} [opts.onEpochChange] invalidates old-epoch resources
     */
    constructor(opts) {
        this.generateKeyPair = opts.generateKeyPair;
        this.persistFn = opts.persist;
        this.setTimeoutFn = opts.setTimeoutFn || ((cb, ms) => setTimeout(cb, ms));
        this.clearTimeoutFn = opts.clearTimeoutFn || ((id) => clearTimeout(id));
        this.crypt = opts.crypt || defaultCrypt;
        // v3: own caps embedded in PAIR_* frames, peer caps remembered
        // from the offer/accept frame (persisted in the snapshot)
        this.caps = opts.caps ?? 0;
        const snap = opts.snapshot;
        /** @type {"unpaired"|"awaiting"|"paired"} */
        this.state = snap ? snap.state : "niesparowany";
        this.verified = snap ? snap.verified : false;
        /** @type {{pub: Uint8Array, priv: Uint8Array}[]} at most one own offer */
        this.pending = snap ? snap.pending.map((o) => ({ pub: o.pub, priv: o.priv })) : [];
        /** @type {Uint8Array|null} newest offer from the peer */
        this.incoming = snap ? snap.incoming : null;
        this.fp8 = snap ? snap.fp8 : null;
        this.peerCaps = snap && typeof snap.peerCaps === "number" ? snap.peerCaps : 0;
        this.lastOfferFrame = null;
        const ss = snap ? snap.session : null;
        this.session = new Session2({
            kSend: ss ? ss.kSend : null,
            kRecv: ss ? ss.kRecv : null,
            nextSend: ss ? ss.nextSend : 0,
            lastRecv: ss ? ss.lastRecv : -1,
            persist: () => this.persist(),
            setTimeoutFn: this.setTimeoutFn,
            clearTimeoutFn: this.clearTimeoutFn,
            crypt: this.crypt,
            onEpochChange: opts.onEpochChange,
        });
    }

    get pendingCount() {
        return this.pending.length;
    }

    snapshot() {
        return {
            state: this.state,
            verified: this.verified,
            pending: this.pending.map((o) => ({ pub: o.pub, priv: o.priv })),
            incoming: this.incoming,
            fp8: this.fp8,
            peerCaps: this.peerCaps,
            session: this.session.snapshot(),
        };
    }

    persist() {
        return this.persistCandidate(this.snapshot());
    }

    persistCandidate(snapshot) {
        try {
            return this.persistFn(snapshot) !== false;
        } catch {
            return false;
        }
    }

    persistFailure() {
        return { ok: false, reason: "awaria zapisu stanu — wysylka przerwana" };
    }

    /**
     * Click "Pair" (also re-pair in P): at most one own offer waits.
     * Another one requires deliberate cancellation of the previous. Persist precedes
     * returning the frame; the old session keeps working.
     * @returns {{ok: true, frame: Uint8Array} | {ok: false, reason: string}}
     */
    clickPair() {
        if (this.pending.length > 0) {
            return { ok: false, reason: "istnieje oczekujaca oferta parowania" };
        }
        const previousState = this.state;
        const previousOfferFrame = this.lastOfferFrame;
        const kp = this.generateKeyPair();
        this.pending.push({ pub: kp.pub, priv: kp.priv });
        if (this.state === "niesparowany") this.state = "oczekuje";
        this.lastOfferFrame = buildPairOfferFrame(kp.pub, this.caps);
        if (!this.persist()) {
            this.pending.pop();
            this.state = previousState;
            this.lastOfferFrame = previousOfferFrame;
            return this.persistFailure();
        }
        return { ok: true, frame: this.lastOfferFrame };
    }

    /** Deliberate, fully local cancellation of the single own offer. */
    cancelPairOffer() {
        if (this.pending.length === 0) {
            return { ok: false, reason: "brak oczekujacej oferty parowania" };
        }
        const offer = this.pending[0];
        const previousState = this.state;
        const previousOfferFrame = this.lastOfferFrame;
        this.pending.pop();
        if (this.state === "oczekuje") this.state = "niesparowany";
        this.lastOfferFrame = null;
        if (!this.persist()) {
            this.pending.push(offer);
            this.state = previousState;
            this.lastOfferFrame = previousOfferFrame;
            return this.persistFailure();
        }
        return { ok: true };
    }

    /**
     * Received PAIR_OFFER. Never answers on the wire - only notes it
     * and tells the UI whether the "Accept" click is allowed.
     * @param {Uint8Array} pub
     * @returns {{kind: "offer", crossed: boolean, canAccept: boolean}}
     */
    rxOffer(pub, caps = 0) {
        this.incoming = pub;
        this.peerCaps = caps; // v3: peer capabilities from the offer frame
        this.persist();
        if (this.state === "oczekuje" && this.pending.length > 0) {
            // crossed offers: only the HI side may accept
            const ownPub = this.pending[this.pending.length - 1].pub;
            const hi = compareBytes(ownPub, pub) > 0;
            return { kind: "offer", crossed: true, canAccept: hi };
        }
        return { kind: "offer", crossed: false, canAccept: true };
    }

    /**
     * Click "Accept". In N: fresh keypair. In O (crossing): only the
     * HI side may, PA carries the pub of the own pending offer (not a fresh keypair).
     * In P (re-pair request): fresh keypair + rekey after sending PA.
     * Self-pair: the engine refuses, zero frames.
     * @returns {Promise<{ok: true, frame: Uint8Array} | {ok: false, reason: string}>}
     */
    clickAccept() {
        return this.session.enqueue(async (epoch) => {
            if (!this.incoming) return { ok: false, reason: "brak oferty do akceptacji" };
            const incoming = this.incoming;

            if (this.state === "oczekuje" && this.pending.length > 0) {
                const own = this.pending[this.pending.length - 1];
                if (compareBytes(own.pub, incoming) <= 0) {
                    if (bytesEqual(own.pub, incoming)) {
                        return { ok: false, reason: "self-pair zakazany" };
                    }
                    return { ok: false, reason: "pierwszenstwo strony LO — czekaj na akceptacje wlasnej oferty" };
                }
                // HI accepts a crossed offer with the pub of its own pending offer.
                // Only a correct derive and re-validation may consume the offer.
                let keys;
                try {
                    keys = await deriveSessionKeys2(own.priv, own.pub, incoming, this.crypt);
                } catch (err) {
                    if (isAllZeroSharedSecretError(err)) return { ok: false, reason: "invalid-peer-key" };
                    throw err;
                }
                if (!this.session.epochCurrent(epoch) || this.incoming !== incoming ||
                    this.state !== "oczekuje" || this.pending[this.pending.length - 1] !== own) {
                    return { ok: false, reason: "oferta zmienila sie przed akceptacja" };
                }
                const frame = buildPairAcceptFrame(own.pub, incoming.slice(0, 8), this.caps);
                return this.commitAccept(frame, keys, true);
            }

            const kp = this.generateKeyPair();
            if (bytesEqual(kp.pub, incoming)) {
                return { ok: false, reason: "self-pair zakazany" }; // zero frames
            }
            let keys;
            try {
                keys = await deriveSessionKeys2(kp.priv, kp.pub, incoming, this.crypt);
            } catch (err) {
                if (isAllZeroSharedSecretError(err)) return { ok: false, reason: "invalid-peer-key" };
                throw err;
            }
            if (!this.session.epochCurrent(epoch) || this.incoming !== incoming) {
                return { ok: false, reason: "oferta zmienila sie przed akceptacja" };
            }
            const frame = buildPairAcceptFrame(kp.pub, incoming.slice(0, 8), this.caps);
            return this.commitAccept(frame, keys, false);
        });
    }

    // Persisting the candidate precedes the rekey and offer consumption. Success must
    // not mean a session existing only in RAM.
    commitAccept(frame, keys, consumePending) {
        const candidate = this.snapshot();
        if (consumePending) candidate.pending.pop();
        candidate.state = "sparowany";
        candidate.verified = false;
        candidate.incoming = null;
        candidate.fp8 = keys.fp8;
        candidate.session = {
            kSend: keys.kSend,
            kRecv: keys.kRecv,
            nextSend: 0,
            lastRecv: -1,
        };
        if (!this.persistCandidate(candidate)) return this.persistFailure();
        if (consumePending) this.pending.pop();
        this.session.rekey(keys.kSend, keys.kRecv, false);
        this.fp8 = keys.fp8;
        this.state = "sparowany";
        this.verified = false;
        this.incoming = null;
        return { ok: true, frame };
    }

    /**
     * Received PAIR_ACCEPT: the echo matches the pending offer to its priv.
     * Unknown echo -> ignore. Self-pair (pub == offer pub) -> ignore.
     * @param {Uint8Array} pub
     * @param {Uint8Array} echo 8 bytes
     * @returns {Promise<{kind: "paired"|"repaired"|"ignored"}>}
     */
    rxAccept(pub, echo, caps = 0) {
        return this.session.enqueue(async (epoch) => {
            const idx = this.pending.findIndex((o) => bytesEqual(o.pub.slice(0, 8), echo));
            if (idx < 0) return { kind: "ignored" };
            const offer = this.pending[idx];
            if (bytesEqual(offer.pub, pub)) return { kind: "ignored" }; // self-pair
            let keys;
            try {
                keys = await deriveSessionKeys2(offer.priv, offer.pub, pub, this.crypt);
            } catch (err) {
                if (isAllZeroSharedSecretError(err)) return { kind: "invalid", reason: "invalid-peer-key" };
                throw err;
            }
            if (!this.session.epochCurrent(epoch)) return { kind: "ignored" };
            const currentIdx = this.pending.indexOf(offer);
            if (currentIdx < 0) return { kind: "ignored" };
            this.pending.splice(currentIdx, 1);
            this.peerCaps = caps; // v3: peer capabilities from the accept frame
            const wasRepaired = this.state === "sparowany";
            this.session.rekey(keys.kSend, keys.kRecv);
            this.fp8 = keys.fp8;
            this.state = "sparowany";
            this.verified = false; // re-pair clears the flag on both sides
            this.persist();
            return { kind: wasRepaired ? "repaired" : "paired" };
        });
    }

    /**
     * Received PAIR_REJECT: erases the SENDER's single pending offer.
     * Anti-spam guard: without a pending offer -> ignored, state untouched.
     * An INCOMING (crossed) offer stays - the HI side may accept it.
     * @returns {{kind: "rejected"|"ignored"}}
     */
    rxReject() {
        if (this.pending.length === 0) return { kind: "ignored" };
        this.pending.pop();
        if (this.state === "oczekuje" && this.pending.length === 0) {
            this.state = "niesparowany";
        }
        this.persist();
        return { kind: "rejected" };
    }

    /**
     * Rollback of the own offer after a send error (server: "Szepnij komu
     * co?" / no target in the room). Symmetry with rxReject - removes the single
     * pending offer; with an empty queue in the awaiting state returns to
     * unpaired. The paired state is untouched (the offer is already closed
     * anyway - or, in P, re-pair goes through a separate path).
     * @returns {{kind: "rolled-back"|"ignored"}}
     */
    clickPairFailed() {
        const result = this.cancelPairOffer();
        return result.ok ? { kind: "rolled-back" } : { kind: "ignored" };
    }

    /**
     * Discard an incoming offer ("Reject" click in the banner). No frame
     * sent - the PAIR_REJECT frame is sent separately by doRejectClick.
     * @returns {{ok: true} | {ok: false, reason: string}}
     */
    clearIncomingOffer() {
        if (!this.incoming) return { ok: false, reason: "brak oferty do odrzucenia" };
        const candidate = this.snapshot();
        candidate.incoming = null;
        if (!this.persistCandidate(candidate)) return this.persistFailure();
        this.incoming = null;
        return { ok: true };
    }

    /**
     * Click "Remove pairing": prepares an encrypted UNPAIR frame, but does not
     * erase keys before the result of a deliberate transport. A seal/persist error
     * keeps the session. After a successful transport the adapter calls
     * removePairingLocally() separately; the same method handles removal without a frame.
     * @returns {Promise<{ok: true, frame: Uint8Array} | {ok: false, reason: string}>}
     */
    async clickUnpair() {
        if (!this.session.active) return { ok: false, reason: "sesja zamknieta" };
        const sealed = await this.session.seal(buildUnpairInner());
        if (!sealed.ok) return sealed;
        return { ok: true, frame: sealed.frame };
    }

    /** Deliberate local removal of pairing: zero frames and zero commands. */
    removePairingLocally() {
        if (!this.teardown()) return this.persistFailure();
        return { ok: true };
    }

    /**
     * Click "Notify about reset" (desync path): explicit RESET_NOTIFY +
     * local erasure of the contact state.
     * @returns {{ok: true, frame: Uint8Array} | {ok: false, reason: string}}
     */
    clickResetNotify() {
        if (!this.teardown()) return this.persistFailure();
        return { ok: true, frame: buildResetNotifyFrame() };
    }

    /**
     * Received RESET_NOTIFY: erases the session (receive side to grace) -> N.
     * In N it is a no-op.
     * @returns {{kind: "reset"|"noop"}}
     */
    rxResetNotify() {
        if (this.state === "niesparowany" && !this.session.active) return { kind: "noop" };
        this.teardown();
        return { kind: "reset" };
    }

    /**
     * Effect of an inner frame on the contact state (called by the adapter
     * after Session2.open). WIPE_HISTORY does not touch keys (v1 semantics).
     * @param {Uint8Array} inner
     * @returns {{kind: "text", text: string, ttlSec?: number} | {kind: "wipe"} | {kind: "unpair"} | {kind: "delete", counters: number[]} | {kind: "unknown"}}
     */
    applyInner(inner) {
        if (inner.length === 0) return { kind: "unknown" };
        if (inner[0] === INNER2_VOICE) {
            // V2 (duration <= 10 s) and known codec_id are guarded by the parser; V1
            // (partCount = 1) is guarded by the reassembly path in index.ts
            const rec = parseVoiceInner(inner);
            if (!rec) return { kind: "unknown" };
            return { kind: "voice", voice: rec };
        }
        if (inner[0] === INNER2_IMAGE) {
            // I3/I4/structural validations in the parser; I1 (partCount <= 6)
            // is guarded by the reassembly path in index.ts
            const rec = parseImageInner(inner);
            if (!rec) return { kind: "unknown" };
            return { kind: "image", image: rec };
        }
        if (inner[0] === INNER2_REACTION) {
            if ((inner.length !== 6 && inner.length !== 7) || inner[1] >= REACTION_EMOJIS.length ||
                (inner.length === 7 && inner[6] > 1)) {
                return { kind: "unknown" };
            }
            const counter =
                (((inner[2] << 24) | (inner[3] << 16) | (inner[4] << 8) | inner[5]) >>> 0);
            const result = { kind: "reaction", emoji: inner[1], counter };
            if (inner.length === 7) result.dir = inner[6] === 1 ? "in" : "out";
            return result;
        }
        if (inner[0] === INNER2_TEXT) {
            return { kind: "text", text: new TextDecoder().decode(inner.slice(1)) };
        }
        if (inner[0] === INNER2_TEXT_TIMED) {
            if (inner.length < 5) return { kind: "unknown" };
            const ttlSec = (((inner[1] << 24) | (inner[2] << 16) | (inner[3] << 8) | inner[4]) >>> 0);
            if (ttlSec < 1 || ttlSec > TIMED_TEXT_MAX_TTL_SEC) return { kind: "unknown" };
            return { kind: "text", text: new TextDecoder().decode(inner.slice(5)), ttlSec };
        }
        if (inner[0] === INNER2_DELETE) {
            if (inner.length < 2) return { kind: "unknown" };
            const count = inner[1];
            if (count < 1 || inner.length !== 2 + count * 4) return { kind: "unknown" };
            const counters = [];
            for (let i = 0; i < count; i++) {
                const o = 2 + i * 4;
                counters.push((((inner[o] << 24) | (inner[o + 1] << 16) | (inner[o + 2] << 8) | inner[o + 3]) >>> 0));
            }
            return { kind: "delete", counters };
        }
        if (inner.length !== 1) return { kind: "unknown" };
        if (inner[0] === INNER2_WIPE_HISTORY) return { kind: "wipe" };
        if (inner[0] === INNER2_UNPAIR) {
            this.teardown();
            return { kind: "unpair" };
        }
        return { kind: "unknown" };
    }

    /** Click "Verified" after comparing the SAS out of game. */
    markVerified() {
        if (this.state !== "sparowany") {
            return { ok: false, reason: "kontakt nie jest sparowany" };
        }
        const candidate = this.snapshot();
        candidate.verified = true;
        if (!this.persistCandidate(candidate)) return this.persistFailure();
        this.verified = true;
        return { ok: true };
    }

    /** Shared cleanup: atomic write first, then keys to grace. */
    teardown() {
        const candidate = this.snapshot();
        candidate.state = "niesparowany";
        candidate.verified = false;
        candidate.pending = [];
        candidate.incoming = null;
        candidate.peerCaps = 0;
        candidate.fp8 = null;
        candidate.session = { kSend: null, kRecv: null, nextSend: 0, lastRecv: -1 };
        if (!this.persistCandidate(candidate)) return false;
        this.session.retireKeys(false);
        this.state = "niesparowany";
        this.verified = false;
        this.pending = [];
        this.incoming = null;
        this.peerCaps = 0; // caps live with pairing; re-pair renegotiates
        this.fp8 = null;
        return true;
    }
}

// ---------------------------------------------------------------------------
// Entropy: private keys come solely from the CSPRNG
// (crypto.getRandomValues - the equivalent of /dev/urandom). The additive
// SHA-256 pool remains a standalone compatibility tool, not a fallback
// for keygen. Zero per-message randomness (nonce = counter).
// Math.random is NEVER an entropy source (hard ban, as in Lua).
// ---------------------------------------------------------------------------

/** Minimum number of independent timing events before the first draw. */
export const ENTROPY_MIN_EVENTS = 64;

/**
 * Entropy pool: additive, non-destructive, unused by keygen.
 * Event: pool = SHA-256(pool || ingredient). Draw: SHA-256(pool ||
 * draw_number 8B BE) - unique and non-mutating. State (pool +
 * counters) persisted per installation (sec. 11).
 */
export class EntropyPool2 {
    /**
     * @param {object} opts
     * @param {(snapshot: object) => boolean} opts.persist
     * @param {object} [opts.snapshot] state from persist (restart)
     * @param {object} [opts.crypt] crypto adapter (uses sha256);
     *   default WebCrypto
     */
    constructor(opts) {
        const snap = validateEntropyPoolSnapshot2(opts.snapshot);
        this.pool = snap ? snap.pool : new Uint8Array(32); // start: 32 zero bytes
        this.events = snap ? snap.events : 0;
        this.draws = snap ? snap.draws : 0;
        this.persistFn = opts.persist;
        this.crypt = opts.crypt || defaultCrypt;
    }

    canDraw() {
        return this.events >= ENTROPY_MIN_EVENTS;
    }

    snapshot() {
        return { pool: this.pool, events: this.events, draws: this.draws };
    }

    persist() {
        return this.persistFn(this.snapshot()) !== false;
    }

    /**
     * Add an ingredient (network event timing, user mash, ...).
     * Additive: a weak source cannot worsen the pool.
     * @param {Uint8Array} ingredient
     */
    async addEvent(ingredient) {
        this.pool = await this.crypt.sha256(concatBytes(this.pool, ingredient));
        this.events++;
        this.persist();
    }

    /**
     * Draw 32 bytes. Refusal (null) below the ENTROPY_MIN_EVENTS threshold.
     * @returns {Promise<Uint8Array|null>}
     */
    async draw() {
        if (!this.canDraw()) return null;
        this.draws++;
        const num = new Uint8Array(8);
        let v = this.draws;
        for (let i = 7; i >= 0; i--) {
            num[i] = v % 256;
            v = Math.floor(v / 256);
        }
        const out = await this.crypt.sha256(concatBytes(this.pool, num));
        // A7: pool rotation - without it every draw reads from the same pool
        // and persists the state from before the draw (a leak flows back in)
        this.pool = out;
        this.persist();
        return out;
    }
}

/**
 * generateKeyPair factory for ContactMachine2 - the adapter's CSPRNG only.
 * A missing generator, an exception, a wrong type or a wrong length aborts the operation.
 * @param {object} opts
 * @param {(n: number) => Uint8Array|null} opts.randomBytes
 * @returns {() => Promise<{priv: Uint8Array, pub: Uint8Array}>}
 */
export function makeKeygen2(opts) {
    const randomBytes = opts.randomBytes;
    return async () => {
        let rb = null;
        try {
            rb = typeof randomBytes === "function" ? randomBytes(32) : null;
        } catch {
            rb = null;
        }
        if (!(rb instanceof Uint8Array)) throw new Error("ASK_CSPRNG_UNAVAILABLE: no CSPRNG source");
        if (rb.length !== 32) throw new Error("ASK_CSPRNG_LENGTH: CSPRNG must return exactly 32 bytes");
        return { priv: rb, pub: x25519Base(rb) };
    };
}
