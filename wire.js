/**
 * wire.js - czysta logika drutu secret_whisper (zero DOM, zero plugin-api).
 * Wydzielona z index.ts pod testy jednostkowe (node --test) i czytelnosc.
 * Bundler edytora pluginow rozwiazuje "./wire.js" przy imporcie ZIP.
 */

export const MARKER = "123ABC";
export const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const NON_ALPHA_RE = /[^A-Z2-7]/g;

export const MAX_PARTS = 1023;

export const INNER_TEXT = 0x00;
export const INNER_WIPE = 0x01;
export const INNER_ACK = 0x02;

/**
 * @param {Uint8Array} bytes
 * @returns {string} base32 (alfabet ALPHA), bez paddingu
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
 * Tolerancyjny decode: wielkosc liter i znaki spoza alfabetu ignorowane.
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
 * Liczba 0..1023 na dwa znaki base32.
 * @param {number} n
 * @returns {string}
 */
export function enc2(n) {
    return ALPHA[(n >> 5) & 31] + ALPHA[n & 31];
}

/**
 * Dwa znaki base32 na liczbe; -1 gdy znak spoza alfabetu.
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
 * @returns {string} upper-case, tylko znaki alfabetu
 */
export function stripNonAlpha(s) {
    return s.toUpperCase().replace(NON_ALPHA_RE, "");
}

/**
 * Parsuje tekst szeptu (po ":" w linii gry) jako naglowek fragmentu.
 * @param {string} rawText
 * @returns {{kind: "none"} | {kind: "invalid"} | {kind: "ok", msgId: string, partIdx: number, partCount: number, fragment: string}}
 *   none - brak markera (nie nasza linia); invalid - marker, ale zdeformowany;
 *   ok - poprawny fragment.
 */
export function matchSecretHeader(rawText) {
    const tUpper = String(rawText).replace(/^\s+/, "").replace(/\s+$/, "").toUpperCase();
    if (tUpper.indexOf(MARKER) !== 0) return { kind: "none" };
    if (tUpper.length < 13) return { kind: "invalid" };
    const msgId = tUpper.slice(6, 9);
    const partIdx = dec2(tUpper.slice(9, 11));
    const partCount = dec2(tUpper.slice(11, 13));
    const fragment = stripNonAlpha(tUpper.slice(13));
    if (partCount < 1 || partCount > MAX_PARTS) return { kind: "invalid" };
    if (partIdx < 1 || partIdx > partCount) return { kind: "invalid" };
    return { kind: "ok", msgId, partIdx, partCount, fragment };
}

/**
 * Wewnetrzna ramka tekstowa: [INNER_TEXT, ...utf8].
 * @param {string} text
 * @returns {Uint8Array}
 */
export function buildTextInner(text) {
    const body = new TextEncoder().encode(text);
    const inner = new Uint8Array(1 + body.length);
    inner[0] = INNER_TEXT;
    inner.set(body, 1);
    return inner;
}

/**
 * Wewnetrzna ramka kontrolna: [type, ...reqId(4B)].
 * @param {number} type
 * @param {Uint8Array} reqId
 * @returns {Uint8Array}
 */
export function buildReqInner(type, reqId) {
    const inner = new Uint8Array(5);
    inner[0] = type;
    inner.set(reqId, 1);
    return inner;
}

