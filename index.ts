import PluginApi, { PluginInfo, AnsiAwareBuffer } from "plugin-api";
import {
    ALPHA,
    EchoTracker,
    HISTORY_CAP,
    INNER_TEXT,
    INNER_WIPE,
    MARKER,
    MAX_PARTS,
    Reassembler,
    TtlSet,
    base32Decode,
    base32Encode,
    bufferKey,
    buildReqInner,
    buildTextInner,
    enc2,
    matchSecretHeader,
    noticeEcho,
    noticeIncoming,
    pushCapped,
    whisperCommand,
} from "./wire.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PLUGIN_VERSION = "1.2.1";
const PLUGIN_BUILD_DATE = "15-09-2026";

const TAG = "secret_whisper";
const POPUP_ID = "secret_whisper";
const STYLE_ID = "secret_whisper_style";

const NAME_RE = /^[A-Za-z]+$/;

const PBKDF2_ITERATIONS = 600000;
const CHUNK_SIZE = 1800;
const REASSEMBLY_TIMEOUT_MS = 120000;
const SEND_ECHO_TIMEOUT_MS = 5000;
const ECHO_NOTICE_TTL_MS = 30000;
const SCROLL_BOTTOM_THRESHOLD_PX = 48;

const ORANGE_HEX = "#e08a3c";

const LS_CONTACTS_KEY_BASE = "secret_whisper.contacts";
const LS_ENTER_SENDS_KEY = "secret_whisper.enter_sends";
const LS_CURRENT_CHAR_KEY = "currentCharacter";
const ENTER_SENDS_DEFAULT = true;

const ALIAS_REGEX = /^\/secret$/i;
const INCOMING_RE = /^(.+?) szepcze do ciebie: (.+)$/;
const ECHO_RE = /^Szepczesz do (.+?): (.+)$/;



// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Direction = "in" | "out" | "info";
type StatusKind = "error" | "success" | "info";
type SendStatus = "pending" | "delivered" | "failed";

type HistoryEntry = {
    ts: number;
    dir: Direction;
    text: string;
    status?: SendStatus;
    kind?: StatusKind;
    plain?: boolean;
};

type Contact = {
    name: string;
    dative: string;
    passphrase: string;
    aesKey: CryptoKey | null;
    fingerprint: string | null;
    history: HistoryEntry[];
    unseenCount: number;
    scrollTop: number;
    // RAM-only (celowo NIE serializowane): restart klienta = z powrotem ON.
    // Wylacza TYLKO szyfrowanie wychodzace; odbior zaszyfrowanych i WIPE
    // dzialaja niezaleznie od tego checkboxa.
    encryptOut: boolean;
};

type PendingSend = {
    contactName: string;
    entry: HistoryEntry;
    timer: number;
};

// Rekord jednej linii szyfrogramu: nadawca z regexa gry + oryginalny tekst
// linii (do re-print, gdy wiadomosc nie rozszyfruje sie lub nie dojdzie cala).
type LineRecord = {
    sender: string;
    originalText: string;
};



type InlineMode = null | "add" | "confirmDelete" | "confirmWipe";

type UiRefs = {
    root: HTMLElement;
    unreadLead: HTMLElement;
    select: HTMLSelectElement;
    addBtn: HTMLButtonElement;
    delBtn: HTMLButtonElement;
    contactInlineHost: HTMLElement;
    keyInput: HTMLInputElement;
    keyToggleBtn: HTMLButtonElement;
    history: HTMLElement;
    newBelow: HTMLElement;
    newBelowCount: HTMLElement;
    textarea: HTMLTextAreaElement;
    encryptCheck: HTMLInputElement;
    enterCheck: HTMLInputElement;
    sendBtn: HTMLButtonElement;
    clearBtn: HTMLButtonElement;
    wipeInlineHost: HTMLElement;
    status: HTMLElement;
};

type MenuHandle = { remove: () => void } | null;
type PopupHandle = {
    isOpen: boolean;
    open: () => Promise<void> | void;
    close: () => void;
} | null;

// ---------------------------------------------------------------------------
// Module state (memory only; nothing here is persisted to disk)
// ---------------------------------------------------------------------------

let apiRef: PluginApi | null = null;
let popup: PopupHandle = null;
let menuHandle: MenuHandle = null;
let aliasId: string | null = null;

const contacts = new Map<string, Contact>();
// skladanie fragmentow - czysta maszyna stanu z wire.js; onComplete dopiety nizej
// (deklaracje funkcji sa hoistowane, wywolanie i tak jest async)
const reassembly = new Reassembler({
    timeoutMs: REASSEMBLY_TIMEOUT_MS,
    setTimeoutFn: (cb: () => void, ms: number) => window.setTimeout(cb, ms),
    clearTimeoutFn: (id: number) => window.clearTimeout(id),
    onComplete: (_key: string, full: string, recs: LineRecord[]) => {
        void decodeAndDispatch(full, recs);
    },
    onTimeout: (_key: string, _parts: Map<number, string>, metas: Map<number, LineRecord>) => {
        // wiadomosc nigdy nie doszla w calosci - oddajemy zachowane linie
        // na ekran (w kolejnosci fragmentow), zeby szept nie przepadl bez sladu
        const recs = Array.from(metas.keys())
            .sort((a, b) => a - b)
            .map((k) => metas.get(k) as LineRecord);
        reprintLines(recs);
    },
});
const pendingSends = new Map<string, PendingSend>();
const inflightMsgIds = new Set<string>();
// ech wiadomosci kontrolnych (WIPE): echo serwera = "dostarczone do serwera".
// Plugin nigdy nie odpowiada na odebrane ramki - zero ACK, zero automatyki.
const controlEcho = new EchoTracker({
    timeoutMs: SEND_ECHO_TIMEOUT_MS,
    setTimeoutFn: (cb: () => void, ms: number) => window.setTimeout(cb, ms),
    clearTimeoutFn: (id: number) => window.clearTimeout(id),
    onDelivered: () => {
        setStatus("Wyslano zadanie wyczyszczenia - dostarczone do serwera", "success");
    },
    onTimeout: () => {
        setStatus("Wyslano zadanie wyczyszczenia (brak potwierdzenia z serwera)", "info");
    },
});
// echa fragmentow jednej wiadomosci: notka "Szepczesz do X..." tylko za
// pierwszym echem, pozostale echa tego msgId znikaja cicho (RAM-only, TTL)
const noticedEchoes = new TtlSet({
    ttlMs: ECHO_NOTICE_TTL_MS,
    setTimeoutFn: (cb: () => void, ms: number) => window.setTimeout(cb, ms),
    clearTimeoutFn: (id: number) => window.clearTimeout(id),
});

let activeContactName: string | null = null;
let ui: UiRefs | null = null;
let inlineMode: InlineMode = null;
let deriving = false;
let enterSends = ENTER_SENDS_DEFAULT;

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function pad2(n: number): string {
    return n < 10 ? "0" + n : String(n);
}

function formatTs(ms: number): string {
    const d = new Date(ms);
    return (
        pad2(d.getDate()) +
        "-" +
        pad2(d.getMonth() + 1) +
        "-" +
        d.getFullYear() +
        " " +
        pad2(d.getHours()) +
        ":" +
        pad2(d.getMinutes()) +
        ":" +
        pad2(d.getSeconds())
    );
}

function trimEdges(s: string): string {
    return s.replace(/^\s+/, "").replace(/\s+$/, "");
}

