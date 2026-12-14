/**
 * wire.js - czysta logika drutu arkszept (zero DOM, zero plugin-api).
 * Wydzielona z index.ts pod testy jednostkowe (node --test) i czytelnosc.
 * Bundler edytora pluginow rozwiazuje "./wire.js" przy imporcie ZIP.
 */

export const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const NON_ALPHA_RE = /[^A-Z2-7]/g;

export const MAX_PARTS = 1023;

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
        // cap buforow na kontakt (WIRE-v2 pkt. 3.1, anty-flood RAM);
        // klucz bufora to "nadawca:msgId", wiec kubelek = czesc przed ":"
        this.maxBuffersPerBucket = opts.maxBuffersPerBucket || 0; // 0 = brak limitu (v1)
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
     * @param {string} key klucz bufora (wiadomosc)
     * @param {number} partIdx 1..partCount
     * @param {number} partCount
     * @param {string} fragment
     * @param {any} meta metadane fragmentu (np. rekord linii)
     */
    ingest(key, partIdx, partCount, fragment, meta) {
        // A6: walidacja PRZED utworzeniem bufora - uszkodzony pierwszy
        // fragment otwieral bufor z timerem i trzymal RAM az do timeoutu
        if (partCount < 1) return;
        if (partIdx < 1 || partIdx > partCount) return;
        let buf = this.buffers.get(key);
        if (!buf) {
            if (this.maxBuffersPerBucket > 0 &&
                this.bucketSize(this.bucketOf(key)) >= this.maxBuffersPerBucket) {
                return; // anty-flood: ponad cap buforow kontaktu — ignoruj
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
 * Klucz bufora reassembly: nadawca, opcjonalny wlasciciel, epoka i nosnik,
 * a na koncu msgId. Nadawca zostaje pierwszym polem limitu per kontakt.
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
 * Push z capem: po przekroczeniu cap odrzuca najstarsze wpisy.
 * @param {any[]} arr
 * @param {any} entry
 * @param {number} cap
 * @returns {number} liczba odrzuconych najstarszych wpisow
 */
export function pushCapped(arr, entry, cap, onEvict) {
    arr.push(entry);
    let dropped = 0;
    while (arr.length > cap) {
        const evicted = arr.shift();
        dropped += 1;
        // F-4c (audyt W8): hook na ewiccje (np. revoke blob URL obrazu);
        // callback NIE moze przerwac czyszczenia capa
        if (onEvict) { try { onEvict(evicted); } catch { /* ignore */ } }
    }
    return dropped;
}

/**
 * Techniczna korelacja ech operacji. Wiele operacji moze miec ten sam msgId;
 * dopasowanie wymaga pelnego payloadu, odbiorcy i nosnika oraz co najwyzej
 * jednego aktualnego kandydata. Timeout wylacznie sprzata korelacje.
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
     * @param {string} id msgId kontrolki
     * @param {any} meta pelny kontekst operacji
     * @returns {number} identyfikator operacji do selektywnego discard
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
     * @param {(meta: any) => boolean} [isCurrent] kontrola epoki/wlasciciela
     * @returns {boolean} true tylko przy dokladnie jednym dopasowaniu
     */
    matchEcho(id, expected, isCurrent) {
        const bucket = this.pending.get(id);
        if (!bucket) return false;
        const recipient = String(expected.recipient).trim().toLowerCase();
        // autokorekta gry (opcja postaci): echo bywa konczone zdaniowa kropka,
        // ktorej armor base32 nigdy nie nosi — porownanie dopuszcza jedna
        // koncowa kropke po stronie echa. Bez tego wlasna ramka kontrolna
        // spadala do sciezki "obcego echa" i szyfrogram ladowal na ekranie.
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
     * Selektywne wyrejestrowanie bez onTimeout. Bez identyfikatora wolno
     * usunac tylko jednoznaczny wpis; grupa niejednoznaczna zostaje nietknieta.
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
 * Korelacja odpowiedzi gry z kolejnymi komendami jednej operacji lub wielu
 * operacji. Blad bez adresata wybiera najstarsza oczekujaca komende danego
 * nosnika; echo zdejmuje wylacznie rekord o zgodnym odbiorcy i payloadzie.
 * Rejestr nie przechowuje wyniku operacji i nigdy go nie zmienia przy timeoutcie.
 */
export class SendErrorTracker {
    /**
     * @param {{timeoutMs: number, now: () => number}} opts
     */
    constructor(opts) {
        this.timeoutMs = opts.timeoutMs;
        this.now = opts.now;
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
     * @returns {any} token do selektywnego discard po lokalnym odrzuceniu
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
     * @returns {boolean} true tylko przy dokladnie jednym dopasowaniu
     */
    matchEcho(echo) {
        this.prune();
        const recipient = String(echo.recipient).trim().toLowerCase();
        const payload = String(echo.payload).trim();
        const hits = [];
        // autokorekta gry (opcja postaci): echo bywa konczone zdaniowa kropka,
        // ktorej armor base32 nigdy nie nosi — porownanie dopuszcza jedna
        // koncowa kropke po stronie echa dla kazdego nosnika. Bez tego
        // kropkowane echo nie zamykaloby korelacji i pozniejszy blad gry
        // poszedlby na niewlasciwa operacje.
        const dotted = payload.endsWith(".") ? payload.slice(0, -1) : payload;
        for (let i = 0; i < this.records.length; i += 1) {
            const record = this.records[i];
            if (record.bearer !== echo.bearer || record.recipient !== recipient) continue;
            let expected = record.payload;
            if (record.bearer === "telepatia" && !expected.endsWith(".")) expected += ".";
            if (record.payload !== payload && expected !== payload && record.payload !== dotted) continue;
            hits.push(i);
        }
        if (hits.length !== 1) return false;
        this.records.splice(hits[0], 1);
        return true;
    }

    /**
     * @param {string} bearer
     * @returns {any|null} operacja najstarszej oczekujacej komendy nosnika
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
 * Notka na ekran po stronie odbiorcy (zamiast linii szyfrogramu).
 * Swiadomie bez slowa "zaszyfrowana" - output.print laduje w logach sesji.
 * @param {string} sender imie nadawcy z regexa gry
 * @returns {string}
 */
export function noticeIncoming(sender) {
    return String(sender) + " szepcze do Ciebie tajemniczą wiadomość";
}

/**
 * Notka na ekran po stronie nadawcy (zamiast ech szyfrogramu).
 * @param {string} genitive dopelniacz z regexa gry ("Szepczesz do X:")
 * @returns {string}
 */
export function noticeEcho(genitive) {
    return "Szepczesz do " + String(genitive) + " tajemniczą wiadomość";
}

/**
 * Notka na ekran po stronie odbiorcy telepatii (zamiast linii
 * szyfrogramu). Osobna tresc niz noticeIncoming - gra sama nigdy nie
 * wypisuje "Telepatia od ...", wiec notka nie udaje linii gry.
 * @param {string} sender imie nadawcy (mianownik kontaktu)
 * @returns {string}
 */
export function noticeTelepathy(sender) {
    return "Telepatia od " + String(sender) + ": tajemnicza wiadomość";
}

/**
 * Notka na ekranie nadawcy po echut telepatii (zamiast echa
 * szyfrogramu "Myslisz do X: ..."). Nie udaje linii gry - gra zawsze
 * dopisuje dwukropek i tresc po "Myslisz do X:".
 * @param {string} genitive dopelniacz z regexa gry ("Myslisz do X:")
 * @returns {string}
 */
export function noticeTelepathyEcho(genitive) {
    return "Telepatia do " + String(genitive) + ": tajemnicza wiadomość";
}

/**
 * Notka przy odrzuceniu ramki telepatii z partCount > TELEPATHY_MAX_LINES
 * (obrona nosnika: telepatia niesie wylacznie przekazy 1-2 linie; wiecej
 * linii = podrobiony albo uszkodzony przekaz). Bez tresci ani struktury
 * szyfrogramu.
 * @param {string} sender mianownik nadawcy
 * @returns {string}
 */
export function noticeTelepathyInvalid(sender) {
    return "Telepatia od " + String(sender) + ": niezgodna wiadomość (zignorowano)";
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
 * Kanonizacja swiadomie wpisywanego tekstu kompozera. Usuwa wylacznie
 * koncowe biale znaki; poczatek i wnetrze pozostaja bajtowo nietkniete.
 * Surowe serializery komend oraz buildery ramek nie stosuja tej funkcji.
 * @param {string} value tresc kompozera
 * @returns {string}
 */
export function normalizeComposerText(value) {
    return String(value).replace(/\s+$/, "");
}

/**
 * Komenda szeptu klienta gry ("szepnij <celownik> <tresc>", pomoc gry:
 * szepnij <komu> - celownik, np. "szepnij andrzejowi"). Uzywana zarowno
 * dla szyfrogramu (payload z markerem) jak i dla jawnego szeptu
 * (checkbox "Szyfruj szepty" OFF).
 * @param {string} dative celownik odbiorcy
 * @param {string} payload tresc (jawna albo szyfrogram z markerem)
 * @returns {string}
 */
export function whisperCommand(dative, payload) {
    return "szepnij " + String(dative) + " " + String(payload);
}

/**
 * Komenda telepatii ("pomysl do <dopelniacz> <tresc>" - wzorzec
 * zweryfikowany na zywej grze). Gra potwierdza
 * echem "Myslisz do <Dopelniacz>: <tresc>." (kapitalizuje forme, dokleja
 * kropke) - dostarczenie sledzone jak przy szepcie.
 * @param {string} genitive dopelniacz odbiorcy
 * @param {string} payload tresc (jawna albo szyfrogram z markerem)
 * @returns {string}
 */
export function telepathyCommand(genitive, payload) {
    return "pomysl do " + String(genitive) + " " + String(payload);
}

// ===========================================================================
// ArkSzept v1 (spec: docs/ARKSZEPT-v1.md; historyczny draft: docs/WIRE-v2.md)
// — czysty dodatek; API v1 powyzej zostaje
// nietkniete do fazy F2e (przepiecie index.ts i czyste ciecie v1).
// ===========================================================================

/** Marker protokolu v2 na drucie (v1: 123ABC). */
export const MARKER2 = "123ABD";

/** Fragment opancerzenia <= 1800 znakow base32 (jak v1). */
// ArkSzept v1 pkt. 4: sufit komendy 3800 zn. (zmierzony limit wejsciowy
// Arkadii 4096 B z marginesem na celownik), fragment = 3736 zn. base32
// = 2335 B/linie (decyzja 15). WIRE-v2 mial 1800 - cesura protokolu.
export const CHUNK_SIZE = 3736;

// Typy ramek zewnetrznych (WIRE-v2 pkt. 4)
export const FRAME_PAIR_OFFER = 0x01;
export const FRAME_PAIR_ACCEPT = 0x02;
export const FRAME_MSG = 0x03;
export const FRAME_RESET_NOTIFY = 0x04;
export const FRAME_PAIR_REJECT = 0x05; // v3.2: jawne odrzucenie oferty (B6)

// Typy ramek wewnetrznych (plaintext wewnatrz MSG) — ArkSzept v1 pkt. 5:
// 0x03/0x04 zarezerwowane przez spec dla VOICE/IMAGE; TEXT_TIMED i DELETE
// (fale F9/F10, WIRE-v2) przenumerowane przy cesurze
export const INNER2_TEXT = 0x00;
export const INNER2_WIPE_HISTORY = 0x01;
export const INNER2_UNPAIR = 0x02;
export const INNER2_VOICE = 0x03;
export const INNER2_IMAGE = 0x04;
export const INNER2_TEXT_TIMED = 0x05;
export const INNER2_DELETE = 0x06;
export const INNER2_REACTION = 0x07;

// U6c: paleta reakcji (id = indeks, stabilna - protokol). Cele: licznik
// ramki MSG + epoka sesji po stronie UI (jak DELETE, F10)
export const REACTION_EMOJIS = ["👍", "👎", "❤️", "🙂", "🙁"];

// VoS (ArkSzept v1 pkt. 16): reguly twarde na drucie
// V2 (v1.8): sufit duration 30 000 ms (solo); multicast 10 s wymuszaja
// vos.js (VOICE_HARD_STOP_MS) i guard V5 w index.ts
export const VOICE_MAX_DURATION_MS = 30000;
export const VOICE_MAX_CAPTION_BYTES = 100; // pkt. 16.2
export const VOICE_MAX_BODY = 2305; // V3 dla tieru L=1: caption + bitstream (budzet linii 2335 - 30 B narzutu)
// v1.8 (fala W): budzet glosu per tier L (pkt 16.1): L x 2335 - 30 B;
// L z zakresu 1..6 (V1: partCount max 6). L=1 daje 2305 B = VOICE_MAX_BODY.
export const VOICE_TIER_MAX_LINES = 6; // V1 v1.8
export function voiceBudgetBytes(lines) {
    if (!Number.isInteger(lines) || lines < 1 || lines > VOICE_TIER_MAX_LINES) {
        throw new Error("VOICE: tier linii poza zakresem 1..6 (V1)");
    }
    return lines * 2335 - 30;
}
// 0-3 = Codec2 (3 = 700C, obslugiwany na drucie i przy dekodowaniu;
// nadawcza drabinka w vos.js wybiera wylacznie 0/1/2), 6 = Opus/diet;
// 4 = legacy Opus/WebM WYCIETY w 3.8.0
// (decyzja ownera 2026-09-27: zero kompatybilnosci wstecznej, brak
// userow) - ramki codec_id 4 traktowane jak nieznany kodek;
// 5 zarezerwowane pod MELP (nie wdrozone)
export const VOICE_KNOWN_CODECS = [0, 1, 2, 3, 6];

/**
 * msgId na drucie: 3 znaki base32 = dolne 15 bitow licznika wiadomosci
 * (WIRE-v2 pkt. 3.1). Ramki spoza sesji (PAIR_*, RESET_NOTIFY) uzywaja
 * stalego "AAA".
 * @param {number} counter licznik wiadomosci (0..2^53-1)
 * @returns {string}
 */
export function msgIdFromCounter(counter) {
    const n = counter & 0x7fff;
    return ALPHA[(n >> 10) & 31] + ALPHA[(n >> 5) & 31] + ALPHA[n & 31];
}

// ---------------------------------------------------------------------------
// X25519 (RFC 7748) — port 1:1 referencji docs/f0-spike/x25519.lua
// (16 limbow po 16 bitow; arytmetyka na double <= 2^53, jak w Lua 5.1;
// referencja zweryfikowana na wektorach RFC 7748 pkt. 6.1, F0: GO).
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
    // n: 32 bajty little-endian -> 16 limbow 16-bit
    for (let i = 0; i < 16; i++) {
        o[i] = n[2 * i] + n[2 * i + 1] * 256;
    }
}

// Lua 5.1: operator % to modulo prawdziwe (znak dzielnika), JS % to fmod
// (znak dzielnej). W pack25519 odejmowanie daje ujemne limby, wiec port
// musi uzyc modulu prawdziwego — inaczej wynik rozni sie od referencji.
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
 * @param {Uint8Array} scalar 32 bajty
 * @param {Uint8Array} point 32 bajty
 * @returns {Uint8Array}
 */
export function x25519(scalar, point) {
    if (scalar.length !== 32 || point.length !== 32) {
        throw new Error("x25519: skalar i punkt musza miec po 32 bajty");
    }
    const q = new Uint8Array(32);
    scalarmult(q, scalar, point);
    return q;
}

/**
 * Klucz publiczny X25519 dla danego prywatnego (scalarmult z baza 9).
 * @param {Uint8Array} scalar 32 bajty
 * @returns {Uint8Array}
 */
export function x25519Base(scalar) {
    if (scalar.length !== 32) {
        throw new Error("x25519Base: skalar musi miec 32 bajty");
    }
    const q = new Uint8Array(32);
    scalarmult(q, scalar, BASE_POINT);
    return q;
}

// ---------------------------------------------------------------------------
// Ramki zewnetrzne (WIRE-v2 pkt. 4)
// ---------------------------------------------------------------------------

/**
 * Caps (ArkSzept v1 pkt. 5): bit0 VoS, bit1 IoS, bit2 IoS-AVIF,
 * bit3 VoS-Opus (legacy WebM), bit4 reakcje (U6c), bit5 VoS-Opus-diet;
 * bity 6-7 zarezerwowane - nadawca zeruje.
 */
function checkCaps(caps) {
    // bity 0-3: VoS/IoS/IoS-AVIF/VoS-Opus (spec); bit4: reakcje (U6c,
    // korekta specu); bit5: diet container (W6 2026-09-26);
    // bity 6-7 zarezerwowane - nadawca zeruje
    if (!Number.isInteger(caps) || caps < 0 || caps > 0x3f) {
        throw new Error("caps: bajt mozliwosci 0x00-0x3F (bity 6-7 zerowane)");
    }
}

/**
 * PAIR_OFFER (v3): 0x01 || pub(32B) || caps(1B).
 * @param {Uint8Array} pub 32 bajty
 * @param {number} caps bajt mozliwosci (0x00-0x0F)
 * @returns {Uint8Array}
 */
export function buildPairOfferFrame(pub, caps) {
    if (pub.length !== 32) throw new Error("PAIR_OFFER: pub musi miec 32 bajty");
    checkCaps(caps);
    const f = new Uint8Array(34);
    f[0] = FRAME_PAIR_OFFER;
    f.set(pub, 1);
    f[33] = caps;
    return f;
}

/**
 * PAIR_ACCEPT (v3): 0x02 || pub(32B) || echo(8B) || caps(1B).
 * echo = pierwsze 8B pubu akceptowanej oferty (routing, nie krypto).
 * @param {Uint8Array} pub 32 bajty
 * @param {Uint8Array} echo 8 bajtow
 * @param {number} caps bajt mozliwosci (0x00-0x0F)
 * @returns {Uint8Array}
 */
export function buildPairAcceptFrame(pub, echo, caps) {
    if (pub.length !== 32) throw new Error("PAIR_ACCEPT: pub musi miec 32 bajty");
    if (echo.length !== 8) throw new Error("PAIR_ACCEPT: echo musi miec 8 bajtow");
    checkCaps(caps);
    const f = new Uint8Array(42);
    f[0] = FRAME_PAIR_ACCEPT;
    f.set(pub, 1);
    f.set(echo, 33);
    f[41] = caps;
    return f;
}

/**
 * MSG: 0x03 || licznik(8B BE) || ct || tag(16B).
 * Licznik: bez znaku, <= Number.MAX_SAFE_INTEGER (2^53-1). Nadawca odmawia
 * wysylki powyzej — to limit silniejszy niz specyfikacyjne 2^63
 * (WIRE-v2 pkt. 5.4), wiec zgodny.
 * @param {number} counter
 * @param {Uint8Array} ctTag ciphertext || tag GCM
 * @returns {Uint8Array}
 */
export function buildMsgFrame(counter, ctTag) {
    if (!Number.isSafeInteger(counter) || counter < 0) {
        throw new Error("MSG: licznik musi byc nieujemna liczba calkowita <= 2^53-1");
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
 * RESET_NOTIFY: 0x04, pusta (jawna — wysylana, gdy kluczy NIE MA).
 * @returns {Uint8Array}
 */
export function buildResetNotifyFrame() {
    return new Uint8Array([FRAME_RESET_NOTIFY]);
}

/**
 * PAIR_REJECT (v3.2): 0x05, pusta — jawne odrzucenie oferty parowania.
 * @returns {Uint8Array}
 */
export function buildPairRejectFrame() {
    return new Uint8Array([FRAME_PAIR_REJECT]);
}

/**
 * WIPE_HISTORY (ramka wewnetrzna): 1 bajt 0x01. Historia obu stron,
 * klucze nietkniete (semantyka v1). Bez reqId w przeciwienstwie do v1.
 * @returns {Uint8Array}
 */
export function buildWipeHistoryInner() {
    return new Uint8Array([INNER2_WIPE_HISTORY]);
}

/**
 * UNPAIR (ramka wewnetrzna): 1 bajt 0x02. Material kluczowy kasowany
 * po obu stronach; historia nietknieta.
 * @returns {Uint8Array}
 */
export function buildUnpairInner() {
    return new Uint8Array([INNER2_UNPAIR]);
}

/** Najdluzszy dozwolony czas zycia znikajacej wiadomosci (1 h). */
export const TIMED_TEXT_MAX_TTL_SEC = 3600;

/**
 * TEXT_TIMED (ramka wewnetrzna): 0x05 + ttl 4B uint32 BE (sekundy)
 * + tresc UTF-8. Znikajaca wiadomosc: odbiorca widzi placeholder do
 * klikniecia, odliczanie startuje od odczytania (warstwa UI).
 * ttl musi byc w zakresie 1..TIMED_TEXT_MAX_TTL_SEC.
 * @param {number} ttlSec czas zycia w sekundach
 * @param {string} text tresc
 * @returns {Uint8Array}
 */
export function buildTextTimedInner(ttlSec, text) {
    if (!Number.isSafeInteger(ttlSec) || ttlSec < 1 || ttlSec > TIMED_TEXT_MAX_TTL_SEC) {
        throw new Error("TEXT_TIMED: TTL poza zakresem 1..3600");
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
 * DELETE (ramka wewnetrzna): 0x04 + count u8 + N x 4B uint32 BE liczniki
 * wiadomosci do usuniecia u odbiorcy. Odbiorca zamienia wpis na nagrobek;
 * brak wpisu lub inna epoka sesji = po cichu ignorowane (idempotentne).
 * @param {number[]} counters liczniki wiadomosci (1..64, kazdy <= 2^32-1)
 * @returns {Uint8Array}
 */
export function buildDeleteInner(counters) {
    if (!Array.isArray(counters) || counters.length === 0) {
        throw new Error("DELETE: pusta lista licznikow");
    }
    if (counters.length > DELETE_MAX_COUNTERS) {
        throw new Error("DELETE: maksymalnie 64 liczniki w jednej ramce");
    }
    for (const n of counters) {
        if (!Number.isSafeInteger(n) || n < 0 || n > 0xffffffff) {
            throw new Error("DELETE: licznik poza zakresem uint32");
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
 * VOICE (ramka wewnetrzna, ArkSzept v1 pkt. 16.2):
 * 0x03 || codec_id(1) || duration_ms(2 LE) || caption_len(1) || caption || bitstream.
 * Reguly twarde (pkt. 16.3): V2 duration <= 10 000 ms, V3 caption +
 * bitstream <= 2305 B - nadawca gwarantuje konstrukcyjnie (drabinka 16.5);
 * V1 (partCount = 1) i V4 (caps bit0) pilnowane poza ta funkcja.
 * @param {number} codecId 0-3 Codec2, 6 Opus/diet
 * @param {number} durationMs dlugosc mowy po trimie (1..30000; multicast
 *   10 s pilnuje vos.js / guard V5)
 * @param {Uint8Array} caption UTF-8, <= 100 B (0 = brak podpisu)
 * @param {Uint8Array} bitstream
 * @param {number} [budgetBytes] budzet V3 (domyslnie VOICE_MAX_BODY = tier 1 linii)
 * @returns {Uint8Array}
 */
export function buildVoiceInner(codecId, durationMs, caption, bitstream, budgetBytes = VOICE_MAX_BODY) {
    if (!VOICE_KNOWN_CODECS.includes(codecId)) {
        throw new Error("VOICE: codec_id nieznany (0-3 Codec2, 6 Opus/diet)");
    }
    if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > VOICE_MAX_DURATION_MS) {
        throw new Error("VOICE: duration_ms poza zakresem 1..30000 (V2)");
    }
    if (caption.length > VOICE_MAX_CAPTION_BYTES) {
        throw new Error("VOICE: caption > 100 B (pkt. 16.2)");
    }
    if (caption.length + bitstream.length > budgetBytes) {
        throw new Error("VOICE: caption + bitstream > budzetem tieru (V3)");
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
 * Parser rekordu VOICE (strona odbiorcza). Odrzuca (null): rekord
 * strukturalnie uszkodzony, duration > 30 000 (V2 v1.8), caption_len
 * niespojny z dlugoscia, codec_id spoza znanych.
 * @param {Uint8Array} inner plaintext wewnatrz MSG (z bajtem typu)
 * @returns {null | {codecId: number, durationMs: number,
 *   caption: Uint8Array, bitstream: Uint8Array}}
 */
export function parseVoiceInner(inner) {
    if (inner.length < 5 + 0 + 1) return null; // typ + codec + dur + cap_len + min. 1 B bitstreamu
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
// IoS (ArkSzept v1 pkt. 15): ramka wewnetrzna IMAGE
// ---------------------------------------------------------------------------

// I4: whitelist formatow; na drucie realnie avif(3)/webp(0) — jpeg/png
// (1/2) tylko jako wejscie re-encode, ale parser je akceptuje (obrona
// glebokosci nie odrzuca poprawnych ramek innych implementacji)
export const IMAGE_KNOWN_FORMATS = [0, 1, 2, 3];
export const IMAGE_MAX_DIM_WIRE = 1024; // I3
export const IMAGE_CAPTION_MAX_BYTES_WIRE = 100; // pkt. 15.2

/**
 * REACTION (U6c): 0x07 || emoji_id(1) || counter(4B BE) || [dir(1)].
 * dir=0/1 oznacza out/in po stronie reagujacego i rozstrzyga kolizje
 * niezaleznych licznikow kierunkow. Format 6 B bez dir pozostaje czytelny.
 * Toggle (ta sama emotka = zdjecie) obsluguje UI. Odbiorca NIGDY nie odpowiada.
 * @param {number} emojiId 0..REACTION_EMOJIS.length-1
 * @param {number} counter licznik ramki MSG celu (uint32)
 * @param {"out"|"in"} [dir] kierunek wpisu po stronie reagujacego
 * @returns {Uint8Array}
 */
export function buildReactionInner(emojiId, counter, dir) {
    if (!Number.isInteger(emojiId) || emojiId < 0 || emojiId >= REACTION_EMOJIS.length) {
        throw new Error("REACTION: emoji_id poza paleta");
    }
    if (!Number.isSafeInteger(counter) || counter < 0 || counter > 0xffffffff) {
        throw new Error("REACTION: counter poza zakresem uint32");
    }
    if (dir !== undefined && dir !== "out" && dir !== "in") {
        throw new Error("REACTION: kierunek poza zakresem");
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
 * IMAGE (ArkSzept v1 pkt. 15.2 + rozszerzenie TTL z fali U5):
 * 0x04 || format(1) || width(2 LE) || height(2 LE) || ttl_flag(1)
 *      || [ttl_sec(4 BE) gdy flag] || caption_len(1) || caption || bytes.
 * Rozszerzenie TTL: spec 15.6 pkt 3 każe stosowac TTL jak tekst, ale ramka
 * ze specu nie ma pola czasu - korekta z U5 (protokol v3, cesura).
 * I1 (partCount <= 6) pilnowane przez budzet w ios.js; I2 cooldown w UI.
 */
export function buildImageInner({ format, width, height, ttlSec, caption, bytes }) {
    if (!IMAGE_KNOWN_FORMATS.includes(format)) {
        throw new Error("IMAGE: format poza whitelist (I4)");
    }
    if (!Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width > IMAGE_MAX_DIM_WIRE || height > IMAGE_MAX_DIM_WIRE) {
        throw new Error("IMAGE: wymiary poza 1..1024 (I3)");
    }
    if (ttlSec !== null && (!Number.isSafeInteger(ttlSec) || ttlSec < 1 || ttlSec > 0xffffffff)) {
        throw new Error("IMAGE: ttlSec poza zakresem uint32");
    }
    if (caption.length > IMAGE_CAPTION_MAX_BYTES_WIRE) {
        throw new Error("IMAGE: caption > 100 B (pkt. 15.2)");
    }
    if (bytes.length === 0) {
        throw new Error("IMAGE: puste bajty obrazu");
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
 * Parser rekordu IMAGE (strona odbiorcza). null przy: uszkodzonym
 * naglowku, formacie reserved (128+), dims >1024 (I3), ttl_flag innym
 * niz 0/1, caption_len niespojnym, pustych bajtach obrazu.
 */
export function parseImageInner(inner) {
    if (inner.length < 9) return null; // naglowek + min. 1 B obrazu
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
    if (capLen > IMAGE_CAPTION_MAX_BYTES_WIRE) return null; // pkt. 15.2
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
 * Parsuje zlozona ramke v3 (po base32-decode). Twarda cesura: ramki PAIR
 * bez bajtu caps (33 B / 41 B, format WIRE-v2) sa odrzucane (null).
 * @param {Uint8Array} bytes
 * @returns {null | {type: "offer", pub: Uint8Array, caps: number}
 *   | {type: "accept", pub: Uint8Array, echo: Uint8Array, caps: number}
 *   | {type: "msg", counter: number, ctTag: Uint8Array}
 *   | {type: "reset"}
 *   | {type: "reject"}} null gdy ramka niepoprawna.
 */
export function parseFrame2(bytes) {
    if (bytes.length === 0) return null;
    const type = bytes[0];
    if (type === FRAME_PAIR_OFFER) {
        if (bytes.length !== 34) return null; // cesura: 33 B (WIRE-v2) odrzucane
        return { type: "offer", pub: bytes.slice(1, 33), caps: bytes[33] };
    }
    if (type === FRAME_PAIR_ACCEPT) {
        if (bytes.length !== 42) return null; // cesura: 41 B (WIRE-v2) odrzucane
        return { type: "accept", pub: bytes.slice(1, 33), echo: bytes.slice(33, 41), caps: bytes[41] };
    }
    if (type === FRAME_MSG) {
        if (bytes.length < 1 + 8 + 16) return null; // min. pusty ct + tag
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
// Opancerzenie: ramka -> linie szeptu; naglowek linii (strona odbiorcza)
// ---------------------------------------------------------------------------

/**
 * Opancerza bajty ramki w linie szeptu v2:
 * MARKER2 + msgId + enc2(partIdx) + enc2(partCount) + fragment base32,
 * fragment <= CHUNK_SIZE (WIRE-v2 pkt. 3.1).
 * @param {Uint8Array} frameBytes
 * @param {string} msgId 3 znaki alfabetu base32 ("AAA" dla ramek spoza sesji)
 * @returns {string[]} payloady kolejnych szeptow
 */
export function armorPayload(frameBytes, msgId) {
    if (typeof msgId !== "string" || msgId.length !== 3) {
        throw new Error("armorPayload: msgId musi miec 3 znaki");
    }
    if (NON_ALPHA_RE.test(msgId)) {
        throw new Error("armorPayload: msgId spoza alfabetu base32");
    }
    NON_ALPHA_RE.lastIndex = 0;
    const b32 = base32Encode(frameBytes);
    const partCount = Math.max(1, Math.ceil(b32.length / CHUNK_SIZE));
    if (partCount > MAX_PARTS) throw new Error("armorPayload: ramka za dluga");
    const lines = [];
    for (let i = 1; i <= partCount; i++) {
        const frag = b32.slice((i - 1) * CHUNK_SIZE, i * CHUNK_SIZE);
        lines.push(MARKER2 + msgId + enc2(i) + enc2(partCount) + frag);
    }
    return lines;
}

/**
 * Estymata arytmetyczna liczby linii przekazu (UI-v3 pkt 7.1, fala U2):
 * rozmiar plaintextu + staly narzut ramki + zaokraglenie kubelkowe base32.
 * Ramka MSG: 9B naglowek (typ + licznik u64) + inner (1B typ [+ 4B ttl]
 * + tresc) + 16B tag GCM (nonce z licznika - zero bajtow na drucie);
 * b32 = ceil(8n/5); linie = ceil(b32 / CHUNK_SIZE).
 * Deterministyczna i dokladna (wektory: tests/wire-estimate.test.mjs).
 * NIGDY przez seal() - estymata nie moze konsumowac licznika sesji.
 * @param {number} textBytes rozmiar plaintextu w bajtach UTF-8
 * @param {boolean} timed ramka TEXT_TIMED (TTL wlaczone)
 * @returns {number} liczba linii szeptu na drucie
 */
export function estimateInnerLines(innerBytes) {
    if (!Number.isSafeInteger(innerBytes) || innerBytes < 0) {
        throw new Error("estimateInnerLines: nieprawidlowa dlugosc inner");
    }
    const frame = 9 + innerBytes + 16;
    const b32 = Math.ceil((frame * 8) / 5);
    return Math.max(1, Math.ceil(b32 / CHUNK_SIZE));
}

export function estimateMsgLines(textBytes, timed) {
    return estimateInnerLines((timed ? 5 : 1) + textBytes);
}

/**
 * Parsuje tekst szeptu jako naglowek fragmentu v2 (marker 123ABD).
 * Marker v1 (123ABC) zwraca kind "none" — protokoly rozdzielone na drucie.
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
// Krypto sesji v2: HKDF-SHA256 (RFC 5869) na HMAC + AES-256-GCM
// (WIRE-v2 pkt. 5, 8). Async, bo domyslny adapter (WebCrypto) jest async.
// Prymitywy za wspolnym interfejsem `crypt` - seam pod platformy bez
// WebCrypto: opts.crypt w maszynie / sesji / puli albo setDefaultCrypt()
// dla funkcji eksportowanych. Bez wstrzykniecia dziala domyslny adapter
// WebCrypto (zachowanie bajt-w-bajt zgodne z kodem sprzed seamu).
// ---------------------------------------------------------------------------

function strBytes(s) {
    return new TextEncoder().encode(s);
}

let defaultCrypt = createWebCryptoCrypt();

/**
 * Podmiana domyslnej implementacji krypto dla funkcji eksportowanych
 * (wywolywanych bez jawnego opts.crypt). Uzywac tylko w testach/alternatywnych
 * srodowiskach; instancje (maszyna/sesja/pula) preferuja opts.crypt.
 * @param {object} crypt {hmacSha256, aesGcmEncrypt, aesGcmDecrypt, sha256}
 */
export function setDefaultCrypt(crypt) {
    defaultCrypt = crypt;
}

/**
 * Domyslny adapter krypto: WebCrypto. Sekwencje crypto.subtle identyczne
 * z kodem sprzed wprowadzenia seamu - zero zmian zachowania na www.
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
         * @param {Uint8Array} rawKey 32B klucz AES-256
         * @param {Uint8Array} iv 12B nonce GCM
         * @param {Uint8Array} aad dodatkowe dane uwierzytelniane
         * @param {Uint8Array} plaintext
         * @returns {Promise<Uint8Array>} ct || tag(16B) jak w ramce
         */
        async aesGcmEncrypt(rawKey, iv, aad, plaintext) {
            const key = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt"]);
            const ct = await crypto.subtle.encrypt(
                { name: "AES-GCM", iv, additionalData: aad }, key, plaintext);
            return new Uint8Array(ct); // WebCrypto dokleja tag na koncu
        },
        /**
         * @param {Uint8Array} rawKey 32B klucz AES-256
         * @param {Uint8Array} iv 12B nonce GCM
         * @param {Uint8Array} aad dodatkowe dane uwierzytelniane
         * @param {Uint8Array} ctTag ct || tag(16B)
         * @returns {Promise<Uint8Array|null>} plaintext albo null przy zlym tagu
         */
        async aesGcmDecrypt(rawKey, iv, aad, ctTag) {
            try {
                const key = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["decrypt"]);
                const pt = await crypto.subtle.decrypt(
                    { name: "AES-GCM", iv, additionalData: aad }, key, ctTag);
                return new Uint8Array(pt);
            } catch {
                return null; // OperationError = nieudana weryfikacja GCM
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
 * HKDF-Extract(salt, ikm) = HMAC-SHA256(salt, ikm) — RFC 5869 pkt. 2.2.
 * @param {Uint8Array} salt
 * @param {Uint8Array} ikm
 * @param {object} [crypt] adapter krypto (domyslnie WebCrypto)
 * @returns {Promise<Uint8Array>} PRK (32B)
 */
export async function hkdfExtract2(salt, ikm, crypt = defaultCrypt) {
    return crypt.hmacSha256(salt, ikm);
}

/**
 * HKDF-Expand(PRK, info, L) — RFC 5869 pkt. 2.3.
 * @param {Uint8Array} prk 32 bajty
 * @param {Uint8Array} info
 * @param {number} length 1..8160 (255 blokow SHA-256)
 * @param {object} [crypt] adapter krypto (domyslnie WebCrypto)
 * @returns {Promise<Uint8Array>}
 */
export async function hkdfExpand2(prk, info, length, crypt = defaultCrypt) {
    if (!Number.isInteger(length) || length < 1 || length > 255 * 32) {
        throw new Error("HKDF-Expand: dlugosc musi byc w zakresie 1..8160 (255 blokow)");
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
 * Wyprowadzenie kluczy sesji (WIRE-v2 pkt. 5.2). Role kierunkowe z porzadku
 * leksykograficznego pubow — deterministycznie, odporne na wyscigi.
 * @param {Uint8Array} privOwn 32B
 * @param {Uint8Array} pubOwn 32B
 * @param {Uint8Array} pubPeer 32B
 * @param {object} [crypt] adapter krypto (domyslnie WebCrypto)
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
    const prk = await hkdfExtract2(new Uint8Array(32), shared, crypt); // sol = 32 zera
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
 * Liczby weryfikacyjne SAS (WIRE-v2 pkt. 8): fp8 -> 4 grupy po 4 cyfry
 * (u16BE mod 10000, zero-padding), porownywane poza gra.
 * @param {Uint8Array} fp8 8 bajtow
 * @returns {string} np. "9556 1742 8281 4921"
 */
export function sasFromFp8(fp8) {
    if (fp8.length !== 8) throw new Error("SAS: fp8 musi miec 8 bajtow");
    const groups = [];
    for (let i = 0; i < 4; i++) {
        const u16 = fp8[2 * i] * 256 + fp8[2 * i + 1];
        groups.push(String(u16 % 10000).padStart(4, "0"));
    }
    return groups.join(" ");
}

/**
 * Nonce GCM: 12B = licznik jako 96-bitowa liczba big-endian (pkt. 5.3).
 * @param {number} counter 0..2^53-1
 * @returns {Uint8Array}
 */
export function nonceFromCounter2(counter) {
    if (!Number.isSafeInteger(counter) || counter < 0) {
        throw new Error("nonce: licznik musi byc nieujemna liczba calkowita <= 2^53-1");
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
 * AAD GCM: 0x02 || 0x03 || licznik(8B BE) (pkt. 5.3).
 * @param {number} counter 0..2^53-1
 * @returns {Uint8Array}
 */
export function aadFromCounter2(counter) {
    const nonce12 = nonceFromCounter2(counter); // wspolna walidacja licznika
    const aad = new Uint8Array(10);
    aad[0] = 0x02;
    aad[1] = 0x03;
    aad.set(nonce12.slice(4), 2); // ostatnie 8B licznika BE
    return aad;
}

/**
 * Szyfrowanie MSG: AES-256-GCM kluczem kierunkowym, nonce z licznika,
 * AAD jak wyzej (WIRE-v2 pkt. 5.3). Zwraca ct || tag(16B) jak w ramce.
 * @param {Uint8Array} kSend 32B
 * @param {number} counter
 * @param {Uint8Array} inner ramka wewnetrzna (plaintext)
 * @param {object} [crypt] adapter krypto (domyslnie WebCrypto)
 * @returns {Promise<Uint8Array>}
 */
export async function encryptMsg2(kSend, counter, inner, crypt = defaultCrypt) {
    // adapter dostaje surowe prymitywy; logika nonce/AAD zostaje w rdzeniu
    return crypt.aesGcmEncrypt(
        kSend, nonceFromCounter2(counter), aadFromCounter2(counter), inner);
}

/**
 * Deszyfrowanie MSG. Zwraca plaintext ramki wewnetrznej albo null przy
 * zlym tagu / zlym kluczu / zlym liczniku — sciezki desync (pkt. 5.6, 12).
 * @param {Uint8Array} kRecv 32B
 * @param {number} counter
 * @param {Uint8Array} ctTag ct || tag(16B)
 * @param {object} [crypt] adapter krypto (domyslnie WebCrypto)
 * @returns {Promise<Uint8Array|null>}
 */
export async function decryptMsg2(kRecv, counter, ctTag, crypt = defaultCrypt) {
    return crypt.aesGcmDecrypt(
        kRecv, nonceFromCounter2(counter), aadFromCounter2(counter), ctTag);
}

/**
 * Limit twardego boundu kosztu odtworzenia lancucha po stronie odbiorcy
 * (ARKSZEPT-v2.md pkt 6.7.6): ponad MAX_SKIP krokow SHA256 — odrzut ramki.
 */
export const MAX_SKIP = 4096;

/** Ostatni counter, ktory miesci sie w polach DELETE/REACTION (uint32). */
export const MAX_SEND_COUNTER = 0xffffffff;

/**
 * Ratchet symetryczny (ARKSZEPT-v2 pkt 6.7.1): steps-krotne zastosowanie
 * SHA256 do klucza (k_{n+1} = SHA256(k_n)). Funkcja czysta i bezstanowa —
 * bez limitu (limit MAX_SKIP egzekwuje Session2.open przed wywolaniem),
 * bez wiedzy o licznikach. Pierwsza wiadomosc kierunku (licznik 0)
 * uzywa k_0 = klucza z deriveSessionKeys2 — bit-identycznosc z v1 (6.8.7).
 * @param {Uint8Array} key 32B klucz biezacy
 * @param {number} steps >= 0, calkowite; 0 = identycznosc
 * @param {object} [crypt] adapter krypto (domyslnie WebCrypto)
 * @returns {Promise<Uint8Array>} klucz steps krokow dalej w lancuchu
 */
export async function ratchetForward(key, steps, crypt = defaultCrypt) {
    if (!Number.isSafeInteger(steps) || steps < 0) {
        throw new Error("ratchet: liczba krokow musi byc nieujemna liczba calkowita");
    }
    let k = key;
    for (let i = 0; i < steps; i++) k = await crypt.sha256(k);
    return k;
}

// ---------------------------------------------------------------------------
// Sesja MSG v2 (WIRE-v2 pkt. 5.4-5.6, 11): twarde liczniki, zapis przed
// wysylka, okno grace na stary klucz odbiorczy (RAM, glebokosc 1, 120 s).
// Czysta logika — storage i timery wstrzykiwane przez adapter.
// ---------------------------------------------------------------------------

const GRACE_MS = 120 * 1000;

export class Session2 {
    /**
     * @param {object} opts
     * @param {Uint8Array|null} opts.kSend klucz wysylkowy (null = sesja zamknieta)
     * @param {Uint8Array|null} opts.kRecv klucz odbiorczy
     * @param {number} [opts.nextSend=0] nastepny licznik wysylkowy (ze snapshotu)
     * @param {number} [opts.lastRecv=-1] ostatnio zaakceptowany licznik odbiorczy
     * @param {(snapshot: object) => boolean} opts.persist zapis stanu; false = awaria
     * @param {(cb: () => void, ms: number) => any} [opts.setTimeoutFn]
     * @param {(id: any) => void} [opts.clearTimeoutFn]
     * @param {number} [opts.graceMs] dlugosc okna grace (testy)
     * @param {object} [opts.crypt] adapter krypto {hmacSha256, aesGcmEncrypt,
     *   aesGcmDecrypt, sha256} — domyslnie WebCrypto
     * @param {(epoch: number) => void} [opts.onEpochChange] uniewaznia zasoby starej epoki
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

    /** Jedna kolejka operacji sesji; epoka uniewaznia stare kontynuacje. */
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

    /** @returns {boolean} false = awaria zapisu (grace NIGDY nie jest persistowane) */
    persist() {
        return this.persistFn(this.snapshot()) !== false;
    }

    /**
     * Zaszyfruj i zbuduj ramke MSG. Ratchet v2 (ARKSZEPT-v2 pkt 6.7.4):
     * szyfrowanie kluczem kSend (k_{nextSend}), potem advance klucza
     * (kSend <- SHA256(kSend)) i licznika, ZAPIS przed wysylka; awaria
     * zapisu cofa oba pola i przerywa wysylke (reguly 6.4 v1 + 6.8.4 v2).
     * @param {Uint8Array} inner ramka wewnetrzna
     * @returns {Promise<{ok: true, frame: Uint8Array} | {ok: false, reason: string}>}
     */
    seal(inner) {
        return this.enqueue(async (epoch) => {
            if (!this.active) return { ok: false, reason: "sesja zamknieta" };
            // DELETE/REACTION adresuja cele uint32. Po zużyciu ostatniego
            // countera nie wolno zawinac identyfikatora ani wykonac kolejnego
            // AES. Reset jest mozliwy wylacznie przez swiadome nowe parowanie.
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
                this.kSend = kSend; // nic nie wyslano — klucz i licznik wolne
                this.nextSend = counter;
                return { ok: false, reason: "awaria zapisu stanu — wysylka przerwana" };
            }
            return { ok: true, frame: buildMsgFrame(counter, ctTag) };
        });
    }

    /**
     * Odszyfruj ramke MSG z ratchetem v2 (ARKSZEPT-v2 pkt 6.7.5): dup
     * wylacznie po liczniku (counter <= lastRecv → dup, bez deszyfracji,
     * regula 6.8.3); luka steps = counter - max(lastRecv, 0) nadrobiona
     * ratchetForward, ponad MAX_SKIP → badtag (6.7.6); klucz kRecv trzyma
     * klucz ostatnio zaakceptowanego licznika (dla lastRecv = -1: k_0),
     * wiec dla lastRecv >= 0 kroki = counter - lastRecv, a na starcie
     * lancucha = counter. Commit stanu wylacznie po zweryfikowanym tagu
     * (6.8.5). Przy zlym tagu — grace z wlasna koncowka lancucha (6.7.7),
     * wind forward RAM-only, bez zapisu.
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
                    this.persist(); // stan po akceptacji (pkt. 11)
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
                    // grace RAM-only: wind forward koncowki lancucha, bez zapisu
                    grace.kRecv = candidate;
                    grace.lastRecv = frame.counter;
                    return { kind: "ok", inner: pt, counter: frame.counter, via: "grace" };
                }
            }
            return { kind: "badtag" };
        });
    }

    /** Przenies biezacy klucz odbiorczy do grace (glebokosc 1, timer). */
    demoteRecvToGrace() {
        if (!this.kRecv) return;
        if (this.grace) this.clearTimeoutFn(this.grace.timerId); // glebokosc 1
        const kRecv = this.kRecv;
        const lastRecv = this.lastRecv;
        // token zamiast porownania kRecv: wind forward (6.7.7) podmienia
        // koncowke lancucha, ale okno grace zyje nadal do konca graceMs
        const token = {};
        const timerId = this.setTimeoutFn(() => {
            if (this.grace && this.grace.token === token) this.grace = null;
        }, this.graceMs);
        this.grace = { kRecv, lastRecv, timerId, token };
    }

    /**
     * Rotacja kluczy (re-pair): stary wysylkowy umiera natychmiast, stary
     * odbiorczy trafia do grace; liczniki od zera (pkt. 5.4).
     * @param {Uint8Array} kSend
     * @param {Uint8Array} kRecv
     * @param {boolean} [persist] false gdy kandydat zapisano przed zmiana RAM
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
     * Kasowanie kluczy (UNPAIR / RESET_NOTIFY): stary odbiorczy w grace,
     * zeby skrzyzowane ramki kontrolne doszly (pkt. 5.6). Wysylka juz
     * niemozliwa — inwariant 5.5: ramke UNPAIR buduje sie PRZED retireKeys.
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
// Maszyna stanow kontaktu v2 (WIRE-v2 pkt. 6, 7, 12): N/O/P, ceremonia
// parowania 2-ramkowego, LO-priority W SILNIKU, echo 8B, jedna wlasna oferta.
// Zero auto-send: metody rx* nigdy nie zwracaja ramek; ramke daja wylacznie
// swiadome kliki (clickPair/clickAccept/clickUnpair/clickResetNotify).
// Generator par kluczy, storage i timery wstrzykiwane przez adapter.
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
 * Jedyny schemat odczytu persistowanej maszyny. Wejsciem jest wynik
 * JSON.parse, a bajty dekoduje wstrzyknieta funkcja platformowa. Brak wersji
 * i peerCaps oznacza poprawny zapis sprzed v3; kazda inna migracja jest
 * odrzucana. Funkcja nie ma skutkow ubocznych i nigdy nie zwraca czesci stanu.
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
    if (!valid) throw new Error("EntropyPool2: nieprawidlowy snapshot");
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
     * @param {object} [opts.snapshot] stan z persist (restart)
     * @param {number} [opts.caps] wlasny bajt mozliwosci (ArkSzept v1 pkt. 5)
     * @param {object} [opts.crypt] adapter krypto {hmacSha256, aesGcmEncrypt,
     *   aesGcmDecrypt, sha256} — domyslnie WebCrypto (seam pod porty)
     * @param {(epoch: number) => void} [opts.onEpochChange] uniewaznia zasoby starej epoki
     */
    constructor(opts) {
        this.generateKeyPair = opts.generateKeyPair;
        this.persistFn = opts.persist;
        this.setTimeoutFn = opts.setTimeoutFn || ((cb, ms) => setTimeout(cb, ms));
        this.clearTimeoutFn = opts.clearTimeoutFn || ((id) => clearTimeout(id));
        this.crypt = opts.crypt || defaultCrypt;
        // v3: wlasne caps osadzane w ramkach PAIR_*, caps peera zapamietane
        // z oferty/akceptacji (persist w snapshocie)
        this.caps = opts.caps ?? 0;
        const snap = opts.snapshot;
        /** @type {"niesparowany"|"oczekuje"|"sparowany"} */
        this.state = snap ? snap.state : "niesparowany";
        this.verified = snap ? snap.verified : false;
        /** @type {{pub: Uint8Array, priv: Uint8Array}[]} najwyzej jedna wlasna oferta */
        this.pending = snap ? snap.pending.map((o) => ({ pub: o.pub, priv: o.priv })) : [];
        /** @type {Uint8Array|null} najswiezsza oferta od peera */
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
     * Klik "Sparuj" (tez re-pair w P): najwyzej jedna wlasna oferta oczekuje.
     * Kolejna wymaga swiadomego anulowania poprzedniej. Persist poprzedza
     * zwrocenie ramki; stara sesja dziala dalej.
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

    /** Swiadome, calkowicie lokalne anulowanie jedynej wlasnej oferty. */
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
     * Odebrana PAIR_OFFER. Nigdy nie odpowiada na drut — tylko notuje
     * i mowi UI, czy klik "Akceptuj" jest dozwolony.
     * @param {Uint8Array} pub
     * @returns {{kind: "offer", crossed: boolean, canAccept: boolean}}
     */
    rxOffer(pub, caps = 0) {
        this.incoming = pub;
        this.peerCaps = caps; // v3: mozliwosci peera z ramki oferty
        this.persist();
        if (this.state === "oczekuje" && this.pending.length > 0) {
            // skrzyzowane oferty: akceptowac wolno wylacznie stronie HI
            const ownPub = this.pending[this.pending.length - 1].pub;
            const hi = compareBytes(ownPub, pub) > 0;
            return { kind: "offer", crossed: true, canAccept: hi };
        }
        return { kind: "offer", crossed: false, canAccept: true };
    }

    /**
     * Klik "Akceptuj". W N: swiezy keypair. W O (skrzyzowanie): wolno tylko
     * stronie HI, PA nosi pub z wlasnej wiszacej oferty (nie swiezy keypair).
     * W P (re-pair request): swiezy keypair + rekey po wyslaniu PA.
     * Self-pair: silnik odmawia, zero ramki.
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
                // HI akceptuje skrzyzowana oferte pubem z wlasnej oferty.
                // Dopiero poprawny derive i ponowna walidacja wolno skonsumowac oferte.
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
                return { ok: false, reason: "self-pair zakazany" }; // zero ramki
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

    // Persist kandydata poprzedza rekey i konsumpcje oferty. Sukces nie moze
    // oznaczac sesji istniejacej wylacznie w RAM.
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
     * Odebrana PAIR_ACCEPT: echo dopasowuje oczekujaca oferte do jej privu.
     * Nieznane echo -> ignoruj. Self-pair (pub == pub oferty) -> ignoruj.
     * @param {Uint8Array} pub
     * @param {Uint8Array} echo 8 bajtow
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
            this.peerCaps = caps; // v3: mozliwosci peera z ramki akceptacji
            const wasRepaired = this.state === "sparowany";
            this.session.rekey(keys.kSend, keys.kRecv);
            this.fp8 = keys.fp8;
            this.state = "sparowany";
            this.verified = false; // re-pair kasuje flage po obu stronach
            this.persist();
            return { kind: wasRepaired ? "repaired" : "paired" };
        });
    }

    /**
     * Odebrana PAIR_REJECT: kasuje NADAWCE jego jedyna oczekujaca oferte.
     * Guard anty-spam: bez wiszacej oferty -> ignored, stan nietkniety.
     * Oferta PRZYCHODZACA (skrzyzowana) zostaje — strona HI moze akceptowac.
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
     * Rollback wlasnej oferty po bledzie wysylki (serwer: "Szepnij komu
     * co?" / brak celu na lokacji). Symetria z rxReject — zdejmuje jedyna
     * oczekujaca oferte; przy pustej kolejce w stanie oczekuje wraca do
     * niesparowanego. Stan sparowany nietkniety (oferta i tak juz domknieta
     * lub — w P — re-pair przechodzi przez osobna sciezke).
     * @returns {{kind: "rolled-back"|"ignored"}}
     */
    clickPairFailed() {
        const result = this.cancelPairOffer();
        return result.ok ? { kind: "rolled-back" } : { kind: "ignored" };
    }

    /**
     * Kasuje oferte przychodzaca (klik "Odrzuc" w banerze). Bez ramki
     * wysylanej — ramke PAIR_REJECT wysyla osobno doRejectClick.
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
     * Klik "Usun parowanie": przygotowuje szyfrowana ramke UNPAIR, ale nie
     * kasuje kluczy przed wynikiem swiadomego transportu. Blad seal/persist
     * zachowuje sesje. Po sukcesie transportu adapter wywoluje osobno
     * removePairingLocally(); ta sama metoda obsluguje usuniecie bez ramki.
     * @returns {Promise<{ok: true, frame: Uint8Array} | {ok: false, reason: string}>}
     */
    async clickUnpair() {
        if (!this.session.active) return { ok: false, reason: "sesja zamknieta" };
        const sealed = await this.session.seal(buildUnpairInner());
        if (!sealed.ok) return sealed;
        return { ok: true, frame: sealed.frame };
    }

    /** Swiadome lokalne usuniecie parowania: zero ramki i zero komend. */
    removePairingLocally() {
        if (!this.teardown()) return this.persistFailure();
        return { ok: true };
    }

    /**
     * Klik "Powiadom o resecie" (sciezka desync): jawny RESET_NOTIFY +
     * lokalne skasowanie stanu kontaktu.
     * @returns {{ok: true, frame: Uint8Array} | {ok: false, reason: string}}
     */
    clickResetNotify() {
        if (!this.teardown()) return this.persistFailure();
        return { ok: true, frame: buildResetNotifyFrame() };
    }

    /**
     * Odebrany RESET_NOTIFY: kasuje sesje (odbiorcza w grace) -> N.
     * W N to no-op.
     * @returns {{kind: "reset"|"noop"}}
     */
    rxResetNotify() {
        if (this.state === "niesparowany" && !this.session.active) return { kind: "noop" };
        this.teardown();
        return { kind: "reset" };
    }

    /**
     * Efekt ramki wewnetrznej na stan kontaktu (wywolywane przez adapter
     * po Session2.open). WIPE_HISTORY nie rusza kluczy (semantyka v1).
     * @param {Uint8Array} inner
     * @returns {{kind: "text", text: string, ttlSec?: number} | {kind: "wipe"} | {kind: "unpair"} | {kind: "delete", counters: number[]} | {kind: "unknown"}}
     */
    applyInner(inner) {
        if (inner.length === 0) return { kind: "unknown" };
        if (inner[0] === INNER2_VOICE) {
            // V2 (duration <= 10 s) i znane codec_id pilnuje parser; V1
            // (partCount = 1) pilnuje sciezka reassembly w index.ts
            const rec = parseVoiceInner(inner);
            if (!rec) return { kind: "unknown" };
            return { kind: "voice", voice: rec };
        }
        if (inner[0] === INNER2_IMAGE) {
            // I3/I4/walidacje strukturalne w parserze; I1 (partCount <= 6)
            // pilnuje sciezka reassembly w index.ts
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

    /** Klik "Zweryfikowano" po porownaniu SAS poza gra. */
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

    /** Wspolne czyszczenie: najpierw atomowy zapis, potem klucze w grace. */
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
        this.peerCaps = 0; // caps zyja z parowaniem; re-pair renegocjuje
        this.fp8 = null;
        return true;
    }
}

// ---------------------------------------------------------------------------
// Entropia: klucze prywatne pochodza wylacznie z CSPRNG
// (crypto.getRandomValues — odpowiednik /dev/urandom). Pula addytywna
// SHA-256 pozostaje samodzielnym narzedziem zgodnosci, nie jest fallbackiem
// keygenu. Zero losowosci per wiadomosc (nonce = licznik).
// math.random NIGDY nie jest zrodlem entropii (zakaz twardy, jak w Lua).
// ---------------------------------------------------------------------------

/** Minimalna liczba niezaleznych zdarzen czasowych przed pierwszym poborem. */
export const ENTROPY_MIN_EVENTS = 64;

/**
 * Pula entropii: addytywna, niedestrukcyjna, nieuzywana przez keygen.
 * Zdarzenie: pula = SHA-256(pula || skladnik). Pobor: SHA-256(pula ||
 * numer_poboru 8B BE) — unikalny i nie zmieniajacy puli. Stan (pula +
 * liczniki) persistowany per instalacja (pkt. 11).
 */
export class EntropyPool2 {
    /**
     * @param {object} opts
     * @param {(snapshot: object) => boolean} opts.persist
     * @param {object} [opts.snapshot] stan z persist (restart)
     * @param {object} [opts.crypt] adapter krypto (uzywa sha256);
     *   domyslnie WebCrypto
     */
    constructor(opts) {
        const snap = validateEntropyPoolSnapshot2(opts.snapshot);
        this.pool = snap ? snap.pool : new Uint8Array(32); // start: 32 zera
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
     * Dodaj skladnik (timing zdarzenia sieciowego, mash uzytkownika, ...).
     * Addytywnie: slabe zrodlo nie moze pogorszyc puli.
     * @param {Uint8Array} ingredient
     */
    async addEvent(ingredient) {
        this.pool = await this.crypt.sha256(concatBytes(this.pool, ingredient));
        this.events++;
        this.persist();
    }

    /**
     * Pobierz 32B. Odmowa (null) przed progiem ENTROPY_MIN_EVENTS.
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
        // A7: rotacja puli - bez tego kazdy draw pobiera z tej samej puli
        // i persistuje stan sprzed pobrania (kompromitacja wycieka z powrotem)
        this.pool = out;
        this.persist();
        return out;
    }
}

/**
 * Fabryka generateKeyPair dla ContactMachine2 — wylacznie CSPRNG adaptera.
 * Brak generatora, wyjatek, zly typ lub zla dlugosc przerywaja operacje.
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
        if (!(rb instanceof Uint8Array)) throw new Error("CSPRNG niedostepny");
        if (rb.length !== 32) throw new Error("CSPRNG musi zwrocic dokladnie 32 bajty");
        return { priv: rb, pub: x25519Base(rb) };
    };
}
