// ---------------------------------------------------------------------------
// sentlog.js - surowy dziennik wyslanych ramek (zero DOM, zero plugin API).
// Fala 4.7.0-dev.1: globalny bufor RAM-only z twardym capiem bajtowym.
// Rejestruje WYLACZNIE ramki, ktorych co najmniej jedna linia fizycznie
// poszla na drut (guard sentLines > 0 lezy po stronie wywolujacej).
// Parzystosc: www/src/arkadia_arkszept/sentlog.js (1:1).
// ---------------------------------------------------------------------------

/** Domyslny twardy cap bufora: 1 MB (wiadomosc glosowa ~75 kB zbroi base32). */
export const SENTLOG_CAP_BYTES = 1024 * 1024;

/**
 * Etykiety typow ramek (zgodne z parseFrame2 z wire.js). "unknown" =
 * ramka nierozpoznana (nie powinno sie zdarzyc — wysylka buduje ramki sama).
 */
export const SENTLOG_TYPE_LABELS = Object.freeze({
    offer: "Parowanie — oferta",
    accept: "Parowanie — akceptacja",
    reject: "Parowanie — odrzucenie",
    reset: "Reset sesji",
    msg: "Wiadomość",
    unknown: "Nieznany typ",
});

/**
 * @typedef {Object} SentLogEntry
 * @property {number} ts znacznik czasu (ms od epoki)
 * @property {string} contact nazwa kontaktu
 * @property {string} frameType typ ramki (offer/accept/reject/reset/msg/unknown)
 * @property {string} bearer efektywny nosnik ("szept" albo "telepatia")
 * @property {string} msgId identyfikator ramki na drucie
 * @property {string[]} lines dokladne linie armor poslane na drut
 * @property {boolean} partial true = wyslano tylko czesc linii ramki
 */

/**
 * Tworzy bufor dziennika.
 * @param {Object} [options]
 * @param {number} [options.capBytes] twardy cap bajtowy (domyslnie 1 MB)
 * @param {function(): number} [options.now] zegar (testy: deterministyczny)
 */
export function createSentLog(options) {
    const opts = options || {};
    const capBytes =
        Number.isFinite(opts.capBytes) && opts.capBytes > 0
            ? Math.floor(opts.capBytes)
            : SENTLOG_CAP_BYTES;
    const timeFn = typeof opts.now === "function" ? opts.now : () => Date.now();
    let list = [];
    let bytes = 0;

    // Szacunek rozmiaru wpisu: metadane + kazda linia armor. Szacunek ma
    // byc stabilny i tani — nie serializujemy JSON-em (koszt roslby z buforem).
    function entryBytes(e) {
        let n =
            96 +
            String(e.ts).length +
            e.contact.length +
            e.frameType.length +
            e.bearer.length +
            e.msgId.length +
            (e.partial ? 8 : 0);
        for (let i = 0; i < e.lines.length; i += 1) n += e.lines[i].length + 1;
        return n;
    }

    /**
     * Dopisuje wpis do bufora. Wpisy starsze niz potrzeba wypadaja od glowy,
     * dopoki suma nie zmiesci sie w capie. Wpis pojedynczo wiekszy od capa
     * zostaje jako jedyny (cap pilnuje sumy, nie odrzuca najswiezszego).
     * @param {Object} rec dane wpisu
     * @returns {SentLogEntry|null} zamrozony wpis albo null przy zlym rekordzie
     */
    function append(rec) {
        if (!rec || typeof rec !== "object") return null;
        const lines = Array.isArray(rec.lines) ? rec.lines.map(String) : [];
        const entry = Object.freeze({
            ts: typeof rec.ts === "number" ? rec.ts : timeFn(),
            contact: String(rec.contact || ""),
            frameType: String(rec.frameType || "unknown"),
            bearer: String(rec.bearer || ""),
            msgId: String(rec.msgId || ""),
            lines: Object.freeze(lines),
            partial: !!rec.partial,
        });
        const eb = entryBytes(entry);
        while (list.length > 0 && bytes + eb > capBytes) {
            const old = list.shift();
            bytes -= entryBytes(old);
        }
        list.push(entry);
        bytes += eb;
        return entry;
    }

    /**
     * Zwraca kopie listy wpisow (najstarszy pierwszy).
     * @param {string|null} [filterContact] filtr po nazwie kontakta
     * @returns {SentLogEntry[]}
     */
    function entries(filterContact) {
        if (filterContact === undefined || filterContact === null) return list.slice();
        const f = String(filterContact);
        return list.filter((e) => e.contact === f);
    }

    return Object.freeze({
        append,
        entries,
        clear() {
            list = [];
            bytes = 0;
        },
        get count() {
            return list.length;
        },
        get sizeBytes() {
            return bytes;
        },
        get capBytes() {
            return capBytes;
        },
    });
}