function toHex(bytes: Uint8Array): string {
    let s = "";
    for (let i = 0; i < bytes.length; i++) {
        const h = bytes[i].toString(16);
        s += h.length === 1 ? "0" + h : h;
    }
    return s;
}

function randAlpha(n: number): string {
    const bytes = crypto.getRandomValues(new Uint8Array(n));
    let s = "";
    for (let i = 0; i < n; i++) s += ALPHA[bytes[i] & 31];
    return s;
}

function allocMsgId(): string | null {
    let id = randAlpha(3);
    let guard = 0;
    while (
        (inflightMsgIds.has(id) || controlEcho.has(id) || pendingSends.has(id)) &&
        guard < 128
    ) {
        id = randAlpha(3);
        guard++;
    }
    if (inflightMsgIds.has(id) || controlEcho.has(id) || pendingSends.has(id)) {
        return null;
    }
    inflightMsgIds.add(id);
    return id;
}

function makeReqId(): Uint8Array {
    return crypto.getRandomValues(new Uint8Array(4));
}

function hasSubtle(): boolean {
    return typeof crypto !== "undefined" && !!crypto.subtle;
}

// ---------------------------------------------------------------------------
// Crypto
// ---------------------------------------------------------------------------

function preparePassword(raw: string): Uint8Array {
    const normalized = trimEdges(raw.normalize("NFC"));
    return new TextEncoder().encode(normalized);
}

async function deriveKeyMaterial(
    raw: string
): Promise<{ aesKey: CryptoKey; fingerprint: string }> {
    const passBytes = preparePassword(raw);
    const saltFull = new Uint8Array(await crypto.subtle.digest("SHA-256", passBytes));
    const salt = saltFull.slice(0, 16);
    const pbkdf2Key = await crypto.subtle.importKey(
        "raw",
        passBytes,
        { name: "PBKDF2" },
        false,
        ["deriveBits"]
    );
    const rawKeyBuf = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
        pbkdf2Key,
        256
    );
    const rawKey = new Uint8Array(rawKeyBuf);
    const aesKey = await crypto.subtle.importKey(
        "raw",
        rawKey,
        { name: "AES-GCM" },
        false,
        ["encrypt", "decrypt"]
    );
    const fpBuf = await crypto.subtle.digest("SHA-256", rawKey);
    const fingerprint = toHex(new Uint8Array(fpBuf));
    return { aesKey, fingerprint };
}

async function encryptInner(aesKey: CryptoKey, inner: Uint8Array): Promise<Uint8Array> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ctBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, inner);
    const ct = new Uint8Array(ctBuf);
    const blob = new Uint8Array(12 + ct.length);
    blob.set(iv, 0);
    blob.set(ct, 12);
    return blob;
}

async function decryptBlob(aesKey: CryptoKey, blob: Uint8Array): Promise<Uint8Array> {
    const iv = blob.slice(0, 12);
    const rest = blob.slice(12);
    const ptBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, rest);
    return new Uint8Array(ptBuf);
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

async function sendEncrypted(
    api: PluginApi,
    targetDative: string,
    inner: Uint8Array,
    aesKey: CryptoKey,
    controlMeta: { kind: "wipe"; contactName: string } | null
): Promise<{ ok: boolean; reason?: string; msgId?: string }> {
    if (!hasSubtle()) return { ok: false, reason: "Brak dostepnego szyfrowania w przegladarce" };
    let blob: Uint8Array;
    try {
        blob = await encryptInner(aesKey, inner);
    } catch (err) {
        console.error("secret_whisper encrypt error:", err);
        return { ok: false, reason: "Blad szyfrowania" };
    }
    const b32 = base32Encode(blob);
    const partCount = Math.ceil(b32.length / CHUNK_SIZE);
    if (partCount > MAX_PARTS) return { ok: false, reason: "Wiadomosc za dluga" };

    const msgId = allocMsgId();
    if (!msgId) return { ok: false, reason: "Za duzo wiadomosci w locie - sprobuj za chwile" };
    if (controlMeta) controlEcho.register(msgId, controlMeta);
    try {
        for (let i = 1; i <= partCount; i++) {
            const frag = b32.slice((i - 1) * CHUNK_SIZE, i * CHUNK_SIZE);
            const cmd = whisperCommand(
                targetDative,
                MARKER + msgId + enc2(i) + enc2(partCount) + frag
            );
            await api.command.send(cmd, false);
        }
    } catch (err) {
        console.error("secret_whisper send error:", err);
        return { ok: false, reason: "Blad wysylki" };
    } finally {
        inflightMsgIds.delete(msgId);
    }
    return { ok: true, msgId: msgId };
}

// ---------------------------------------------------------------------------
// Receiving / reassembly
// ---------------------------------------------------------------------------

// Jedyna droga druku na ekran gry: pomaranczowo, przez output.print.
// Uwaga: output.print trafia do logow sesji - dlatego notki nie zawieraja
// slowa "zaszyfrowana" ani zadnej tresci szyfrogramu.
function printGame(text: string): void {
    if (!apiRef) return;
    try {
        apiRef.output.print(
            new apiRef.AnsiAwareBuffer(text, apiRef.colors.fromHex(ORANGE_HEX))
        );
    } catch {
        // ignore
    }
}

// Re-print oryginalnych linii szyfrogramu (awaria deszyfrowania albo
// niekompletna wiadomosc) - linie byly odrzucone w triggerze, wiec bez
// re-print szept przepadlby bez sladu.
function reprintLines(recs: LineRecord[]): void {
    for (const rec of recs) printGame(rec.originalText);
}

function ingestFragment(
    key: string,
    partIdx: number,
    partCount: number,
    fragment: string,
    rec: LineRecord
): void {
    reassembly.ingest(key, partIdx, partCount, fragment, rec);
}

async function decodeAndDispatch(b32: string, recs: LineRecord[]): Promise<void> {
    if (!hasSubtle()) {
        reprintLines(recs);
        return;
    }
    let blob: Uint8Array;
    try {
        blob = base32Decode(b32);
    } catch (err) {
        console.error("secret_whisper decode error:", err);
        reprintLines(recs);
        return;
    }
    if (blob.length < 12 + 16) {
        reprintLines(recs);
        return;
    }
    for (const contact of contacts.values()) {
        if (!contact.aesKey) continue;
        let inner: Uint8Array;
        try {
            inner = await decryptBlob(contact.aesKey, blob);
        } catch {
            continue;
        }
        const isText = handleInner(contact, inner);
        if (isText) {
            // notka zamiast szyfrogramu; nadawca z regexa gry (rekord linii)
            const sender = recs.length > 0 ? recs[0].sender : contact.name;
            printGame(noticeIncoming(sender));
        }
        return;
    }
    // zaden klucz kontaktu nie pasowal - linie wracaja na ekran
    reprintLines(recs);
}

// Zwraca true tylko dla ramki TEXT (sygnal: wydrukuj notke na ekranie).
// Ramki kontrolne i nieznane znikaja bez sladu - linie szyfrogramu zostaly
// juz odrzucone w triggerze (nigdy nie trafia na ekran ani do logow).
function handleInner(contact: Contact, inner: Uint8Array): boolean {
    if (inner.length < 1) return false;
    const type = inner[0];

    if (type === INNER_TEXT) {
        const text = new TextDecoder().decode(inner.slice(1));
        appendHistory(contact, { ts: Date.now(), dir: "in", text: text });
        return true;
    }

    if (type === INNER_WIPE) {
        if (inner.length < 5) return false;
        contact.history = [];
        const tsWipe = formatTs(Date.now());
        appendHistory(contact, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Historia wyczyszczona na zadanie rozmowcy (" + tsWipe + ")",
        });
        // zero odpowiedzi do gry - plugin nigdy nie wysyla nic na odebranie
        return false;
    }

    // nieznany typ wewnetrzny (np. ramka z innej wersji): cicho połkniety
    return false;
}