/**
 * Skladanie wiadomosci wieloczesciowych. Czysta maszyna stanu:
 * timery i zegar wstrzykiwane, metadane fragmentow (meta) przechowywane
 * nieprzezroczyscie i zwracane przy zlozeniu/timeout.
 *
 * Zasady (1:1 z dotychczasowym zachowaniem):
 *  - pierwszy fragment ustawia partCount bufora; niespojne partCount ignorowane,
 *  - partIdx poza zakresem 1..partCount ignorowany,
 *  - duplikat fragmentu ignorowany (pierwszy wygrywa),
 *  - timeout kasuje bufor i raportuje zachowane czesci przez onTimeout.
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
        /** @type {Map<string, {partCount: number, parts: Map<number, string>, metas: Map<number, any>, timer: any}>} */
        this.buffers = new Map();
    }

    /**
     * @param {string} key klucz bufora (wiadomosc)
     * @param {number} partIdx 1..partCount
     * @param {number} partCount
     * @param {string} fragment
     * @param {any} meta metadane fragmentu (np. rekord linii)
     */
    ingest(key, partIdx, partCount, fragment, meta) {
        let buf = this.buffers.get(key);
        if (!buf) {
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
        if (partIdx < 1 || partIdx > buf.partCount) return;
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

    /** @returns {number} liczba otwartych buforow */
    get size() {
        return this.buffers.size;
    }
}

/** Maksymalna liczba wpisow historii per kontakt (RAM-only). */
export const HISTORY_CAP = 500;

/**
 * Klucz bufora reassembly: nadawca + msgId. Dwoje rozmowcow z tym samym
 * losowym msgId nigdy nie wymiesza fragmentow jednej wiadomosci.
 * @param {string} sender
 * @param {string} msgId
 * @returns {string}
 */
export function bufferKey(sender, msgId) {
    return String(sender) + ":" + String(msgId);
}

/**
 * Push z capem: po przekroczeniu cap odrzuca najstarsze wpisy.
 * @param {any[]} arr
 * @param {any} entry
 * @param {number} cap
 * @returns {number} liczba odrzuconych najstarszych wpisow
 */
export function pushCapped(arr, entry, cap) {
    arr.push(entry);
    let dropped = 0;
    while (arr.length > cap) {
        arr.shift();
        dropped += 1;
    }
    return dropped;
}

/**
 * Sledzenie ech wiadomosci kontrolnych (WIPE). Echo serwera = komenda
 * przyjeta i przekazana ("delivered"); brak echa w timeoutMs = brak
 * potwierdzenia. Zadnych odpowiedzi do gry - to tylko lokalny status.
 */
export class EchoTracker {
    /**
     * @param {{timeoutMs: number,
     *          setTimeoutFn: (cb: () => void, ms: number) => any,
     *          clearTimeoutFn: (id: any) => void,
     *          onDelivered: (meta: any) => void,
     *          onTimeout: (meta: any) => void}} opts
     */
    constructor(opts) {
        this.timeoutMs = opts.timeoutMs;
        this.setTimeoutFn = opts.setTimeoutFn;
        this.clearTimeoutFn = opts.clearTimeoutFn;
        this.onDelivered = opts.onDelivered;
        this.onTimeout = opts.onTimeout;
        /** @type {Map<string, {meta: any, timer: any}>} */
        this.pending = new Map();
    }

    /**
     * @param {string} id msgId kontrolki
     * @param {any} meta
     */
    register(id, meta) {
        const existing = this.pending.get(id);
        if (existing) this.clearTimeoutFn(existing.timer);
        const timer = this.setTimeoutFn(() => {
            const p = this.pending.get(id);
            if (!p) return;
            this.pending.delete(id);
            this.onTimeout(p.meta);
        }, this.timeoutMs);
        this.pending.set(id, { meta, timer });
    }

    /**
     * Echo linii o danym msgId. Pierwsze dopasowanie konsumuje wpis.
     * @param {string} id
     * @returns {boolean} true gdy echo bylo nasze (kontrolne)
     */
    matchEcho(id) {
        const p = this.pending.get(id);
        if (!p) return false;
        this.clearTimeoutFn(p.timer);
        this.pending.delete(id);
        this.onDelivered(p.meta);
        return true;
    }

    /** @param {string} id @returns {boolean} */
    has(id) {
        return this.pending.has(id);
    }

    /** Gasi wszystkie timery (bez onTimeout). */
    clear() {
        for (const p of this.pending.values()) {
            this.clearTimeoutFn(p.timer);
        }
        this.pending.clear();
    }
}

/**
 * Notka na ekran po stronie odbiorcy (zamiast linii szyfrogramu).
 * Swiadomie bez slowa "zaszyfrowana" - output.print laduje w logach sesji.
 * @param {string} sender imie nadawcy z regexa gry
 * @returns {string}
 */
export function noticeIncoming(sender) {
    return String(sender) + " szepcze do Ciebie tajemnicza wiadomosc";
}

/**
 * Notka na ekran po stronie nadawcy (zamiast ech szyfrogramu).
 * @param {string} dative celownik z regexa gry ("Szepczesz do X:")
 * @returns {string}
 */
export function noticeEcho(dative) {
    return "Szepczesz do " + String(dative) + " tajemnicza wiadomosc";
}

/**
 * Zbior identyfikatorow z TTL: wpis wygasa po ttlMs. Czysta maszyna stanu
 * (timery wstrzykiwane). Do tlumienia powtornych ech fragmentow jednej
 * wiadomosci - notka drukowana tylko za pierwszym echem.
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
     * Dodaje id; ponowne dodanie odswieza TTL (stary timer gaszony).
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
 * Komenda szeptu klienta gry. Uzywana zarowno dla szyfrogramu (payload
 * z markerem) jak i dla jawnego szeptu (checkbox "Szyfruj szepty" OFF).
 * @param {string} dative celownik odbiorcy
 * @param {string} payload tresc (jawna albo szyfrogram z markerem)
 * @returns {string}
 */
export function whisperCommand(dative, payload) {
    return "szepnij " + String(dative) + " " + String(payload);
}