// ---------------------------------------------------------------------------
// Trigger callbacks
// ---------------------------------------------------------------------------

function colorWhole(line: AnsiAwareBuffer): AnsiAwareBuffer {
    try {
        if (apiRef && line.length > 0) {
            line.color([0, line.length], apiRef.colors.fromHex(ORANGE_HEX));
        }
    } catch {
        // ignore
    }
    return line;
}

function handleIncoming(line: AnsiAwareBuffer, matches: RegExpMatchArray): AnsiAwareBuffer | null {
    try {
        if (!apiRef) return line;
        const hdr = matchSecretHeader(matches && matches[2] ? matches[2] : "");
        if (hdr.kind === "none") {
            // jawny szept od kontaktu z wylaczonym szyfrowaniem: linia zostaje
            // w grze, a tresc lustrzana do popupu (rozmowa w jednym miejscu)
            const sender = trimEdges(matches && matches[1] ? matches[1] : "");
            const plain = findContactCi(sender);
            if (plain && !plain.encryptOut) {
                appendHistory(plain, {
                    ts: Date.now(),
                    dir: "in",
                    text: matches && matches[2] ? matches[2] : "",
                });
            }
            return line;
        }
        // marker, ale zdeformowany - szyfrogram nigdy na ekran ani do logow
        if (hdr.kind !== "ok") return null;

        const rec: LineRecord = {
            sender: trimEdges(matches && matches[1] ? matches[1] : ""),
            originalText: line.text,
        };
        // klucz per nadawca: dwoje rozmowcow z tym samym msgId nie miesza buforow
        ingestFragment(bufferKey(rec.sender, hdr.msgId), hdr.partIdx, hdr.partCount, hdr.fragment, rec);
        // linia szyfrogramu znika (null = nie trafia na ekran ani do logow);
        // po zlozeniu i deszyfrowaniu wskakuje notka "tajemnicza wiadomosc",
        // przy awarii - re-print oryginalow
        return null;
    } catch (err) {
        console.error("secret_whisper incoming error:", err);
        return line;
    }
}

function handleEcho(line: AnsiAwareBuffer, matches: RegExpMatchArray): AnsiAwareBuffer | null {
    try {
        if (!apiRef) return line;
        const tRaw = trimEdges(matches && matches[2] ? matches[2] : "");
        const tUpper = tRaw.toUpperCase();
        if (tUpper.indexOf(MARKER) !== 0) return line;

        if (tUpper.length >= 9) {
            const msgId = tUpper.slice(6, 9);
            // echo kontrolki (WIPE): serwer przyjal - status delivered, linia znika
            if (controlEcho.matchEcho(msgId)) return null;
            const pending = pendingSends.get(msgId);
            if (pending) {
                window.clearTimeout(pending.timer);
                pendingSends.delete(msgId);
                pending.entry.status = "delivered";
                if (isWindowOpen() && activeContactName === pending.contactName) renderHistory();
                // notka raz na wiadomosc; echa pozostalych fragmentow tego
                // msgId znikaja cicho (TtlSet)
                noticedEchoes.add(msgId);
                printGame(noticeEcho(trimEdges(matches && matches[1] ? matches[1] : "")));
                return null;
            }
            if (noticedEchoes.has(msgId)) return null;
        }
        // obce echo z markerem (nie z tej sesji): zostaje widoczne, pomaranczowo
        return colorWhole(line);
    } catch (err) {
        console.error("secret_whisper echo error:", err);
        return line;
    }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function contactsKey(): string {
    try {
        const c = localStorage.getItem(LS_CURRENT_CHAR_KEY);
        return c ? c + ":" + LS_CONTACTS_KEY_BASE : LS_CONTACTS_KEY_BASE;
    } catch {
        return LS_CONTACTS_KEY_BASE;
    }
}

function newContact(name: string, dative: string): Contact {
    return {
        name: name,
        dative: dative,
        passphrase: "",
        aesKey: null,
        fingerprint: null,
        history: [],
        unseenCount: 0,
        scrollTop: -1,
        encryptOut: true,
    };
}

function loadContacts(): void {
    contacts.clear();
    let parsed: unknown = null;
    try {
        const raw = localStorage.getItem(contactsKey());
        if (raw) parsed = JSON.parse(raw);
    } catch {
        parsed = null;
    }
    if (!Array.isArray(parsed)) return;
    const seen = new Set<string>();
    for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const rawName = (item as { name?: unknown }).name;
        const rawDative = (item as { dative?: unknown }).dative;
        if (typeof rawName !== "string" || typeof rawDative !== "string") continue;
        const name = normalizeName(trimEdges(rawName));
        const dative = trimEdges(rawDative);
        if (!NAME_RE.test(name) || !NAME_RE.test(dative)) continue;
        const lc = name.toLowerCase();
        if (seen.has(lc)) continue;
        seen.add(lc);
        contacts.set(name, newContact(name, dative.toLowerCase()));
    }
}

function saveContacts(): void {
    try {
        const list = Array.from(contacts.values()).map((c) => ({
            name: c.name,
            dative: c.dative,
        }));
        localStorage.setItem(contactsKey(), JSON.stringify(list));
    } catch {
        // ignore
    }
}

function loadEnterSends(): boolean {
    try {
        const raw = localStorage.getItem(LS_ENTER_SENDS_KEY);
        if (raw === null) return ENTER_SENDS_DEFAULT;
        if (raw === "1") return true;
        if (raw === "0") return false;
        return JSON.parse(raw) === true;
    } catch {
        return ENTER_SENDS_DEFAULT;
    }
}

function saveEnterSends(v: boolean): void {
    try {
        localStorage.setItem(LS_ENTER_SENDS_KEY, v ? "1" : "0");
    } catch {
        // ignore
    }
}

function findContactCi(name: string): Contact | null {
    const lc = name.toLowerCase();
    for (const c of contacts.values()) {
        if (c.name.toLowerCase() === lc) return c;
    }
    return null;
}

function isWindowOpen(): boolean {
    return !!(popup && popup.isOpen);
}

// ---------------------------------------------------------------------------
// Styling
// ---------------------------------------------------------------------------

const STYLE_CSS =
    ".sw-root{display:flex;flex-direction:column;gap:0.5rem;flex:1 1 auto;min-height:0;min-width:0;box-sizing:border-box;padding:0.6rem;}" +
    ".sw-root>*{flex:0 0 auto;}" +
    // The client mounts plugin content via a display:contents portal and two
    // unstyled wrapper divs, so its content-fill rule never reaches our body and
    // the column collapses. Re-establish the flex fill for our popup only.
    ".dockable-popup-body:has(.sw-root){flex:1 1 auto;min-height:0;}" +
    ".dockable-popup-body:has(.sw-root) div:has(.sw-root){display:flex;flex-direction:column;flex:1 1 auto;min-height:0;}" +
    ".sw-row{display:flex;align-items:center;gap:0.4rem;}" +
    ".sw-row-spread{display:flex;align-items:center;justify-content:space-between;gap:0.4rem;}" +
    ".sw-grow{flex:1;min-width:0;}" +
    ".sw-input,.sw-select,.sw-textarea{padding:0.3rem 0.5rem;border:1px solid var(--popup-border-control);border-radius:0.25rem;background-color:var(--popup-input-bg);color:var(--popup-input-text);font-size:13px;}" +
    ".sw-input::placeholder,.sw-textarea::placeholder{color:var(--popup-text-faint);}" +
    ".sw-input:focus,.sw-select:focus,.sw-textarea:focus{border-color:var(--popup-input-focus-border);outline:none;}" +
    ".sw-select option{background-color:var(--popup-input-bg);color:var(--popup-input-text);}" +
    ".sw-textarea{resize:vertical;min-height:4.5rem;overflow-y:auto;font-family:inherit;}" +
    ".sw-btn{padding:0.3rem 0.75rem;border:none;border-radius:0.25rem;background-color:var(--popup-accent-bg);color:var(--popup-accent);cursor:pointer;font-size:13px;}" +
    ".sw-btn:hover:not(:disabled){background-color:var(--popup-accent-hover-bg);}" +
    ".sw-btn:disabled{opacity:0.5;cursor:default;}" +
    ".sw-btn-danger{background-color:var(--popup-danger-bg);color:var(--popup-danger);}" +
    ".sw-btn-danger:hover:not(:disabled){background-color:var(--popup-danger-hover-bg);}" +
    ".sw-icon-btn{padding:0.2rem 0.5rem;border:1px solid var(--popup-border-control);border-radius:0.25rem;background-color:var(--popup-control-bg);color:var(--popup-text);cursor:pointer;font-size:12px;line-height:1.2;}" +
    ".sw-icon-btn:hover:not(:disabled){background-color:var(--popup-control-hover-bg);}" +
    ".sw-icon-btn:disabled{opacity:0.5;cursor:default;}" +
    ".sw-history{position:relative;flex:1 1 auto;min-height:5rem;overflow-y:auto;border:1px solid var(--popup-border-subtle);border-radius:0.25rem;padding:0.4rem;}" +
    ".sw-msg{margin-bottom:0.6rem;}" +
    ".sw-msg-meta{display:flex;align-items:baseline;gap:0.5rem;margin-bottom:0.1rem;flex-wrap:wrap;}" +
    ".sw-msg-time{color:var(--popup-text-subtle);font-size:11px;}" +
    ".sw-dir-out{color:var(--popup-accent);font-size:12px;}" +
    ".sw-dir-in{color:var(--popup-text-subtle);font-size:12px;}" +
    ".sw-msg-mark{font-size:12px;}" +
    ".sw-msg-body{font-size:13px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;}" +
    ".sw-newbelow{position:absolute;left:50%;bottom:0.6rem;transform:translateX(-50%);display:inline-flex;align-items:center;gap:0.4rem;background-color:var(--popup-accent-bg);color:var(--popup-accent);border:1px solid var(--popup-input-focus-border);border-radius:999px;padding:0.3rem 0.8rem;font-size:12px;cursor:pointer;}" +
    ".sw-newbelow-count{background-color:var(--popup-accent-hover-bg);border-radius:999px;padding:0 0.45rem;font-size:11px;}" +
    ".sw-unread-lead{width:0.9rem;text-align:center;color:var(--popup-warning);font-weight:500;}" +
    ".sw-status{font-size:12px;text-align:right;overflow-wrap:anywhere;}" +
    ".sw-footer{text-align:right;margin-top:0.4rem;color:var(--popup-text-dim);font-size:11px;opacity:0.7;}" +
    ".sw-check{display:inline-flex;align-items:center;gap:0.4rem;font-size:12px;color:var(--popup-text-subtle);cursor:pointer;}" +
    ".sw-encrypt{display:inline-flex;align-items:center;gap:0.4rem;font-size:12px;font-weight:500;color:var(--popup-accent);cursor:pointer;border:1px solid var(--popup-input-focus-border);border-radius:0.25rem;padding:0.3rem 0.6rem;background-color:var(--popup-control-bg);}" +
    ".sw-encrypt:has(input:not(:checked)){color:var(--popup-warning);border-color:var(--popup-warning);}" +
    ".sw-inline{display:flex;align-items:center;gap:0.4rem;margin-top:0.1rem;flex-wrap:wrap;}" +
    ".sw-inline-text{font-size:12px;color:var(--popup-text-subtle);overflow-wrap:anywhere;}" +
    ".sw-add{display:flex;flex-direction:column;gap:0.4rem;margin-top:0.1rem;}" +
    ".sw-add-inputs{display:flex;flex-wrap:wrap;gap:0.4rem;}" +
    ".sw-add-inputs .sw-input{flex:1 1 8rem;min-width:7rem;}" +
    ".sw-add-btns{display:flex;gap:0.4rem;}" +
    ".sw-c-error{color:var(--popup-danger);}" +
    ".sw-c-success{color:var(--popup-success);}" +
    ".sw-c-info{color:var(--popup-accent);}";

function injectStyle(): void {
    try {
        if (document.getElementById(STYLE_ID)) return;
        const el = document.createElement("style");
        el.id = STYLE_ID;
        el.textContent = STYLE_CSS;
        document.head.appendChild(el);
    } catch {
        // ignore
    }
}

function removeStyle(): void {
    try {
        const el = document.getElementById(STYLE_ID);
        if (el && el.parentNode) el.parentNode.removeChild(el);
    } catch {
        // ignore
    }
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

function makeButton(cls: string, label: string, title?: string): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.textContent = label;
    if (title) b.title = title;
    return b;
}

function setStatus(text: string, kind: StatusKind = "info"): void {
    if (!ui) return;
    ui.status.textContent = text;
    ui.status.classList.remove("sw-c-error", "sw-c-success", "sw-c-info");
    if (text !== "") {
        ui.status.classList.add(
            kind === "error" ? "sw-c-error" : kind === "success" ? "sw-c-success" : "sw-c-info"
        );
    }
}

function atBottom(el: HTMLElement): boolean {
    return el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_BOTTOM_THRESHOLD_PX;
}

function setDeriving(v: boolean): void {
    deriving = v;
    updateControlsEnabled();
}

function updateControlsEnabled(): void {
    if (!ui) return;
    const hasContact = activeContactName !== null && contacts.has(activeContactName);
    const c = hasContact ? contacts.get(activeContactName as string) || null : null;
    const hasKey = !!(c && c.aesKey);
    // przy wylaczonym szyfrowaniu wysylka idzie jawnie - klucz nie jest wymagany
    const encOn = c ? c.encryptOut : true;
    const canSend = hasContact && !deriving && (hasKey || !encOn);
    ui.keyInput.disabled = !hasContact || deriving;
    ui.keyToggleBtn.disabled = !hasContact;
    ui.sendBtn.disabled = !canSend;
    ui.textarea.disabled = !canSend;
    ui.clearBtn.disabled = !hasContact || !hasKey || deriving;
    ui.delBtn.disabled = !hasContact;
    ui.addBtn.disabled = deriving;
    ui.encryptCheck.disabled = !hasContact || deriving;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderContactsSelect(): void {
    if (!ui) return;
    ui.select.replaceChildren();
    for (const c of contacts.values()) {
        const opt = document.createElement("option");
        opt.value = c.name;
        const inactiveUnseen = c.name !== activeContactName && c.unseenCount > 0;
        opt.textContent = (inactiveUnseen ? "* " : "") + c.name;
        if (c.name === activeContactName) opt.selected = true;
        ui.select.appendChild(opt);
    }
}

function renderHistory(): void {
    if (!ui) return;
    ui.history.replaceChildren();
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    if (c) {
        for (const e of c.history) {
            const msg = document.createElement("div");
            msg.className = "sw-msg";

            const meta = document.createElement("div");
            meta.className = "sw-msg-meta";

            const time = document.createElement("span");
            time.className = "sw-msg-time";
            time.textContent = formatTs(e.ts);
            meta.appendChild(time);

            if (e.dir === "out") {
                const dir = document.createElement("span");
                dir.className = "sw-dir-out";
                dir.textContent = "-> ja";
                meta.appendChild(dir);
                if (e.status === "failed") {
                    const mark = document.createElement("span");
                    mark.className = "sw-msg-mark sw-c-error";
                    mark.textContent = "(niedostarczono)";
                    meta.appendChild(mark);
                }
                if (e.plain) {
                    const mark = document.createElement("span");
                    mark.className = "sw-msg-mark sw-c-info";
                    mark.textContent = "(jawnie)";
                    meta.appendChild(mark);
                }
            } else if (e.dir === "in") {
                const dir = document.createElement("span");
                dir.className = "sw-dir-in";
                dir.textContent = "<- " + c.name;
                meta.appendChild(dir);
            }

            const body = document.createElement("div");
            body.className = "sw-msg-body";
            if (e.dir === "info") {
                body.classList.add(
                    e.kind === "success"
                        ? "sw-c-success"
                        : e.kind === "error"
                          ? "sw-c-error"
                          : "sw-c-info"
                );
            }
            body.textContent = e.text;

            msg.appendChild(meta);
            msg.appendChild(body);
            ui.history.appendChild(msg);
        }
    }
    ui.history.appendChild(ui.newBelow);
}

function renderNewBelow(): void {
    if (!ui) return;
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    const show = !!(c && c.unseenCount > 0);
    ui.newBelow.style.display = show ? "inline-flex" : "none";
    if (show && c) ui.newBelowCount.textContent = String(c.unseenCount);
}

function renderUnreadLead(): void {
    if (!ui) return;
    let anyInactive = false;
    for (const c of contacts.values()) {
        if (c.name !== activeContactName && c.unseenCount > 0) {
            anyInactive = true;
            break;
        }
    }
    ui.unreadLead.style.visibility = anyInactive ? "visible" : "hidden";
}

function scrollHistoryToBottom(): void {
    if (!ui) return;
    ui.history.scrollTop = ui.history.scrollHeight;
}

function appendHistory(contact: Contact, entry: HistoryEntry): void {
    // cap RAM: po przekroczeniu HISTORY_CAP najstarsze wpisy znikaja z popupu
    pushCapped(contact.history, entry, HISTORY_CAP);
    const open = isWindowOpen();
    const isActive = activeContactName !== null && contact.name === activeContactName;

    if (open && isActive && ui) {
        const wasAtBottom = atBottom(ui.history);
        const prevScroll = ui.history.scrollTop;
        renderHistory();
        if (wasAtBottom) {
            scrollHistoryToBottom();
            contact.scrollTop = ui.history.scrollTop;
        } else {
            ui.history.scrollTop = prevScroll;
            contact.scrollTop = prevScroll;
            contact.unseenCount += 1;
        }
    } else {
        contact.unseenCount += 1;
    }

    if (open && ui) {
        renderUnreadLead();
        renderNewBelow();
        renderContactsSelect();
    }
}

function onHistoryScroll(): void {
    if (!ui || activeContactName === null) return;
    const c = contacts.get(activeContactName);
    if (!c) return;
    c.scrollTop = ui.history.scrollTop;
    if (atBottom(ui.history)) {
        c.unseenCount = 0;
        renderNewBelow();
        renderUnreadLead();
        renderContactsSelect();
    }
}

function applyScrollForActive(): void {
    if (!ui) return;
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    if (!c) return;
    if (c.scrollTop < 0) {
        scrollHistoryToBottom();
    } else {
        ui.history.scrollTop = c.scrollTop;
    }
    c.scrollTop = ui.history.scrollTop;
    if (atBottom(ui.history)) c.unseenCount = 0;
}

function renderActiveKey(): void {
    if (!ui) return;
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    ui.keyInput.value = c ? c.passphrase : "";
    ui.keyInput.type = "password";
    ui.keyToggleBtn.textContent = "pokaz";
}

// Stan checkboxa "Szyfruj szepty" zawsze z aktywnego kontaktu (RAM-only,
// domyslnie ON) - przy braku kontaktu pokazuje domyslne ON.
function renderEncryptToggle(): void {
    if (!ui) return;
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    ui.encryptCheck.checked = c ? c.encryptOut : true;
}

function renderAll(): void {
    if (!ui) return;
    renderContactsSelect();
    renderHistory();
    renderActiveKey();
    renderEncryptToggle();
    renderUnreadLead();
    renderNewBelow();
    ui.enterCheck.checked = enterSends;
    updateControlsEnabled();
    if (contacts.size === 0) {
        setStatus("Brak kontaktow - dodaj kontakt przyciskiem +");
    }
}

// The content node is not laid out yet when buildContent runs, so scrollHeight
// reads as 0 and a single rAF can still fire before async layout (fonts etc).
// Otwarcie okna = zawsze dol historii; scroll ponawiany, az scrollHeight sie
// ustabilizuje (layout skonczony), z twardym limitem prob.
// Budzet musi pokryc wolny attach na obciazonych maszynach (CI): 25 prob
// z opoznieniem 100 ms daje ok. 2,5 s na dolozenie body do DOM.
const OPEN_SCROLL_RETRIES = 25;
const OPEN_SCROLL_RETRY_DELAY_MS = 100;

function scheduleInitialScroll(): void {
    const current = ui;
    let attempts = 0;
    let lastHeight = -1;
    const schedule = () => {
        try {
            if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(run);
            } else {
                window.setTimeout(run, 0);
            }
        } catch {
            window.setTimeout(run, 0);
        }
    };
    const run = () => {
        if (!ui || ui !== current) return;
        attempts += 1;
        if (ui.history.scrollHeight === 0) {
            // Body popupu jeszcze poza DOM: klient (persistent popup) doklada
            // skeszowana tresc asynchronicznie po open(). Stabilne zero nie
            // moze konczyc petli, bo scroll nigdy by nie wszedl (defekt D9-1
            // z CI e2e: wolniejszy runner, rAF-y wypalaly proby przed
            // attachem). Czekamy z realnym opoznieniem az element dostanie
            // layout; zerowa wysokosc nie rusza lastHeight.
            if (attempts < OPEN_SCROLL_RETRIES) {
                window.setTimeout(run, OPEN_SCROLL_RETRY_DELAY_MS);
            }
            return;
        }
        scrollHistoryToBottom();
        const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
        if (c) {
            c.scrollTop = ui.history.scrollTop;
            if (atBottom(ui.history)) c.unseenCount = 0;
        }
        renderUnreadLead();
        renderNewBelow();
        renderContactsSelect();
        const h = ui.history.scrollHeight;
        if (attempts < OPEN_SCROLL_RETRIES && h !== lastHeight) {
            lastHeight = h;
            schedule();
        }
    };
    schedule();
}

function switchTo(name: string): void {
    cancelInline();
    activeContactName = name;
    if (!ui) return;
    renderContactsSelect();
    renderHistory();
    renderActiveKey();
    renderEncryptToggle();
    applyScrollForActive();
    renderUnreadLead();
    renderNewBelow();
    updateControlsEnabled();
    setStatus("");
}

function renderEmptyState(): void {
    activeContactName = null;
    if (!ui) return;
    renderContactsSelect();
    renderHistory();
    ui.keyInput.value = "";
    renderUnreadLead();
    renderNewBelow();
    updateControlsEnabled();
    setStatus("Brak kontaktow - dodaj kontakt przyciskiem +");
}

// ---------------------------------------------------------------------------
// Key handling
// ---------------------------------------------------------------------------

async function applyKey(c: Contact, raw: string): Promise<void> {
    if (c.aesKey && c.passphrase === raw) return;
    c.passphrase = raw;

    if (trimEdges(raw) === "") {
        c.aesKey = null;
        c.fingerprint = null;
        setStatus("");
        updateControlsEnabled();
        return;
    }

    if (!hasSubtle()) {
        c.aesKey = null;
        c.fingerprint = null;
        setStatus("Brak dostepnego szyfrowania w przegladarce", "error");
        updateControlsEnabled();
        return;
    }

    setDeriving(true);
    setStatus("Wyprowadzam klucz...", "info");
    try {
        const result = await deriveKeyMaterial(raw);
        for (const other of contacts.values()) {
            if (other.name !== c.name && other.fingerprint === result.fingerprint) {
                c.aesKey = null;
                c.fingerprint = null;
                setStatus("To haslo jest juz uzyte dla kontaktu: " + other.name, "error");
                setDeriving(false);
                return;
            }
        }
        c.aesKey = result.aesKey;
        c.fingerprint = result.fingerprint;
        setStatus("Klucz ustawiony", "success");
    } catch (err) {
        console.error("secret_whisper key error:", err);
        c.aesKey = null;
        c.fingerprint = null;
        setStatus("Blad wyprowadzania klucza", "error");
    } finally {
        setDeriving(false);
    }
}

// ---------------------------------------------------------------------------
// Inline modes (add / confirm delete / confirm wipe)
// ---------------------------------------------------------------------------

function clearInlineHosts(): void {
    if (!ui) return;
    ui.contactInlineHost.replaceChildren();
    ui.wipeInlineHost.replaceChildren();
}

function cancelInline(): void {
    inlineMode = null;
    clearInlineHosts();
    updateControlsEnabled();
}

function enterInline(mode: Exclude<InlineMode, null>): void {
    if (!ui) return;
    inlineMode = mode;
    clearInlineHosts();
    if (mode === "add") buildAddInline();
    else if (mode === "confirmDelete") buildConfirmDeleteInline();
    else if (mode === "confirmWipe") buildConfirmWipeInline();
    updateControlsEnabled();
}

function buildAddInline(): void {
    if (!ui) return;
    const wrap = document.createElement("div");
    wrap.className = "sw-add";

    const inputs = document.createElement("div");
    inputs.className = "sw-add-inputs";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "sw-input";
    nameInput.placeholder = "Imie";
    nameInput.autocomplete = "off";

    const dativeInput = document.createElement("input");
    dativeInput.type = "text";
    dativeInput.className = "sw-input";
    dativeInput.placeholder = "Celownik";
    dativeInput.autocomplete = "off";

    inputs.appendChild(nameInput);
    inputs.appendChild(dativeInput);

    const btns = document.createElement("div");
    btns.className = "sw-add-btns";
    const ok = makeButton("sw-icon-btn", "Dodaj");
    const cancel = makeButton("sw-icon-btn", "Anuluj");
    btns.appendChild(ok);
    btns.appendChild(cancel);

    const err = document.createElement("div");
    err.className = "sw-inline-text sw-c-error";
    err.style.display = "none";

    const submit = () => {
        confirmAddContact(nameInput.value, dativeInput.value, err);
    };
    const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Enter") {
            ev.preventDefault();
            ev.stopPropagation();
            submit();
        } else if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            cancelInline();
        }
    };

    ok.onclick = submit;
    cancel.onclick = () => cancelInline();
    nameInput.addEventListener("keydown", onKey);
    dativeInput.addEventListener("keydown", onKey);

    wrap.appendChild(inputs);
    wrap.appendChild(btns);
    ui.contactInlineHost.appendChild(wrap);
    ui.contactInlineHost.appendChild(err);
    try {
        nameInput.focus();
    } catch {
        // ignore
    }
}

function buildConfirmDeleteInline(): void {
    if (!ui || activeContactName === null) return;
    const wrap = document.createElement("div");
    wrap.className = "sw-inline";

    const text = document.createElement("span");
    text.className = "sw-inline-text sw-grow sw-c-info";
    text.textContent = "Usunac kontakt " + activeContactName + "?";

    const ok = makeButton("sw-icon-btn", "Usun");
    const cancel = makeButton("sw-icon-btn", "Anuluj");

    ok.onclick = () => confirmDeleteContact();
    cancel.onclick = () => cancelInline();

    wrap.appendChild(text);
    wrap.appendChild(ok);
    wrap.appendChild(cancel);
    ui.contactInlineHost.appendChild(wrap);
}

function buildConfirmWipeInline(): void {
    if (!ui) return;
    const wrap = document.createElement("div");
    wrap.className = "sw-inline";

    const text = document.createElement("span");
    text.className = "sw-inline-text sw-grow sw-c-info";
    text.textContent = "Wyczyscic historie i powiadomic rozmowce?";

    const ok = makeButton("sw-icon-btn", "Wyczysc");
    const cancel = makeButton("sw-icon-btn", "Anuluj");

    ok.onclick = () => {
        void runWipe();
    };
    cancel.onclick = () => cancelInline();

    wrap.appendChild(text);
    wrap.appendChild(ok);
    wrap.appendChild(cancel);
    ui.wipeInlineHost.appendChild(wrap);
}

function normalizeName(s: string): string {
    const lower = s.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function confirmAddContact(rawName: string, rawDative: string, errEl: HTMLElement): void {
    const name = trimEdges(rawName);
    const dative = trimEdges(rawDative);
    if (name === "" && dative === "") {
        cancelInline();
        return;
    }
    if (!NAME_RE.test(name)) {
        errEl.textContent = "Imie: tylko litery ASCII a-z A-Z";
        errEl.style.display = "block";
        return;
    }
    if (!NAME_RE.test(dative)) {
        errEl.textContent = "Celownik: tylko litery ASCII a-z A-Z";
        errEl.style.display = "block";
        return;
    }
    const normName = normalizeName(name);
    const existing = findContactCi(normName);
    if (existing) {
        cancelInline();
        switchTo(existing.name);
        setStatus("Kontakt juz na liscie - przelaczono", "info");
        return;
    }
    contacts.set(normName, newContact(normName, dative.toLowerCase()));
    saveContacts();
    cancelInline();
    switchTo(normName);
    setStatus("", "info");
}

function confirmDeleteContact(): void {
    if (activeContactName === null) {
        cancelInline();
        return;
    }
    const name = activeContactName;
    contacts.delete(name);
    saveContacts();
    cancelInline();
    const remaining = Array.from(contacts.keys());
    if (remaining.length > 0) {
        switchTo(remaining[0]);
    } else {
        renderEmptyState();
    }
}

async function runWipe(): Promise<void> {
    cancelInline();
    if (!apiRef || activeContactName === null) return;
    const c = contacts.get(activeContactName);
    if (!c || !c.aesKey) return;

    c.history = [];
    c.unseenCount = 0;
    if (isWindowOpen() && ui) {
        renderHistory();
        renderUnreadLead();
        renderNewBelow();
        renderContactsSelect();
    }
    setStatus("Wyslano zadanie wyczyszczenia do rozmowcy...", "info");

    const reqId = makeReqId();

    try {
        const inner = buildReqInner(INNER_WIPE, reqId);
        // echo serwera dopiero status "dostarczone" - sledzenie w controlEcho
        const r = await sendEncrypted(apiRef, c.dative, inner, c.aesKey, {
            kind: "wipe",
            contactName: c.name,
        });
        if (!r.ok) {
            setStatus(r.reason || "Blad wysylki zadania", "error");
        }
    } catch (err) {
        console.error("secret_whisper wipe error:", err);
        setStatus("Blad wysylki zadania", "error");
    }
}

// ---------------------------------------------------------------------------
// Sending text (from the plugin window)
// ---------------------------------------------------------------------------

async function sendText(): Promise<void> {
    if (!apiRef || !ui || activeContactName === null) return;
    const c = contacts.get(activeContactName);
    if (!c) return;
    const m = ui.textarea.value.replace(/\s+$/, "");
    if (m === "") return;

    if (!c.encryptOut) {
        // checkbox OFF: jawny szept przez gre (bez tunelu, bez markera);
        // klucz nie jest wymagany, statusu dostarczenia nie sledzimy
        try {
            await apiRef.command.send(whisperCommand(c.dative, m), false);
        } catch (err) {
            console.error("secret_whisper plain send error:", err);
            setStatus("Blad wysylki", "error");
            return;
        }
        pushCapped(c.history, { ts: Date.now(), dir: "out", text: m, plain: true }, HISTORY_CAP);
        c.unseenCount = 0;
        if (isWindowOpen() && ui) {
            renderHistory();
            scrollHistoryToBottom();
            c.scrollTop = ui.history.scrollTop;
            renderUnreadLead();
            renderNewBelow();
            renderContactsSelect();
            ui.textarea.value = "";
        }
        setStatus("", "info");
        return;
    }

    if (!c.aesKey) {
        setStatus("Wpisz klucz", "error");
        return;
    }

    const inner = buildTextInner(m);
    let result: { ok: boolean; reason?: string; msgId?: string };
    try {
        result = await sendEncrypted(apiRef, c.dative, inner, c.aesKey, null);
    } catch (err) {
        console.error("secret_whisper sendText error:", err);
        setStatus("Blad wysylki", "error");
        return;
    }
    if (!result.ok) {
        setStatus(result.reason || "Blad wysylki", "error");
        return;
    }

    const entry: HistoryEntry = { ts: Date.now(), dir: "out", text: m, status: "pending" };
    pushCapped(c.history, entry, HISTORY_CAP);
    if (result.msgId) {
        const msgId = result.msgId;
        const contactName = c.name;
        const timer = window.setTimeout(() => {
            const p = pendingSends.get(msgId);
            if (!p) return;
            pendingSends.delete(msgId);
            p.entry.status = "failed";
            const open = isWindowOpen();
            if (open && ui && activeContactName === p.contactName) {
                renderHistory();
            } else {
                const ac = contacts.get(p.contactName);
                if (ac) ac.unseenCount += 1;
            }
            if (open && ui) {
                renderUnreadLead();
                renderNewBelow();
                renderContactsSelect();
            }
        }, SEND_ECHO_TIMEOUT_MS);
        pendingSends.set(msgId, { contactName: contactName, entry: entry, timer: timer });
    }

    c.unseenCount = 0;
    if (isWindowOpen() && ui) {
        renderHistory();
        scrollHistoryToBottom();
        c.scrollTop = ui.history.scrollTop;
        renderUnreadLead();
        renderNewBelow();
        renderContactsSelect();
        ui.textarea.value = "";
    }
    setStatus("", "info");
}

// ---------------------------------------------------------------------------
// Content build
// ---------------------------------------------------------------------------

function buildContent(): HTMLElement {
    injectStyle();

    const root = document.createElement("div");
    root.className = "sw-root";

    // Enter inside this window must not reach the client's global command-submit
    // handler (it fires when focus is not in an input). Own handlers run first.
    root.addEventListener("keydown", (ev: KeyboardEvent) => {
        if (ev.key === "Enter") ev.stopPropagation();
    });

    // Row 1: contacts
    const contactRow = document.createElement("div");
    contactRow.className = "sw-row";

    const unreadLead = document.createElement("span");
    unreadLead.className = "sw-unread-lead";
    unreadLead.textContent = "*";
    unreadLead.style.visibility = "hidden";

    const select = document.createElement("select");
    select.className = "sw-select sw-grow";

    const addBtn = makeButton("sw-icon-btn", "+", "Dodaj kontakt");
    const delBtn = makeButton("sw-icon-btn", "x", "Usun kontakt");

    contactRow.appendChild(unreadLead);
    contactRow.appendChild(select);
    contactRow.appendChild(addBtn);
    contactRow.appendChild(delBtn);

    const contactInlineHost = document.createElement("div");

    // Row 2: key
    const keyRow = document.createElement("div");
    keyRow.className = "sw-row";

    const keyInput = document.createElement("input");
    keyInput.type = "password";
    keyInput.className = "sw-input sw-grow";
    keyInput.placeholder = "Klucz sesyjny";
    keyInput.autocomplete = "off";

    const keyToggleBtn = makeButton("sw-icon-btn", "pokaz", "Pokaz/ukryj klucz");

    keyRow.appendChild(keyInput);
    keyRow.appendChild(keyToggleBtn);

    // Row 3: history
    const history = document.createElement("div");
    history.className = "sw-history";

    const newBelow = document.createElement("div");
    newBelow.className = "sw-newbelow";
    newBelow.style.display = "none";
    const newBelowChevron = document.createElement("span");
    newBelowChevron.textContent = "v";
    const newBelowText = document.createElement("span");
    newBelowText.textContent = "nowe ponizej";
    const newBelowCount = document.createElement("span");
    newBelowCount.className = "sw-newbelow-count";
    newBelowCount.textContent = "0";
    newBelow.appendChild(newBelowChevron);
    newBelow.appendChild(newBelowText);
    newBelow.appendChild(newBelowCount);
    history.appendChild(newBelow);

    // Row 4: textarea
    const textarea = document.createElement("textarea");
    textarea.className = "sw-textarea";
    textarea.placeholder = "Tresc szeptu";

    // Row 5: send controls
    const sendRow = document.createElement("div");
    sendRow.className = "sw-row-spread";

    const sendLeft = document.createElement("div");
    sendLeft.className = "sw-row";

    const encryptLabel = document.createElement("label");
    encryptLabel.className = "sw-encrypt";
    encryptLabel.title = "Wylacza tylko szyfrowanie wychodzace; ustawienie chwilowe (po restarcie klienta zawsze wlaczone)";
    const encryptCheck = document.createElement("input");
    encryptCheck.type = "checkbox";
    encryptCheck.checked = true;
    const encryptText = document.createElement("span");
    encryptText.textContent = "Szyfruj szepty";
    encryptLabel.appendChild(encryptCheck);
    encryptLabel.appendChild(encryptText);

    const enterLabel = document.createElement("label");
    enterLabel.className = "sw-check";
    const enterCheck = document.createElement("input");
    enterCheck.type = "checkbox";
    const enterText = document.createElement("span");
    enterText.textContent = "Enter wysyla";
    enterLabel.appendChild(enterCheck);
    enterLabel.appendChild(enterText);

    sendLeft.appendChild(encryptLabel);
    sendLeft.appendChild(enterLabel);

    const sendBtn = makeButton("sw-btn", "Wyslij");

    sendRow.appendChild(sendLeft);
    sendRow.appendChild(sendBtn);

    // Row 6: bottom bar
    const bottomRow = document.createElement("div");
    bottomRow.className = "sw-row-spread";

    const clearBtn = makeButton("sw-btn sw-btn-danger", "Wyczysc historie");

    const status = document.createElement("div");
    status.className = "sw-status sw-grow";
    status.textContent = "";

    bottomRow.appendChild(clearBtn);
    bottomRow.appendChild(status);

    const wipeInlineHost = document.createElement("div");

    // Footer
    const footer = document.createElement("div");
    footer.className = "sw-footer";
    footer.textContent = "v" + PLUGIN_VERSION + " | " + PLUGIN_BUILD_DATE;

    root.appendChild(contactRow);
    root.appendChild(contactInlineHost);
    root.appendChild(keyRow);
    root.appendChild(history);
    root.appendChild(textarea);
    root.appendChild(sendRow);
    root.appendChild(bottomRow);
    root.appendChild(wipeInlineHost);
    root.appendChild(footer);

    ui = {
        root: root,
        unreadLead: unreadLead,
        select: select,
        addBtn: addBtn,
        delBtn: delBtn,
        contactInlineHost: contactInlineHost,
        keyInput: keyInput,
        keyToggleBtn: keyToggleBtn,
        history: history,
        newBelow: newBelow,
        newBelowCount: newBelowCount,
        textarea: textarea,
        encryptCheck: encryptCheck,
        enterCheck: enterCheck,
        sendBtn: sendBtn,
        clearBtn: clearBtn,
        wipeInlineHost: wipeInlineHost,
        status: status,
    };

    // Events
    select.addEventListener("change", () => {
        if (!ui) return;
        switchTo(ui.select.value);
    });

    addBtn.addEventListener("click", () => {
        enterInline("add");
    });

    delBtn.addEventListener("click", () => {
        if (activeContactName === null) return;
        enterInline("confirmDelete");
    });

    keyToggleBtn.addEventListener("click", () => {
        if (!ui) return;
        if (ui.keyInput.type === "password") {
            ui.keyInput.type = "text";
            ui.keyToggleBtn.textContent = "ukryj";
        } else {
            ui.keyInput.type = "password";
            ui.keyToggleBtn.textContent = "pokaz";
        }
    });

    keyInput.addEventListener("change", () => {
        if (!ui || activeContactName === null) return;
        const c = contacts.get(activeContactName);
        if (!c) return;
        void applyKey(c, ui.keyInput.value);
    });
    keyInput.addEventListener("keydown", (ev: KeyboardEvent) => {
        if (ev.key === "Enter") {
            ev.preventDefault();
            if (!ui || activeContactName === null) return;
            const c = contacts.get(activeContactName);
            if (!c) return;
            void applyKey(c, ui.keyInput.value);
        }
    });

    history.addEventListener("scroll", () => {
        onHistoryScroll();
    });

    newBelow.addEventListener("click", () => {
        if (!ui) return;
        scrollHistoryToBottom();
        onHistoryScroll();
    });

    textarea.addEventListener("keydown", (ev: KeyboardEvent) => {
        if (ev.key !== "Enter") return;
        if (ev.ctrlKey) {
            ev.preventDefault();
            void sendText();
            return;
        }
        if (ev.shiftKey) return;
        if (enterSends) {
            ev.preventDefault();
            void sendText();
        }
    });

    encryptCheck.addEventListener("change", () => {
        if (!ui || activeContactName === null) return;
        const c = contacts.get(activeContactName);
        if (!c) return;
        c.encryptOut = ui.encryptCheck.checked;
        setStatus(
            c.encryptOut
                ? "Szyfrowanie szeptow wlaczone"
                : "Szyfrowanie wylaczone - szepty wychodza jawnie",
            c.encryptOut ? "success" : "info"
        );
        updateControlsEnabled();
    });

    enterCheck.addEventListener("change", () => {
        if (!ui) return;
        enterSends = ui.enterCheck.checked;
        saveEnterSends(enterSends);
    });

    sendBtn.addEventListener("click", () => {
        void sendText();
    });

    clearBtn.addEventListener("click", () => {
        if (activeContactName === null) return;
        const c = contacts.get(activeContactName);
        if (!c || !c.aesKey) return;
        enterInline("confirmWipe");
    });

    inlineMode = null;
    renderAll();
    scheduleInitialScroll();
    return root;
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

function togglePopup(): void {
    if (!popup) return;
    try {
        if (popup.isOpen) {
            popup.close();
        } else {
            void popup.open();
            // Klient keszuje tresc persistent popupu, wiec createContent (i
            // scheduleInitialScroll z buildContent) odpala sie tylko przy
            // pierwszym otwarciu. Przy re-openie scroll na dol idzie stad.
            // Przy pierwszym otwarciu ui jeszcze nie istnieje i scheduler
            // z buildContent robi swoje - podwojne odpalenie jest bezbolesne.
            scheduleInitialScroll();
        }
    } catch (err) {
        console.error("secret_whisper toggle error:", err);
    }
}

export async function init(api: PluginApi): Promise<PluginInfo> {
    apiRef = api;
    enterSends = loadEnterSends();
    loadContacts();
    if (activeContactName === null && contacts.size > 0) {
        const first = contacts.keys().next();
        activeContactName = first.done ? null : first.value;
    }

    popup = (await api.ui.registerPersistentPopup({
        id: POPUP_ID,
        title: "Szyfrowane szepty",
        createContent: async () => buildContent(),
    })) as PopupHandle;

    menuHandle = api.ui.addPopupMenuEntry("Szyfrowane szepty", () => {
        togglePopup();
    }) as MenuHandle;

    aliasId = api.aliases.register(ALIAS_REGEX, () => {
        togglePopup();
        return true;
    });

    api.triggers.register(
        INCOMING_RE,
        (line: AnsiAwareBuffer, matches: RegExpMatchArray) => handleIncoming(line, matches),
        TAG
    );
    api.triggers.register(
        ECHO_RE,
        (line: AnsiAwareBuffer, matches: RegExpMatchArray) => handleEcho(line, matches),
        TAG
    );

    return {
        name: "secret_whisper",
        version: PLUGIN_VERSION,
        author: "Isithunzi000",
        description: "Szyfrowane szepty E2E (AES-256-GCM) między dwoma graczami",
    };
}

export async function destroy(): Promise<void> {
    if (aliasId && apiRef) {
        try {
            apiRef.aliases.remove(aliasId);
        } catch {
            // ignore
        }
    }
    aliasId = null;

    if (apiRef) {
        try {
            apiRef.triggers.removeByTag(TAG);
        } catch {
            // ignore
        }
    }

    if (menuHandle) {
        try {
            menuHandle.remove();
        } catch {
            // ignore
        }
        menuHandle = null;
    }

    if (popup) {
        try {
            if (popup.isOpen) popup.close();
        } catch {
            // ignore
        }
        popup = null;
    }

    removeStyle();

    try {
        reassembly.clear();
    } catch {
        // ignore
    }

    for (const p of pendingSends.values()) {
        try {
            window.clearTimeout(p.timer);
        } catch {
            // ignore
        }
    }
    pendingSends.clear();

    try {
        controlEcho.clear();
    } catch {
        // ignore
    }

    try {
        noticedEchoes.clear();
    } catch {
        // ignore
    }

    inflightMsgIds.clear();
    contacts.clear();
    activeContactName = null;
    ui = null;
    inlineMode = null;
    deriving = false;
    apiRef = null;
}
