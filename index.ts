import PluginApi, { PluginInfo, AnsiAwareBuffer, FooterButtonHandle } from "plugin-api";
import {
    ContactMachine2,
    EchoTracker,
    HISTORY_CAP,
    INNER2_TEXT,
    MACHINE_SNAPSHOT_VERSION,
    MARKER2,
    Reassembler,
    SendErrorTracker,
    TtlSet,
    armorPayload,
    base32Decode,
    bufferKey,
    buildDeleteInner,
    buildTextTimedInner,
    buildWipeHistoryInner,
    compareBytes,
    estimateMsgLines,
    matchHeader2,
    msgIdFromCounter,
    noticeEcho,
    noticeIncoming,
    noticeTelepathy,
    noticeTelepathyEcho,
    noticeTelepathyInvalid,
    parseFrame2,
    parseMachineSnapshot2,
    pushCapped,
    sasFromFp8,
    telepathyCommand,
    whisperCommand,
    x25519Base,
    buildVoiceInner,
    buildImageInner,
    buildPairRejectFrame,
    buildReactionInner,
    REACTION_EMOJIS,
    VOICE_TIER_MAX_LINES,
    voiceBudgetBytes,
} from "./wire.js";
import { createSentLog, SENTLOG_TYPE_LABELS } from "./sentlog.js";
import {
    IMAGE_FORMAT_AVIF,
    IMAGE_FORMAT_WEBP,
    IMAGE_MAX_DIM,
    IOS_COOLDOWN_LS_KEY,
    IOS_DECODE_TIMEOUT_MS,
    IOS_PRESETS,
    IOS_RUNG_TIMEOUT_MS,
    assertImageWireFit,
    cooldownRemaining,
    imageWireLines,
    readImageMetadata,
    runIosLadder,
    validateDecodedImage,
    validateImageDimensions,
    validateImageInputBytes,
    validateImageRungGeometry,
    withIosTimeout,
} from "./ios.js";
import { AVIF_WASM_B64 } from "./avif_wasm.js";
import {
    createIosPreviewState,
    imagePreviewLabel,
    IMG_NOTE_PROCESSING,
    IMG_NOTE_GRAY,
    IMG_NOTE_SEND_WAIT,
} from "./ios_state.js";
import {
    CODEC_LABELS,
    VOICE_HARD_STOP_MS,
    VOICE_HARD_STOP_SOLO_MS,
    VOICE_OPUS_FILE_RUNGS,
    VOICE_OPUS_RUNGS,
    cutVoiceCap,
    opusDietBytes,
    planMulticastVariants,
    resampleTo8k,
    trimSilence,
    voiceBitstreamComplete,
    voiceCapMs,
    voiceFileCapMs,
    voiceMinimumSamples,
    voiceTierLines,
    rungChain,
} from "./vos.js";
import { demuxOpusWebM, muxOpusWebM, packOpusDiet, unpackOpusDiet } from "./webm.js";
import { createWebVosAdapter } from "./arkszept_audio.js";
import { EMOJI_ALL, EMOJI_SECTIONS } from "./emoji.js";
import { createLocalStorageAdapter } from "./storage.js";
import { createCharacterContext } from "./character_context.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PLUGIN_VERSION = "4.7.1";
const PLUGIN_BUILD_DATE = "17-12-2026";

const TAG = "arkszept";
const POPUP_ID = "arkszept";
const STYLE_ID = "arkszept_style";

const NAME_RE = /^[A-Za-z]+$/;

const REASSEMBLY_TIMEOUT_MS = 120000;
// twardy cap otwartych buforow reassembly na kontakt (WIRE-v2 pkt. 3.1)
const REASSEMBLY_MAX_BUFFERS_PER_CONTACT = 32;
const SEND_ECHO_TIMEOUT_MS = 5000;
const ECHO_NOTICE_TTL_MS = 30000;
const SCROLL_BOTTOM_THRESHOLD_PX = 48;

const ORANGE_HEX = "#e08a3c";

const LS_CONTACTS_KEY_BASE = "arkszept.contacts";
const LS_ENTER_SENDS_KEY = "arkszept.enter_sends";
// autoplay glosowek (VoS, konsument w fali U4); domyslnie ON (UI-v3 pkt 8)
const LS_VOICE_AUTOPLAY_KEY = "arkszept.voice_autoplay";
const VOICE_AUTOPLAY_DEFAULT = true;
// W3e: tryb bindu nagrywania; domyslnie przelacznik (zero regresji).
// PTT = przytrzymaj klawisz: keydown start, keyup stop (tylko bind
// klawiszowy; mysz zawsze przelacznik)
const LS_VOICE_PTT_KEY = "arkszept.voice_ptt";
// A3 (1a): preferencja skali szarosci IoS, persist per postac
const LS_IOS_GRAY_KEY = "arkszept.v3.ios.gray";
const VOICE_PTT_DEFAULT = false;
const LS_CURRENT_CHAR_KEY = "currentCharacter";
// stan silnika v2 per kontakt (WIRE-v2 pkt. 11)
const LS_MACHINE_KEY_BASE = "arkszept.v2.machine";
const ENTER_SENDS_DEFAULT = true;

const checkedStorage = createLocalStorageAdapter(localStorage);

// W3a (2026-09-24, decyzja ownera): master toggle telepatii usuniety -
// nosnik wylacznie per kontakt (chip), telepatia sesyjna; odbior zawsze ON
// kontekstowe bledy wysylki ("Szepnij komu co?" / "Slucham?") dopasowywane
// tylko w krotkim oknie po wlasnej wysylce - gra nie podaje adresata
const SEND_ERROR_WINDOW_MS = 3000;

const ALIAS_REGEX = /^\/arkszept$/i;
const INCOMING_RE = /^(.+?) szepcze do ciebie: (.+)$/;
const ECHO_RE = /^Szepczesz do (.+?): (.+)$/;
// telepatia ("pomysl do <dopelniacz>"): zdalna (nadawca w dopelniaczu),
// lokalna (ta sama lokacja, nadawca w mianowniku), echo nadawcy
// "Myslisz do X: ..." (gra kapitalizuje forme i dokleja kropke) i bledy
// komend - wszystkie wzorce zweryfikowane na zywej grze (fala F3b)
const TELEPATHY_REMOTE_RE = /^W twoim umysle rozbrzmiewa glos ([A-Za-z]+): (.+)$/;
const TELEPATHY_LOCAL_RE =
    /^([A-Za-z]+) koncentruje sie przez chwile, a w twoim umysle rozbrzmiewa (?:jej|jego) glos: (.+)$/;
const TELEPATHY_ECHO_RE = /^Myslisz do ([A-Za-z]+): (.+)$/;
const ERR_TELEPATHY_RE = /^Slucham\?$/;
// cel telepatii offline/niedostepny
const ERR_TELEPATHY_OFFLINE_RE = /^Wydaje sie, ze nikt cie nie uslyszal\.$/;
// telepatia niedostepna (albo zla skladnia) - gra odpowiada tak samo
const ERR_TELEPATHY_INACTIVE_RE = /^Pomysl sobie \[co\] \?$/;
const ERR_WHISPER_RE = /^(?:Szepnij komu co\?|Nie widzisz takiej postaci\.)$/;



// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Direction = "in" | "out" | "info";
type StatusKind = "error" | "success" | "info";
// Szept i telepatia: wynik lokalny po transporcie albo rozpoznanym błędzie;
// echo służy tylko do notki i technicznej korelacji, timeout niczego nie cofa.
type SendStatus = "pending" | "wyslano" | "wyslano-czesciowo" | "nie-wyslano";
// nosnik wychodzacy per kontakt (chip); telepatia sesyjna (reload = szept)
type Bearer = "szept" | "telepatia";
// telepatia: twardy cap linii na jeden przekaz (decyzja ownera
// 2026-09-20). Gra ogranicza przekaz telepatyczny do ~3 linii; plugin
// trzyma 2 jako bufor bezpieczenstwa. Dotyczy wysylki (odrzut przed
// drutem) i odbioru (partCount > cap = ignor + notka).
const TELEPATHY_MAX_LINES = 2;

// ArkSzept v1 pkt. 5: nasze mozliwosci oglaszane w ramkach PAIR (cesura
// v3): bit0 VoS; U5: bit1 IoS + bit2 IoS-AVIF (dekoder AVIF natywny we
// wszystkich wspieranych przegladarkach); U6c: bit4 = reakcje emoji;
// W6: bit5 = VoS-Opus-diet. W7 (3.8.0): bit3 (legacy Opus/WebM) wyciety
// - zero kompatybilnosci wstecznej (decyzja ownera 2026-09-27, brak
// userow): peer ze starym caps 0x08 dostaje Codec2, ramki codec_id 4
// sa odrzucane jako nieznany kodek
const OUR_CAPS = 0x37;

// U1 (UI-v3 pkt 2): prog auto-doboru layoutu - szerokosc wewnetrzna roota
const TWO_PANE_MIN_PX = 640;
// U1 (UI-v3 pkt 3/10): paleta awatarow na kolorach danych klienta
// (--popup-data-*): ta sama osoba = zawsze ten sam kolor, a motyw klienta
// trzyma kontrast na obu skorach (PLAN-UI-4.1.0 etap 1; wczesniej
// sztywne hexy mierzone wylacznie na ciemnym tle)
const AVATAR_COLORS = ["var(--popup-data-gold)", "var(--popup-data-green)", "var(--popup-data-blue)", "var(--popup-data-purple)"];

type HistoryEntry = {
    ts: number;
    dir: Direction;
    text: string;
    status?: SendStatus;
    kind?: StatusKind;
    plain?: boolean;
    // W3e: nosnik, ktorym faktycznie pojechal wpis (ramka szyfrowana);
    // telepatia = mini-ikona glowa+promienie w meta dymka + tooltip
    bearer?: Bearer;
    // znikajace wiadomosci (F9): ttlSec z ramki/toggle'a; revealed = tresc
    // odslonieta klikiem; expiresAt = moment cichego usuniecia (null = placeholder)
    ttlSec?: number;
    revealed?: boolean;
    expiresAt?: number | null;
    // usuwanie wiadomosci (F10): licznik ramki MSG + odcisk epoki sesji
    // (fp8 w hex); zdalne kasowanie tylko dla wpisow biezacej epoki
    counter?: number;
    sessionFp?: string;
    // multicast (U3): nogi wysylki per odbiorca; wiersz statusu w dymku
    // zwijany (mcExpanded = rozwiniety RAM-only)
    recipients?: McLeg[];
    mcExpanded?: boolean;
    // Wpis zdjety przez zbiorcze DELETE; pozny blad dowolnej nogi moze go przywrocic.
    deleteRemovalPending?: boolean;
    // VoS (U4b): bitstream glosowki RAM-only (efemerycznosc z zalozenia,
    // pkt. 16.7); replay dowolny w ramach sesji
    voice?: { codecId: number; durationMs: number; caption: string; bitstream: Uint8Array };
    // IoS (U5): obraz z wpisem historii (RAM sesji, jak reszta historii);
    // TTL jak tekst (15.6 pkt 3) - pola ttlSec/revealed/expiresAt wspolne
    image?: { format: number; width: number; height: number; caption: string; bytes: Uint8Array; url?: string };
    // U6c: reakcje emoji (RAM-only jak historia); from = "ja" albo nazwa
    // kontaktu; toggle: ta sama emotka od tej samej osoby zdejmuje
    reactions?: { emoji: number; from: string }[];
    // Monotoniczna wersja wlasnego toggla; rollback nie moze nadpisac
    // nowszej swiadomej reakcji uzytkownika.
    reactionVersion?: number;
};

// U3 (UI-v3 pkt 6): jedna noga multicastu - wlasny tor pending -> echo,
// niepowodzenie z powodem rozpoznanego bledu przygotowania lub gry
type McLeg = { name: string; status: SendStatus; reason?: string; plain?: boolean; counter?: number; sessionFp?: string; deleted?: boolean; reactions?: { emoji: number; from: string }[] };

type Contact = {
    name: string;
    // Generacja wlasciciela: stary obiekt o tej samej nazwie nie staje sie
    // ponownie aktywny po powrocie do wczesniejszej postaci.
    characterGeneration: number;
    // dopelniacz ("kogo?"): komenda telepatii "pomysl do X" + indeks
    // odwrotny odbioru telepatii zdalnej; "" = brak (gating dopilnuje)
    genitive: string;
    // celownik ("komu?"): komenda "szepnij X"; "" = brak
    dative: string;
    // nosnik wychodzacy (szept | telepatia) - RAM-only, NIE persistowany
    // (W3a: telepatia to czasowy bonus w grze, reload wraca na szept)
    bearer: Bearer;
    // silnik ArkSzept v1: maszyna stanow N/O/P + sesja (klucze kierunkowe,
    // liczniki, okno grace) - cala kryptografia i stan parowania zyja tutaj
    machine: ContactMachine2;
    history: HistoryEntry[];
    unseenCount: number;
    scrollTop: number;
    // RAM-only (celowo NIE serializowane): restart klienta = z powrotem ON.
    // Wylacza TYLKO szyfrowanie wychodzace; odbior i ramki kontrolne
    // dzialaja niezaleznie od tego checkboxa.
    encryptOut: boolean;
    // RAM-only: stawiana przez reportDesync, kasowana przez pomyslny decrypt,
    // re-pair, reset (obu stron) i unpair. Zrodlo banera desync (strefa 2).
    desync: boolean;
    // U4b: wyciszenie glosu per kontakt (lokalne; nie rusza parowania;
    // wyciszone glosowki nie graja, wpis z replay zostaje) - persist
    voiceMuted: boolean;
};

type PendingSend = {
    contactName: string;
    entry: HistoryEntry;
    timer: number;
    // U3: noga multicastu + rozmowa do przerenderowania (dymek zyje w
    // aktywnej rozmowie nadawcy, nie u odbiorcy) + hak kolejki szeregowej
    mcLeg?: McLeg;
    viewName?: string;
};

// Rekord jednej linii szyfrogramu: nadawca z regexa gry + oryginalny tekst
// linii (do re-print, gdy wiadomosc nie rozszyfruje sie lub nie dojdzie cala)
// + nosnik linii (telepatia drukuje wlasna notke zamiast "szepcze").
type LineRecord = {
    sender: string;
    originalText: string;
    bearer?: Bearer;
};



type InlineMode = null | "add" | "edit" | "confirmDelete";

type UiRefs = {
    root: HTMLElement;
    listPane: HTMLElement;
    convPane: HTMLElement;
    contactList: HTMLElement;
    search: HTMLInputElement;
    backBtn: HTMLButtonElement;
    backBadge: HTMLElement;
    convName: HTMLElement;
    bearerChip: HTMLButtonElement;
    ttlChip: HTMLButtonElement;
    logChip: HTMLButtonElement;
    shieldBtn: HTMLButtonElement;
    menuBtn: HTMLButtonElement;
    contactInlineHost: HTMLElement;
    menuHost: HTMLElement;
    bannerHost: HTMLElement;
    history: HTMLElement;
    // B2: wrapper (niescrollowany, position:relative) — kotwica chipa
    // 'nowe ponizej' przy viewport; sam scroll zyje na .arkszept-history
    historyWrap: HTMLElement;
    newBelow: HTMLElement;
    newBelowCount: HTMLElement;
    textarea: HTMLTextAreaElement;
    encryptCheck: HTMLInputElement;
    enterCheck: HTMLInputElement;
    toolTtl: HTMLButtonElement;
    // 4.0.11: ⚙ w stopce listy - gate'owany na nagrywanie (abort)
    settingsBtn: HTMLButtonElement;
    toolEmoji: HTMLButtonElement;
    micBtn: HTMLButtonElement;
    imgBtn: HTMLButtonElement;
    fileBtn: HTMLButtonElement;
    lineCounter: HTMLElement;
    doBtn: HTMLButtonElement;
    pickerHost: HTMLElement;
    // W32: overlay pickera emoji (absolutny w root, nie rozpycha layoutu)
    emojiHost: HTMLElement;
    sendBtn: HTMLButtonElement;
    status: HTMLElement;
};

type MenuHandle = { remove: () => void } | null;
type PopupHandle = {
    isOpen: boolean;
    open: () => Promise<void> | void;
    close: () => void;
    // v4.0.18: persistent popup handle klienta daje onClose — odpala sie
    // tez przy zamknieciu inicjowanym przez klienta (pointerdown poza
    // panelem, X, Escape); guard footer-toggle na tym polega
    onClose: (callback: () => void) => void;
} | null;

// ---------------------------------------------------------------------------
// VoS (ArkSzept v1 pkt. 16): adapter audio. Produkcyjny = Web Audio +
// MediaRecorder + WASM (Codec2 zawsze z bundle'a; Opus natywnie albo WASM
// na Safari). Testy (rt) wstrzykuja fake przez globalThis.__arkszeptVosAdapter
// - cala polityka (drabinka, trim, warianty) zyje w czystym vos.js.
// ---------------------------------------------------------------------------

type VosStopResult = { pcm: Int16Array; sampleRate: number };

type VosAdapter = {
    // nagrywanie zawsze pelnym pasmem PCM; bitrate dobiera drabinka
    // best-fit po trimie (enkoder dostaje go tylko przy encodeOpusWebm)
    start(): Promise<void>;
    stop(): Promise<VosStopResult>;
    abort?(): Promise<void>;
    encodeCodec2(pcm: Int16Array, codecId: number): Promise<Uint8Array>;
    decodeCodec2(bits: Uint8Array, codecId: number): Promise<Int16Array>;
    playPcm(pcm: Int16Array, sampleRate: number): Promise<void>;
    playWebm(bytes: Uint8Array): Promise<void>;
    // U4c: tor plikowy - dekodowanie dowolnego formatu przez przegladarke
    // (fala 4.0.19: PCM w ORYGINALNEJ probkowaniu - pelne pasmo dla
    // Opusa; resample 8 k dopiero na sciezce Codec2)
    // + kandydat Opus czysto z WASM (bez MediaRecorder/WebCodecs)
    decodeAudioFile(bytes: Uint8Array): Promise<{ pcm: Int16Array; sampleRate: number }>;
    encodeOpusWebm(pcm: Int16Array, fromRate?: number, bitrateBps?: number, app?: number): Promise<Uint8Array>;
    // F-4b (audyt W8): teardown przy destroy pluginu — zamyka konteksty
    // audio i odcinki mikrofonu, ktore inaczej wisialy do konca sesji strony
    close?(): Promise<void>;
};

// binaria WASM z base64 bundle'a; strictna wersja b64ToBytes (istnieje
// nizej, parser LS) dla modulow kodekow - tu wiadomo, ze dane sa nasze
function wasmFromB64(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

// Jedna kopia dokladnego widoku chroni Blob, WASM i transfer przed bajtami
// spoza subarray. Nie zwracamy calego bazowego ArrayBuffer.
function exactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
}

const vos: VosAdapter =
    (globalThis as unknown as { __arkszeptVosAdapter?: VosAdapter }).__arkszeptVosAdapter ||
    createWebVosAdapter();

// ---------------------------------------------------------------------------
// IoS (ArkSzept v1 pkt. 15): adapter obrazow. Produkcyjny = canvas/ImageBitmap
// (decode + downscale + WebP) + AVIF WASM z bundle'a (speed 8, decyzja 24);
// re-encode normatywny usuwa EXIF/metadane (wymog prywatnosci, 15.5 pkt 2).
// Testy (rt) wstrzykuja fake przez globalThis.__arkszeptIosAdapter.
// ---------------------------------------------------------------------------

type IosDecoded = { rgba: Uint8Array; width: number; height: number };

type IosAdapter = {
    decodeImage(bytes: Uint8Array): Promise<IosDecoded>;
    encodeImage(d: IosDecoded, maxDim: number, quality: number, format: number, gray?: boolean): Promise<Uint8Array>;
    createImageUrl(bytes: Uint8Array, format: number): string;
    close?(): void;
};

// 7K-B1: dispatch doklejany tekstowo do transformowanego glue avif_enc.js
// w Web Workerze (lustro 1:1 www arkszept_ios.js). Protokol postMessage:
// init {wasm transfer} -> ready | error(id="__init__"); encode {id, rgba
// transfer, w, h, opts} -> encoded {id, buf transfer} | error {id}.
const WORKER_DISPATCH = `
// arkszept avif worker dispatch (doklejone po transformowanym glue)
var __arkszeptEnc = null;
self.onmessage = function (ev) {
  var m = ev.data;
  if (m.type === "init") {
    Module({ wasmBinary: new Uint8Array(m.wasm), locateFile: function (p) { return p; } })
      .then(function (M) { __arkszeptEnc = M.encode; self.postMessage({ type: "ready" }); })
      .catch(function (e) {
        self.postMessage({ type: "error", id: "__init__", message: String((e && e.message) || e) });
      });
  } else if (m.type === "encode") {
    try {
      var out = __arkszeptEnc(new Uint8Array(m.rgba), m.w, m.h, m.opts);
      if (!out) throw new Error("AVIF encode zwrocil null");
      var buf = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
      self.postMessage({ type: "encoded", id: m.id, buf: buf }, [buf]);
    } catch (e) {
      self.postMessage({ type: "error", id: m.id, message: String((e && e.message) || e) });
    }
  }
};
`;

function createWebIosAdapter(): IosAdapter {
    let avifMod: any = null;
    async function avif(): Promise<any> {
        if (!avifMod) {
            const mod = await import("./avif_enc.js");
            avifMod = await mod.default({ wasmBinary: wasmFromB64(AVIF_WASM_B64), locateFile: (p: string) => p });
        }
        return avifMod;
    }

    // Worker ma wlasna generacje. Timeout, blad i close uniewazniaja cala
    // generacje, dzieki czemu pozne zdarzenia nie trafia do nowych zadan.
    let avifWorker: Worker | null = null;
    let avifWorkerBootP: Promise<Worker> | null = null;
    let avifWorkerUrl: string | null = null;
    let avifWorkerGeneration = 0;
    let avifClosed = false;
    let avifWorkerSeq = 0;
    const avifWorkerPending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();

    function avifClosedError(): Error {
        return new Error("Adapter obrazów jest zamknięty");
    }
    function avifWorkerFailAll(err: Error): void {
        for (const p of avifWorkerPending.values()) p.reject(err);
        avifWorkerPending.clear();
    }
    function avifWorkerTeardown(err: Error): void {
        avifWorkerGeneration += 1;
        const worker = avifWorker;
        const url = avifWorkerUrl;
        avifWorker = null;
        avifWorkerUrl = null;
        avifWorkerBootP = null;
        if (worker) {
            worker.onmessage = null;
            worker.onerror = null;
            try { worker.terminate(); } catch { /* zasob i tak jest odlaczony */ }
        }
        if (url) {
            try { URL.revokeObjectURL(url); } catch { /* jsdom: brak revoke */ }
        }
        avifWorkerFailAll(err);
    }
    function avifWorkerBootCurrent(generation: number, boot: Promise<Worker>): boolean {
        return !avifClosed && avifWorkerGeneration === generation && avifWorkerBootP === boot;
    }
    function avifWorkerBoot(): Promise<Worker> {
        if (avifClosed) return Promise.reject(avifClosedError());
        if (avifWorkerBootP) return avifWorkerBootP;
        if (avifWorker) return Promise.resolve(avifWorker);

        const generation = avifWorkerGeneration;
        const boot = new Promise<Worker>((resolve, reject) => {
            // Rejestr przed fetch pozwala close() przerwac takze oczekiwanie
            // na samo pobranie glue, nie tylko na odpowiedz ready.
            avifWorkerPending.set("__init__", { resolve, reject });
        });
        avifWorkerBootP = boot;
        void (async () => {
            if (typeof Worker !== "function" || typeof fetch !== "function")
                throw new Error("worker/fetch niedostepne");
            const glueUrl = new URL("./avif_enc.js", import.meta.url);
            const glueTxt = await (await fetch(glueUrl)).text();
            if (!avifWorkerBootCurrent(generation, boot)) throw avifClosedError();
            // ESM -> classic worker: strip default export, import.meta zakazany.
            const src = glueTxt
                .split("export default Module;").join("")
                .split("import.meta.url").join("self.location.href")
                + "\n" + WORKER_DISPATCH;
            avifWorkerUrl = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
            const w = new Worker(avifWorkerUrl);
            avifWorker = w;
            w.onmessage = (ev: MessageEvent) => {
                if (!avifWorkerBootCurrent(generation, boot) || avifWorker !== w) return;
                const m = ev.data as { type: string; id?: string; buf?: ArrayBuffer; message?: string };
                if (m.type === "ready") {
                    const p = avifWorkerPending.get("__init__");
                    if (p) { avifWorkerPending.delete("__init__"); p.resolve(w); }
                    return;
                }
                if (typeof m.id !== "string") return;
                const p = avifWorkerPending.get(m.id);
                if (!p) return;
                if (m.type === "encoded") {
                    avifWorkerPending.delete(m.id);
                    p.resolve(new Uint8Array(m.buf as ArrayBuffer));
                    return;
                }
                if (m.type === "error") {
                    avifWorkerTeardown(new Error(m.message || "worker error"));
                }
            };
            w.onerror = (e: ErrorEvent) => {
                if (!avifWorkerBootCurrent(generation, boot) || avifWorker !== w) return;
                avifWorkerTeardown(new Error("worker onerror: " + (e && e.message)));
            };
            const wasm = exactArrayBuffer(wasmFromB64(AVIF_WASM_B64));
            w.postMessage({ type: "init", wasm }, [wasm]);
        })().catch((err) => {
            if (avifWorkerBootCurrent(generation, boot)) {
                avifWorkerTeardown(err instanceof Error ? err : new Error(String(err)));
            }
        });
        return boot;
    }

    async function encodeAvif(pxU8: Uint8Array, w: number, h: number, opts: Record<string, unknown>): Promise<Uint8Array> {
        if (avifClosed) throw avifClosedError();
        try {
            const operation = (async () => {
                const worker = await avifWorkerBoot();
                if (avifClosed) throw avifClosedError();
                const id = String(++avifWorkerSeq);
                const buf = exactArrayBuffer(pxU8);
                return await new Promise<Uint8Array>((resolve, reject) => {
                    avifWorkerPending.set(id, { resolve, reject });
                    try {
                        worker.postMessage({ type: "encode", id, rgba: buf, w, h, opts }, [buf]);
                    } catch (err) {
                        avifWorkerTeardown(err instanceof Error ? err : new Error(String(err)));
                    }
                });
            })();
            // Jeden limit obejmuje boot i enkod. Kazde wywolanie ma wlasny
            // timeout, a jego zadanie rozstrzyga sie dokladnie raz.
            return await withIosTimeout(operation, IOS_RUNG_TIMEOUT_MS);
        } catch (err) {
            if (avifClosed) throw avifClosedError();
            if ((err as { code?: string } | null)?.code === "IOS_RUNG_TIMEOUT") {
                avifWorkerTeardown(err instanceof Error ? err : new Error(String(err)));
            }
            const M = await avif();
            if (avifClosed) throw avifClosedError();
            const out = M.encode(pxU8, w, h, opts);
            if (!out) throw new Error("AVIF encode zwrocil null");
            return out;
        }
    }
    return {
        async decodeImage(bytes) {
            validateImageInputBytes(bytes.byteLength);
            const metadata = readImageMetadata(bytes);
            // Znane naglowki odrzucaja bombe wymiarow przed wywolaniem dekodera.
            if (metadata) validateImageDimensions(metadata.width, metadata.height);
            const blob = new Blob([exactArrayBuffer(bytes)]);
            const targetFor = (width: number, height: number) => {
                validateImageDimensions(width, height);
                const scale = Math.min(1, IMAGE_MAX_DIM / Math.max(width, height));
                return {
                    width: Math.max(1, Math.round(width * scale)),
                    height: Math.max(1, Math.round(height * scale)),
                };
            };
            const sourceTarget = metadata && metadata.allowResize
                ? targetFor(metadata.width, metadata.height)
                : null;
            const resize = sourceTarget !== null &&
                (sourceTarget.width !== metadata.width || sourceTarget.height !== metadata.height);
            let bmp: ImageBitmap;
            if (resize && sourceTarget) {
                try {
                    bmp = await createImageBitmap(blob, {
                        resizeWidth: sourceTarget.width,
                        resizeHeight: sourceTarget.height,
                        resizeQuality: "high",
                    });
                } catch (err) {
                    // TypeError oznacza brak obslugi opcji. Blad samego obrazu
                    // nie uzasadnia ponownego, pelnego dekodowania.
                    if (!(err instanceof TypeError)) throw err;
                    bmp = await createImageBitmap(blob);
                }
            } else {
                bmp = await createImageBitmap(blob);
            }
            try {
                const bmpW = bmp.width;
                const bmpH = bmp.height;
                const target = targetFor(bmpW, bmpH);
                // Silnik moze zignorowac resize. Canvas ma wtedy od razu
                // docelowe wymiary; pelny bitmapowy dekod nie jest dodatkowo
                // kopiowany do canvas o rozmiarze zrodla.
                const canvas = document.createElement("canvas");
                canvas.width = target.width;
                canvas.height = target.height;
                const g = canvas.getContext("2d");
                if (!g) throw new Error("brak canvas 2d");
                if (target.width === bmpW && target.height === bmpH) {
                    g.drawImage(bmp, 0, 0);
                } else {
                    g.drawImage(bmp, 0, 0, target.width, target.height);
                }
                const data = g.getImageData(0, 0, target.width, target.height);
                const decoded = {
                    rgba: new Uint8Array(data.data.buffer.slice(0)),
                    width: target.width,
                    height: target.height,
                };
                validateDecodedImage(decoded);
                return decoded;
            } finally {
                bmp.close();
            }
        },
        async encodeImage(d, maxDim, quality, format, gray) {
            // downscale do maxDim (dluzsza krawedz), potem re-encode
            const geometry = validateImageRungGeometry(d, maxDim);
            const scale = Math.min(1, maxDim / Math.max(d.width, d.height));
            const w = geometry.width;
            const h = geometry.height;
            const canvas = document.createElement("canvas");
            canvas.width = d.width;
            canvas.height = d.height;
            const g = canvas.getContext("2d");
            if (!g) throw new Error("brak canvas 2d");
            g.putImageData(
                new ImageData(new Uint8ClampedArray(d.rgba), d.width, d.height), 0, 0);
            let outW = d.width, outH = d.height, src: CanvasImageSource = canvas;
            let scaled = canvas;
            if (scale < 1) {
                scaled = document.createElement("canvas");
                scaled.width = w;
                scaled.height = h;
                const g2 = scaled.getContext("2d");
                if (!g2) throw new Error("brak canvas 2d");
                g2.drawImage(src, 0, 0, w, h);
                outW = w;
                outH = h;
            }
            if (format === IMAGE_FORMAT_AVIF) {
                const g2 = scaled.getContext("2d");
                if (!g2) throw new Error("brak canvas 2d");
                const px = g2.getImageData(0, 0, outW, outH);
                // ravif subsample: 0 = GRAYSCALE (konwersja RGB -> luma
                // Rec.601 — celowo TYLKO dla trybu gray, nigdy dla koloru!),
                // 1 = yuv420p, 2 = yuv422p, 3 = yuv444p.
                // 7K-B1: enkod w Workerze (nie blokuje watku glownego), plan B
                // main-thread w encodeAvif przy braku workera/bledzie.
                return await encodeAvif(
                    new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength),
                    outW, outH,
                    {
                        quality, qualityAlpha: quality, denoiseLevel: 0,
                        tileRowsLog2: 0, tileColsLog2: 0, speed: 8,
                        subsample: gray ? 0 : 1,
                        chromaDeltaQ: false, sharpness: 0, enableSharpYUV: false,
                        tune: 0, bitDepth: 8,
                    });
            }
            if (gray) {
                // A3 (1a): WebP w skali szarosci — preferowany filtr CSS
                // (jeden pass GPU), fallback reczna luma Rec.601 (Safari
                // bez ctx.filter, stary Chromium)
                const g3 = scaled.getContext("2d") as (Omit<CanvasRenderingContext2D, "filter"> & { filter?: string }) | null;
                if (!g3) throw new Error("brak canvas 2d");
                if ("filter" in g3) {
                    g3.filter = "grayscale(1)";
                    g3.drawImage(src, 0, 0, outW, outH);
                    g3.filter = "none";
                } else {
                    const id = g3.getImageData(0, 0, outW, outH);
                    const d = id.data;
                    for (let i = 0; i < d.length; i += 4) {
                        const l = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
                        d[i] = d[i + 1] = d[i + 2] = l;
                    }
                    g3.putImageData(id, 0, 0);
                }
            }
            const blob = await new Promise<Blob | null>((r) =>
                scaled.toBlob(r, "image/webp", quality / 100));
            if (!blob) throw new Error("canvas.toBlob webp zwrocil null");
            return new Uint8Array(await blob.arrayBuffer());
        },
        createImageUrl(bytes, format) {
            const mime = format === IMAGE_FORMAT_AVIF ? "image/avif" : "image/webp";
            return URL.createObjectURL(new Blob([exactArrayBuffer(bytes)], { type: mime }));
        },
        close() {
            if (avifClosed) return;
            avifClosed = true;
            avifWorkerTeardown(avifClosedError());
        },
    };
}

const ios: IosAdapter =
    (globalThis as unknown as { __arkszeptIosAdapter?: IosAdapter }).__arkszeptIosAdapter ||
    createWebIosAdapter();

// ---------------------------------------------------------------------------
// Module state (memory only; trwaly stan v2 zyje w localStorage per kontakt)
// ---------------------------------------------------------------------------

let apiRef: PluginApi | null = null;
// Kazde init tworzy nowa generacje. Stare kontinuacje nie staja sie ponownie
// aktualne po destroy/reinit nawet wtedy, gdy aktywna jest ta sama postac.
let pluginLifecycleGeneration = 0;
let pluginLifecycleActive = false;
let pluginDestroyPromise: Promise<void> | null = null;
let popup: PopupHandle = null;
let menuHandle: MenuHandle = null;
let footerHandle: FooterButtonHandle | null = null;
let aliasId: string | null = null;

// v4.0.18: footer button (jak w ArkMail) wysyla /arkszept przez onClick,
// ale klient (useDockablePopup) zamyka nieprzypiety popup na pointerdown
// poza nim — a klawisz stopki zyje poza panelem. Mousedown zamyka wiec
// okno, zanim onClick emituje komende, i toggle widzi isOpen=false:
// klawisz otwiera okno, ale nigdy go nie zamyka (alias z klawiatury
// dziala, bo nie ma mousedown). Guard: onClose handle'a odpala sie tez
// przy zamknieciu inicjowanym przez klienta (X, Escape, pointerdown
// poza panelem). Zapamietujemy taki moment i pomijamy reopen toggle'a
// wykonanego zaraz po nim — to ta sama gesta uzytkownika (mousedown
// zamknal, click mial zamknac), wiec okno zamkniete zostaje.
let lastClientCloseAt = 0;
let selfCloseInProgress = false;
const CLIENT_CLOSE_GUARD_MS = 500;

// U1 (UI-v3 pkt 2/9): stan layoutu i nawigacji jednopanelowej - RAM per
// okno; ResizeObserver koryguje twoPane na zywo z szerokosci roota
let twoPane = true; // nadpisywane przez applyLayout przy pierwszym pomiarze w init
let singlePaneView: "list" | "conversation" = "list";
let listSearch = "";
let rootResizeObserver: ResizeObserver | null = null;

const contacts = new Map<string, Contact>();
const characterContext = createCharacterContext(localStorage, LS_CURRENT_CHAR_KEY);
type CharacterContextToken = NonNullable<ReturnType<typeof characterContext.capture>>;
type CharacterOperation = {
    context: CharacterContextToken;
    contact: Contact | null;
    lifecycle: number;
};
// skladanie fragmentow - czysta maszyna stanu z wire.js; onComplete dopiety nizej
// (deklaracje funkcji sa hoistowane, wywolanie i tak jest async)
const reassembly = new Reassembler({
    timeoutMs: REASSEMBLY_TIMEOUT_MS,
    maxBuffersPerBucket: REASSEMBLY_MAX_BUFFERS_PER_CONTACT,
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
// Kolizja klucza uniewaznia korelacje echa zamiast nadpisywac rekord innej
// operacji. Wygaszenie po oknie korelacji pozwala pozniej ponownie uzyc klucza.
const ambiguousPendingSends = new TtlSet({
    ttlMs: SEND_ECHO_TIMEOUT_MS,
    setTimeoutFn: (cb: () => void, ms: number) => window.setTimeout(cb, ms),
    clearTimeoutFn: (id: number) => window.clearTimeout(id),
});
// A1: klucz per kontakt - "nazwa:msgId" (nazwy bez ":", NAME_RE). msgId = 15
// bitow licznika, wspoldzielone miedzy rozmowami; bez nazwy echo jednej
// rozmowy kasowaloby oczekujaca wysylke drugiej w tym samym ticku licznika.
function pendingKey(name: string, msgId: string): string {
    return name + ":" + msgId;
}

// Rejestracja nigdy nie zastepuje aktywnego rekordu. Przy kolizji oba wpisy
// traca korelacje echa, ale swiadomy transport obu operacji przebiega dalej.
function registerPendingSend(key: string, record: PendingSend): boolean {
    const previous = pendingSends.get(key);
    if (previous || ambiguousPendingSends.has(key)) {
        if (previous) {
            window.clearTimeout(previous.timer);
            pendingSends.delete(key);
        }
        window.clearTimeout(record.timer);
        ambiguousPendingSends.add(key);
        return false;
    }
    pendingSends.set(key, record);
    return true;
}
// A2: namespace ramek kontrolnych - "ctl:" odcina zderzenie identyfikatora
// kontrolki z kluczem "nazwa:msgId" pendingSends (te same 3 znaki msgId).
function ctlKey(id: string): string {
    return "ctl:" + id;
}
// Korelacja wlasnych ech ramek kontrolnych. Nie reprezentuje odbioru przez
// rozmowce i nie zmienia wyniku operacji; timeout jedynie usuwa wpis.
const controlEcho = new EchoTracker({
    timeoutMs: SEND_ECHO_TIMEOUT_MS,
    setTimeoutFn: (cb: () => void, ms: number) => window.setTimeout(cb, ms),
    clearTimeoutFn: (id: number) => window.clearTimeout(id),
});

type ControlEchoMeta = {
    kind: SendCtrl | "mc-del-leg";
    contactName: string;
    hostName?: string;
    entry?: HistoryEntry;
    leg?: McLeg;
    announce?: boolean;
};

function registerControlEcho(
    c: Contact,
    frame: Uint8Array,
    msgId: string,
    meta: ControlEchoMeta,
    forceBearer?: Bearer
): number {
    const lines = armorPayload(frame, msgId);
    if (lines.length !== 1) throw new Error("ramka kontrolna musi miec jedna linie");
    const bearer = forceBearer || bearerOf(c);
    return controlEcho.register(ctlKey(msgId), {
        ...meta,
        payload: lines[0].toUpperCase(),
        recipient: bearer === "telepatia" ? c.genitive : c.dative,
        bearer: bearer,
        epoch: c.machine.session.epoch,
        characterGeneration: c.characterGeneration,
    });
}

// echa fragmentow jednej wiadomosci: notka "Szepczesz do X..." tylko za
// pierwszym echem, pozostale echa tego msgId znikaja cicho (RAM-only, TTL)
const noticedEchoes = new TtlSet({
    ttlMs: ECHO_NOTICE_TTL_MS,
    setTimeoutFn: (cb: () => void, ms: number) => window.setTimeout(cb, ms),
    clearTimeoutFn: (id: number) => window.clearTimeout(id),
});

let activeContactName: string | null = null;
type DraftOperation = { contactName: string; value: string; version: number };
let draftContactName: string | null = null;
let draftVersion = 0;
const claimedDrafts = new Set<string>();
let ui: UiRefs | null = null;
let inlineMode: InlineMode = null;
let busy = false;
let enterSends = ENTER_SENDS_DEFAULT;
// dirty state formularzy inline (dodaj/edytuj): opuszczenie brudnego
// formularza (switch, menu, Escape, zamkniecie okna) pyta Zapisz/Odrzuc/Wroc
let inlineDirty = false;
let inlineSubmit: (() => void | Promise<void>) | null = null;
let inlineGuardAction: (() => void) | null = null;
// okno kontekstowych bledow wysylki: ostatnia wyslana wiadomosc tekstowa
// (gra zwraca "Szepnij komu co?" / "Slucham?" bez adresata)
let lastSentAt = -1e15;
// fala D: ctrl rozstrzyga atrybucję błędu gry — akcje kontrolne (delete 1:1,
// wipe, unpair, pair) NIE mogą paść na ostatnią wysyłkę tekstu. entry tylko
// dla ścieżek, które go używają (tekst, del 1:1, mc-del-leg).
type SendCtrl = "del" | "del-leg" | "wipe" | "unpair" | "pair-offer" | "pair-accept" | "pair-reject" | "reset" | "react";
type SendOperationRef = {
    contactName: string;
    entry?: HistoryEntry;
    mcLeg?: McLeg;
    ctrl?: SendCtrl;
    msgId?: string;
    controlOperationId?: number;
    hostName?: string;
    entryIndex?: number;
    entryRemovedByDelete?: boolean;
    failed?: boolean;
    sentLines?: number;
    totalLines?: number;
    transportComplete?: boolean;
    successEntry?: HistoryEntry;
};
let lastSentRef: SendOperationRef | null = null;
const sendErrors = new SendErrorTracker({
    timeoutMs: SEND_ERROR_WINDOW_MS,
    now: () => Date.now(),
});

// 4.7.0-dev.1: surowy dziennik wyslanych ramek — globalny bufor RAM-only
// (cap 1 MB, parzystosc z www; czysty modul sentlog.js, testy
// tests/sentlog-lifecycle.test.mjs). Rejestruje WYLACZNIE ramki, ktorych
// co najmniej jedna linia fizycznie poszla na drut.
const sentLog = createSentLog();
let sentLogViewOpen = false;
let sentLogFilterAll = false;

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

function hasSubtle(): boolean {
    return typeof crypto !== "undefined" && !!crypto.subtle;
}

// ---------------------------------------------------------------------------
// Entropia: kazdy nowy klucz prywatny pochodzi wylacznie z CSPRNG.
// ---------------------------------------------------------------------------

function randomBytesCsprng(n: number): Uint8Array | null {
    try {
        if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
            return null;
        }
        return crypto.getRandomValues(new Uint8Array(n));
    } catch {
        return null;
    }
}

// Sync, bo ContactMachine2 wywoluje keygen synchronicznie. Brak CSPRNG lub
// niepelny wynik przerywa parowanie przed utworzeniem nowej oferty.
function generateKeyPair(): { priv: Uint8Array; pub: Uint8Array } {
    const rb = randomBytesCsprng(32);
    if (!rb || rb.length !== 32) throw new Error("CSPRNG niedostepny — oczekiwano 32 bajtow");
    return { priv: rb, pub: x25519Base(rb) };
}

// ---------------------------------------------------------------------------
// Trwaly stan v2 (WIRE-v2 pkt. 11): snapshot silnika per kontakt.
// Bajty w localStorage jako base64. Awaria zapisu = false - silnik
// wtedy PRZERYWA wysylke i cofa licznik (pkt. 5.4).
// ---------------------------------------------------------------------------

function bytesToB64(bytes: Uint8Array): string {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}

function b64ToBytes(s: string): Uint8Array | null {
    try {
        const bin = atob(s);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    } catch {
        return null;
    }
}

function captureCharacterContext(): CharacterContextToken | null {
    return characterContext.capture();
}

function characterContextIsCurrent(context: CharacterContextToken | null): boolean {
    return characterContext.isCurrent(context);
}

function captureCharacterOperation(contact: Contact | null = null): CharacterOperation | null {
    if (!pluginLifecycleActive) return null;
    const context = captureCharacterContext();
    if (!context || !characterContextIsCurrent(context)) return null;
    if (contact && (contacts.get(contact.name) !== contact || contact.characterGeneration !== context.generation)) return null;
    return { context: context, contact: contact, lifecycle: pluginLifecycleGeneration };
}

function characterOperationCurrent(operation: CharacterOperation | null): boolean {
    if (!operation || !pluginLifecycleActive || operation.lifecycle !== pluginLifecycleGeneration ||
        !characterContextIsCurrent(operation.context)) return false;
    return operation.contact === null ||
        (contacts.get(operation.contact.name) === operation.contact &&
            operation.contact.characterGeneration === operation.context.generation);
}

function charPrefix(context: CharacterContextToken | null = captureCharacterContext()): string {
    const prefix = characterContext.storageKey(context, "");
    if (prefix === null) throw new Error("Brak aktywnej postaci");
    return prefix;
}

function machineStorageKey(
    contactName: string,
    context: CharacterContextToken | null = captureCharacterContext()
): string {
    return charPrefix(context) + LS_MACHINE_KEY_BASE + "." + contactName.toLowerCase();
}

// Znikajace wiadomosci (fala F9): przelacznik per kontakt, domyslnie
// wylaczony (swiadomy opt-in); presety sztywne jak w komunikatorach -
// maly popup, zero walidacji dowolnego czasu. Nieretroaktywne: dziala
// tylko na wiadomosci wyslane po wlaczeniu.
const TTL_PRESETS: number[] = [0, 30, 120, 600, 3600];
const TTL_LABELS: Record<number, string> = {
    0: "Wyłączone",
    30: "30 sekund",
    120: "2 minuty",
    600: "10 minut",
    3600: "1 godzina",
};

function ttlKey(
    contactName: string,
    context: CharacterContextToken | null = captureCharacterContext()
): string {
    return charPrefix(context) + LS_MACHINE_KEY_BASE + "." + contactName.toLowerCase() + ".disappearing";
}

function loadTtlSec(contactName: string): number | null {
    try {
        const raw = localStorage.getItem(ttlKey(contactName));
        if (raw === null) return null; // domyslnie wylaczone
        const v = Number(raw);
        return TTL_PRESETS.includes(v) && v > 0 ? v : null;
    } catch {
        return null;
    }
}

async function saveTtlSec(contactName: string, sec: number | null): Promise<boolean> {
    const operation = captureCharacterOperation();
    if (!operation) return false;
    const key = ttlKey(contactName, operation.context);
    const saved = sec === null ? await checkedStorage.remove(key) : await checkedStorage.set(key, String(sec));
    return saved && characterOperationCurrent(operation);
}

// Odcisk epoki sesji w hex (straznik usuwania F10): wpisy z poprzedniego
// parowania maja inny fp8 i nie podlegaja zdalnemu kasowaniu.
function fp8Hex(fp8: Uint8Array | null): string {
    if (!fp8) return "";
    return Array.from(fp8)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
}

type MachineSnapshotArg = {
    state: string;
    verified: boolean;
    pending: { pub: Uint8Array; priv: Uint8Array }[];
    incoming: Uint8Array | null;
    fp8: Uint8Array | null;
    peerCaps?: number; // v3: caps peera z parowania
    session: {
        kSend: Uint8Array | null;
        kRecv: Uint8Array | null;
        nextSend: number;
        lastRecv: number;
    };
};

function persistContactMachine(c: Contact): (snapshot: MachineSnapshotArg) => boolean {
    const context = captureCharacterContext();
    return (snapshot) => {
        try {
            if (!characterContextIsCurrent(context) || contacts.get(c.name) !== c ||
                c.characterGeneration !== context.generation) return false;
            if (!checkedStorage.setSync(
                machineStorageKey(c.name, context),
                JSON.stringify({
                    version: MACHINE_SNAPSHOT_VERSION,
                    state: snapshot.state,
                    verified: snapshot.verified,
                    pending: snapshot.pending.map((o) => ({
                        pub: bytesToB64(o.pub),
                        priv: bytesToB64(o.priv),
                    })),
                    incoming: snapshot.incoming ? bytesToB64(snapshot.incoming) : null,
                    fp8: snapshot.fp8 ? bytesToB64(snapshot.fp8) : null,
                    peerCaps: snapshot.peerCaps ?? 0, // v3: caps peera
                    session: {
                        kSend: snapshot.session.kSend ? bytesToB64(snapshot.session.kSend) : null,
                        kRecv: snapshot.session.kRecv ? bytesToB64(snapshot.session.kRecv) : null,
                        nextSend: snapshot.session.nextSend,
                        lastRecv: snapshot.session.lastRecv,
                    },
                })
            )) return false;
            return true;
        } catch {
            return false;
        }
    };
}

function loadMachineSnapshot(name: string): MachineSnapshotArg | null | undefined {
    let parsed: unknown;
    try {
        const raw = localStorage.getItem(machineStorageKey(name));
        if (raw === null) return undefined;
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    const result = parseMachineSnapshot2(parsed, b64ToBytes);
    if (!result.ok) {
        console.warn("arkszept: odrzucono nieprawidłowy zapis sesji (" + result.reason + ")");
        return null;
    }
    return result.snapshot as MachineSnapshotArg;
}

function deleteMachineSnapshot(name: string): boolean {
    const context = captureCharacterContext();
    if (!context || !characterContextIsCurrent(context)) return false;
    return checkedStorage.removeSync(machineStorageKey(name, context));
}

// ---------------------------------------------------------------------------
// Sending (ramki v2 na drut: armor -> linie szeptu)
// ---------------------------------------------------------------------------

// Efektywny nosnik kontaktu (W3a: bez master toggla - po prostu bearer).
function bearerOf(c: Contact): Bearer {
    return c.bearer;
}

// Jedna wartosc dla estymaty, guardu i rzeczywistej wysylki. Usuwamy wylacznie
// koncowe biale znaki; poczatek i wnetrze wiadomosci pozostaja nietkniete.
function normalizeComposerText(value: string): string {
    return value.replace(/\s+$/, "");
}

// Komenda gry dla nosnika: szept = celownik, telepatia = dopelniacz.
function bearerCommandFor(bearer: Bearer, c: Contact, payload: string): string {
    const body = normalizeComposerText(payload);
    if (body.trim() === "") throw new Error("pusty payload nosnika");
    return bearer === "telepatia"
        ? telepathyCommand(c.genitive, body)
        : whisperCommand(c.dative, body);
}

// Brakujace formy dla nosnika (gating: funkcja zalezna od przypadka
// raportuje WSZYSTKIE braki, zamiast wysylac komende, ktora gra odrzuci).
function missingForms(c: Contact, bearer: Bearer): string[] {
    const miss: string[] = [];
    if (bearer === "telepatia") {
        if (c.genitive === "") miss.push("dopełniacz");
    } else {
        if (c.dative === "") miss.push("celownik");
    }
    return miss;
}

// true = formy kompletne; false = wysylka zablokowana + komunikat w
// statusie i historii (z lista wszystkich brakow i sciezka naprawy).
function gateForms(c: Contact, bearer: Bearer, what: string): boolean {
    const miss = missingForms(c, bearer);
    if (miss.length === 0) return true;
    const msg =
        "Brakuje form dla " + c.name + ": " + miss.join(", ") +
        " (" + what + "). Uzupełnij: menu ⋮ → Edytuj kontakt";
    appendHistory(c, { ts: Date.now(), dir: "info", kind: "error", text: msg });
    setStatus(msg, "error");
    return false;
}

async function sendConsciousCommand(
    operation: CharacterOperation | null,
    command: string,
    sentRef?: SendOperationRef
): Promise<boolean> {
    if (!characterOperationCurrent(operation)) return false;
    syncCharacterContext();
    if (!apiRef || !characterOperationCurrent(operation)) return false;
    let errorCorrelation: unknown = null;
    try {
        // Kazda komenda ma wlasny rekord. Odpowiedz gry nie moze zostac
        // przypisana do nowszej nogi tylko dlatego, ze jej transport sie zakonczyl.
        if (sentRef) {
            lastSentRef = sentRef;
            lastSentAt = Date.now();
            const match = command.match(/^(szepnij|pomysl do) (\S+) ([\s\S]+)$/);
            if (match) {
                errorCorrelation = sendErrors.register(sentRef, {
                    bearer: match[1] === "pomysl do" ? "telepatia" : "szept",
                    recipient: match[2],
                    payload: match[3],
                });
            }
        }
        await apiRef.command.send(command, false);
        return characterOperationCurrent(operation);
    } catch (err) {
        if (errorCorrelation) sendErrors.discard(errorCorrelation);
        console.error("arkszept send error:", err);
        return false;
    }
}

type FrameSendResult = {
    ok: boolean;
    status: Exclude<SendStatus, "pending">;
    sentLines: number;
    totalLines: number;
    reason?: string;
};

// 4.7.0-dev.1: rejestracja fizycznie wyslanej ramki w surowym dzienniku.
// Guard sentLines > 0 = werdykt "nie-wyslano" (0 linii, np. odrzut za dlugiej
// telepatii) nigdy nie trafia do dziennika — na drut nie poszlo nic.
function recordSentFrame(
    c: Contact,
    bearer: Bearer,
    msgId: string,
    frame: Uint8Array,
    lines: string[],
    sentLines: number,
    totalLines: number
): void {
    if (sentLines <= 0) return;
    let frameType = "unknown";
    try {
        const parsedFrame = parseFrame2(frame);
        if (parsedFrame) frameType = parsedFrame.type;
    } catch {
        // dziennik ma dzialac nawet przy ramce, ktorej sie nie da sparsowac
    }
    sentLog.append({
        contact: c.name,
        frameType: frameType,
        bearer: bearer,
        msgId: msgId,
        lines: lines.slice(0, sentLines),
        partial: sentLines < totalLines,
    });
}

async function sendFrameLines(
    c: Contact,
    frame: Uint8Array,
    msgId: string,
    forceBearer?: Bearer,
    sentRef?: SendOperationRef
): Promise<FrameSendResult> {
    const operation = captureCharacterOperation(c);
    if (!apiRef || !operation) {
        return { ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 0, reason: "Błąd wysyłki" };
    }
    // forceBearer: parowanie idzie zawsze szeptem (osoba na lokacji),
    // niezaleznie od nosnika ustawionego na kontakcie
    const bearer = forceBearer || bearerOf(c);
    let lines: string[];
    try {
        lines = armorPayload(frame, msgId);
    } catch {
        return { ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 0, reason: "Wiadomość za długa" };
    }
    const totalLines = lines.length;
    if (totalLines === 0) {
        return { ok: false, status: "nie-wyslano", sentLines: 0, totalLines: 0, reason: "Brak linii do wysłania" };
    }
    // telepatia: cap TELEPATHY_MAX_LINES linii na przekaz; odrzut przed
    // drutem (zero ramek wyslanych), uzytkownik skraca albo zmienia nosnik
    if (bearer === "telepatia" && totalLines > TELEPATHY_MAX_LINES) {
        return {
            ok: false,
            status: "nie-wyslano",
            sentLines: 0,
            totalLines: totalLines,
            reason: "Za długie na telepatię — skróć albo przełącz nośnik na szept",
        };
    }
    let sentLines = 0;
    if (sentRef) {
        sentRef.sentLines = 0;
        sentRef.totalLines = totalLines;
    }
    for (const line of lines) {
        const sent = await sendConsciousCommand(operation, bearerCommandFor(bearer, c, line), sentRef);
        if (sentRef && sentRef.failed) {
            recordSentFrame(c, bearer, msgId, frame, lines, sentLines, totalLines);
            return {
                ok: false,
                status: sentLines > 0 ? "wyslano-czesciowo" : "nie-wyslano",
                sentLines: sentLines,
                totalLines: totalLines,
                reason: "Błąd wysyłki w grze (linia " + (sentLines + 1) + "/" + totalLines + ")",
            };
        }
        if (!sent) {
            recordSentFrame(c, bearer, msgId, frame, lines, sentLines, totalLines);
            return {
                ok: false,
                status: sentLines > 0 ? "wyslano-czesciowo" : "nie-wyslano",
                sentLines: sentLines,
                totalLines: totalLines,
                reason: "Błąd wysyłki (linia " + (sentLines + 1) + "/" + totalLines + ")",
            };
        }
        sentLines += 1;
        if (sentRef) sentRef.sentLines = sentLines;
    }
    recordSentFrame(c, bearer, msgId, frame, lines, sentLines, totalLines);
    if (sentRef) sentRef.transportComplete = true;
    return { ok: true, status: "wyslano", sentLines: sentLines, totalLines: totalLines };
}

// msgId ramki MSG = dolne 15 bitow licznika (pkt. 3); ramka wlasna, wiec
// parse zawsze trafia. Ramki poza sesja (PAIR_*, RESET_NOTIFY) ida z "AAA".
function msgIdOfMsgFrame(frame: Uint8Array): string {
    const parsed = parseFrame2(frame);
    if (parsed && parsed.type === "msg") return msgIdFromCounter(parsed.counter);
    return "AAA";
}

// ---------------------------------------------------------------------------
// Receiving / reassembly
// ---------------------------------------------------------------------------

// Jedyna droga druku na ekran gry: pomaranczowo, przez output.print.
// Uwaga: output.print trafia do logow sesji - dlatego notki nie zawieraja
// tresci szyfrogramu ani informacji o jego strukturze.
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

function clearReassemblyForContact(c: Contact): void {
    const prefix = (c.name + ":" + String(c.characterGeneration) + ":").toLowerCase();
    reassembly.clearWhere((key) => key.toLowerCase().startsWith(prefix));
}

function isActiveContact(c: Contact): boolean {
    return activeContactName !== null && c.name === activeContactName;
}

// Efekt ramki wewnetrznej: TYLKO popup (D3) - gra dostaje notke wylacznie
// za tekst; ramki kontrolne dzialaja po cichu (linie zdjete juz w triggerze).
// Telepatia drukuje wlasna notke ("Telepatia od X...") zamiast "szepcze".
function dispatchInner(
    contact: Contact,
    inner: Uint8Array,
    sender: string,
    counter: number,
    bearer: Bearer,
    lineCount = 1
): void {
    const r = contact.machine.applyInner(inner);
    if (r.kind === "voice") {
        // V1 (pkt. 16.3, v1.8): VOICE 1..6 linii (tiery 1->6 ... >=4->1);
        // ramka na 7+ linii = blad protokolu (notka, zero odpowiedzi)
        if (lineCount > VOICE_TIER_MAX_LINES) {
            appendHistory(contact, {
                ts: Date.now(),
                dir: "info",
                kind: "error",
                text: "Wiadomość głosowa nie dotarła poprawnie — poproś o ponowne wysłanie",
            });
            return;
        }
        if (contact.desync) {
            contact.desync = false;
            refreshPairUi(contact);
        }
        // U4b: wpis w historii z bitstreamem (RAM-only) + autoplay wg
        // ustawien/wyciszenia/kolejki; notka w grze jak przy tekscie (16.8)
        const cap = new TextDecoder().decode(r.voice.caption);
        const entry: HistoryEntry = {
            ts: Date.now(),
            dir: "in",
            text: voiceLabelText(r.voice.durationMs, cap),
            bearer: bearer,
            counter: counter,
            sessionFp: fp8Hex(contact.machine.fp8),
            voice: {
                codecId: r.voice.codecId,
                durationMs: r.voice.durationMs,
                caption: cap,
                bitstream: r.voice.bitstream,
            },
        };
        appendHistory(contact, entry);
        const whoV = sender !== "" ? sender : contact.name;
        printGame(bearer === "telepatia" ? noticeTelepathy(whoV) : noticeIncoming(whoV));
        vosEnqueue(contact, entry, false);
        return;
    }
    if (r.kind === "image") {
        // I1 (pkt. 15.3): obraz ponad 6 linii = blad protokolu (notka,
        // zero odpowiedzi); czesciowo zlozony NIGDY nie renderowany (L6
        // obsluguje timeout reassembly osobno)
        if (lineCount > 6) {
            appendHistory(contact, {
                ts: Date.now(),
                dir: "info",
                kind: "error",
                text: "Obraz nie dotarł — przekroczono limit wiadomości",
            });
            return;
        }
        if (contact.desync) {
            contact.desync = false;
            refreshPairUi(contact);
        }
        const capI = new TextDecoder().decode(r.image.caption);
        appendHistory(contact, {
            ts: Date.now(),
            dir: "in",
            text: imageLabelText(r.image.width, r.image.height, capI),
            bearer: bearer,
            counter: counter,
            sessionFp: fp8Hex(contact.machine.fp8),
            // TTL jak tekst (15.6 pkt 3): ttlSec z ramki (rozszerzenie U5)
            ttlSec: r.image.ttlSec ?? undefined,
            image: {
                format: r.image.format,
                width: r.image.width,
                height: r.image.height,
                caption: capI,
                bytes: r.image.bytes,
            },
        });
        const whoI = sender !== "" ? sender : contact.name;
        printGame(bearer === "telepatia" ? noticeTelepathy(whoI) : noticeIncoming(whoI));
        return;
    }
    if (r.kind === "text") {
        // pomyslny decrypt = klucze zgodne: kasuj flage desync (baner znika)
        if (contact.desync) {
            contact.desync = false;
            refreshPairUi(contact);
        }
        // ttlSec tylko z ramki 0x03 (nieretroaktywnosc: wiadomosci sprzed
        // wlaczenia przychodza jako zwykly TEXT bez metadanych czasu)
        appendHistory(contact, {
            ts: Date.now(),
            dir: "in",
            text: r.text,
            bearer: bearer,
            ttlSec: r.ttlSec,
            counter: counter,
            sessionFp: fp8Hex(contact.machine.fp8),
        });
        // notka zamiast szyfrogramu; nadawca z regexa gry (rekord linii)
        const who = sender !== "" ? sender : contact.name;
        printGame(bearer === "telepatia" ? noticeTelepathy(who) : noticeIncoming(who));
        return;
    }
    if (r.kind === "wipe") {
        releaseContactImageUrls(contact);
        contact.history = [];
        vosPurgeContact(contact.name); // U4b: wipe obejmuje glos (16.7)
        const tsWipe = formatTs(Date.now());
        appendHistory(contact, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Historia wyczyszczona na żądanie rozmówcy (" + tsWipe + ")",
        });
        return;
    }
    if (r.kind === "unpair") {
        appendHistory(contact, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Rozmówca usunął parowanie — klucze sesji skasowane",
        });
        refreshPairUi(contact);
        return;
    }
    if (r.kind === "delete") {
        deleteIncoming(contact, r.counters);
        return;
    }
    if (r.kind === "reaction") {
        // U6c: reakcja odbierana cicho (toggle na wpisie, zero odpowiedzi)
        reactionIncoming(contact, r.emoji, r.counter, r.dir);
        return;
    }
    // nieznany typ wewnetrzny (np. ramka z innej wersji): cicho polkniety
}

// Ramka DELETE (F10): zamienia wskazane wpisy na nagrobek info, ale tylko
// z BIEZACEJ epoki sesji (straznik fp8) - wpisy sprzed re-pair sa
// nietkniete. Brak wpisu = cicho (idempotentne, replay-safe; wyscig
// DEL x TTL: wygasly wpis juz nie istnieje).
function deleteIncoming(contact: Contact, counters: number[]): void {
    const fp = fp8Hex(contact.machine.fp8);
    const set = new Set(counters);
    let removed = 0;
    contact.history = contact.history.map((e) => {
        if (e.dir !== "in" || e.counter === undefined || !set.has(e.counter)) return e;
        if (e.sessionFp !== fp) return e; // inna epoka sesji - cicho
        revokeImageUrl(e);
        removed++;
        return {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Rozmówca usunął wiadomość",
        } as HistoryEntry;
    });
    if (removed === 0) return;
    contact.unseenCount = Math.min(contact.unseenCount, contact.history.length);
    if (isWindowOpen() && ui && activeContactName === contact.name) {
        renderHistory();
    }
    if (isWindowOpen() && ui) {
        renderBackBadge();
        renderNewBelow();
    }
}

// Ramki poza sesja (PAIR_OFFER / PAIR_ACCEPT / RESET_NOTIFY, msgId "AAA").
// Zero auto-send: silnik sam nigdy nic nie odsyla, reakcja to wylacznie
// notka w popupie + odblokowanie przycisku Akceptuj.
async function handleControlFrame2(
    sender: string,
    frame: { type: string; pub?: Uint8Array; echo?: Uint8Array; caps?: number }
): Promise<void> {
    const c = sender !== "" ? findContactCi(sender) : null;
    if (!c) {
        // L1-3a: oferta od postaci spoza kontaktow — notka w konsoli gry
        // (panel moze byc zamkniety); styl [nazwa] jak imperium_cal, ASCII
        if (sender !== "" && frame.type === "offer" && frame.pub) {
            printGame("[ArkSzept] " + sender + " zaprasza Cie do tajemniczej rozmowy - dodaj " + sender + " do kontaktow i sparujcie sie.");
        }
        return;
    }
    if (frame.type === "offer" && frame.pub) {
        const r = c.machine.rxOffer(frame.pub, frame.caps);
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Oferta parowania od " + c.name,
        });
        // B5: widocznosc w oknie gry — bez wskazowki "/arkszept" (logi)
        printGame(c.name + " zaprasza Cię do tajemniczej rozmowy");
        if (r.crossed && !r.canAccept) {
            appendHistory(c, {
                ts: Date.now(),
                dir: "info",
                kind: "info",
                text: "Obie strony wysłały ofertę naraz — poczekaj, aż rozmówca zaakceptuje Twoją.",
            });
        }
        refreshPairUi(c);
        return;
    }
    if (frame.type === "accept" && frame.pub && frame.echo) {
        const r = await c.machine.rxAccept(frame.pub, frame.echo, frame.caps);
        if (r.kind === "ignored") return;
        if (r.kind === "invalid") {
            const text = "Nieprawidłowy klucz publiczny rozmówcy — parowanie i dotychczasowa sesja pozostały bez zmian.";
            appendHistory(c, {
                ts: Date.now(),
                dir: "info",
                kind: "error",
                text,
            });
            if (isActiveContact(c)) setStatus(text, "error");
            refreshPairUi(c);
            return;
        }
        // B5: widocznosc w oknie gry (strona nadawcy oferty)
        printGame(c.name + " przyjmuje zaproszenie do tajemniczej rozmowy");
        c.desync = false; // nowa sesja = synchronizacja odbudowana
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: r.kind === "repaired" ? "info" : "success",
            text:
                r.kind === "repaired"
                    ? "Ponowne parowanie z " +
                      c.name +
                      " — porównaj kod bezpieczeństwa (weryfikacja skasowana)"
                    : "Sparowano z " + c.name + " — porównaj kod bezpieczeństwa",
        });
        if (isActiveContact(c)) {
            setStatus("Sparowano z " + c.name + " — porównaj kod bezpieczeństwa", "success");
        }
        refreshPairUi(c);
        return;
    }
    if (frame.type === "reject") {
        // B6: jawne odrzucenie oferty — kasuje NADAWCE jego oczekujaca oferte
        const r = c.machine.rxReject();
        if (r.kind === "ignored") return; // guard anty-spam: nic nie wisialo
        printGame(c.name + " odrzuca zaproszenie do tajemniczej rozmowy");
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Odrzucono ofertę parowania przez " + c.name,
        });
        refreshPairUi(c);
        return;
    }
    if (frame.type === "reset") {
        const r = c.machine.rxResetNotify();
        if (r.kind === "noop") return;
        c.desync = false; // rozmowca skasowal stan - desync przestaje obowiazywac
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Rozmówca naprawił szyfrowanie — parowanie i klucze skasowane, sparujcie ponownie",
        });
        refreshPairUi(c);
    }
}

// Notka desync (D2): szyfrogram fail-open wraca na ekran, a uzytkownik
// dostaje wskazowke sciezki naprawczej (RESET_NOTIFY + ponowne parowanie).
function reportDesync(c: Contact | null): void {
    printGame(
        "arkszept: nie można odszyfrować szeptu — klucze obu stron się rozminęły; kliknij „Napraw szyfrowanie” i sparuj ponownie"
    );
    if (c) {
        c.desync = true; // zrodlo banera desync (strefa 2), RAM-only
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: "error",
            text: "Nie można odszyfrować wiadomości — klucze obu stron się rozminęły. Kliknij „Napraw szyfrowanie” i sparuj ponownie.",
        });
        refreshPairUi(c);
        if (isActiveContact(c)) {
            setStatus("Klucze obu stron się rozminęły — kliknij „Napraw szyfrowanie”", "error");
        }
    }
}

async function decodeAndDispatch(b32: string, recs: LineRecord[]): Promise<void> {
    syncCharacterContext();
    const operation = captureCharacterOperation();
    if (!operation) return;
    let bytes: Uint8Array;
    try {
        bytes = base32Decode(b32);
    } catch (err) {
        console.error("arkszept decode error:", err);
        reprintLines(recs);
        return;
    }
    const frame = parseFrame2(bytes);
    if (!frame) {
        // twarda cesura (ArkSzept v1 pkt. 0): ramki PAIR starego formatu
        // (33/41 B, bez caps) nie otwieraja parowania - notka zamiast cichego
        // reprintu, zeby uzytkownik wiedzial, czemu parowanie nie dziala
        if ((bytes[0] === 0x01 && bytes.length === 33) || (bytes[0] === 0x02 && bytes.length === 41)) {
            setStatus(
                "Rozmówca używa starszej wersji pluginu ArkSzept — zaktualizujcie go oboje",
                "error"
            );
            return;
        }
        reprintLines(recs);
        return;
    }
    const sender = recs.length > 0 ? recs[0].sender : "";
    const bearer: Bearer = recs.length > 0 && recs[0].bearer ? recs[0].bearer : "szept";
    if (frame.type !== "msg") {
        await handleControlFrame2(sender, frame);
        return;
    }
    // D4: sciezka szybka po nadawcy (CI) -> petla po kontaktach -> klucz
    // grace obsluguje sama Session2.open (stary odbiorczy zyje 120 s w RAM)
    const primary = sender !== "" ? findContactCi(sender) : null;
    let desync = false;
    let desyncContact: Contact | null = null;
    let sawDup = false;
    if (primary) {
        const r = await primary.machine.session.open(bytes);
        if (!characterOperationCurrent(operation)) return;
        if (r.kind === "inactive") return;
        if (r.kind === "ok") {
            dispatchInner(primary, r.inner, sender, r.counter, bearer, recs.length);
            return;
        }
        if (r.kind === "dup") sawDup = true;
        else if (primary.machine.state === "sparowany") {
            desync = true;
            desyncContact = primary;
        }
    }
    for (const c of contacts.values()) {
        if (c === primary) continue;
        if (!c.machine.session.active && !c.machine.session.grace) continue;
        const r = await c.machine.session.open(bytes);
        if (!characterOperationCurrent(operation)) return;
        if (r.kind === "inactive") return;
        if (r.kind === "ok") {
            dispatchInner(c, r.inner, sender !== "" ? sender : c.name, r.counter, bearer, recs.length);
            return;
        }
        if (r.kind === "dup") sawDup = true;
        else if (c.machine.state === "sparowany") {
            desync = true;
            desyncContact = c;
        }
    }
    // dup przed uwierzytelnieniem nie wskazuje wlasciwego kontaktu, dlatego
    // nie przerywa prob. Dopiero duplikaty po calej liscie koncza sie cicho.
    if (sawDup) return;
    // zaden klucz nie pasowal: fail-open - linie wracaja na ekran, zeby
    // szept nie przepadl bez sladu; przy sparowanym kontakcie notka desync
    if (!characterOperationCurrent(operation)) return;
    reprintLines(recs);
    if (desync) reportDesync(desyncContact);
}

// ---------------------------------------------------------------------------
// Trigger callbacks
// ---------------------------------------------------------------------------

function colorWhole(line: AnsiAwareBuffer): AnsiAwareBuffer {
    try {
        if (apiRef && line.text.length > 0) {
            line.color([0, line.text.length], apiRef.colors.fromHex(ORANGE_HEX));
        }
    } catch {
        // ignore
    }
    return line;
}

// Wspolna sciezka odbioru linii z szyfrogramem (szept + telepatia):
// nadawca juz rozwiazany przez handler wzorca, bearer trafia do rekordu
// linii (notka "Telepatia od X" po zlozeniu).
function ingestIncomingLine(
    line: AnsiAwareBuffer,
    senderRaw: string,
    text: string,
    bearer: Bearer
): AnsiAwareBuffer | null {
    try {
        if (!apiRef) return line;
        const hdr = matchHeader2(text);
        if (hdr.kind === "none") {
            // jawna wiadomosc od kontaktu z wylaczonym szyfrowaniem: linia
            // zostaje w grze, a tresc lustrzana do popupu (rozmowa w jednym
            // miejscu)
            const sender = trimEdges(senderRaw);
            const plain = findContactCi(sender);
            if (plain && !plain.encryptOut) {
                appendHistory(plain, {
                    ts: Date.now(),
                    dir: "in",
                    text: text,
                    plain: true,
                });
            }
            return line;
        }
        // marker, ale zdeformowany - szyfrogram nigdy na ekran ani do logow
        if (hdr.kind !== "ok") return null;

        // obrona nosnika: telepatia niesie wylacznie przekazy 1-2 linie
        // (cap nadawcy TELEPATHY_MAX_LINES); partCount ponad cap = ramka
        // podrobiona albo uszkodzona - ignorujemy z notka, zero reassembly
        if (bearer === "telepatia" && hdr.partCount > TELEPATHY_MAX_LINES) {
            printGame(noticeTelepathyInvalid(trimEdges(senderRaw)));
            return null;
        }

        const rec: LineRecord = {
            sender: trimEdges(senderRaw),
            originalText: line.text,
            bearer: bearer,
        };
        const contact = findContactCi(rec.sender);
        const owner = contact ? contact.characterGeneration : (captureCharacterContext()?.generation ?? -1);
        const epoch = contact ? contact.machine.session.epoch : "bez-kontaktu";
        // Ta sama para nadawca/msgId w innej epoce, postaci lub nosniku to osobny strumien.
        ingestFragment(
            bufferKey(rec.sender, hdr.msgId, { owner: owner, epoch: epoch, bearer: bearer }),
            hdr.partIdx,
            hdr.partCount,
            hdr.fragment,
            rec
        );
        // linia szyfrogramu znika (null = nie trafia na ekran ani do logow);
        // po zlozeniu i deszyfrowaniu wskakuje notka "tajemniczą wiadomość",
        // przy awarii - re-print oryginalow
        return null;
    } catch (err) {
        console.error("arkszept incoming error:", err);
        return line;
    }
}

function handleIncoming(line: AnsiAwareBuffer, matches: RegExpMatchArray): AnsiAwareBuffer | null {
    return ingestIncomingLine(
        line,
        matches && matches[1] ? matches[1] : "",
        matches && matches[2] ? matches[2] : "",
        "szept"
    );
}

// Telepatia zdalna: nadawca w dopelniaczu ("rozbrzmiewa glos anny") -
// rozwiazanie przez indeks odwrotny dopelniacz->kontakt. Kolizja form
// (dwoje kontaktow z tym samym dopelniaczem) = surowy token jako nadawca;
// deszyfrowanie i tak probuje wszystkich kontaktow (D4, petla fallback).
function handleIncomingTeleRemote(line: AnsiAwareBuffer, matches: RegExpMatchArray): AnsiAwareBuffer | null {
    const gen = trimEdges(matches && matches[1] ? matches[1] : "");
    const cands = findByGenitive(gen);
    const sender = cands.length === 1 ? cands[0].name : gen;
    return ingestIncomingLine(line, sender, matches && matches[2] ? matches[2] : "", "telepatia");
}

// Telepatia lokalna (ta sama lokacja): nadawca w mianowniku.
function handleIncomingTeleLocal(line: AnsiAwareBuffer, matches: RegExpMatchArray): AnsiAwareBuffer | null {
    return ingestIncomingLine(
        line,
        trimEdges(matches && matches[1] ? matches[1] : ""),
        matches && matches[2] ? matches[2] : "",
        "telepatia"
    );
}

// Kontekstowe bledy wysylki: linie gry nie podaja adresata, wiec
// dopasowanie wylacznie w oknie SEND_ERROR_WINDOW_MS po wlasnej wysylce
// tekstu. Wpis od razu ma wynik "wyslano"; rozpoznany blad zmienia go na
// "nie-wyslano", linia znika z ekranu, a poza oknem nie ma reakcji. Komunikat zalezy od
// wzorca: generyczny (zla forma/skladnia), offline (telepatia) i
// niedostepna telepatia.
type SendErrorKind = "generic" | "offline" | "inactive";
const SEND_ERROR_MSGS: Record<SendErrorKind, string> = {
    generic: "Nie wysłano — sprawdź formy kontaktu (menu ⋮ → Edytuj kontakt) i czy rozmówca jest w grze",
    offline: "Nie wysłano — rozmówca niedostępny (offline?)",
    inactive: "Nie wysłano — telepatia nie działa (przełącz nośnik na szept)",
};
// U3: krotkie powody do wiersza statusu dymka multicast (per odbiorca)
const MC_ERROR_REASONS: Record<SendErrorKind, string> = {
    generic: "zła forma albo offline",
    offline: "offline",
    inactive: "telepatia nie działa",
};

function mcFailureStatus(entry: HistoryEntry): string {
    const legs = entry.recipients || [];
    const failed = legs.filter((l) => l.status !== "wyslano" && l.status !== "pending");
    if (failed.length === 0) return "";
    const hasPartial = legs.some((l) => l.status === "wyslano-czesciowo");
    return (hasPartial ? "Niepełny wynik: " : "Nie wysłano do ") +
        failed.map((l) => l.name + " (" + humanizeSealReason(l.reason || "nie wysłano") + ")").join(", ");
}
// fala D: statusy bledu gry per akcja kontrolna (ctrl w lastSentRef) —
// atrybucja nigdy nie spada na ostatnia wysylke tekstu
const CTRL_ERROR_MSGS: Record<string, string> = {
    "del": "Nie wysłano usunięcia do ",
    "wipe": "Nie wysłano wyczyszczenia do ",
    "unpair": "Nie wysłano usunięcia parowania do ",
    // fala 4.0.9/2: pair-offer/pair-accept maja dedykowane galezie wyzej
    // (rollback maszyny + wpis w historii) — tu zostaje tylko pair-reject
    "pair-reject": "Nie wysłano odrzucenia parowania do ",
    "reset": "Nie wysłano żądania naprawy do ",
    "react": "Nie wysłano reakcji do ",
};

function sentHost(entry: HistoryEntry | undefined, hostName: string | undefined): Contact | null {
    return hostName ? contacts.get(hostName) || null : null;
}

function restoreDeletedEntry(c: Contact, entry: HistoryEntry, entryIndex: number | undefined): void {
    const originalIndex = Number.isInteger(entryIndex) && (entryIndex as number) >= 0
        ? Math.min(entryIndex as number, c.history.length)
        : c.history.length;
    c.history.splice(originalIndex, 0, entry);
}

function handleSendError(line: AnsiAwareBuffer, errKind: SendErrorKind, bearer: Bearer): AnsiAwareBuffer | null {
    try {
        if (!apiRef) return line;
        const operation = sendErrors.matchError(bearer);
        if (!operation) {
            // L2-5: odmowa serwera po echue (rejestracja skonsumowana) —
            // linia nigdy nie wraca surowo; zostaje status z rodzaju błędu
            setStatus(SEND_ERROR_MSGS[errKind], "error");
            return null;
        }
        lastSentRef = operation;
        const contactName = operation.contactName;
        const entry = operation.entry;
        const mcLeg = operation.mcLeg;
        const ctrl = operation.ctrl;
        const msgId = operation.msgId;
        const controlOperationId = operation.controlOperationId;
        // Blad nalezy do tej konkretnej operacji. Kontynuacja po await
        // sprawdza operation.failed i nie moze nadpisac go sukcesem.
        operation.failed = true;
        lastSentRef = null;
        if (ctrl === "del-leg") {
            controlEcho.discard(ctlKey(msgId || "AAA"), controlOperationId);
            // C2: blad gry przy DELETE per noga — NIE ruszamy statusu
            // nogi wysylki (noga zostaje wyslano), tylko dedykowany
            // status; × zostaje do retry. Pozny blad cofa takze wpis
            // zdjety przez inna noge tej samej operacji grupowej.
            if (mcLeg) mcLeg.deleted = false;
            const host = sentHost(entry, operation.hostName);
            if (host && entry && entry.deleteRemovalPending && !host.history.includes(entry)) {
                restoreDeletedEntry(host, entry, operation.entryIndex);
                entry.deleteRemovalPending = false;
            }
            if (host && isWindowOpen() && ui && activeContactName !== null) renderHistory();
            setStatus("Nie wysłano usunięcia do " + contactName, "error");
            if (isWindowOpen() && ui && activeContactName !== null) renderHistory();
            return null;
        }
        // fala 4.0.9/2: blad gry przy wysylce oferty ("Szepnij komu co?" =
        // brak celu na lokacji). Rollback maszyny (symetria rxReject) — inaczej
        // kontakt wisialby w "oczekuje" po ofercie, ktora w ogole nie wyszla.
        // Korelację echa usuwamy selektywnie. Referencja operacji pilnuje,
        // aby kontynuacja doPairClick po await nie nadpisała błędu sukcesem.
        if (ctrl === "pair-offer") {
            const c = contacts.get(contactName);
            if (c) {
                c.machine.clickPairFailed();
                if (operation.successEntry) removeEntry(c, operation.successEntry);
                appendHistory(c, {
                    ts: Date.now(),
                    dir: "info",
                    kind: "error",
                    text: "Nie wysłano oferty parowania do " + contactName + " — spróbuj ponownie",
                });
            }
            controlEcho.discard(ctlKey("AAA"), controlOperationId);
            setStatus("Nie wysłano oferty parowania do " + contactName + " — spróbuj ponownie", "error");
            if (isWindowOpen() && ui && activeContactName !== null) {
                renderPairZone();
                renderHistory();
            }
            return null;
        }
        if (ctrl === "pair-accept") {
            // BEZ rollbacku maszyny: clickAccept juz zrobil lokalny rekey —
            // cofniecie stanu zostawiloby lokalnie "sparowany" kontakt bez
            // wiedzy drugiej strony (desync). Wpis kaze ponowic "Sparuj".
            const c = contacts.get(contactName);
            if (c) {
                appendHistory(c, {
                    ts: Date.now(),
                    dir: "info",
                    kind: "error",
                    text: "Nie wysłano akceptacji parowania do " + contactName + " — spróbuj ponownie (Sparuj)",
                });
            }
            controlEcho.discard(ctlKey("AAA"), controlOperationId);
            setStatus("Nie wysłano akceptacji parowania do " + contactName + " — spróbuj ponownie (Sparuj)", "error");
            if (isWindowOpen() && ui && activeContactName !== null) {
                renderPairZone();
                renderHistory();
            }
            return null;
        }
        // fala D: pozostale akcje kontrolne — dedykowany status per akcja.
        // Ta galaz nie zmienia historii; WIPE zatwierdza lokalne czyszczenie
        // dopiero po pelnym transporcie, wiec blad zostawia ja bez zmian.
        if (ctrl && CTRL_ERROR_MSGS[ctrl]) {
            if (ctrl === "del") {
                const c = contacts.get(contactName);
                if (c && entry && operation.entryRemovedByDelete && !c.history.includes(entry)) {
                    restoreDeletedEntry(c, entry, operation.entryIndex);
                }
                if (c && isWindowOpen() && ui && activeContactName !== null) renderHistory();
            }
            // fala discard: ramki odrzucone przez gre nie dostana echa —
            // kasujemy oczekiwanie od razu. Klucz "AAA" dla ramek
            // pozasesyjnych (pair-reject/reset), msgId dla szyfrowanych
            // (wipe/unpair/react — unikalny z licznika sesji).
            controlEcho.discard(ctlKey(msgId || "AAA"), controlOperationId);
            setStatus(CTRL_ERROR_MSGS[ctrl] + contactName, "error");
            if (isWindowOpen() && ui && activeContactName !== null) renderHistory();
            return null;
        }
        if (mcLeg) {
            const acceptedLines = Math.max(0, (operation.sentLines || 0) - (operation.transportComplete ? 1 : 0));
            mcLeg.status = acceptedLines > 0 ? "wyslano-czesciowo" : "nie-wyslano";
            mcLeg.reason = acceptedLines > 0
                ? "wysłano częściowo: " + acceptedLines + " z " + operation.totalLines + " linii"
                : MC_ERROR_REASONS[errKind];
            if (entry) {
                mcAggregate(entry);
                const mcStatus = mcFailureStatus(entry);
                if (mcStatus) setStatus(mcStatus, "error");
            }
        } else if (entry) {
            const acceptedLines = Math.max(0, (operation.sentLines || 0) - (operation.transportComplete ? 1 : 0));
            entry.status = acceptedLines > 0 ? "wyslano-czesciowo" : "nie-wyslano";
        }
        let viewName = contactName;
        // zgas timeout echa, jesli wpis byl sledzony
        for (const [id, p] of pendingSends) {
            if ((mcLeg && p.mcLeg === mcLeg) || (!mcLeg && p.entry === entry)) {
                window.clearTimeout(p.timer);
                pendingSends.delete(id);
                if (p.viewName) viewName = p.viewName;
            }
        }
        const msg = SEND_ERROR_MSGS[errKind];
        const c = contacts.get(contactName);
        if (c && !mcLeg) {
            appendHistory(c, { ts: Date.now(), dir: "info", kind: "error", text: msg });
        }
        if (!mcLeg) setStatus(msg, "error");
        if (isWindowOpen() && ui && activeContactName === viewName) renderHistory();
        return null;
    } catch (err) {
        console.error("arkszept send-error error:", err);
        return line;
    }
}



function noteSent(contactName: string, entry: HistoryEntry, mcLeg?: McLeg): SendOperationRef {
    const operation: SendOperationRef = { contactName: contactName, entry: entry, mcLeg: mcLeg };
    lastSentAt = Date.now();
    lastSentRef = operation;
    return operation;
}

// bearer: "szept" (echo "Szepczesz do X:") albo "telepatia" (echo
// "Myslisz do X:") - rozni sie tylko notka na ekranie; dopasowanie po
// markerze ramki jest wspolne (gra kapitalizuje forme i dokleja kropke,
// wiec marker na poczatku payloadu jest jedynym pewnikiem)
function handleEcho(line: AnsiAwareBuffer, matches: RegExpMatchArray, bearer: Bearer): AnsiAwareBuffer | null {
    try {
        if (!apiRef) return line;
        const tRaw = trimEdges(matches && matches[2] ? matches[2] : "");
        sendErrors.matchEcho({
            payload: tRaw,
            recipient: matches && matches[1] ? matches[1] : "",
            bearer: bearer,
        });
        const tUpper = tRaw.toUpperCase();
        if (tUpper.indexOf(MARKER2) !== 0) return line;

        if (tUpper.length >= 9) {
            const msgId = tUpper.slice(6, 9);
            const echoTarget = matches && matches[1] ? matches[1] : "";
            // Techniczne echo kontrolne: pelny payload, odbiorca i nosnik.
            // Gag NIE zalezy od epoki sesji, istnienia kontaktu ani generacji
            // postaci: unpair/reset/relogin w oknie echa nie wolno przepuszczac
            // wlasnego szyfrogramu (matchEcho i tak wymaga dokladnie 1
            // trafienia i konsumuje wpis; wpisy wygasaja timeoutem).
            const controlMatched = controlEcho.matchEcho(ctlKey(msgId), {
                payload: tUpper,
                recipient: trimEdges(echoTarget),
                bearer: bearer,
            }) || controlEcho.matchEcho(ctlKey(msgId), {
                // L2-8: echo gry niesie dopelniacz celu; rejestracja ramki
                // kontrolnej trzyma miejscownik dla szeptu — przy imionach o
                // roznych formach druga proba z miejscownikiem kontaktu
                // rozpoznanego po dopelniaczu
                payload: tUpper,
                recipient: dativeByGenitive(echoTarget),
                bearer: bearer,
            });
            if (controlMatched) return null;
            // A1: kontrolka PRZED pendingSends i klucz per kontakt - zderzenie
            // "ctl:AAA" z "Ktos:AAA" obsluguje matchEcho, zderzenie dwoch
            // rozmow na tym samym msgId obsluguje resolvePendingKey
            const pKey = resolvePendingKey(msgId, echoTarget);
            const pending = pKey && !ambiguousPendingSends.has(pKey) ? pendingSends.get(pKey) : undefined;
            if (pending && pKey) {
                window.clearTimeout(pending.timer);
                pendingSends.delete(pKey);
                // Wynik zostal ustalony po transporcie. Echo wylacznie zamyka
                // korelacje i steruje jedna notka; nie jest statusem odbiorcy.
                if (
                    isWindowOpen() &&
                    (activeContactName === pending.contactName || activeContactName === pending.viewName)
                )
                    renderHistory();
                // notka raz na wiadomosc; echa pozostalych fragmentow tego
                // msgId znikaja cicho (TtlSet)
                noticedEchoes.add(pKey);
                const echoTarget = trimEdges(matches && matches[1] ? matches[1] : "");
                printGame(bearer === "telepatia" ? noticeTelepathyEcho(echoTarget) : noticeEcho(echoTarget));
                return null;
            }
            if (pKey && noticedEchoes.has(pKey)) return null;
        }
        // obce echo z markerem (nie z tej sesji): zostaje widoczne, pomaranczowo
        return colorWhole(line);
    } catch (err) {
        console.error("arkszept echo error:", err);
        return line;
    }
}

// ---------------------------------------------------------------------------
// Persistence (lista kontaktow: nazwa + dopelniacz + celownik + nosnik)
// ---------------------------------------------------------------------------

function contactsKey(context: CharacterContextToken | null = captureCharacterContext()): string {
    return charPrefix(context) + LS_CONTACTS_KEY_BASE;
}

function newContact(name: string, genitive: string, dative: string, bearer: Bearer = "szept"): Contact {
    const owner = captureCharacterContext();
    const c: Contact = {
        name: name,
        characterGeneration: owner ? owner.generation : -1,
        genitive: genitive,
        dative: dative,
        bearer: bearer,
        machine: null as unknown as ContactMachine2,
        history: [],
        unseenCount: 0,
        scrollTop: -1,
        encryptOut: true,
        desync: false,
        voiceMuted: false,
    };
    const loadedSnapshot = loadMachineSnapshot(name);
    c.machine = new ContactMachine2({
        generateKeyPair: generateKeyPair,
        persist: persistContactMachine(c),
        setTimeoutFn: (cb: () => void, ms: number) => window.setTimeout(cb, ms),
        clearTimeoutFn: (id: number) => window.clearTimeout(id),
        onEpochChange: () => clearReassemblyForContact(c),
        snapshot: loadedSnapshot === null ? undefined : loadedSnapshot,
        caps: OUR_CAPS,
    });
    if (loadedSnapshot === null) {
        c.history.push({
            ts: Date.now(),
            dir: "info",
            kind: "error",
            text: "Odrzucono uszkodzony zapis szyfrowania. Surowe dane pozostawiono bez zmian. Sparuj ponownie, aby utworzyć nową sesję.",
        });
    }
    return c;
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
        if (typeof rawName !== "string") continue;
        const name = normalizeName(trimEdges(rawName));
        // bez imienia (mianownika) kontakt jest bezuzyteczny - wpis odpada
        if (!NAME_RE.test(name)) continue;
        const lc = name.toLowerCase();
        if (seen.has(lc)) continue;
        // loader tolerancyjny: brakujaca/niepoprawna forma -> "" i wpis
        // zostaje na liscie; funkcje zalezne od niej zglasza gating
        const rawGenitive = (item as { genitive?: unknown }).genitive;
        const rawDative = (item as { dative?: unknown }).dative;
        const genitive =
            typeof rawGenitive === "string" && NAME_RE.test(trimEdges(rawGenitive))
                ? trimEdges(rawGenitive).toLowerCase()
                : "";
        const dative =
            typeof rawDative === "string" && NAME_RE.test(trimEdges(rawDative))
                ? trimEdges(rawDative).toLowerCase()
                : "";
        // W3a: nosnik NIE jest odczytywany z LS - telepatia sesyjna,
        // kazdy kontakt startuje ze szeptem (telepatia = czasowy bonus)
        const voiceMuted = (item as { voiceMuted?: unknown }).voiceMuted === true;
        seen.add(lc);
        const nc = newContact(name, genitive, dative, "szept");
        nc.voiceMuted = voiceMuted;
        contacts.set(name, nc);
    }
}

async function saveContacts(source: Map<string, Contact> = contacts): Promise<boolean> {
    const operation = captureCharacterOperation();
    if (!operation) return false;
    const context = operation.context;
    // W3a: bearer celowo pomijany (nosnik sesyjny, nie persistuje)
    for (const c of source.values()) {
        if (c.characterGeneration !== context.generation) return false;
    }
    const list = Array.from(source.values()).map((c) => ({
        name: c.name,
        genitive: c.genitive,
        dative: c.dative,
        voiceMuted: c.voiceMuted === true ? true : undefined,
    }));
    const saved = await checkedStorage.set(contactsKey(context), JSON.stringify(list));
    return saved && characterOperationCurrent(operation);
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

async function saveEnterSends(v: boolean): Promise<boolean> {
    const operation = captureCharacterOperation();
    if (!operation) return false;
    const saved = await checkedStorage.set(LS_ENTER_SENDS_KEY, v ? "1" : "0");
    return saved && characterOperationCurrent(operation);
}

// U6b: bind nagrywania glosowki - wlasny key-capture w Ustawieniach
// (NIE slot functional bind klienta przez BindApi: to jeden wspoldzielony
// slot, konflikt z innymi pluginami). Zapis globalny w LS. Dziala tylko przy
// otwartym popupie; w polach tekstowych tylko kombinacje z modyfikatorem.
type VoiceBind = { code: string; ctrl: boolean; alt: boolean; shift: boolean };
const LS_VOICE_BIND_KEY = "arkszept.voice_bind";
let bindCapturing = false;

function loadVoiceBind(): VoiceBind | null {
    try {
        const raw = localStorage.getItem(LS_VOICE_BIND_KEY);
        if (!raw) return null;
        const p = JSON.parse(raw);
        if (typeof p.code !== "string" || p.code === "") return null;
        return { code: p.code, ctrl: !!p.ctrl, alt: !!p.alt, shift: !!p.shift };
    } catch {
        return null;
    }
}

async function saveVoiceBind(b: VoiceBind | null): Promise<boolean> {
    const operation = captureCharacterOperation();
    if (!operation) return false;
    const saved = b
        ? await checkedStorage.set(LS_VOICE_BIND_KEY, JSON.stringify(b))
        : await checkedStorage.remove(LS_VOICE_BIND_KEY);
    return saved && characterOperationCurrent(operation);
}

function formatVoiceBind(b: VoiceBind | null): string {
    if (!b) return "brak";
    let key = b.code;
    if (key.startsWith("Digit")) key = key.substring(5);
    else if (key.startsWith("Key")) key = key.substring(3);
    const parts: string[] = [];
    if (b.ctrl) parts.push("CTRL");
    if (b.alt) parts.push("ALT");
    if (b.shift) parts.push("SHIFT");
    parts.push(key);
    return parts.join("+");
}

// toggle nagrywania z binda: ta sama bramka co kontrolka mic
function voiceBindStart(): void {
    if (!ui) return;
    if (vosRecording) return;
    if (ui.micBtn.disabled) {
        setStatus(ui.micBtn.title || "Nagrywanie niedostępne", "error");
        return;
    }
    void startVosRecording();
}

function voiceBindToggle(): void {
    if (!ui) return;
    if (vosRecording) {
        void finishVosRecording();
        return;
    }
    voiceBindStart();
}

// Wspolny stan IME dla kompozera, formularzy, listy i bindow. Flaga po
// compositionend obejmuje tylko keydown z tej samej sekwencji zdarzen.
let imeCompositionActive = false;
let imeCompositionEndPending = false;
let imeCompositionGeneration = 0;

function onImeCompositionStart(): void {
    imeCompositionActive = true;
    imeCompositionEndPending = false;
    imeCompositionGeneration += 1;
}

function onImeCompositionEnd(): void {
    imeCompositionActive = false;
    imeCompositionEndPending = true;
    const generation = ++imeCompositionGeneration;
    window.setTimeout(() => {
        if (generation === imeCompositionGeneration) imeCompositionEndPending = false;
    }, 0);
}

function isImeKeyboardEvent(ev: KeyboardEvent): boolean {
    return ev.isComposing || ev.keyCode === 229 || imeCompositionActive || imeCompositionEndPending;
}

function onComposerKeydown(ev: KeyboardEvent): void {
    if (isImeKeyboardEvent(ev)) return;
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
}

function onContactListKeydown(ev: KeyboardEvent): void {
    if (isImeKeyboardEvent(ev)) return;
    if (!ui) return;
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    const target = (path.length > 0 ? path[0] : ev.target) as HTMLElement | null;
    // Enter na natywnym przycisku wiersza nalezy do tego przycisku. Handler
    // listy nie moze go zamienic w wybor aktywnej rozmowy ani zablokowac click.
    if (ev.key === "Enter" && target && target.tagName === "BUTTON") return;
    const rows = Array.from(ui.contactList.querySelectorAll<HTMLElement>(".arkszept-contact-row"));
    if (!rows.length) return;
    let cur = rows.indexOf(document.activeElement as HTMLElement);
    if (cur < 0) cur = rows.findIndex((r) => r.classList.contains("arkszept-row-active"));
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        const next = ev.key === "ArrowDown"
            ? Math.min(cur + 1, rows.length - 1)
            : Math.max(cur - 1, 0);
        rows[next].focus();
    } else if (ev.key === "Enter" && cur >= 0) {
        ev.preventDefault();
        const name = rows[cur].querySelector(".arkszept-contact-name");
        if (name && name.textContent) rowSelect(name.textContent);
    }
}

// W3e: PTT - puszczenie klawisza bindu konczy nagrywanie (tylko gdy
// tryb PTT wlaczony i nagrywanie faktycznie trwa)
function onVoiceBindKeyup(ev: KeyboardEvent): void {
    if (isImeKeyboardEvent(ev)) return;
    if (!ui || !isWindowOpen()) return;
    if (!loadVoicePtt()) return;
    const bind = loadVoiceBind();
    if (!bind) return;
    // 1i (B5c): PTT konczy sie na keyupie KAZDEGO skladnika kombinacji.
    // Stare porownanie modyfikatorow zawieszalo nagrywanie, gdy OS wyslal
    // keyup glownego klawisza bez trzymanego CTRL (puszczenie CTRL przed V)
    // albo gdy puszczono modyfikator, a glowny klawisz nadal byl trzymany.
    if (ev.code === bind.code) {
        if (vosRecording || vosStartPending) void finishVosRecording();
        return;
    }
    if (
        (bind.ctrl && (ev.code === "ControlLeft" || ev.code === "ControlRight")) ||
        (bind.alt && (ev.code === "AltLeft" || ev.code === "AltRight")) ||
        (bind.shift && (ev.code === "ShiftLeft" || ev.code === "ShiftRight"))
    ) {
        if (vosRecording || vosStartPending) void finishVosRecording();
    }
}


// Jedna polityka dla zapisu i pozniejszej aktywacji binda. Klawisze
// zarezerwowane oraz modyfikatory systemowe pozostaja wlasnoscia UI i hosta.
function voiceBindPolicyError(ev: KeyboardEvent): string | null {
    if (["Tab", "Enter", "NumpadEnter", "Space"].includes(ev.code)) {
        return "Nie zapisano bindu — Tab, Enter i Space są zarezerwowane dla interfejsu";
    }
    const altGraph = ev.key === "AltGraph" || (
        typeof ev.getModifierState === "function" && ev.getModifierState("AltGraph")
    );
    if (ev.metaKey || altGraph) {
        return "Nie zapisano bindu — Meta i AltGraph są zarezerwowane dla systemu i pisania";
    }
    return null;
}

// Zwraca true wylacznie po rzeczywistym obsluzeniu binda. Konsumpcja
// zdarzenia jest czescia tej samej decyzji, wiec host nie wykona drugiej akcji.
function handleVoiceBindKeydown(ev: KeyboardEvent): boolean {
    if (!ui || !isWindowOpen()) return false;
    if (voiceBindPolicyError(ev)) return false;
    const bind = loadVoiceBind();
    if (!bind) return false;
    if (
        ev.code !== bind.code ||
        ev.ctrlKey !== bind.ctrl ||
        ev.altKey !== bind.alt ||
        ev.shiftKey !== bind.shift
    ) return false;
    const plain = !bind.ctrl && !bind.alt && !bind.shift;
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    const t = (path.length > 0 ? path[0] : ev.target) as HTMLElement | null;
    if (plain && t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable)) return false;
    // Modalny zoom/dialog przejmuje klawiature. Menu i emoji sa niemodalne,
    // wiec bind pozostaje przy nich dostepny. Keyup PTT ma osobna sciezke i
    // zawsze moze domknac juz trwajace nagranie.
    if (
        iosOverlayUrl ||
        sentLogViewOpen ||
        inlineGuardAction ||
        pendingConfirm ||
        reactPickerFor ||
        delConfirmEntry ||
        inlineMode === "confirmDelete"
    ) return false;
    ev.preventDefault();
    ev.stopPropagation();
    if (loadVoicePtt()) voiceBindStart();
    else voiceBindToggle();
    return true;
}

function onRootKeydown(ev: KeyboardEvent): void {
    // window-level (capture): reagujemy tylko gdy popup otwarty - inaczej
    // Esc i bindi naleza do klienta/gry
    if (!ui || !isWindowOpen()) return;
    if (isImeKeyboardEvent(ev)) return;
    if (ev.repeat) return;
    if (ev.code === "Tab" && iosOverlayUrl) {
        const overlay = ui.root.querySelector(".arkszept-img-overlay") as HTMLElement | null;
        if (overlay) {
            overlay.focus();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
    }
    // Jeden stos: Escape obsluguje dokladnie najwyzsza warstwe. Dargoth
    // ignoruje defaultPrevented przy niepietym popupie, dlatego obsluzony
    // klawisz musi tez zatrzymac propagacje.
    if (ev.code === "Escape" && !bindCapturing) {
        // 4.7.0-dev.1: dziennik (z-62) siedzi NAD zoomem obrazu (z-60),
        // wiec zamyka sie jako najwyzsza warstwa.
        if (sentLogViewOpen) {
            closeSentLogView();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (typeof iosOverlayUrl !== "undefined" && iosOverlayUrl) {
            iosCloseOverlay();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (inlineGuardAction) {
            removeInlineGuard();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (typeof reactPickerFor !== "undefined" && reactPickerFor) {
            reactPickerFor = null;
            renderHistory();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (typeof delConfirmEntry !== "undefined" && delConfirmEntry) {
            delConfirmEntry = null;
            renderHistory();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (pendingConfirm) {
            pendingConfirm = null;
            renderMenu();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        // Picker moze celowo wspolistniec z podgladem IoS/VoS: pierwszy
        // Escape zamyka picker, dopiero kolejny porzuca podglad.
        if (pickerOpen) {
            pickerOpen = false;
            renderPicker();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (iosEncoding) {
            iosAbort();
            renderHistory();
            applyScrollForActive();
            setStatus("Przetwarzanie obrazu przerwane", "info");
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (vosProcessingFile) {
            vosAbort();
            renderHistory();
            applyScrollForActive();
            setStatus("Przetwarzanie pliku audio przerwane", "info");
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (iosPreview) {
            iosAbort();
            renderHistory();
            applyScrollForActive();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (vosPreview) {
            vosAbort();
            renderHistory();
            applyScrollForActive();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (sasViewOpen) {
            sasViewOpen = false;
            renderHistory();
            applyScrollForActive();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (ttlMenuOpen) {
            ttlMenuOpen = false;
            renderHistory();
            applyScrollForActive();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (settingsOpen) {
            settingsOpen = false;
            renderHistory();
            applyScrollForActive();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (helpOpen) {
            helpOpen = false;
            renderHistory();
            applyScrollForActive();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (inlineMode) {
            if (inlineDirty) showInlineGuard(() => cancelInline());
            else cancelInline();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (emojiOpen) {
            emojiOpen = false;
            renderPicker();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (bearerMenuOpen) {
            bearerMenuOpen = false;
            renderMenu();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        if (menuOpen) {
            closeMenu();
            ev.preventDefault();
            ev.stopPropagation();
            return;
        }
        // Klient moze zamknac niepiety popup na tym Escape mimo
        // defaultPrevented — nagranie konczymy przed zniknieciem okna.
        if (vosRecording || vosStartPending || vosStopPending) {
            ev.preventDefault();
            ev.stopPropagation();
            void finishVosRecording();
        }
    }
    if (bindCapturing) {
        if (ev.code === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            bindCapturing = false;
            renderHistory();
            return;
        }
        const policyError = voiceBindPolicyError(ev);
        if (policyError) {
            setStatus(policyError, "error");
            return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        if (["ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight"].includes(ev.code)) {
            return;
        }
        const nextBind = { code: ev.code, ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey };
        bindCapturing = false;
        void (async () => {
            const saved = await saveVoiceBind(nextBind);
            if (!saved) {
                setStatus("Nie zapisano bindu nagrywania — poprzednia kombinacja pozostała aktywna", "error");
                renderHistory();
                return;
            }
            setStatus("Bind nagrywania: " + formatVoiceBind(nextBind), "success");
            renderHistory();
        })();
        return;
    }
    handleVoiceBindKeydown(ev);
}

function onOutsideClick(ev: MouseEvent): void {
    if (!ui || !isWindowOpen()) return;
    const target: any = ev.target;
    if (!target) return;
    if (iosOverlayUrl && !target.closest(".arkszept-img-overlay")) iosCloseOverlay();
    if (inlineGuardAction && !target.closest(".arkszept-inline-guard")) removeInlineGuard();
    if (reactPickerFor && !target.closest(".arkszept-react-row")) {
        reactPickerFor = null;
        renderHistory();
    }
    if (delConfirmEntry && !target.closest(".arkszept-msg-confirm")) {
        delConfirmEntry = null;
        renderHistory();
    }
    if (pendingConfirm && !ui.menuHost.contains(target)) {
        pendingConfirm = null;
        renderMenu();
    }
    if (menuOpen && !ui.menuHost.contains(target) && !ui.menuBtn.contains(target)) {
        menuOpen = false;
        renderMenu();
    }
    if (bearerMenuOpen && !ui.menuHost.contains(target) && !ui.bearerChip.contains(target)) {
        bearerMenuOpen = false;
        renderMenu();
    }
    if (emojiOpen && !ui.emojiHost.contains(target) && !ui.toolEmoji.contains(target)) {
        emojiOpen = false;
        renderPicker();
    }
    if (pickerOpen && !ui.pickerHost.contains(target) && !ui.doBtn.contains(target)) {
        pickerOpen = false;
        renderPicker();
    }
}

function loadVoiceAutoplay(): boolean {
    try {
        const raw = localStorage.getItem(LS_VOICE_AUTOPLAY_KEY);
        if (raw === null) return VOICE_AUTOPLAY_DEFAULT;
        return raw === "1";
    } catch {
        return VOICE_AUTOPLAY_DEFAULT;
    }
}

function loadVoicePtt(): boolean {
    try {
        const raw = localStorage.getItem(charPrefix() + LS_VOICE_PTT_KEY);
        return raw === null ? VOICE_PTT_DEFAULT : raw === "1";
    } catch {
        return VOICE_PTT_DEFAULT;
    }
}

// A3 (1a): preferencja skali szarosci IoS — domyslnie kolor (false)
function loadIosGray(): boolean {
    try {
        const raw = localStorage.getItem(charPrefix() + LS_IOS_GRAY_KEY);
        return raw === "1";
    } catch {
        return false;
    }
}

async function saveIosGray(v: boolean): Promise<boolean> {
    const operation = captureCharacterOperation();
    if (!operation) return false;
    const saved = await checkedStorage.set(charPrefix(operation.context) + LS_IOS_GRAY_KEY, v ? "1" : "0");
    return saved && characterOperationCurrent(operation);
}

async function saveVoicePtt(v: boolean): Promise<boolean> {
    const operation = captureCharacterOperation();
    if (!operation) return false;
    const saved = await checkedStorage.set(charPrefix(operation.context) + LS_VOICE_PTT_KEY, v ? "1" : "0");
    return saved && characterOperationCurrent(operation);
}

async function saveVoiceAutoplay(v: boolean): Promise<boolean> {
    const operation = captureCharacterOperation();
    if (!operation) return false;
    const saved = await checkedStorage.set(LS_VOICE_AUTOPLAY_KEY, v ? "1" : "0");
    return saved && characterOperationCurrent(operation);
}

// indeks odwrotny dla telepatii zdalnej: dopelniacz z linii gry -> kontakty
// (kolizje form sa legalne; rozwiazuje je krypto w petli D4)
function findByGenitive(genitive: string): Contact[] {
    const lc = trimEdges(genitive).toLowerCase();
    const out: Contact[] = [];
    for (const c of contacts.values()) {
        if (c.genitive !== "" && c.genitive === lc) out.push(c);
    }
    return out;
}

// L2-8: miejscownik kontaktu rozpoznanego jednoznacznie po dopelniaczu
// z linii echa; pusty wynik = brak jednoznacznego kontaktu (druga proba
// korelacji echa kontrolnego po prostu nie trafia)
function dativeByGenitive(genitiveRaw: string): string {
    const cands = findByGenitive(trimEdges(genitiveRaw).toLowerCase());
    if (cands.length !== 1) return "";
    return cands[0].dative || "";
}

// miejscownik - druga legalna forma celu echa ("szepczesz do kogo/czego")
function findByDative(dative: string): Contact[] {
    const lc = trimEdges(dative).toLowerCase();
    const out: Contact[] = [];
    for (const c of contacts.values()) {
        if (c.dative !== "" && c.dative === lc) out.push(c);
    }
    return out;
}

// A1: klucz pending dla msgId z echa. Najpierw proba rozpoznania wlasciciela
// po dopelniaczu/miejscowniku celu z linii echa; gdy sie nie uda - skan
// kluczy po sufiksie ":msgId", ale wylacznie gdy trafienie jest jedno
// (wieloznacznosc = brak rozstrzygniecia, oczekiwanie wygasa timeoutem).
function resolvePendingKey(msgId: string, echoTarget: string): string | null {
    const lc = trimEdges(echoTarget).toLowerCase();
    // Dopelniacz i celownik tworza wspolny zbior kandydatow. Pokrywanie form
    // miedzy roznymi kontaktami jest niejednoznaczne; powtorzenie tego samego
    // kontaktu w obu przypadkach nadal daje dokladnie jednego kandydata.
    const candidates = [...findByGenitive(lc), ...findByDative(lc)];
    const unique = candidates.filter((candidate, index) => candidates.indexOf(candidate) === index);
    if (unique.length > 1) return null;
    if (unique.length === 1) return pendingKey(unique[0].name, msgId);
    const hits: string[] = [];
    for (const k of pendingSends.keys()) {
        if (k.endsWith(":" + msgId)) hits.push(k);
    }
    return hits.length === 1 ? hits[0] : null;
}

function findContactCi(name: string): Contact | null {
    const lc = trimEdges(name).toLowerCase();
    // Mianownik podlega tej samej zasadzie co formy echa: zero albo wiele
    // trafien nie moze wybierac kontaktu wedlug kolejnosci w Map.
    const matches = Array.from(contacts.values()).filter((c) => c.name.toLowerCase() === lc);
    return matches.length === 1 ? matches[0] : null;
}

function isWindowOpen(): boolean {
    return !!(popup && popup.isOpen);
}

// ---------------------------------------------------------------------------
// Styling
// ---------------------------------------------------------------------------

// Tokeny UI-v2 (par. 5) jako role semantyczne: w kliencie dg wartosci
// rozstrzyga motyw klienta - ARKSZEPT_CSS_VARS (ponizej) mapuje je na
// zmienne --popup-*. Sztywne hexy odpadly; kontrast na obu skorach
// pilnuje audyt E2E na zywym buildzie klienta (audit-4-visual).

// Uikit ikon UI-v2 (par. 6): 11 sztuk, siatka 24, obrys 1.5, currentColor,
// zero zasobow zewnetrznych (inline SVG). Dargoth konsumuje 8; check/clock/
// star leza na przyszle porty (par. 6 zastrzega komplet w jednym uikicie).
const ARKSZEPT_ICON_PATHS: Record<string, string> = {
    "lock-open":
        '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.8-1.3"/>',
    "lock-closed":
        '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    "lock-slashed":
        '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.9"/><path d="M4 4l16 16"/>',
    "shield-exclaim":
        '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M12 8v5"/><path d="M12 16h.01"/>',
    "shield-check":
        '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
    "plus": '<path d="M12 5v14"/><path d="M5 12h14"/>',
    "dots": '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
    // W3b: bez kontaktu trojkropek zamienia sie w bezposrednia Pomoc
    "help": '<circle cx="12" cy="12" r="9"/><path d="M9.2 9a2.8 2.8 0 0 1 5.5.7c0 1.8-2.7 2.3-2.7 3.8"/><path d="M12 17h.01"/>',
    "arrow-back": '<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>',
    "check": '<path d="M4 12l5 5L20 6"/>',
    "clock": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    // W3e: glowa + promienie (decyzja ownera 2026-09-25); jedyne miejsce
    // uzycia = meta wpisu historii niesionego telepatia (in+out)
    "telepathy":
        '<circle cx="12" cy="14" r="4.2"/><path d="M12 5.5V3"/><path d="M6.5 7.5L5 5"/><path d="M17.5 7.5L19 5"/>',
    "star": '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9 6.6 19.8l1.1-6.1L3.2 9.4l6.1-.8z"/>',
    // U2 (UI-v3 pkt 7/10): toolbar kompozera (VoS/IoS/TTL) + ustawienia
    "mic": '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/>',
    // U4c: glosowka z pliku (czwarta ikona toolbaru)
    "file": '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    // U7b: wyciszenie autoplay glosu per kontakt (mini-ikona w wierszu)
    // W3e: prosty glosnik ON/OFF (decyzja ownera 2026-09-25)
    "speaker": '<path d="M11 6 7 9.5H4v5h3l4 3.5z"/><path d="M15 9.5a4 4 0 0 1 0 5"/>',
    "speaker-off": '<path d="M11 6 7 9.5H4v5h3l4 3.5z"/><path d="m15.5 9.5 5 5"/><path d="m20.5 9.5-5 5"/>',
    // U7c: emoji picker w kompozerze
    "smile": '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5h.01"/><path d="M15 9.5h.01"/>',
    "image":
        '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4.5 17l4.5-4.5 3.5 3.5 3-3 4 4"/>',
    "gear":
        '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.6"/><path d="M12 18.6v2.6"/><path d="M2.8 12h2.6"/><path d="M18.6 12h2.6"/><path d="M5.5 5.5l1.8 1.8"/><path d="M16.7 16.7l1.8 1.8"/><path d="M18.5 5.5l-1.8 1.8"/><path d="M7.3 16.7l-1.8 1.8"/>',
};

function swIcon(name: string, cls?: string): string {
    const paths = ARKSZEPT_ICON_PATHS[name] || "";
    return (
        '<svg class="arkszept-ic' +
        (cls ? " " + cls : "") +
        '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        paths +
        "</svg>"
    );
}

const ARKSZEPT_CSS_VARS =
    "--arkszept-bg:var(--popup-bg);" +
    "--arkszept-surface:var(--popup-section-bg);" +
    "--arkszept-surface-2:var(--popup-control-hover-bg);" +
    "--arkszept-text:var(--popup-text);" +
    "--arkszept-text-dim:var(--popup-text-dim);" +
    "--arkszept-accent:var(--popup-accent);" +
    "--arkszept-ok:var(--popup-success);" +
    "--arkszept-danger:var(--popup-danger);" +
    "--arkszept-border:var(--popup-border);";

const STYLE_CSS =
    // F-UI-1: przy minimalnej wysokosci okna (klient: clamp 250 px) sztywne
    // wiersze + baner przekraczaja wysokosc kolumny — root musi wowczas
    // scrollowac (fallback), zamiast pozwalac krawedzi okna ciac zawartosc;
    // mniejszy gap obniza próg wejscia w scroll
    // F12: budzet pikseli - gap 0.25/padding 0.45 rem oddaja ~12 px historii
    ".arkszept-root{" + ARKSZEPT_CSS_VARS + "position:relative;display:flex;flex-direction:column;gap:0.25rem;flex:1 1 auto;min-height:0;min-width:0;box-sizing:border-box;padding:0.45rem;background-color:var(--arkszept-bg);color:var(--arkszept-text);}" +
    // F-1b: menu jako nakladka pod paskiem kontaktu (dropdown), nie wiersz
    // w ukladzie — przy niskim oknie (dawny domysl klienta 288 px) wersja
    // w-flow ucinala "Usun parowanie" i chowala "Pomoc"; nakladka kryje historie
    // i przy braku miejsca scrolluje wewnetrznie zamiast ucinac pozycje
    // F12: top = padding 7.2 px + pasek 28 px + margines 4 px = 2.45 rem
    ".arkszept-menu-host{position:absolute;top:2.45rem;left:0.45rem;right:0.45rem;bottom:0.3rem;z-index:30;pointer-events:none;}" +
    // W32: host overlay pickera emoji (wzorzec menu-host) - nad menu (z30),
    // pod overlayem obrazu (z60); pusty chowa sie regula root>div:empty
    ".arkszept-emoji-host{position:absolute;inset:0;pointer-events:none;z-index:40;}" +
    // F12: puste hosty (ukryty baner, nieaktywny inline) nie zostawiaja
    // szczelin po gap; zakres: div - textarea tez pasuje do :empty
    ".arkszept-root>div:empty{display:none}" +
    ".arkszept-root>*{flex:0 0 auto;}" +
    ".arkszept-scroll-content{display:flex;flex-direction:column;gap:0.25rem;min-height:0;min-width:0;overflow-y:auto;}" +
    ".arkszept-root>.arkszept-scroll-content{flex:1 1 auto;min-height:0;}" +
    // The client mounts plugin content via a display:contents portal and two
    // unstyled wrapper divs, so its content-fill rule never reaches our body and
    // the column collapses. Re-establish the flex fill for our popup only.
    ".dockable-popup-body:has(.arkszept-root){flex:1 1 auto;min-height:0;}" +
    ".dockable-popup-body:has(.arkszept-root) div:has(.arkszept-root){display:flex;flex-direction:column;flex:1 1 auto;min-height:0;}" +
    ".arkszept-row{display:flex;align-items:center;gap:0.4rem;}" +
    ".arkszept-row-spread{display:flex;align-items:center;justify-content:space-between;gap:0.4rem;}" +
    ".arkszept-grow{flex:1;min-width:0;}" +
    // U1: dwupanelowy layout z auto-doborem (UI-v3 pkt 2); .arkszept-body
    // musi nadpisac regule .arkszept-root>*{flex:0 0 auto}
    ".arkszept-body{display:flex;flex:1 1 auto;min-height:0;min-width:0;gap:0.4rem;}" +
    ".arkszept-scroll-content>.arkszept-body{flex:1 1 auto;min-height:0;}" +
    ".arkszept-list-pane{display:flex;flex-direction:column;gap:0.4rem;min-height:0;min-width:0;}" +
    ".arkszept-two-pane .arkszept-list-pane{flex:0 0 13.5rem;border-right:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-border);padding-right:0.4rem;}" +
    ".arkszept-root:not(.arkszept-two-pane) .arkszept-list-pane{flex:1 1 auto;}" +
    ".arkszept-conv-pane{display:flex;flex-direction:column;gap:0.25rem;flex:1 1 auto;min-height:0;min-width:0;}" +
    ".arkszept-conv-pane>div:empty{display:none}" +
    ".arkszept-conv-pane>*{flex:0 0 auto;}" +
    ".arkszept-hidden{display:none!important;}" +
    ".arkszept-sr-only{position:absolute;width:calc(1px * var(--window-font-scale, 1));height:calc(1px * var(--window-font-scale, 1));padding:0;margin:calc(-1px * var(--window-font-scale, 1));overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}" +
    // U1: lista kontaktow (UI-v3 pkt 3) - awatar, podglad, mini-ikony, badge
    ".arkszept-search{width:100%;box-sizing:border-box;}" +
    ".arkszept-contact-list{display:flex;flex-direction:column;gap:0.15rem;flex:1 1 auto;min-height:0;overflow-y:auto;outline:none;}" +
    ".arkszept-contact-row{display:flex;align-items:center;gap:0.5rem;padding:0.35rem 0.4rem;border-radius:0.25rem;cursor:pointer;min-height:calc(32px * var(--window-font-scale, 1));box-sizing:border-box;}" +
    ".arkszept-contact-row:hover{background-color:var(--arkszept-surface-2);}" +
    ".arkszept-contact-row:focus-visible{outline:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-accent);outline-offset:-1px;}" +
    ".arkszept-row-active{background-color:var(--arkszept-surface);box-shadow:inset calc(2px * var(--window-font-scale, 1)) 0 0 var(--arkszept-accent);}" +
    ".arkszept-avatar{flex:0 0 auto;width:calc(26px * var(--window-font-scale, 1));height:calc(26px * var(--window-font-scale, 1));border-radius:50%;background-color:var(--arkszept-surface-2);display:inline-flex;align-items:center;justify-content:center;font-size:calc(13px * var(--window-font-scale, 1));font-weight:600;}" +
    ".arkszept-row-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;}" +
    ".arkszept-row-top{display:flex;align-items:center;gap:0.3rem;min-width:0;}" +
    ".arkszept-contact-name{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:calc(13px * var(--window-font-scale, 1));}" +
    ".arkszept-preview{color:var(--arkszept-text-dim);font-size:calc(11px * var(--window-font-scale, 1));overflow:hidden;white-space:nowrap;text-overflow:ellipsis;}" +
    ".arkszept-mini{display:inline-flex;align-items:center;gap:0.25rem;color:var(--arkszept-text-dim);flex:0 0 auto;}" +
    ".arkszept-mini .arkszept-ic{width:calc(14px * var(--window-font-scale, 1));height:calc(14px * var(--window-font-scale, 1));}" +
    // W3e: pigulki tekstowe (male litery); accent = status, danger =
    // ostrzezenie; sparuj/bez szyfr. klikalne (cursor pointer)
    ".arkszept-pill{display:inline-flex;align-items:center;font-family:inherit;font-size:calc(9.5px * var(--window-font-scale, 1));line-height:1;padding:calc(2px * var(--window-font-scale, 1)) calc(6px * var(--window-font-scale, 1));border-radius:calc(8px * var(--window-font-scale, 1));border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-accent);background:transparent;color:var(--arkszept-accent);white-space:nowrap;}" +
    ".arkszept-pill-sparuj,.arkszept-pill-plain{cursor:pointer;}" +
    ".arkszept-pill-plain{border-color:var(--arkszept-danger);color:var(--arkszept-danger);}" +
    ".arkszept-badge{flex:0 0 auto;min-width:calc(18px * var(--window-font-scale, 1));height:calc(18px * var(--window-font-scale, 1));border-radius:calc(999px * var(--window-font-scale, 1));background-color:var(--arkszept-accent);color:var(--arkszept-bg);font-size:calc(11px * var(--window-font-scale, 1));font-weight:600;display:inline-flex;align-items:center;justify-content:center;padding:0 0.3rem;box-sizing:border-box;}" +
    ".arkszept-add-btn{flex:1 1 auto;}" +
    ".arkszept-list-foot{display:flex;gap:0.4rem;flex:0 0 auto;}" +
    ".arkszept-list-foot .arkszept-settings-btn{flex:0 0 auto;}" +
    ".arkszept-conv-name{display:inline-flex;align-items:center;gap:0.4rem;font-weight:600;font-size:calc(13px * var(--window-font-scale, 1));min-width:0;overflow:hidden;white-space:nowrap;}" +
    ".arkszept-back-badge{position:absolute;top:-2px;right:-2px;min-width:calc(16px * var(--window-font-scale, 1));height:calc(16px * var(--window-font-scale, 1));border-radius:calc(999px * var(--window-font-scale, 1));background-color:var(--arkszept-accent);color:var(--arkszept-bg);font-size:calc(10px * var(--window-font-scale, 1));font-weight:600;display:inline-flex;align-items:center;justify-content:center;padding:0 0.25rem;box-sizing:border-box;}" +
    ".arkszept-back{position:relative;}" +
    // U2 (UI-v3 pkt 4): chipy naglowka - nosnik (przelacznik) i TTL
    // (tylko gdy wlaczone); pigulki na surface-2, tekst token text
    ".arkszept-chip{display:inline-flex;align-items:center;gap:0.25rem;min-height:calc(24px * var(--window-font-scale, 1));padding:0.1rem 0.5rem;border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-border);border-radius:calc(999px * var(--window-font-scale, 1));background-color:var(--arkszept-surface-2);color:var(--arkszept-text);font-size:calc(11px * var(--window-font-scale, 1));cursor:pointer;box-sizing:border-box;flex:0 0 auto;}" +
    ".arkszept-chip:hover{border-color:var(--arkszept-accent);}" +
    ".arkszept-chip:focus-visible{outline:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-accent);outline-offset:calc(1px * var(--window-font-scale, 1));}" +
    ".arkszept-bearer-menu .arkszept-menu-item[aria-checked='true']{box-shadow:inset calc(2px * var(--window-font-scale, 1)) 0 0 var(--arkszept-accent);}" +
    // U2 (UI-v3 pkt 7): kompozer - toolbar ikon po lewej (cele dotyku
    // >= 32 px), textarea rosnie, Wyslij po prawej; meta-wiersz pod spodem
    ".arkszept-composer{display:flex;align-items:flex-end;gap:0.4rem;}" +
    ".arkszept-composer-tools{display:flex;gap:0.15rem;flex:0 0 auto;}" +



    ".arkszept-tool .arkszept-ic{width:calc(16px * var(--window-font-scale, 1));height:calc(16px * var(--window-font-scale, 1));}" +
    // W1: przycisk narzedzia musi byc kotwica pozycjonowania dla nakladki
    // cooldownu obrazu (.arkszept-img-cd, position:absolute) - bez tego
    // odliczanie kotwiczy sie do rogu calego popupu (regula wlasna bo
    // klasy natywne nie gwarantuja position:relative na tym elemencie)
    ".arkszept-tool{position:relative;}" +
    ".arkszept-tool-active{color:var(--arkszept-accent);border-color:var(--arkszept-accent);}" +
    ".arkszept-composer .arkszept-textarea{flex:1 1 auto;min-width:0;}" +
    ".arkszept-composer-meta{display:flex;align-items:center;gap:0.5rem;min-height:1rem;font-size:calc(11px * var(--window-font-scale, 1));}" +
    ".arkszept-composer-meta:empty{display:none;}" +
    // U3 (UI-v3 pkt 7.2): wiersz Do: + picker odbiorcow + status multicast
    ".arkszept-do-btn{background:none;border:none;color:var(--arkszept-text-dim);cursor:pointer;font-size:calc(11px * var(--window-font-scale, 1));padding:0.15rem 0.25rem;min-height:1.5rem;}" +
    ".arkszept-do-btn:hover{color:var(--arkszept-text);}" +
    ".arkszept-picker{border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-surface-2);border-radius:0.4rem;background:var(--arkszept-bg);padding:0.4rem 0.5rem;margin-bottom:0.25rem;display:flex;flex-direction:column;gap:0.3rem;font-size:calc(12px * var(--window-font-scale, 1));}" +
    ".arkszept-picker-head{font-weight:600;color:var(--arkszept-text);}" +
    ".arkszept-picker-radio{display:flex;align-items:center;gap:0.3rem;background:none;border:none;color:var(--arkszept-text);cursor:pointer;text-align:left;padding:0.15rem 0.2rem;font-size:calc(12px * var(--window-font-scale, 1));}" +
    ".arkszept-picker-radio[aria-checked='true']{color:var(--arkszept-accent);}" +
    ".arkszept-pick-list{display:flex;flex-wrap:wrap;gap:0.15rem 0.6rem;padding-left:1rem;}" +
    ".arkszept-pick-item{display:inline-flex;align-items:center;gap:0.25rem;color:var(--arkszept-text);cursor:pointer;min-height:1.5rem;}" +
    ".arkszept-pick-item:has(input:disabled){color:var(--arkszept-text-dim);cursor:not-allowed;}" +
    ".arkszept-pick-auto{display:flex;gap:0.4rem;padding-left:1rem;flex-wrap:wrap;}" +
    ".arkszept-pick-count{color:var(--arkszept-text-dim);padding-left:1rem;}" +
    ".arkszept-picker-note{color:var(--arkszept-text-dim);}" +
    ".arkszept-mc-status{display:flex;align-items:baseline;gap:0.4rem;flex-wrap:wrap;font-size:calc(11px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);margin-top:0.15rem;}" +
    ".arkszept-mc-toggle{background:none;border:none;color:var(--arkszept-accent);cursor:pointer;font-size:calc(11px * var(--window-font-scale, 1));padding:0 0.2rem;min-height:1.25rem;}" +
    ".arkszept-mc-row{font-size:calc(11px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);padding-left:0.5rem;}" +
    // U4b: VoS - wskaznik nagrywania + podglad glosowki + replay
    ".arkszept-rec{display:inline-flex;align-items:center;gap:0.3rem;color:var(--arkszept-danger);font-size:calc(11px * var(--window-font-scale, 1));}" +
    ".arkszept-rec-dot{width:0.5rem;height:0.5rem;border-radius:50%;background:var(--arkszept-danger);animation:arkszept-rec-pulse 1s infinite;}" +
    "@keyframes arkszept-rec-pulse{50%{opacity:0.35;}}" +
    ".arkszept-vos-preview{display:flex;flex-direction:column;gap:0.5rem;padding:0.5rem;}" +
    ".arkszept-vos-meta{color:var(--arkszept-text-dim);font-size:calc(12px * var(--window-font-scale, 1));}" +
    ".arkszept-vos-caplabel{display:flex;align-items:center;gap:0.4rem;font-size:calc(12px * var(--window-font-scale, 1));color:var(--arkszept-text);}" +
    ".arkszept-vos-caption{flex:1;}" +
    ".arkszept-vos-capcount{font-size:calc(11px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);}" +
    ".arkszept-vos-recipients{font-size:calc(12px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);}" +
    ".arkszept-vos-skipped{font-size:calc(11px * var(--window-font-scale, 1));color:var(--arkszept-danger);}" +
    ".arkszept-vos-replay{background:none;border:none;color:var(--arkszept-accent);cursor:pointer;font-size:calc(11px * var(--window-font-scale, 1));padding:0 0.2rem;min-height:1.25rem;}" +
    // U5: IoS - podglad, miniatura, overlay
    ".arkszept-ios-preview{display:flex;flex-direction:column;gap:0.5rem;padding:0.5rem;}" +
    ".arkszept-ios-encoding-note,.arkszept-vos-processing{color:var(--arkszept-text-dim);font-style:italic;padding:0.25rem 0;}" +
    ".popup-btn.arkszept-busy{opacity:.55;cursor:wait;}" +
    ".arkszept-ios-img{max-width:100%;border-radius:0.4rem;align-self:center;}" +
    ".arkszept-ios-meta{color:var(--arkszept-text-dim);font-size:calc(12px * var(--window-font-scale, 1));}" +
    ".arkszept-ios-caption{flex:1;}" +
    ".arkszept-ios-capcount{font-size:calc(11px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);}" +
    ".arkszept-ios-recipients{font-size:calc(12px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);}" +
    ".arkszept-ios-note{font-size:calc(11px * var(--window-font-scale, 1));color:var(--arkszept-accent);}" +
    ".arkszept-img-open{display:block;max-width:100%;margin:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:zoom-in;}" +
    ".arkszept-img-thumb{max-width:100%;max-height:9rem;border-radius:0.35rem;margin-top:0.25rem;cursor:zoom-in;display:block;}" +
    ".arkszept-img-overlay{position:absolute;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;cursor:zoom-out;z-index:60;}" +
    ".arkszept-img-overlay img{max-width:96%;max-height:96%;border-radius:0.4rem;}" +
    ".arkszept-img-cd{font-size:calc(9px * var(--window-font-scale, 1));color:var(--arkszept-danger);position:absolute;bottom:0;right:0;}" +
    // 4.7.0-dev.1: surowy dziennik ramek — modal nad zoomem obrazu (z-62 > z-60)
    ".arkszept-log-overlay{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;cursor:default;z-index:62;}" +
    ".arkszept-log-panel{background:var(--arkszept-bg);border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-border);border-radius:0.5rem;width:min(42rem,94%);max-height:88%;display:flex;flex-direction:column;overflow:hidden;}" +
    ".arkszept-log-head{display:flex;gap:0.4rem;align-items:center;flex-wrap:wrap;padding:0.45rem 0.6rem;border-bottom:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-surface-2);}" +
    ".arkszept-log-head b{flex:1;font-size:calc(12px * var(--window-font-scale, 1));color:var(--arkszept-text);}" +
    ".arkszept-log-btn{background:var(--arkszept-surface);border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-surface-2);border-radius:0.4rem;cursor:pointer;font-size:calc(12px * var(--window-font-scale, 1));padding:0.15rem 0.5rem;min-height:1.6rem;color:var(--arkszept-text);}" +
    ".arkszept-log-btn:hover{background:var(--arkszept-surface-2);}" +
    ".arkszept-log-list{overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:0.35rem;padding:0.5rem 0.6rem;}" +
    ".arkszept-log-entry{border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-surface-2);border-radius:0.35rem;padding:0.3rem 0.45rem;}" +
    ".arkszept-log-meta{font-size:calc(11px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center;}" +
    ".arkszept-log-copy{background:none;border:none;color:var(--arkszept-accent);cursor:pointer;font-size:calc(11px * var(--window-font-scale, 1));padding:0 0.2rem;min-height:1.25rem;}" +
    ".arkszept-log-copy:hover{color:var(--arkszept-text);}" +
    ".arkszept-log-payload{margin:0.3rem 0 0;font-family:monospace;font-size:calc(11px * var(--window-font-scale, 1));white-space:pre-wrap;word-break:break-all;color:var(--arkszept-text);max-height:9rem;overflow-y:auto;}" +
    ".arkszept-log-empty{color:var(--arkszept-text-dim);font-style:italic;padding:0.5rem;}" +
    // U6c: reakcje emoji
    ".arkszept-react-btn{background:none;border:none;color:var(--arkszept-text-dim);cursor:pointer;font-size:calc(11px * var(--window-font-scale, 1));padding:0 0.15rem;min-height:1.25rem;}" +
    ".arkszept-react-btn:hover{color:var(--arkszept-text);}" +
    ".arkszept-reactions{display:flex;gap:0.35rem;flex-wrap:wrap;margin-top:0.15rem;font-size:calc(11px * var(--window-font-scale, 1));}" +
    ".arkszept-reaction{background:var(--arkszept-surface-2);border-radius:0.6rem;padding:0.05rem 0.4rem;color:var(--arkszept-text);}" +
    ".arkszept-react-row{display:flex;gap:0.3rem;margin-top:0.2rem;}" +
    ".arkszept-react-pick{background:var(--arkszept-surface);border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-surface-2);border-radius:0.4rem;cursor:pointer;font-size:calc(14px * var(--window-font-scale, 1));padding:0.1rem 0.35rem;min-height:2rem;}" +
    // U7b: toggle wyciszenia w wierszu kontaktu
    ".arkszept-mute-toggle{background:none;border:none;color:var(--arkszept-text-dim);cursor:pointer;padding:0.1rem;min-width:1.25rem;min-height:1.25rem;}" +
    ".arkszept-mute-toggle:hover{color:var(--arkszept-text);}" +
    ".arkszept-mute-toggle[aria-pressed='false']{color:var(--arkszept-danger);}" +
    // U7c: emoji picker
    // U7c/W32: panel emoji jako overlay (position:absolute, kotwica nad
    // przyciskiem liczona w renderEmojiPanel) - nie rozpycha layoutu
    ".arkszept-emoji-panel{position:absolute;pointer-events:auto;width:calc(240px * var(--window-font-scale, 1));box-sizing:border-box;border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-surface-2);border-radius:0.4rem;background:var(--arkszept-bg);padding:0.4rem 0.5rem;display:flex;flex-direction:column;gap:0.3rem;max-height:11rem;overflow-y:auto;box-shadow:0 calc(4px * var(--window-font-scale, 1)) calc(16px * var(--window-font-scale, 1)) rgba(0,0,0,0.5);}" +
    ".arkszept-emoji-recent{display:flex;gap:0.2rem;flex-wrap:wrap;padding-bottom:0.25rem;border-bottom:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-surface-2);}" +
    ".arkszept-emoji-head{font-size:calc(10px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);margin-top:0.2rem;}" +
    ".arkszept-emoji-row{display:flex;gap:0.2rem;flex-wrap:wrap;}" +
    ".arkszept-emoji-item{background:none;border:none;cursor:pointer;font-size:calc(16px * var(--window-font-scale, 1));padding:0.15rem;min-width:1.75rem;min-height:1.75rem;border-radius:0.3rem;}" +
    ".arkszept-emoji-item:hover{background:var(--arkszept-surface-2);}" +
    ".arkszept-line-counter{color:var(--arkszept-text-dim);}" +
    // kontrasty na tle bg (meta-wiersz lezy na roocie = bg): wartosci
    // bierze motyw klienta przez ARKSZEPT_CSS_VARS, wiec pomiar
    // liczbowy wykonuje audyt na zywym kliencie (getComputedStyle)
    ".arkszept-line-counter.arkszept-accent-text{color:var(--arkszept-accent);}" +
    ".arkszept-line-counter.arkszept-danger-text{color:var(--arkszept-danger);font-weight:600;}" +
    // U2 (UI-v3 pkt 8): widok Ustawien (podmiana strefy historii, wzorzec
    // Pomocy); toggly w wierszach, link licencji dim
    ".arkszept-settings{display:flex;flex-direction:column;gap:0.5rem;}" +
    ".arkszept-settings h3{margin:0;font-size:calc(14px * var(--window-font-scale, 1));}" +
    // U8d: podsekcje ustawien (np. bind) bez domyslnych styli przegladarki
    ".arkszept-settings h4{margin:0;font-size:calc(13px * var(--window-font-scale, 1));}" +
    ".arkszept-bind-sub{margin:0 0 0.4rem;font-size:calc(11px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);}" +
    ".arkszept-bind-row{display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;}" +
    ".arkszept-bind-label{flex:1 1 auto;min-width:0;}" +
    ".arkszept-settings label{display:flex;align-items:center;gap:0.4rem;min-height:calc(32px * var(--window-font-scale, 1));font-size:calc(13px * var(--window-font-scale, 1));}" +
    ".arkszept-settings a{color:var(--arkszept-accent);}" +
    ".arkszept-settings-head{display:flex;align-items:center;gap:0.4rem;}" +
    // F-1: kompaktowe pole tekstowe (2.5 rem), zeby w niskim oknie zostalo
    // miejsce na historie; uzytkownik moze je rozciagnac (resize:vertical).
    // F11: border-box - min-height obejmuje padding i border (content-box
    // dawal realne ~47 px zamiast ~35 px i zabieral miejsce rzedowi wysylki)
    // F12: autoGrow - puste pole 1 linia (1.6 rem, rows=1), rosnie do 5 rem
    // przy pisaniu; po wyslaniu wraca do 1 linii
    ".arkszept-textarea{resize:vertical;min-height:1.6rem;max-height:5rem;overflow-y:auto;font-family:inherit;box-sizing:border-box;}" +
    // U8d: przycisk wysylki nie moze sie kurczyc - przy waskim oknie
    // (np. 480 px) sciskal sie ponizej szerokosci etykiety i ucinal ja.
    // Od etapu 3 geometrie przyciskow pilnuja klasy natywne klienta.
    ".arkszept-composer .arkszept-send{flex:0 0 auto;}" +
    ".arkszept-sas{font-family:monospace;font-size:calc(13px * var(--window-font-scale, 1));letter-spacing:0.08em;color:var(--arkszept-accent);font-weight:500;}" +
    ".arkszept-history-wrap{position:relative;flex:1 1 auto;display:flex;flex-direction:column;min-height:0;}" +
    ".arkszept-history{position:relative;flex:1 1 auto;min-height:1.5rem;overflow-y:auto;border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-border);border-radius:0.25rem;padding:0.4rem;background-color:var(--arkszept-bg);}" +
    // F-UI-1 + F-1 (audyt 4) + F11 (audyt 7) + U1: historia siedzi teraz w
    // .arkszept-conv-pane, wiec override musi wygrywac specyficznoscia z
    // .arkszept-conv-pane>*{flex:0 0 auto} (0,1,1), zeby historia
    // rosla na wolne miejsce. F11: historia jest elementem kompresyjnym
    // — sztywne min 5 rem (F-1) wypychalo rzad wysylki (checkboxy +
    // przycisk) o ~21 px pod dolna krawedz panelu przy dawny domyslnym
    // 640x288 z banerem SAS (klient: 40% viewportu, clamp 250-500 px).
    // Min 1.5 rem: kontrolki zawsze widoczne, historia kurczy sie i
    // przewija wlasnym scrollem; min-height:0 z F-UI-1 nadal zabronione
    // (zwijal historie do ~13 px i ukrywal widok kodu bezpieczenstwa,
    // dymki, CTA Sparuj i pigulke). Gdy okno jest za niskie, scrolluje
    // caly .arkszept-root (overflow-y:auto), wiec dolne wiersze sa osiagalne.
    ".arkszept-conv-pane>.arkszept-history{flex:1 1 auto;min-height:1.5rem;}" +
    // dymki UI-v2 (par. 1 strefa 3): promien 12px; wlasny na surface-2,
    // przychodzacy na surface; wpisy info bez tla (nie sa dymkami)
    ".arkszept-msg{margin-bottom:0.6rem;padding:0.4rem 0.6rem;border-radius:calc(12px * var(--window-font-scale, 1));border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-border);background-color:var(--arkszept-surface);}" +
    // UI-v2 par. 5: dymki WLASNE = surface, OBCE = surface-2
    ".arkszept-msg-own{background-color:var(--arkszept-surface);}" +
    ".arkszept-msg-in{background-color:var(--arkszept-surface-2);}" +
    ".arkszept-msg-info{background-color:transparent;border-color:transparent;padding-left:0;padding-right:0;}" +
    ".arkszept-msg-meta{display:flex;align-items:baseline;gap:0.5rem;margin-bottom:0.1rem;flex-wrap:wrap;}" +
    ".arkszept-msg-time{color:var(--arkszept-text-dim);font-size:calc(11px * var(--window-font-scale, 1));}" +
    // znacznik kanalu (UI-v2 par. 3.2): klodka = szyfrowana; ikona + tekst,
    // nigdy sam kolor (par. 9)
    ".arkszept-msg-chan{display:inline-flex;align-items:center;color:var(--arkszept-ok);}" +
    ".arkszept-msg-chan .arkszept-ic{width:calc(13px * var(--window-font-scale, 1));height:calc(13px * var(--window-font-scale, 1));}" +
    ".arkszept-dir-out{color:var(--arkszept-accent);font-size:calc(12px * var(--window-font-scale, 1));}" +
    ".arkszept-dir-in{color:var(--arkszept-text-dim);font-size:calc(12px * var(--window-font-scale, 1));}" +
    ".arkszept-msg-mark{font-size:calc(12px * var(--window-font-scale, 1));}" +
    // znacznik bledu w meta siedzi na dymku - chip na tle bg trzyma kontrast
    ".arkszept-msg-meta .arkszept-c-error{background-color:var(--arkszept-bg);border-radius:0.25rem;padding:0 0.3rem;}" +
    ".arkszept-msg-body{font-size:calc(13px * var(--window-font-scale, 1));line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;}" +
    ".arkszept-newbelow{position:absolute;left:50%;bottom:0.6rem;transform:translateX(-50%);display:inline-flex;align-items:center;gap:0.4rem;background-color:var(--arkszept-accent);color:var(--arkszept-bg);border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-accent);border-radius:calc(999px * var(--window-font-scale, 1));padding:0.3rem 0.8rem;font-family:inherit;font-size:calc(12px * var(--window-font-scale, 1));cursor:pointer;}" +
    ".arkszept-newbelow-count{background-color:rgba(0,0,0,0.25);border-radius:calc(999px * var(--window-font-scale, 1));padding:0 0.45rem;font-size:calc(11px * var(--window-font-scale, 1));}" +
    // U1: gwiazdka '*' z v2 wygaszona - badge liczbowy na liscie kontaktow
    // F11: status jedna linia z ellipsis - overflow-wrap:anywhere lamal
    // go do 2 linii na waskim oknie i zabieral ~18 px rzedowi wysylki
    ".arkszept-status{font-size:calc(12px * var(--window-font-scale, 1));text-align:right;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;}" +
    // wiersz statusu + stopka: jeden pasek przyklejony do dolu panelu (F-7)
    ".arkszept-status-row{position:sticky;bottom:0;background-color:var(--arkszept-bg);}" +
    ".arkszept-footer{text-align:right;margin-top:0;color:var(--arkszept-text-dim);font-size:calc(11px * var(--window-font-scale, 1));opacity:0.7;}" +
    ".arkszept-inline{display:flex;align-items:center;gap:0.4rem;margin-top:0.1rem;flex-wrap:wrap;}" +
    ".arkszept-inline-guard{border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-accent);border-radius:0.25rem;padding:0.3rem 0.5rem;background-color:var(--arkszept-surface-2);}" +
    ".arkszept-inline-text{font-size:calc(12px * var(--window-font-scale, 1));color:var(--arkszept-text-dim);overflow-wrap:anywhere;}" +
    ".arkszept-add{display:flex;flex-direction:column;gap:0.4rem;margin-top:0.1rem;}" +
    ".arkszept-add-inputs{display:flex;flex-wrap:wrap;gap:0.4rem;}" +
    ".arkszept-add-inputs .popup-input{flex:1 1 8rem;min-width:7rem;}" +
    ".arkszept-add-btns{display:flex;gap:0.4rem;}" +
    ".arkszept-c-error{color:var(--arkszept-danger);}" +
    ".arkszept-c-success{color:var(--arkszept-ok);}" +
    ".arkszept-c-info{color:var(--arkszept-accent);}" +
    ".arkszept-ic{width:calc(16px * var(--window-font-scale, 1));height:calc(16px * var(--window-font-scale, 1));display:inline-block;vertical-align:text-bottom;}" +
    // tarcza stanu w naglowku (UI-v2 par. 3): ikona + tooltip, nigdy sam kolor
    ".arkszept-shield{display:inline-flex;align-items:center;justify-content:center;width:calc(28px * var(--window-font-scale, 1));height:calc(28px * var(--window-font-scale, 1));padding:0.25rem;border:calc(1px * var(--window-font-scale, 1)) solid transparent;border-radius:0.25rem;background:none;cursor:pointer;box-sizing:border-box;}" +
    ".arkszept-shield:hover{background-color:var(--arkszept-surface-2);}" +
    ".arkszept-shield .arkszept-ic{width:calc(20px * var(--window-font-scale, 1));height:calc(20px * var(--window-font-scale, 1));}" +
    ".arkszept-shield-dim{color:var(--arkszept-text-dim);}" +
    ".arkszept-shield-warn{color:var(--arkszept-accent);}" +
    ".arkszept-shield-ok{color:var(--arkszept-ok);}" +
    // podwidok SAS w miejscu historii (par. 4): 4 grupy po 4 cyfry, mono, duzy kroj
    ".arkszept-sasview{display:flex;flex-direction:column;align-items:flex-start;gap:0.6rem;padding:0.4rem;}" +
    ".arkszept-sas-back{display:inline-flex;align-items:center;gap:0.3rem;}" +
    ".arkszept-sasview .arkszept-sas{font-size:calc(22px * var(--window-font-scale, 1));letter-spacing:0.12em;}" +
    // CTA widoku SAS: przyklejone do dolu scrollportu historii (F-6)
    ".arkszept-sasview .arkszept-sas-cta{position:sticky;bottom:0.4rem;}" +
    // baner warunkowy (par. 1 strefa 2): pelna szerokosc; desync = amber
    // F12: baner jedna linia (~34 px zamiast 46.8) - nowrap + ellipsis,
    // pelny tekst w title; CTA 24 px (podloga WCAG 2.2 SC 2.5.8)
    ".arkszept-banner{display:flex;align-items:center;gap:0.5rem;flex-wrap:nowrap;border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-border);border-radius:0.25rem;background-color:var(--arkszept-surface-2);padding:0.15rem 0.5rem;font-size:calc(12px * var(--window-font-scale, 1));color:var(--arkszept-text);}" +
    ".arkszept-banner-warn{border-color:var(--arkszept-accent);border-left-width:calc(3px * var(--window-font-scale, 1));}" +
    ".arkszept-banner-text{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}" +
    ".arkszept-banner .arkszept-banner-cta{flex:0 0 auto;}" +
    ".arkszept-banner .arkszept-ic{width:calc(16px * var(--window-font-scale, 1));height:calc(16px * var(--window-font-scale, 1));color:var(--arkszept-accent);flex:0 0 auto;}" +
    // menu trojkropkowe (par. 1): jedyne zrodlo akcji; tlo bg trzyma kontrast
    // danger (na surface-2 bylby <4.5)
    ".arkszept-menu-btn{display:inline-flex;align-items:center;justify-content:center;width:calc(28px * var(--window-font-scale, 1));height:calc(28px * var(--window-font-scale, 1));padding:0.25rem;border:calc(1px * var(--window-font-scale, 1)) solid transparent;border-radius:0.25rem;background:none;color:var(--arkszept-text);cursor:pointer;box-sizing:border-box;}" +
    ".arkszept-menu-btn:hover{background-color:var(--arkszept-surface-2);}" +
    ".arkszept-menu-btn .arkszept-ic{width:calc(20px * var(--window-font-scale, 1));height:calc(20px * var(--window-font-scale, 1));}" +
    // F-1b: nakladka kryje historie; gdy okno jest za niskie na wszystkie
    // pozycje (7 x 32 px celu dotyku), menu scrolluje wewnetrznie zamiast
    // ucinac pozycje o krawedz panelu (pointer-events:auto, bo host ma none)
    ".arkszept-menu{display:flex;flex-direction:column;gap:0.15rem;border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-border);border-radius:0.25rem;background-color:var(--arkszept-bg);padding:0.3rem;pointer-events:auto;max-height:100%;overflow-y:auto;box-shadow:0 0.5rem 1.2rem rgba(0,0,0,0.45);}" +
    ".arkszept-menu-item{display:flex;align-items:center;gap:0.4rem;width:100%;min-height:calc(32px * var(--window-font-scale, 1));padding:0.4rem 0.6rem;border:none;border-radius:0.25rem;background:none;color:var(--arkszept-text);font-size:calc(13px * var(--window-font-scale, 1));text-align:left;cursor:pointer;box-sizing:border-box;}" +
    ".arkszept-menu-item:hover{background-color:var(--arkszept-surface-2);}" +
    ".arkszept-menu-item.arkszept-menu-danger{color:var(--arkszept-danger);}" +
    ".arkszept-menu-sep{height:calc(1px * var(--window-font-scale, 1));background-color:var(--arkszept-border);margin:0.15rem 0;}" +
    ".arkszept-menu-q{flex:1 1 auto;padding:0.4rem 0.6rem;font-size:calc(13px * var(--window-font-scale, 1));color:var(--arkszept-text);}" +
    // overlay Pomocy w strefie historii (par. 7)
    ".arkszept-help{display:flex;flex-direction:column;align-items:flex-start;gap:0.5rem;padding:0.4rem;font-size:calc(12px * var(--window-font-scale, 1));line-height:1.5;}" +
    ".arkszept-help h3{margin:0;font-size:calc(13px * var(--window-font-scale, 1));color:var(--arkszept-text);}" +
    ".arkszept-help p{margin:0;color:var(--arkszept-text-dim);}" +
    ".arkszept-help-back{display:inline-flex;align-items:center;gap:0.3rem;}" +
    // empty state onboarding (par. 7): niesparowany + pusta historia
    ".arkszept-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.35rem;min-height:100%;padding:0.4rem 1rem;text-align:center;box-sizing:border-box;}" +
    // ikona na koncu (order): na krotkiej historii naglowek+CTA mieszcza sie
    // w viewporcie, ikona i podpis sa przewijalnym akcentem (F-5)
    ".arkszept-empty-icon{color:var(--arkszept-text-dim);opacity:0.6;order:5;}" +
    // kompaktowa ikona: ikona+naglowek musza sie miescic w krotkiej historii
    // (niskie okno, dawny domysl 288 px -> historia ok. 80 px), inaczej
    // naglowek uciety
    ".arkszept-empty-icon .arkszept-ic{width:calc(28px * var(--window-font-scale, 1));height:calc(28px * var(--window-font-scale, 1));}" +
    ".arkszept-empty-text{color:var(--arkszept-text);font-size:0.9rem;}" +
    ".arkszept-empty-cta{min-width:7.5rem;}" +
    ".arkszept-empty-cap{color:var(--arkszept-text-dim);font-size:0.75rem;}" +
    // znikajace wiadomosci (fala F9): placeholder do klikniecia z przerywana
    // ramka (odroznienie od zwyklej wiadomosci), podwidok presetow
    ".arkszept-msg-timed{display:block;width:100%;font:inherit;color:inherit;text-align:left;cursor:pointer;border:calc(1px * var(--window-font-scale, 1)) dashed var(--arkszept-border);border-radius:0.4rem;}" +
    ".arkszept-msg-timed:hover{border-color:var(--arkszept-accent);}" +
    ".arkszept-msg-timed-body{display:flex;align-items:center;gap:0.4rem;color:var(--arkszept-text-dim);font-style:italic;padding:0.15rem 0.2rem;}" +
    ".arkszept-msg-timed-body .arkszept-ic{width:calc(14px * var(--window-font-scale, 1));height:calc(14px * var(--window-font-scale, 1));flex:0 0 auto;}" +
    ".arkszept-msg-countdown{color:var(--arkszept-accent);}" +
    ".arkszept-ttl{display:flex;flex-direction:column;align-items:stretch;gap:0.3rem;padding:0.4rem;}" +
    ".arkszept-ttl-head{display:flex;align-items:center;gap:0.4rem;}" +
    ".arkszept-ttl h3{margin:0;font-size:calc(13px * var(--window-font-scale, 1));color:var(--arkszept-text);}" +
    ".arkszept-ttl p{margin:0 0 0.1rem;color:var(--arkszept-text-dim);font-size:calc(12px * var(--window-font-scale, 1));line-height:1.4;}" +
    ".arkszept-ttl-item{display:flex;align-items:center;width:100%;min-height:calc(28px * var(--window-font-scale, 1));padding:0.3rem 0.6rem;border:calc(1px * var(--window-font-scale, 1)) solid var(--arkszept-border);border-radius:0.25rem;background:none;color:var(--arkszept-text);font-size:calc(13px * var(--window-font-scale, 1));text-align:left;cursor:pointer;box-sizing:border-box;}" +
    ".arkszept-ttl-item:hover{background-color:var(--arkszept-surface-2);}" +
    ".arkszept-ttl-current{border-color:var(--arkszept-accent);color:var(--arkszept-accent);}" +
    // usuwanie wiadomosci (fala F10): skromna akcja w meta + inline
    // potwierdzenie w miejscu tresci dymka
    // align-self:center + min-height:0: inaczej przycisk rozciaga sie na
    // wysokosc wiersza meta (flex stretch) i audyt textFit flaguje "etykiete
    // zlamana" - F10 fix po audycie 4.12
    ".arkszept-msg-del{margin-left:auto;align-self:center;min-height:0;padding:0.1rem 0.3rem;border:none;border-radius:0.2rem;background:none;color:var(--arkszept-text-dim);font-size:calc(13px * var(--window-font-scale, 1));line-height:1;cursor:pointer;}" +
    ".arkszept-msg-del:hover{color:var(--arkszept-danger);background-color:var(--arkszept-surface-2);}" +
    ".arkszept-msg-confirm{display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;padding:0.2rem 0;}" +

    // dostepnosc (par. 9): fokus klawiatury zawsze widoczny
    ".arkszept-root :focus-visible{outline:calc(2px * var(--window-font-scale, 1)) solid var(--arkszept-accent);outline-offset:calc(1px * var(--window-font-scale, 1));}" +
    // F12: drugi stopien kompresji ponizej 240 px wysokosci roota
    // (ResizeObserver, border-box) - tekst >=11 px, textarea max 3.4 rem
    ".arkszept-compact{gap:0.2rem;padding:0.35rem;}" +
    ".arkszept-compact .arkszept-banner{font-size:calc(11px * var(--window-font-scale, 1));}" +
    ".arkszept-compact .arkszept-textarea{max-height:3.4rem;}" +
    ".arkszept-compact .arkszept-status{font-size:calc(11px * var(--window-font-scale, 1));}" +
    ".arkszept-compact .arkszept-footer{font-size:calc(10px * var(--window-font-scale, 1));}";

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

// ---------------------------------------------------------------------------
// 1e: warstwa komunikatow UI — surowe powody z wire.js nigdy wprost na ekran
// ---------------------------------------------------------------------------
const SEAL_REASON_HUMAN: Record<string, string> = {
    "sesja zamknieta": "sesja została zamknięta",
    "przepelnienie licznika wysylkowego": "Nie wysłano. Osiągnięto limit numerów wiadomości dla tego parowania. Sparuj ponownie, aby kontynuować.",
    "awaria zapisu stanu — wysylka przerwana": "nie udało się zapisać stanu sesji — spróbuj ponownie",
    "brak oferty do akceptacji": "rozmówca nie wysłał oferty parowania",
    "istnieje oczekujaca oferta parowania": "najpierw anuluj poprzednią ofertę parowania",
    "brak oczekujacej oferty parowania": "nie ma oczekującej oferty parowania",
    "self-pair zakazany": "nie możesz sparować kontaktu z samym sobą",
    "invalid-peer-key": "nieprawidłowy klucz publiczny rozmówcy",
    "pierwszenstwo strony LO — czekaj na akceptacje wlasnej oferty":
        "jednocześnie wysłaliście oferty parowania — poczekaj chwilę i spróbuj ponownie",
};
function humanizeSealReason(reason: string | null | undefined): string {
    if (!reason) return "nieznany błąd";
    return SEAL_REASON_HUMAN[reason] || reason;
}
function sealErrorMessage(reason: string | null | undefined): string {
    const human = humanizeSealReason(reason);
    if (reason === "przepelnienie licznika wysylkowego") return human;
    return "Błąd szyfrowania: " + human;
}
// 1e: duplikaty komunikatow do stalych
const MSG_NO_WEBCRYPTO = "Przeglądarka nie obsługuje szyfrowania (WebCrypto)";
const MSG_KEYGEN_FAIL = "Przeglądarka nie udostępniła bezpiecznego generatora liczb losowych";
const MSG_CRYPTO_ON = "Szyfrowanie szeptów włączone";

function setStatus(text: string, kind: StatusKind = "info"): void {
    if (!ui) return;
    // Nie powtarzaj niezmienionego komunikatu w regionie na zywo.
    if (ui.status.textContent !== text) ui.status.textContent = text;
    // W2: status ma ellipsis (nowrap + overflow:hidden) - pelny tekst
    // musi byc w title, inaczej uciety status jest nieczytelny (regula
    // W1: ellipsis-by-design tylko z title==pelny tekst, jak banner).
    ui.status.title = text;
    ui.status.classList.remove("arkszept-c-error", "arkszept-c-success", "arkszept-c-info");
    if (text !== "") {
        ui.status.classList.add(
            kind === "error" ? "arkszept-c-error" : kind === "success" ? "arkszept-c-success" : "arkszept-c-info"
        );
    }
}

function atBottom(el: HTMLElement): boolean {
    return el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_BOTTOM_THRESHOLD_PX;
}

function setBusy(v: boolean): void {
    busy = v;
    updateControlsEnabled();
}

function updateControlsEnabled(): void {
    if (!ui) return;
    const hasContact = activeContactName !== null && contacts.has(activeContactName);
    const c = hasContact ? contacts.get(activeContactName as string) || null : null;
    const paired = !!(c && c.machine.session.active);
    // przy wylaczonym szyfrowaniu wysylka idzie jawnie - parowanie nie wymagane
    const encOn = c ? c.encryptOut : true;
    const canSend = hasContact && !busy && (paired || !encOn);
    // U2 (UI-v3 pkt 7.1): przy telepatii Wyslij disabled po przekroczeniu
    // capa linii (estymata arytmetyczna, NIGDY seal()); twarda walidacja
    // F4 na opancerzonych ramkach zostaje ostatecznym straznikiem
    let overCap = false;
    if (c && canSend && bearerOf(c) === "telepatia") {
        const bytes = new TextEncoder().encode(normalizeComposerText(ui.textarea.value)).length;
        overCap = estimateMsgLines(bytes, loadTtlSec(c.name) !== null) > TELEPATHY_MAX_LINES;
    }
    ui.sendBtn.disabled = !canSend || overCap;
    ui.sendBtn.title = overCap
        ? "Za długie na telepatię — skróć albo przełącz nośnik na szept"
        : "";
    ui.textarea.disabled = !canSend;
    ui.encryptCheck.disabled = !hasContact || busy;
    // U7a: interlock - TTL to metadane ramki szyfrowanej; przy OFF toggle
    // bylby mylacy (jawne wiadomosci nie znikaja), wiec ikona disabled
    // 4.0.11: ⏱ zablokowana tez w trakcie nagrywania (otwarcie widoku
    // abortowalo nagrywanie); start nagrywania zamyka widoki toggle'ow
    ui.toolTtl.disabled = !hasContact || !!(c && !c.encryptOut) || !!vosRecording;
    ui.toolTtl.title = vosRecording
        ? "Dostępne po zakończeniu nagrywania"
        : c && !c.encryptOut
          ? "Znikające wiadomości wymagają szyfrowania — włącz „Szyfruj szepty”"
          : "Znikające wiadomości — wybierz czas";
    // 4.0.11: ⚙ jak ⏱ - otwarcie Ustawien abortowalo nagrywanie
    ui.settingsBtn.disabled = !!vosRecording;
    ui.settingsBtn.title = vosRecording
        ? "Dostępne po zakończeniu nagrywania"
        : "Ustawienia";
    // 4.0.9 pkt 2: emoji jedzie wylacznie po szyfrze — gate identyczny z
    // wysylka (canSend) plus jawny tryb: zwyklym szeptem emoji nie dojdzie
    ui.toolEmoji.disabled = !canSend || !encOn;
    ui.toolEmoji.title = !canSend
        ? "Emoji wymagają szyfrowania — sparuj kontakt, aby używać"
        : !encOn
          ? "Emoji działają tylko przy szyfrowaniu — włącz „Szyfruj szepty”"
          : "Wstaw emoji";
    // chipy naglowka + licznik + stan aktywny ikony TTL (pkt 4/7) +
    // caps gate kontrolki VoS (spec 16.4)
    renderComposerMeta();
    renderBearerChip();
    renderTtlChip();
    renderMicGate();
    renderImgGate();
    ui.toolTtl.classList.toggle(
        "arkszept-tool-active",
        !!(c && loadTtlSec(c.name) !== null)
    );
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

// U1 (UI-v3 pkt 3): kolor awatara deterministyczny z hasha imienia (djb2)
// - ta sama osoba = zawsze ten sam kolor, w kazdej sesji i u rozmowcy
function avatarColor(name: string): string {
    let h = 5381;
    for (let i = 0; i < name.length; i++) h = ((h << 5) + h + name.charCodeAt(i)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

// aktywnosc = timestamp ostatniego wpisu historii (0 gdy pusta);
// sortowanie listy: ostatnia aktywnosc na gorze (UI-v3 pkt 3)
function lastActivity(c: Contact): number {
    const last = c.history[c.history.length - 1];
    return last ? last.ts : 0;
}

function sortedContacts(): Contact[] {
    // Array.sort jest stabilny: kontakty bez historii (ts=0) trzymaja
    // kolejnosc wstawiania pod tymi z aktywnoscia
    return Array.from(contacts.values()).sort((a, b) => lastActivity(b) - lastActivity(a));
}

// podglad ostatniej wiadomosci (dim, 1 linia); "• • •" gdy tresc
// nieodszyfrowywalna (UI-v3 pkt 3 - defensywnie: historia jest RAM-only,
// wiec dziś ta galezi nie osiagnie)
// W32: wpis z TTL nigdy nie zdradza tresci w podgladzie listy -
// neutralny placeholder niezaleznie od kierunku i stanu revealed
// (1:1 placeholder dymka F9, bez CTA); zamyka tez podpis obrazu TTL
// (siedzi w text przez imageLabelText) i wlasna kopie nadawcy
function contactPreview(c: Contact): string {
    const last = c.history[c.history.length - 1];
    if (!last) return "—";
    if (last.ttlSec) return "znikająca wiadomość";
    if (!last.text) return "• • •";
    return last.text.split("\n")[0];
}

// Logiczny stan renderu: stabilne klucze kontrolek, natywna karetka i
// zaznaczenie tekstu. Kontekst widoku chroni przed przeniesieniem szkicu
// lub fokusu do innego kontaktu / innego podgladu.
const renderObjectIds = new WeakMap<object, number>();
let renderObjectSequence = 0;

function stableRenderObjectId(value: object): number {
    const existing = renderObjectIds.get(value);
    if (existing !== undefined) return existing;
    const id = ++renderObjectSequence;
    renderObjectIds.set(value, id);
    return id;
}

function historyEntryFocusKey(e: HistoryEntry): string {
    return "entry-" + stableRenderObjectId(e);
}

function historyRenderContext(): string {
    const owner = activeContactName || "";
    if (settingsOpen) return owner + ":settings";
    if (helpOpen) return owner + ":help";
    if (inlineMode) return owner + ":inline:" + inlineMode;
    if (activeContactName !== null && vosPreview) return owner + ":vos:" + stableRenderObjectId(vosPreview);
    if (activeContactName !== null && vosProcessingFile) return owner + ":vos-processing";
    if (activeContactName !== null && iosPreview) return owner + ":ios:" + stableRenderObjectId(iosPreview);
    if (activeContactName !== null && iosEncoding) return owner + ":ios-processing";
    if (ttlMenuOpen) return owner + ":ttl";
    if (sasViewOpen) return owner + ":sas";
    return owner + ":history";
}

function setRenderFocusKey(el: Element, key: string): void {
    el.setAttribute("data-arkszept-focus", key);
}

function ensureRenderFocusKeys(host: HTMLElement): void {
    const signature = (el: Element): string => [
        el.tagName,
        typeof el.className === "string" ? el.className : "",
        el.getAttribute("aria-label") || el.getAttribute("title") || "",
    ].join("|");
    const elements = Array.from(host.querySelectorAll("*"));
    for (const el of elements) {
        if (el.getAttribute("data-arkszept-focus")) continue;
        const focusable = ["BUTTON", "INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.hasAttribute("tabindex");
        if (!focusable) continue;
        const segments: string[] = [];
        let current: Element = el;
        let entryPrefix = "";
        while (current && current !== host) {
            const existing = current.getAttribute("data-arkszept-focus") || "";
            if (existing.startsWith("history-message:")) entryPrefix = existing + "/";
            const parent = current.parentNode as HTMLElement | null;
            if (!parent) break;
            const sig = signature(current);
            const siblings = Array.from(parent.children).filter((sibling) => signature(sibling) === sig);
            const index = Math.max(0, siblings.indexOf(current));
            segments.unshift(sig + "[" + index + "]");
            current = parent;
        }
        if (segments.length > 0) setRenderFocusKey(el, "auto:" + entryPrefix + segments.join("/"));
    }
}

function renderTextOffset(root: Node, node: Node, offset: number): number | null {
    const visit = (current: Node): number | null => {
        if (current === node) {
            if (current.nodeType === Node.TEXT_NODE) return offset;
            let total = 0;
            for (let i = 0; i < Math.min(offset, current.childNodes.length); i += 1) {
                total += (current.childNodes[i].textContent || "").length;
            }
            return total;
        }
        if (current.nodeType === Node.TEXT_NODE) return null;
        let base = 0;
        for (const child of Array.from(current.childNodes)) {
            const relative = visit(child);
            if (relative !== null) return base + relative;
            base += (child.textContent || "").length;
        }
        return null;
    };
    return root.contains(node) ? visit(root) : null;
}

function renderTextPoint(root: HTMLElement, offset: number): { node: Node; offset: number } | null {
    let remaining = Math.max(0, offset);
    let last: { node: Node; offset: number } | null = null;
    const visit = (current: Node): { node: Node; offset: number } | null => {
        if (current.nodeType === Node.TEXT_NODE) {
            const length = (current.textContent || "").length;
            last = { node: current, offset: length };
            if (remaining <= length) return { node: current, offset: remaining };
            remaining -= length;
            return null;
        }
        for (const child of Array.from(current.childNodes)) {
            const point = visit(child);
            if (point) return point;
        }
        return null;
    };
    return visit(root) || last;
}

function captureRenderState(host: HTMLElement, context: string) {
    if (host.getAttribute("data-arkszept-render-context") !== context) return null;
    ensureRenderFocusKeys(host);
    const controls = Array.from(host.querySelectorAll("[data-arkszept-focus]")) as HTMLElement[];
    const fields: { key: string | null; value: string }[] = [];
    for (const el of controls) {
        const input = el as HTMLInputElement;
        const textField = el.tagName === "TEXTAREA" || (
            el.tagName === "INPUT" && !["button", "checkbox", "radio", "hidden"].includes(input.type)
        );
        if (textField) fields.push({ key: el.getAttribute("data-arkszept-focus"), value: input.value });
    }
    const active = document.activeElement as HTMLElement | null;
    const activeInput = active as HTMLInputElement | null;
    const focus = active && host.contains(active) ? {
        key: active.getAttribute("data-arkszept-focus"),
        start: activeInput && typeof activeInput.selectionStart === "number" ? activeInput.selectionStart : null,
        end: activeInput && typeof activeInput.selectionEnd === "number" ? activeInput.selectionEnd : null,
        direction: activeInput ? activeInput.selectionDirection : null,
    } : null;
    let textSelection: { anchor: number; focus: number } | null = null;
    const selection = document.getSelection();
    if (selection && selection.rangeCount > 0 && selection.anchorNode && selection.focusNode &&
        host.contains(selection.anchorNode) && host.contains(selection.focusNode)) {
        const anchor = renderTextOffset(host, selection.anchorNode, selection.anchorOffset);
        const focusOffset = renderTextOffset(host, selection.focusNode, selection.focusOffset);
        if (anchor !== null && focusOffset !== null) textSelection = { anchor, focus: focusOffset };
    }
    return { context, fields, focus, textSelection };
}

function restoreRenderState(host: HTMLElement, snapshot): void {
    if (!snapshot || snapshot.context !== host.getAttribute("data-arkszept-render-context")) return;
    ensureRenderFocusKeys(host);
    const controls = Array.from(host.querySelectorAll("[data-arkszept-focus]")) as HTMLElement[];
    const byKey = new Map<string, HTMLElement>();
    for (const el of controls) {
        const key = el.getAttribute("data-arkszept-focus");
        if (key && !byKey.has(key)) byKey.set(key, el);
    }
    for (const field of snapshot.fields) {
        const target = field.key ? byKey.get(field.key) as HTMLInputElement | undefined : undefined;
        if (target && target.value !== field.value) target.value = field.value;
    }
    if (snapshot.focus && snapshot.focus.key) {
        const target = byKey.get(snapshot.focus.key) as HTMLInputElement | undefined;
        if (target && !target.disabled) {
            try {
                target.focus({ preventScroll: true });
            } catch {
                target.focus();
            }
            if (snapshot.focus.start !== null && snapshot.focus.end !== null) {
                try {
                    target.setSelectionRange(snapshot.focus.start, snapshot.focus.end, snapshot.focus.direction || "none");
                } catch {
                    // Nie kazdy typ input obsluguje selection; sam fokus zostaje.
                }
            }
        }
    }
    if (snapshot.textSelection) {
        const anchor = renderTextPoint(host, snapshot.textSelection.anchor);
        const focus = renderTextPoint(host, snapshot.textSelection.focus);
        const selection = document.getSelection();
        if (anchor && focus && selection) {
            if (typeof selection.setBaseAndExtent === "function") {
                selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
            } else {
                const range = document.createRange();
                range.setStart(anchor.node, anchor.offset);
                range.setEnd(focus.node, focus.offset);
                selection.removeAllRanges();
                selection.addRange(range);
            }
        }
    }
}

// U1: lista kontaktow zamiast selecta z v2 (UI-v3 pkt 3) - wiersz:
// [awatar] imie + mini-ikony stanu + badge nieprzeczytanych / podglad
function renderContactList(): void {
    if (!ui) return;
    const renderState = captureRenderState(ui.contactList, "contact-list");
    const q = listSearch.trim().toLowerCase();
    ui.contactList.replaceChildren();
    ui.contactList.setAttribute("data-arkszept-render-context", "contact-list");
    for (const c of sortedContacts()) {
        if (q && !c.name.toLowerCase().includes(q)) continue;
        const isActive = c.name === activeContactName;
        const row = document.createElement("div");
        setRenderFocusKey(row, "contact-row:" + c.name);
        row.className = "arkszept-contact-row" + (isActive ? " arkszept-row-active" : "");
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", isActive ? "true" : "false");
        row.tabIndex = -1;

        const av = document.createElement("span");
        av.className = "arkszept-avatar";
        av.style.color = avatarColor(c.name);
        av.textContent = c.name.charAt(0).toUpperCase();
        av.setAttribute("aria-hidden", "true");

        const main = document.createElement("span");
        main.className = "arkszept-row-main";
        const top = document.createElement("span");
        top.className = "arkszept-row-top";
        const nm = document.createElement("span");
        nm.className = "arkszept-contact-name";
        nm.textContent = c.name;
        // Pelny tekst w title: przy wezym panelu listy (nowy start 1000x650
        // daje w trybie dwupanelowym ~250px) dluga nazwa sie ucina (ellipsis),
        // a hover musi pokazac calosc (kontrakt wizualny).
        nm.title = c.name;
        top.appendChild(nm);

        // W3e: znaki w wierszu = zasada "tylko tam, gdzie trzeba uwagi".
        // Sparowany: mute (klikalny) + zegarek TTL (przy wl. szyfrowaniu)
        // + pigulka "telepatia" (czysty status, NIE klikalna - przypadkowy
        // klik degradowalby nosnik bez widocznego sladu). Niesparowany:
        // WYLACZNIE pigulka "sparuj" (klikalna - przechodzi do rozmowy
        // i startuje parowanie; inne znaki nie maja sensu, bo z
        // niesparowanego kontaktu dochodzi wylacznie jawny tekst).
        const paired = !!(c.machine.state === "sparowany" && c.machine.session.active);
        const mini = document.createElement("span");
        mini.className = "arkszept-mini";
        if (paired) {
            // U7b: wyciszenie automatycznego odtwarzania per kontakt -
            // pref lokalny; klik nie przelacza rozmowy
            const mt = document.createElement("button");
            setRenderFocusKey(mt, "contact-mute:" + c.name);
            mt.className = "arkszept-mute-toggle";
            mt.type = "button";
            mt.setAttribute("aria-pressed", c.voiceMuted ? "false" : "true");
            // W3c: czytelny tooltip (nazwa funkcji + stan + akcja)
            mt.title = c.voiceMuted
                ? "Automatyczne odtwarzanie wiadomości głosowych od " + c.name + " wyciszone — kliknij, aby włączyć"
                : "Automatyczne odtwarzanie wiadomości głosowych od " + c.name + " — kliknij, aby wyciszyć";
            mt.setAttribute("aria-label", mt.title);
            mt.innerHTML = swIcon(c.voiceMuted ? "speaker-off" : "speaker");
            mt.addEventListener("click", (ev) => {
                ev.stopPropagation();
                void (async () => {
                    const nextMuted = !c.voiceMuted;
                    const operation = captureCharacterOperation(c);
                    if (!operation) return;
                    const candidate = new Map(contacts);
                    candidate.set(c.name, { ...c, voiceMuted: nextMuted });
                    mt.disabled = true;
                    const saved = await saveContacts(candidate);
                    if (!characterOperationCurrent(operation)) return;
                    if (!saved) {
                        mt.disabled = false;
                        setStatus("Nie zapisano ustawienia wyciszenia dla " + c.name, "error");
                        return;
                    }
                    c.voiceMuted = nextMuted;
                    renderContactList();
                })();
            });
            mini.appendChild(mt);
            // W3e/G1: zegarek tylko przy wlaczonym szyfrowaniu - jawne
            // wiadomosci nie znikaja, wiec ikona bez bramki klamalaby
            if (c.encryptOut && loadTtlSec(c.name) !== null) {
                const i = document.createElement("span");
                i.className = "arkszept-ico-ttl";
                i.title = "Znikające wiadomości włączone";
                i.innerHTML = swIcon("clock");
                mini.appendChild(i);
            }
            if (c.bearer === "telepatia") {
                const tp = document.createElement("span");
                tp.className = "arkszept-pill arkszept-pill-tele";
                tp.textContent = "telepatia";
                tp.title = "Nośnik: telepatia";
                mini.appendChild(tp);
            }
        } else {
            // pigulka zastepuje tarcze i wszystkie inne znaki
            const sp = document.createElement("button");
            setRenderFocusKey(sp, "contact-pair:" + c.name);
            sp.type = "button";
            sp.className = "arkszept-pill arkszept-pill-sparuj";
            sp.textContent = "sparuj";
            sp.title = "Brak parowania z " + c.name + " — kliknij, aby sparować";
            sp.addEventListener("click", (ev) => {
                ev.stopPropagation();
                switchTo(c.name, true);
                void doPairClick();
            });
            mini.appendChild(sp);
        }
        // W3e: jawny nosnik = realne ryzyko; pigulka KLIKLALNA, ale tylko
        // w kierunku naprawczym (klik wlacza z powrotem szyfrowanie)
        if (!c.encryptOut) {
            const bp = document.createElement("button");
            setRenderFocusKey(bp, "contact-plain:" + c.name);
            bp.type = "button";
            bp.className = "arkszept-pill arkszept-pill-plain";
            bp.textContent = "bez szyfr.";
            bp.title = "Szyfrowanie wyłączone — wiadomości do " + c.name + " idą jawnie; kliknij, aby włączyć szyfrowanie";
            bp.addEventListener("click", (ev) => {
                ev.stopPropagation();
                c.encryptOut = true;
                setStatus(MSG_CRYPTO_ON, "success");
                renderContactList();
                if (activeContactName === c.name) {
                    renderEncryptToggle();
                    updateControlsEnabled();
                    renderPairZone();
                }
            });
            mini.appendChild(bp);
        }
        top.appendChild(mini);

        const prev = document.createElement("span");
        prev.className = "arkszept-preview";
        prev.textContent = contactPreview(c);
        main.appendChild(top);
        main.appendChild(prev);
        row.appendChild(av);
        row.appendChild(main);

        // badge liczbowy nieprzeczytanych (zastepuje gwiazdke '*' z v2);
        // aktywna rozmowa nie dostaje badge'a
        if (!isActive && c.unseenCount > 0) {
            const badge = document.createElement("span");
            badge.className = "arkszept-badge";
            badge.textContent = String(c.unseenCount);
            row.appendChild(badge);
        }

        row.addEventListener("click", () => {
            rowSelect(c.name);
        });
        ui.contactList.appendChild(row);
    }
    restoreRenderState(ui.contactList, renderState);
}

// podwidok SAS (UI-v2 par. 4): strzalka wstecz + 4 grupy po 4 cyfry (mono,
// duzy kroj) + CTA "Potwierdz zgodnosc" tylko gdy niezweryfikowany (klik w
// stan 2); stan 3 = podglad bez CTA
function renderSasView(c: Contact): void {
    if (!ui || !c.machine.fp8) return;
    const view = document.createElement("div");
    view.className = "arkszept-sasview";

    const back = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-sas-back", "", "Wróć do rozmowy");
    back.innerHTML = swIcon("arrow-back");
    back.setAttribute("aria-label", "Wróć do rozmowy");
    back.addEventListener("click", () => {
        sasViewOpen = false;
        renderHistory();
        applyScrollForActive(); // 1c: przywroc pozycje scrolla po modalu
        renderBanner();
    });
    view.appendChild(back);

    const sas = document.createElement("div");
    sas.className = "arkszept-sas";
    sas.textContent = sasFromFp8(c.machine.fp8);
    view.appendChild(sas);

    const cap = document.createElement("div");
    cap.className = "arkszept-inline-text";
    cap.textContent = c.machine.verified
        ? "Kod bezpieczeństwa zweryfikowany."
        : "Porównaj kod z rozmówcą poza grą — zgodność potwierdza poufność połączenia.";
    view.appendChild(cap);

    if (!c.machine.verified) {
        const cta = makeButton(
            "popup-btn popup-btn--control popup-btn--solid arkszept-sas-cta",
            "Potwierdzam zgodność",
            "Potwierdź, że kody zgadzają się u obu stron"
        );
        cta.addEventListener("click", () => {
            doVerifyClick();
            sasViewOpen = false;
            renderHistory();
            applyScrollForActive(); // 1c
            renderBanner();
        });
        view.appendChild(cta);
    }

    ui.history.appendChild(view);
}

// empty state onboarding (UI-v2 par. 7): duzy CTA na srodku obszaru historii
function renderEmptyOnboarding(c: Contact): void {
    if (!ui) return;
    const view = document.createElement("div");
    view.className = "arkszept-empty";

    const icon = document.createElement("div");
    icon.className = "arkszept-empty-icon";
    icon.innerHTML = swIcon("lock-open");
    view.appendChild(icon);

    const text = document.createElement("div");
    text.className = "arkszept-empty-text";
    text.textContent = "Ta rozmowa nie jest jeszcze szyfrowana";
    view.appendChild(text);

    const cta = makeButton("popup-btn popup-btn--control popup-btn--solid arkszept-empty-cta", "Sparuj", pairTooltip(c));
    cta.addEventListener("click", () => {
        doPairClick();
    });
    view.appendChild(cta);

    const cap = document.createElement("div");
    cap.className = "arkszept-empty-cap";
    cap.textContent = "Szyfrowane od Ciebie do rozmówcy — serwer gry nie widzi treści";
    view.appendChild(cap);

    ui.history.appendChild(view);
}

function renderHistory(): void {
    if (!ui) return;
    const renderContext = historyRenderContext();
    const renderState = captureRenderState(ui.history, renderContext);
    ui.history.replaceChildren();
    ui.history.setAttribute("data-arkszept-render-context", renderContext);
    try {
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    if (settingsOpen) {
        renderSettingsView();
        ui.historyWrap.appendChild(ui.newBelow);
        ui.history.scrollTop = 0;
        return;
    }
    if (helpOpen) {
        renderHelpView();
        ui.historyWrap.appendChild(ui.newBelow);
        return;
    }
    // W3b: formularz dodaj/edytuj kontakt to pelny widok w strefie
    // historii (zamiast waskiego paska inline nad banerem)
    if (inlineMode === "add") {
        buildAddInline(ui.history);
        ui.historyWrap.appendChild(ui.newBelow);
        ui.history.scrollTop = 0;
        return;
    }
    if (inlineMode === "edit") {
        buildEditInline(ui.history);
        ui.historyWrap.appendChild(ui.newBelow);
        ui.history.scrollTop = 0;
        return;
    }
    if (c && (vosPreview || vosProcessingFile)) {
        // U4b: podglad glosowki podmienia strefe historii (wzorzec TTL);
        // fala 4.0.21: takze stan przetwarzania pliku audio (feedback z enkodu)
        renderVosPreview();
        ui.historyWrap.appendChild(ui.newBelow);
        ui.history.scrollTop = 0;
        return;
    }
    if (c && (iosPreview || iosEncoding)) {
        // U5: podglad obrazu podmienia strefe historii; fala 4.0.21: takze
        // stan "enkodowanie" — podglad progresywny widoczny od razu po picku
        renderIosPreview();
        ui.historyWrap.appendChild(ui.newBelow);
        ui.history.scrollTop = 0;
        return;
    }
    if (c && ttlMenuOpen) {
        renderTtlView(c);
        ui.historyWrap.appendChild(ui.newBelow);
        // podwidok czytany od gory (jak empty state): naglowek i preset
        // "Wylaczone" musza byc widoczne bez scrollowania
        ui.history.scrollTop = 0;
        return;
    }
    if (
        c &&
        sasViewOpen &&
        c.machine.state === "sparowany" &&
        c.machine.session.active &&
        c.machine.fp8
    ) {
        renderSasView(c);
        ui.historyWrap.appendChild(ui.newBelow);
        return;
    }
    // empty state onboarding (UI-v2 par. 7): niesparowany + pusta historia
    if (c && c.machine.state === "niesparowany" && c.history.length === 0) {
        renderEmptyOnboarding(c);
        ui.historyWrap.appendChild(ui.newBelow);
        return;
    }
    if (c) {
        for (const e of c.history) {
            const timedHidden = !!(e.ttlSec && e.dir === "in" && !e.revealed);
            const msg = document.createElement(timedHidden ? "button" : "div");
            if (timedHidden) (msg as HTMLButtonElement).type = "button";
            setRenderFocusKey(msg, "history-message:" + historyEntryFocusKey(e));
            msg.className =
                "arkszept-msg " +
                (e.dir === "out"
                    ? "arkszept-msg-own"
                    : e.dir === "in"
                      ? "arkszept-msg-in"
                      : "arkszept-msg-info");

            const meta = document.createElement("div");
            meta.className = "arkszept-msg-meta";

            const time = document.createElement("span");
            time.className = "arkszept-msg-time";
            time.textContent = formatTs(e.ts);
            meta.appendChild(time);

            // znacznik kanalu (UI-v2 par. 3.2): klodka = szyfrowana;
            // jawna = brak ikony + znacznik (jawnie) - nigdy sam kolor
            if ((e.dir === "out" || e.dir === "in") && !e.plain) {
                const chan = document.createElement("span");
                chan.className = "arkszept-msg-chan";
                chan.title = "Wiadomość szyfrowana";
                chan.innerHTML = swIcon("lock-closed");
                meta.appendChild(chan);
            }
            // W3e: wpis niesiony telepatia = mini-ikona glowa+promienie
            // (jedyne uzycie ikony telepatii w UI; tooltip mowi wprost)
            if ((e.dir === "out" || e.dir === "in") && e.bearer === "telepatia") {
                const chan = document.createElement("span");
                chan.className = "arkszept-msg-chan";
                chan.title = "Nośnik: telepatia";
                chan.innerHTML = swIcon("telepathy");
                meta.appendChild(chan);
            }

            // 1e: markery strzalek OUT. 1-1: bez znacznika kierunku.
            // Multicast (wpis z recipients): wlasny dymek = "Ty",
            // przychodzacy = samo imie nadawcy.
            if (e.dir === "out") {
                if (e.recipients) {
                    const dir = document.createElement("span");
                    dir.className = "arkszept-dir-out";
                    dir.textContent = "Ty";
                    meta.appendChild(dir);
                }
                if (e.status === "nie-wyslano") {
                    const mark = document.createElement("span");
                    mark.className = "arkszept-msg-mark arkszept-c-error";
                    mark.textContent = "(nie wysłano)";
                    meta.appendChild(mark);
                }

            } else if (e.dir === "in") {
                const dir = document.createElement("span");
                dir.className = "arkszept-dir-in";
                dir.textContent = c.name;
                meta.appendChild(dir);
            }
            if ((e.dir === "out" || e.dir === "in") && e.plain) {
                const mark = document.createElement("span");
                mark.className = "arkszept-msg-mark arkszept-c-info";
                mark.textContent = "(jawnie)";
                meta.appendChild(mark);
            }
            // znikajace wiadomosci (F9): meta odliczania dla wpisow
            // z ustawionym terminem wygasniecia
            if (e.expiresAt !== undefined && e.expiresAt !== null) {
                const cd = document.createElement("span");
                cd.className = "arkszept-msg-countdown";
                cd.textContent = "zniknie za " + formatCountdown(e.expiresAt - Date.now());
                meta.appendChild(cd);
            }
            // usuwanie wiadomosci (F10): akcja tylko na wlasnych
            // szyfrowanych dymkach - 1:1 z licznikiem ramki, grupowe
            // z counterami per noga (fala C2)
            if (e.dir === "out" && !e.plain && (e.counter !== undefined || e.recipients !== undefined)) {
                const del = document.createElement("button");
                setRenderFocusKey(del, "history-delete:" + historyEntryFocusKey(e));
                del.className = "arkszept-msg-del";
                del.title = "Usuń wiadomość";
                del.setAttribute("aria-label", "Usuń wiadomość");
                del.textContent = "×";
                del.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    delConfirmEntry = e;
                    renderHistory();
                });
                meta.appendChild(del);
            }

            // przychodzaca wiadomosc czasowa przed kliknieciem: placeholder
            // (tresc ukryta, odliczanie startuje od odczytania, placeholder
            // sam nigdy nie wygasa - bezpieczne przy AFK)

            // U6c: przycisk reakcji przy dymkach z biezacej epoki sesji
            // (peer musi rozumiec reakcje - caps bit4); po deklaracji
            // timedHidden (placeholder TTL nie ma reakcji)
            if (canReact(c, e) && !timedHidden) {
                const rb = makeButton("arkszept-react-btn", "", "Dodaj reakcję");
                setRenderFocusKey(rb, "history-react:" + historyEntryFocusKey(e));
                rb.textContent = "☺";
                rb.setAttribute("aria-label", "Dodaj reakcję");
                rb.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    reactPickerFor = reactPickerFor === e ? null : e;
                    renderHistory();
                });
                meta.appendChild(rb);
            }

            const body = document.createElement("div");
            body.className = "arkszept-msg-body";
            if (e.dir === "info") {
                body.classList.add(
                    e.kind === "success"
                        ? "arkszept-c-success"
                        : e.kind === "error"
                          ? "arkszept-c-error"
                          : "arkszept-c-info"
                );
            }
            if (timedHidden) {
                msg.classList.add("arkszept-msg-timed");
                msg.title = "Kliknij, aby odczytać";
                body.classList.add("arkszept-msg-timed-body");
                body.innerHTML =
                    swIcon("clock") + "<span>Znikająca wiadomość — kliknij, aby odczytać</span>";
                msg.addEventListener("click", () => revealTimed(c, e));
            } else if (e.image) {
                // U5: miniatura inline (blob URL, parser przegladarki, zero
                // interpretacji HTML z payloadu - 15.6 pkt 2); klik = overlay
                body.textContent = e.text;
                const openButton = document.createElement("button");
                setRenderFocusKey(openButton, "history-image:" + historyEntryFocusKey(e));
                openButton.type = "button";
                openButton.className = "arkszept-img-open";
                openButton.title = "Powiększ obraz";
                openButton.setAttribute("aria-label", "Powiększ obraz");
                const img = document.createElement("img");
                img.className = "arkszept-img-thumb";
                img.src = imageUrlFor(e);
                img.alt = e.text;
                openButton.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    iosOpenOverlay(e);
                });
                openButton.appendChild(img);
                body.appendChild(openButton);
            } else {
                body.textContent = e.text;
            }

            msg.appendChild(meta);
            if (delConfirmEntry === e) {
                // inline potwierdzenie usuwania w miejscu tresci dymka (F10)
                const row = document.createElement("div");
                row.className = "arkszept-msg-confirm";
                const delLocal = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost popup-btn--danger arkszept-del-local", "Usuń u siebie", "Usuwa wiadomość tylko z Twojej historii");
                delLocal.addEventListener("click", () => {
                    delConfirmEntry = null;
                    removeEntry(c, e);
                });
                row.appendChild(delLocal);
                // zdalne kasowanie: tylko wpis biezacej epoki sesji, aktywna
                // sesja i wlaczone szyfrowanie (U7a: DELETE = ramka
                // szyfrowana); lokalne "Usun u siebie" bez zmian.
                // Multicast (C2): DELETE szeregowo dla każdej wysłanej nogi
                // (counter per noga z C1); wpis znika lokalnie po wysłaniu
                // żądań dla wszystkich wysłanych nóg.
                if (e.recipients) {
                    if (c.machine.session.active && c.encryptOut) {
                        const delAll = makeButton(
                            "popup-btn popup-btn--control popup-btn--sm popup-btn--ghost popup-btn--danger arkszept-del-all",
                            "Usuń u wszystkich odbiorców",
                            "Wysyła żądanie usunięcia do wszystkich odbiorców i usuwa wpis lokalnie"
                        );
                        delAll.addEventListener("click", () => {
                            delConfirmEntry = null;
                            void mcDeleteAll(c, e);
                        });
                        row.appendChild(delAll);
                    }
                } else if (e.sessionFp === fp8Hex(c.machine.fp8) && c.machine.session.active && c.encryptOut) {
                    const delRemote = makeButton(
                        "popup-btn popup-btn--control popup-btn--sm popup-btn--ghost popup-btn--danger arkszept-del-remote",
                        "Usuń u obu stron",
                        "Usuwa wiadomość u Ciebie i u rozmówcy"
                    );
                    delRemote.addEventListener("click", () => {
                        delConfirmEntry = null;
                        void doDeleteRemote(c, e);
                    });
                    row.appendChild(delRemote);
                }
                const cancel = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Anuluj", "Zostaw wiadomość");
                cancel.addEventListener("click", () => {
                    delConfirmEntry = null;
                    renderHistory();
                });
                row.appendChild(cancel);
                msg.appendChild(row);
            } else {
                msg.appendChild(body);
            }
            // U3 (pkt 6): zwijany wiersz statusu multicast per odbiorca
            if (e.dir === "out" && e.recipients) {
                msg.appendChild(buildMcStatus(c, e));
            }
            // U6c: rzad istniejacych reakcji + picker
            renderReactionsRow(c, e, msg);
            if (reactPickerFor === e) renderReactPicker(c, e, msg);

            // U4b (pkt. 16.7): replay glosowki w ramach sesji (RAM-only);
            // W6: data-vos-codec dla e2e (asercja wyboru drabinki)
            if (e.voice && (e.dir === "in" || e.dir === "out")) {
                const rep = makeButton("arkszept-vos-replay", "Odtwórz ponownie", "Odtwórz wiadomość głosową jeszcze raz");
                setRenderFocusKey(rep, "history-replay:" + historyEntryFocusKey(e));
                rep.setAttribute("data-vos-codec", String(e.voice.codecId));
                rep.addEventListener("click", () => {
                    // fala 4.0.21: busy na czas dekodu + odtworzenia
                    rep.classList.add("arkszept-busy");
                    rep.disabled = true;
                    vosEnqueue(c, e, true); // reczny replay omija cap kolejki
                });
                msg.appendChild(rep);
            }
            ui.history.appendChild(msg);
        }
    }
    ui.historyWrap.appendChild(ui.newBelow);
    } finally {
        restoreRenderState(ui.history, renderState);
    }
}

// U3 (UI-v3 pkt 6): wiersz statusu dymka multicast - zwiniety:
// "✓ wysłano: A, B · ⏳ C · ✗ D [rozwiń]", rozwiniecie = lista per
// odbiorca z powodem niepowodzenia
function buildMcStatus(host: Contact, e: HistoryEntry): HTMLElement {
    const legs = e.recipients || [];
    const wrap = document.createElement("div");
    const head = document.createElement("div");
    head.className = "arkszept-mc-status";
    const parts: string[] = [];
    const sent = legs.filter((l) => l.status === "wyslano").map((l) => l.name);
    const pending = legs.filter((l) => l.status === "pending").map((l) => l.name);
    const unsent = legs.filter((l) => l.status === "nie-wyslano");
    if (sent.length) parts.push("✓ wysłano: " + sent.join(", "));
    if (pending.length) parts.push("⏳ " + pending.join(", "));
    if (unsent.length) parts.push("✗ " + unsent.map((l) => l.name).join(", "));
    const sum = document.createElement("span");
    sum.textContent = parts.join("  ·  ");
    head.appendChild(sum);
    const toggle = makeButton(
        "arkszept-mc-toggle",
        e.mcExpanded ? "zwiń" : "rozwiń",
        "Rozwiń statusy per odbiorca"
    );
    setRenderFocusKey(toggle, "history-mc-toggle:" + historyEntryFocusKey(e));
    toggle.addEventListener("click", (ev) => {
        ev.stopPropagation();
        e.mcExpanded = !e.mcExpanded;
        renderHistory();
    });
    head.appendChild(toggle);
    wrap.appendChild(head);
    if (e.mcExpanded) {
        for (const l of legs) {
            const row = document.createElement("div");
            row.className = "arkszept-mc-row";
            const icon = l.status === "wyslano" ? "✓" : l.status === "pending" ? "⏳" : "✗";
            row.textContent =
                icon + " " + l.name + (l.plain ? " (jawnie)" : "") +
                (l.deleted ? " — wysłano żądanie usunięcia" : l.reason ? " — " + l.reason : "");
            // C2: żądanie usunięcia per wysłana noga bez wcześniejszego
            // żądania; DELETE leci na counter nogi (C1).
            if (l.status === "wyslano" && !l.deleted) {
                const del = makeButton("arkszept-mc-del", "×", "Wyślij żądanie usunięcia");
                del.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    void mcDeleteLeg(host, e, l);
                });
                row.appendChild(del);
            }
            wrap.appendChild(row);
        }
    }
    return wrap;
}

function renderNewBelow(): void {
    if (!ui) return;
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    // 1c: pill pokazuje sie tez po zwyklym odsunieciu od dolu (user jest
    // wyzej i nowe wiadomosci moga przemknac niezauwazone) — wtedy sama
    // strzalka bez licznika; podczas modali (historia zastapiona) schowany
    const show = !!c && !historyModalOpen() && (c.unseenCount > 0 || !atBottom(ui.history));
    ui.newBelow.style.display = show ? "inline-flex" : "none";
    ui.newBelowCount.style.display = c && c.unseenCount > 0 ? "" : "none";
    if (c && c.unseenCount > 0) ui.newBelowCount.textContent = String(c.unseenCount);
}

// U1 (UI-v3 pkt 9): sumaryczny badge nieprzeczytanych z pozostalych
// rozmow przy strzalce wstecz (tryb jednopanelowy)
function renderBackBadge(): void {
    if (!ui) return;
    let n = 0;
    for (const c of contacts.values()) {
        if (c.name !== activeContactName) n += c.unseenCount;
    }
    ui.backBadge.textContent = String(n);
    ui.backBadge.classList.toggle("arkszept-hidden", n === 0);
}

function scrollHistoryToBottom(): void {
    if (!ui) return;
    ui.history.scrollTop = ui.history.scrollHeight;
}

// Cel scrolla po renderze (F-5): empty state to onboarding czytany od gory
// (ikona + naglowek na gorze; CTA i tak jest sticky, wiec jest zawsze
// widoczne), lista wiadomosci = zawsze dol (najnowsze).
function scrollHistoryToTarget(): void {
    if (!ui) return;
    const empty = ui.history.querySelector(".arkszept-empty");
    ui.history.scrollTop = empty ? 0 : ui.history.scrollHeight;
}

// Odliczanie w meta wiadomosci czasowej: M:SS, sekundy z zerem wiodacym.
function formatCountdown(ms: number): string {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

// Klik w placeholder: odsloniecie tresci, odliczanie startuje dopiero
// teraz (AFK-safe); wlasne kopie licza od wyslania i tego nie uzywaja.
function revealTimed(contact: Contact, e: HistoryEntry): void {
    if (e.revealed || !e.ttlSec) return;
    e.revealed = true;
    e.expiresAt = Date.now() + e.ttlSec * 1000;
    renderHistory();
}

// Sweep 1 s: wygasle wpisy znikaja po cichu (bez info w historii);
// licznik nieprzeczytanych clampowany po kazdym usunieciu. Cykliczny
// przerender aktywnego kontaktu, gdy na ekranie tyka odliczanie.
function sweepExpired(): void {
    if (syncCharacterContext()) return;
    const now = Date.now();
    let activeTouched = false;
    let activeTicks = false;
    for (const c of contacts.values()) {
        const hasTimed = c.history.some((e) => e.expiresAt !== undefined && e.expiresAt !== null);
        if (!hasTimed) continue;
        const before = c.history.length;
        const expired: HistoryEntry[] = [];
        c.history = c.history.filter((e) => {
            const dead = e.expiresAt !== undefined && e.expiresAt !== null && e.expiresAt <= now;
            if (dead) expired.push(e);
            return !dead;
        });
        // F-4c: TTL zabiera wpis — zwalniamy jego blob URL
        for (const e of expired) revokeImageUrl(e);
        if (c.history.length !== before) {
            c.unseenCount = Math.min(c.unseenCount, c.history.length);
            if (c.name === activeContactName) activeTouched = true;
        } else if (c.name === activeContactName) {
            activeTicks = true;
        }
    }
    if ((activeTouched || activeTicks) && isWindowOpen() && ui) {
        renderHistory();
        renderBackBadge();
        renderNewBelow();
    }
}

function appendHistory(contact: Contact, entry: HistoryEntry): void {
    // cap RAM: po przekroczeniu HISTORY_CAP najstarsze wpisy znikaja z popupu
    // F-4c: ewiccja zwalnia blob URL ewictowanego wpisu (obraz)
    pushCapped(contact.history, entry, HISTORY_CAP, revokeImageUrl);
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
        renderBackBadge();
        renderNewBelow();
        renderContactList();
    }
}

// 1c: widoki modalne podmieniaja strefe historii i ustawiaja scrollTop=0
// (renderHistory) — zdarzenie scroll wtedy nadpisywaloby zapamietana
// pozycje rozmowy zerem. Guard: dopoki modal zastepuje historie, nie
// persistujemy scrollTop.
function historyModalOpen(): boolean {
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    return (
        settingsOpen ||
        helpOpen ||
        ttlMenuOpen ||
        sasViewOpen ||
        inlineMode !== null ||
        (c !== null && (vosPreview !== null || iosPreview !== null))
    );
}

function onHistoryScroll(): void {
    if (!ui || activeContactName === null) return;
    if (historyModalOpen()) return; // 1c: scroll modala nie nadpisuje pozycji
    const c = contacts.get(activeContactName);
    if (!c) return;
    c.scrollTop = ui.history.scrollTop;
    // 1c: pill odswiezamy przy KAZDYM evencie scrolla (zejscie = schowaj,
    // odejscie od dolu = pokaz strzalke) — render jest tani
    renderNewBelow();
    if (atBottom(ui.history)) {
        c.unseenCount = 0;
        renderNewBelow();
        renderBackBadge();
        renderContactList();
    }
}

function applyScrollForActive(): void {
    if (!ui) return;
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    if (!c) return;
    if (c.scrollTop < 0) {
        scrollHistoryToTarget();
    } else {
        ui.history.scrollTop = c.scrollTop;
    }
    c.scrollTop = ui.history.scrollTop;
    if (atBottom(ui.history)) c.unseenCount = 0;
}

// Stan checkboxa "Szyfruj szepty" zawsze z aktywnego kontaktu (RAM-only,
// domyslnie ON) - przy braku kontaktu pokazuje domyslne ON.
function renderEncryptToggle(): void {
    if (!ui) return;
    const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
    ui.encryptCheck.checked = c ? c.encryptOut : true;
}

// ---------------------------------------------------------------------------
// Strefa parowania (ArkSzept v1): Sparuj / Akceptuj / SAS / Usun / Reset
// ---------------------------------------------------------------------------

function activeContact(): Contact | null {
    if (activeContactName === null) return null;
    return contacts.get(activeContactName) || null;
}

// ---------------------------------------------------------------------------
// Tarcza stanu szyfrowania (UI-v2 par. 3) + podwidok SAS (par. 4)
// ---------------------------------------------------------------------------

// podwidok SAS otwarty dla aktywnego kontaktu (RAM-only; switchTo/unpair zamyka)
let sasViewOpen = false;

// 4 stany (kolejnosc = priorytet): 4 lock-slashed (checkbox OFF, L10) >
// 1 lock-open (brak parowania) > 2 shield-exclaim (niezweryfikowany) >
// 3 shield-check (zweryfikowany). Ikona + klasa + tooltip - nigdy sam kolor.
function renderShield(): void {
    if (!ui) return;
    const c = activeContact();
    const btn = ui.shieldBtn;
    if (!c) {
        btn.style.display = "none";
        return;
    }
    btn.style.display = "";
    const m = c.machine;
    const paired = m.state === "sparowany" && m.session.active;
    let icon: string;
    let cls: string;
    let tip: string;
    if (paired && !c.encryptOut) {
        icon = "lock-slashed";
        cls = "arkszept-shield-warn";
        tip = "Szyfrowanie wyłączone — wiadomości wychodzą jawnie";
    } else if (!paired) {
        icon = "lock-open";
        cls = "arkszept-shield-dim";
        tip = "Rozmowa nie jest szyfrowana";
    } else if (!m.verified) {
        icon = "shield-exclaim";
        cls = "arkszept-shield-warn";
        tip = "Sparowano — zweryfikuj kod bezpieczeństwa";
    } else {
        icon = "shield-check";
        cls = "arkszept-shield-ok";
        tip = "Połączenie zweryfikowane";
    }
    btn.className = "arkszept-shield " + cls;
    btn.title = tip;
    btn.setAttribute("aria-label", tip);
    // literaly ikon (guard F3b): 4 stany = 4 jawne wywolania uikitu
    btn.innerHTML =
        icon === "lock-slashed"
            ? swIcon("lock-slashed")
            : icon === "lock-open"
              ? swIcon("lock-open")
              : icon === "shield-exclaim"
                ? swIcon("shield-exclaim")
                : swIcon("shield-check");
}

function onShieldClick(): void {
    const c = activeContact();
    if (!c) return;
    if (inlineMode !== null && inlineDirty && ui) {
        showInlineGuard(() => onShieldClick());
        return;
    }
    // B4: tarcza dziala jak przelacznik — ponowny klik zamyka kody SAS
    if (sasViewOpen) {
        sasViewOpen = false;
        renderHistory();
        applyScrollForActive(); // 1c
        return;
    }
    const m = c.machine;
    const paired = m.state === "sparowany" && m.session.active;
    if (paired && !c.encryptOut) {
        setStatus("Szyfrowanie wyłączone — wiadomości wychodzą jawnie", "info");
        return;
    }
    if (!paired) {
        // wyjasnienie + CTA: przycisk Sparuj w strefie parowania
        setStatus("Ta rozmowa nie jest jeszcze szyfrowana — kliknij Sparuj", "info");
        return;
    }
    settingsOpen = false;
    sasViewOpen = true;
    renderHistory();
    renderBanner();
}

// ---------------------------------------------------------------------------
// Baner warunkowy (UI-v2 par. 1 strefa 2)
// ---------------------------------------------------------------------------

// Priorytet: desync > oferta > SAS do sprawdzenia. Desync = amber pelna
// szerokosc z CTA "Napraw szyfrowanie"; oferta = CTA Akceptuj
// (skrzyzowane u strony LO: tylko info - regula silnika); SAS = CTA
// Zweryfikuj otwierajace podwidok (pomijane przy checkbox OFF - tarcza
// pokazuje wtedy stan 4).
function renderBanner(): void {
    if (!ui) return;
    ui.bannerHost.replaceChildren();
    const c = activeContact();
    if (!c) return;
    // F11: otwarty widok kodu bezpieczenstwa zastepuje baner SAS (CTA
    // banera otwiera ten widok, wiec baner jest wtedy zbedny) - uwalnia
    // ~52 px dla kompresyjnej historii i kontrolki widoku (strzalka
    // Wroc, CTA Porownaj) zostaja klikalne (audit-7, macierz 04)
    if (sasViewOpen) return;
    const m = c.machine;

    const banner = document.createElement("div");
    const text = document.createElement("span");
    text.className = "arkszept-banner-text";

    if (c.desync) {
        banner.className = "arkszept-banner arkszept-banner-warn";
        banner.innerHTML = swIcon("shield-exclaim");
        text.textContent =
            "Nie można odszyfrować wiadomości — klucze obu stron się rozminęły. Kliknij „Napraw szyfrowanie” i sparuj ponownie.";
        text.title = text.textContent;
        banner.appendChild(text);
        const cta = makeButton(
            "popup-btn popup-btn--control popup-btn--sm popup-btn--solid arkszept-banner-cta",
            "Napraw szyfrowanie",
            "Wysyła do rozmówcy sygnał naprawy i kasuje parowanie po Twojej stronie"
        );
        cta.addEventListener("click", () => {
            void doResetNotifyClick();
        });
        banner.appendChild(cta);
        ui.bannerHost.appendChild(banner);
        return;
    }

    if (m.incoming) {
        if (canAcceptOffer(c)) {
            banner.className = "arkszept-banner arkszept-banner-warn";
            text.textContent =
                "Oferta parowania od " + c.name + " — zaakceptuj, aby ustalić szyfrowane połączenie.";
            text.title = text.textContent;
            banner.appendChild(text);
            const cta = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--solid arkszept-banner-cta", "Akceptuj", "Akceptuj otrzymaną ofertę parowania");
            cta.addEventListener("click", () => {
                void doAcceptClick();
            });
            banner.appendChild(cta);
            // B6: jawne odrzucenie oferty — rozmowca dostaje PAIR_REJECT
            const rej = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost arkszept-banner-cta", "Odrzuć", "Odrzucasz ofertę parowania — rozmówca dowie się o odrzuceniu");
            rej.addEventListener("click", () => {
                void doRejectClick();
            });
            banner.appendChild(rej);
        } else {
            // skrzyzowane oferty u strony LO: tylko info, bez CTA
            banner.className = "arkszept-banner";
            text.textContent = "Obie strony wysłały ofertę naraz — poczekaj, aż rozmówca zaakceptuje Twoją.";
            text.title = text.textContent;
            banner.appendChild(text);
            // L1-3b: wlasna oferta nadal oczekuje — Anuluj dostepny takze
            // przy skrzyzowaniu LO z incoming (parity z www renderPairZoneInner)
            if (m.pendingCount > 0) {
                const cancel = makeButton(
                    "popup-btn popup-btn--control popup-btn--sm popup-btn--ghost arkszept-banner-cta",
                    "Anuluj ofertę",
                    "Anuluje wyłącznie lokalną oczekującą ofertę — bez wysyłania komendy"
                );
                cancel.addEventListener("click", doCancelPairOfferClick);
                banner.appendChild(cancel);
            }
        }
        ui.bannerHost.appendChild(banner);
        return;
    }

    if (m.pendingCount > 0) {
        banner.className = "arkszept-banner";
        text.textContent = m.state === "sparowany"
            ? "Wysłana oferta ponownego parowania oczekuje na decyzję rozmówcy."
            : "Wysłana oferta parowania oczekuje na decyzję rozmówcy.";
        text.title = text.textContent;
        banner.appendChild(text);
        const cancel = makeButton(
            "popup-btn popup-btn--control popup-btn--sm popup-btn--ghost arkszept-banner-cta",
            "Anuluj ofertę",
            "Anuluje wyłącznie lokalną oczekującą ofertę — bez wysyłania komendy"
        );
        cancel.addEventListener("click", doCancelPairOfferClick);
        banner.appendChild(cancel);
        ui.bannerHost.appendChild(banner);
        return;
    }

    if (m.state === "sparowany" && m.session.active && !m.verified && c.encryptOut) {
        banner.className = "arkszept-banner";
        text.textContent = "Kod bezpieczeństwa do sprawdzenia — porównaj go z rozmówcą poza grą.";
        text.title = text.textContent;
        banner.appendChild(text);
        const cta = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--solid arkszept-banner-cta", "Zweryfikuj", "Otwiera widok kodu bezpieczeństwa");
        cta.addEventListener("click", () => {
            settingsOpen = false;
            sasViewOpen = true;
            renderHistory();
            renderBanner();
        });
        banner.appendChild(cta);
        ui.bannerHost.appendChild(banner);
        return;
    }

    // U2 (UI-v3 pkt 5): niesparowany z niepusta historia - stan wymagajacy
    // akcji nie moze kryc sie w menu; amber + [Sparuj] jak desync. Pusta
    // historia zostaje z duzym CTA onboardingowym (renderEmptyOnboarding).
    if (m.state === "niesparowany" && c.history.length > 0) {
        banner.className = "arkszept-banner arkszept-banner-warn";
        banner.innerHTML = swIcon("shield-exclaim");
        text.textContent = "Rozmowa niesparowana";
        text.title = "Ta rozmowa nie jest szyfrowana — sparuj, aby ustalić klucze";
        banner.appendChild(text);
        const cta = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--solid arkszept-banner-cta", "Sparuj", pairTooltip(c));
        cta.addEventListener("click", () => {
            void doPairClick();
        });
        banner.appendChild(cta);
        ui.bannerHost.appendChild(banner);
        return;
    }
}

// Tooltip adaptacyjny przycisku "Sparuj" (UI-v2 par. 2 - formy obowiazkowe,
// identyczne we wszystkich klientach)
function pairTooltip(c: Contact): string {
    if (c.desync) return "Wygeneruj nowe klucze i przywróć szyfrowanie";
    if (c.machine.state === "sparowany") {
        return "Wygeneruj nowe klucze szyfrowania (stare przestaną działać)";
    }
    return "Ustal szyfrowane połączenie z tym kontaktem";
}

// Czy silnik pozwolilby teraz na Akceptuj (regula LO-priority przy
// skrzyzowanych ofertach liczona tak samo jak w silniku)
function canAcceptOffer(c: Contact): boolean {
    const m = c.machine;
    if (!m.incoming) return false;
    if (m.state === "oczekuje" && m.pendingCount > 0) {
        const own = m.pending[m.pending.length - 1].pub;
        return compareBytes(own, m.incoming) > 0;
    }
    return true;
}

function refreshPairUi(c: Contact): void {
    if (!isWindowOpen() || !ui || !isActiveContact(c)) return;
    renderPairZone();
    updateControlsEnabled();
}

// Od F3d: brak paska akcji - funkcja odswieza tarcze, baner i menu (nazwa
// zostaje dla czytelnosci historii; akcje zyja w menu trojkropkowym i banerze)
function renderPairZone(): void {
    if (!ui) return;
    renderShield();
    renderBanner();
    renderMenu();
}

// ---------------------------------------------------------------------------
// Menu trojkropkowe (UI-v2 par. 1): jedyne zrodlo prawdy o akcjach, wg stanu.
// Destrukcyjne (Wyczyść rozmowę / Usuń parowanie) z potwierdzeniem inline
// "Na pewno? [Tak][Nie]", pozycja na dole; Pomoc zawsze ostatnia.
// ---------------------------------------------------------------------------

let menuOpen = false;
let pendingConfirm: null | "wipe" | "unpair" = null;
let helpOpen = false;
let ttlMenuOpen = false;
let delConfirmEntry: HistoryEntry | null = null;
// U2: przełącznik nosnika z chipa w naglowku (dropdown w menuHost,
// wzajemnie rozlaczny z menu trojkropkowym) i widok Ustawien (podmiana
// strefy historii, wzorzec Pomocy; UI-v3 pkt 4/8)
let bearerMenuOpen = false;
let settingsOpen = false;
// U3 (UI-v3 pkt 7.2): picker odbiorcow multicastu. Zaznaczenie RAM-only;
// reset przy przelaczeniu rozmowy (switchTo) - swiadoma wysylka zawsze
// do zestawu, ktory uzytkownik widzi na etykiecie Do:
let pickerOpen = false;
let mcMode: "current" | "picked" = "current";
let mcPicked = new Set<string>();

function closeMenu(): void {
    menuOpen = false;
    pendingConfirm = null;
    renderMenu();
}

function toggleMenu(): void {
    if (!menuOpen && inlineMode !== null && inlineDirty && ui) {
        // brudny formularz inline: najpierw decyzja o zmianach, potem menu
        showInlineGuard(() => {
            menuOpen = true;
            pendingConfirm = null;
            renderMenu();
            focusFirstMenuItem();
        });
        return;
    }
    menuOpen = !menuOpen;
    pendingConfirm = null;
    if (menuOpen) {
        cancelInline();
        bearerMenuOpen = false; // wzajemnie rozlaczne z przelacznikiem nosnika
        pickerOpen = false; // i z pickerem odbiorcow (U3)
        emojiOpen = false; // W32: i z overlayem emoji
        renderPicker();
    }
    renderMenu();
    if (menuOpen) focusFirstMenuItem();
}

function menuItem(label: string, title: string, cls: string, onClick: () => void): HTMLButtonElement {
    const b = makeButton("arkszept-menu-item" + (cls ? " " + cls : ""), label, title);
    b.setAttribute("role", "menuitem");
    b.addEventListener("click", onClick);
    return b;
}

// Wzorcowa nawigacja menu: jedna pozycja w kolejnosci Tab, strzalki oraz
// Home/End przenosza fokus bez emulowania aktywacji przycisku.
function wireMenuKeyboard(menu: HTMLElement): void {
    const allItems = () => Array.from(
        menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"], [role="menuitemradio"]')
    );
    const enabledItems = () => allItems().filter((item) => !item.disabled);
    const items = enabledItems();
    for (const item of allItems()) item.tabIndex = -1;
    if (items.length > 0) items[0].tabIndex = 0;
    for (const item of allItems()) {
        item.addEventListener("focus", () => {
            for (const other of allItems()) other.tabIndex = other === item && !item.disabled ? 0 : -1;
        });
    }
    menu.addEventListener("keydown", (ev: KeyboardEvent) => {
        const currentItems = enabledItems();
        if (currentItems.length === 0) return;
        const target = ev.target as HTMLButtonElement | null;
        const current = target ? currentItems.indexOf(target) : -1;
        let next = -1;
        if (ev.key === "ArrowDown" || ev.key === "ArrowRight") next = (current + 1 + currentItems.length) % currentItems.length;
        else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft") next = current < 0 ? currentItems.length - 1 : (current - 1 + currentItems.length) % currentItems.length;
        else if (ev.key === "Home") next = 0;
        else if (ev.key === "End") next = currentItems.length - 1;
        else return;
        ev.preventDefault();
        ev.stopPropagation();
        for (const item of allItems()) item.tabIndex = -1;
        currentItems[next].tabIndex = 0;
        currentItems[next].focus();
    });
}

function focusFirstMenuItem(): void {
    if (!ui) return;
    const first = ui.menuHost.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled)');
    if (first) first.focus();
}

// W3b: bez aktywnego kontaktu menu trojkropkowe bylo martwe (same
// wylaczone pozycje) - przycisk zamienia sie wowczas w bezposrednia Pomoc
function renderMenuBtn(): void {
    if (!ui) return;
    const c = activeContact();
    if (c) {
        ui.menuBtn.innerHTML = swIcon("dots");
        ui.menuBtn.title = "Menu akcji";
        ui.menuBtn.setAttribute("aria-label", "Menu akcji");
    }
    ui.menuBtn.setAttribute("aria-expanded", c ? String(menuOpen) : String(helpOpen));
    if (!c) {
        ui.menuBtn.innerHTML = swIcon("help");
        ui.menuBtn.title = "Pomoc";
        ui.menuBtn.setAttribute("aria-label", "Pomoc");
    }
}

function onMenuBtn(): void {
    if (activeContact()) {
        toggleMenu();
        return;
    }
    if (inlineMode !== null && inlineDirty && ui) {
        showInlineGuard(() => onMenuBtn());
        return;
    }
    // W3b: bez kontaktu klik otwiera Pomoc od razu (bez menu)
    // 1b: drugi klik zamyka Pomoc (przycisk dziala jako przelacznik)
    if (helpOpen) {
        helpOpen = false;
        renderHistory();
        applyScrollForActive(); // 1c
        return;
    }
    settingsOpen = false;
    helpOpen = true;
    renderHistory();
}

function renderMenu(): void {
    if (!ui) return;
    renderMenuBtn();
    ui.menuHost.replaceChildren();
    // U2 (UI-v3 pkt 4): przełącznik nosnika jako dropdown z chipa; zyje
    // w tym samym hoscie co menu trojkropkowe, wzajemnie rozlaczne
    if (bearerMenuOpen) {
        const c = activeContact();
        if (c) {
            const bm = document.createElement("div");
            bm.className = "arkszept-menu arkszept-bearer-menu";
            bm.setAttribute("role", "menu");
            for (const b of ["szept", "telepatia"] as Bearer[]) {
                const label = b === "szept" ? "Szept" : "Telepatia";
                const item = menuItem(
                    label,
                    "Nośnik wychodzący dla " + c.name + ": " + label.toLowerCase(),
                    "",
                    () => {
                        bearerMenuOpen = false;
                        c.bearer = b;
                        setStatus("Nośnik dla " + c.name + ": " + label.toLowerCase(), "info");
                        renderMenu();
                        renderBearerChip();
                        updateControlsEnabled();
                        // E5: mini-ikona nosnika w wierszu listy musi sie
                        // odswiezyc od razu (bez renderu ikona zostawala
                        // stara do nastepnego renderContactList)
                        renderContactList();
                    }
                );
                item.setAttribute("role", "menuitemradio");
                item.setAttribute("aria-checked", c.bearer === b ? "true" : "false");
                bm.appendChild(item);
            }
            wireMenuKeyboard(bm);
            ui.menuHost.appendChild(bm);
            return;
        }
        bearerMenuOpen = false; // brak aktywnego kontaktu - nie ma czego przelaczac
    }
    if (!menuOpen) return;
    const menu = document.createElement("div");
    menu.className = "arkszept-menu";
    menu.setAttribute("role", pendingConfirm ? "alertdialog" : "menu");

    if (pendingConfirm) {
        menu.setAttribute("aria-modal", "false");
        menu.setAttribute("aria-label", "Potwierdzenie akcji");
        const q = document.createElement("span");
        q.className = "arkszept-menu-q";
        q.id = "arkszept-menu-confirm-description";
        q.textContent = "Na pewno?";
        menu.setAttribute("aria-describedby", q.id);
        const yes = makeButton("popup-btn popup-btn--control popup-btn--ghost popup-btn--danger arkszept-wipe-yes", "Tak", "Potwierdź akcję");
        const no = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Nie", "Anuluj");
        yes.addEventListener("click", () => {
            const action = pendingConfirm;
            pendingConfirm = null;
            menuOpen = false;
            renderMenu();
            if (action === "wipe") void runWipe();
            else if (action === "unpair") void doUnpairClick();
        });
        no.addEventListener("click", () => {
            pendingConfirm = null;
            renderMenu();
        });
        menu.appendChild(q);
        menu.appendChild(yes);
        menu.appendChild(no);
        ui.menuHost.appendChild(menu);
        return;
    }

    const c = activeContact();
    // U2 (UI-v3 pkt 4): menu wylacznie z akcjami rozmowy. Przeniesione:
    // Dodaj kontakt -> lista (pkt 3), Sparuj -> baner amber (pkt 5),
    // Nosnik -> chip w naglowku (pkt 4), Znikajace wiadomosci -> ikona
    // TTL w kompozerze (pkt 7), Napraw szyfrowanie -> baner desync.
    if (c) {
        const m = c.machine;
        const paired = m.state === "sparowany" && m.session.active;
        // 4.0.12 (W28/W26-5): "Ustawienia" na pierwszej pozycji menu rozmowy.
        // W trybie 1-panel stopka listy (z ⚙) znika, wiec z poziomu rozmowy
        // nie bylo jak wejsc w ustawienia — 1:1 z www (W22). Gate jak ⚙
        // w stopce (4.0.11): otwarcie Ustawien abortowaloby nagrywanie,
        // wiec pozycja nieaktywna do zakonczenia nagrywania.
        const settingsItem = menuItem(
            "Ustawienia",
            vosRecording
                ? "Ustawienia — dostępne po zakończeniu nagrywania"
                : "Ustawienia",
            "",
            () => {
                closeMenu();
                openSettingsView();
            }
        );
        settingsItem.disabled = !!vosRecording;
        menu.appendChild(settingsItem);
        if (paired) {
            menu.appendChild(
                menuItem("Zweryfikuj", "Otwiera widok kodu bezpieczeństwa", "", () => {
                    closeMenu();
                    settingsOpen = false;
                    sasViewOpen = true;
                    renderHistory();
                    renderBanner();
                })
            );
            const wipeItem = menuItem(
                "Wyczyść rozmowę",
                c.encryptOut
                    ? "Czyści historię rozmowy u Ciebie i u rozmówcy"
                    : "Wymaga włączonego szyfrowania — włącz „Szyfruj szepty”", // U7a
                "",
                () => {
                    pendingConfirm = "wipe";
                    renderMenu();
                }
            );
            wipeItem.disabled = !c.encryptOut; // WIPE = szyfrowana ramka
            menu.appendChild(wipeItem);
        }
        menu.appendChild(
            menuItem(
                "Edytuj kontakt",
                "Zmień dopełniacz lub celownik (np. po zmianie odmiany imienia przez MG)",
                "",
                () => {
                    closeMenu();
                    enterInline("edit");
                }
            )
        );
        menu.appendChild(
            menuItem("Usuń kontakt", "Usuń kontakt z listy", "", () => {
                closeMenu();
                enterInline("confirmDelete");
            })
        );
        if (paired || c.desync) {
            const sep = document.createElement("div");
            sep.className = "arkszept-menu-sep";
            menu.appendChild(sep);
            menu.appendChild(
                menuItem("Usuń parowanie", "Wysyła UNPAIR i kasuje klucze dopiero po pomyślnej wysyłce", "arkszept-menu-danger", () => {
                    pendingConfirm = "unpair";
                    renderMenu();
                })
            );
        }
    }
    menu.appendChild(
        menuItem("Pomoc", "Co daje parowanie, po co kod bezpieczeństwa, jak działają akcje kasujące", "", () => {
            closeMenu();
            settingsOpen = false;
            helpOpen = true;
            renderHistory();
        })
    );
    wireMenuKeyboard(menu);
    ui.menuHost.appendChild(menu);
}

// Overlay Pomocy w strefie historii (UI-v2 par. 7): krotki, w popupie,
// bez linkow zewnetrznych; powrot strzalka
function renderHelpView(): void {
    if (!ui) return;
    const view = document.createElement("div");
    view.className = "arkszept-help";

    const back = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-help-back", "", "Wróć do rozmowy");
    back.innerHTML = swIcon("arrow-back");
    back.setAttribute("aria-label", "Wróć do rozmowy");
    back.addEventListener("click", () => {
        helpOpen = false;
        renderHistory();
        applyScrollForActive(); // 1c: przywroc pozycje scrolla po modalu
    });
    view.appendChild(back);

    const h = document.createElement("h3");
    h.textContent = "Pomoc";
    view.appendChild(h);

    const paras = [
        "Sparowanie ustala wspólne klucze szyfrowania z rozmówcą. Od tej chwili wiadomości są szyfrowane — serwer gry nie widzi ich treści.",
        "Kod bezpieczeństwa to 16 cyfr wyliczonych z kluczy obu stron. Porównaj go z rozmówcą poza grą — zgodność kodów potwierdza, że nikt się nie podszywa pod rozmowę.",
        "„Wyczyść rozmowę” usuwa historię u obu stron. „Usuń parowanie” kasuje klucze — rozmowa przestaje być szyfrowana. „Napraw szyfrowanie” naprawia rozjazd kluczy.",
    ];
    for (const p of paras) {
        const el = document.createElement("p");
        el.textContent = p;
        view.appendChild(el);
    }
    ui.history.appendChild(view);
}

// U2 (UI-v3 pkt 4/7): wejscia do widoku presetow TTL = ikona ⏱ w
// toolbarze kompozera + chip TTL w naglowku (gdy wlaczone)
function openTtlView(): void {
    if (!activeContact()) return;
    if (inlineMode !== null && inlineDirty && ui) {
        showInlineGuard(() => openTtlView());
        return;
    }
    settingsOpen = false;
    helpOpen = false;
    sasViewOpen = false;
    bearerMenuOpen = false;
    menuOpen = false;
    pickerOpen = false; // U3: widok TTL zamyka picker odbiorcow
    renderPicker();
    vosAbort(); // U4b: widok TTL porzuca podglad/nagrywanie glosowki
    iosAbort(); // U5: i podglad obrazu
    ttlMenuOpen = true;
    renderHistory();
}

// Podwidok "Znikajace wiadomosci" w strefie historii (wzorce overlayu
// Pomocy): piec sztywnych presetow, zaznaczony biezacy; zmiana dziala
// od razu i tylko na wiadomosci wyslane po niej.
function renderTtlView(c: Contact): void {
    if (!ui) return;
    const view = document.createElement("div");
    view.className = "arkszept-ttl";

    // naglowek w jednym wierszu (strzalka + tytul): na krotkim viewporcie
    // pierwsze presety musza byc widoczne bez scrollowania
    const head = document.createElement("div");
    head.className = "arkszept-ttl-head";
    const back = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-help-back", "", "Wróć do rozmowy");
    back.innerHTML = swIcon("arrow-back");
    back.setAttribute("aria-label", "Wróć do rozmowy");
    back.addEventListener("click", () => {
        ttlMenuOpen = false;
        renderHistory();
        applyScrollForActive(); // 1c: przywroc pozycje scrolla po modalu
    });
    head.appendChild(back);
    const h = document.createElement("h3");
    h.textContent = "Znikające wiadomości";
    head.appendChild(h);
    view.appendChild(head);

    const note = document.createElement("p");
    note.textContent = "Nowe wiadomości znikają po wybranym czasie od odczytania.";
    view.appendChild(note);

    const current = loadTtlSec(c.name) ?? 0;
    for (const preset of TTL_PRESETS) {
        const b = makeButton(
            "arkszept-ttl-item" + (current === preset ? " arkszept-ttl-current" : ""),
            TTL_LABELS[preset],
            preset === 0
                ? "Wiadomości nie znikają"
                : "Nowe wiadomości znikają po czasie: " + TTL_LABELS[preset].toLowerCase()
        );
        b.setAttribute("aria-pressed", current === preset ? "true" : "false");
        b.addEventListener("click", () => {
            void (async () => {
                const operation = captureCharacterOperation(c);
                if (!operation) return;
                const saved = await saveTtlSec(c.name, preset === 0 ? null : preset);
                if (!characterOperationCurrent(operation)) return;
                if (!saved) {
                    setStatus("Nie zapisano ustawienia znikających wiadomości — wybór pozostał bez zmian", "error");
                    return;
                }
                setStatus(
                    preset === 0
                        ? "Znikające wiadomości wyłączone"
                        : "Znikające wiadomości: " + TTL_LABELS[preset],
                    "info"
                );
                renderTtlChip();
                updateControlsEnabled(); // estymata linii zalezy od TTL
                renderHistory();
            })();
        });
        view.appendChild(b);
    }
    ui.history.appendChild(view);
}

// ---------------------------------------------------------------------------
// Akcje parowania (kliki -> jedyny zrodlo ramek na drut; silnik sam z siebie
// nigdy nic nie wysyla)
// ---------------------------------------------------------------------------

async function doPairClick(): Promise<void> {
    if (!apiRef) return;
    const c = activeContact();
    if (!c) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    // parowanie wylacznie szeptem (osoba na lokacji) - wymaga celownika,
    // nawet gdy kontakt ma ustawiony nosnik telepatia
    if (!gateForms(c, "szept", "parowanie")) return;
    if (!hasSubtle()) {
        setStatus(MSG_NO_WEBCRYPTO, "error");
        return;
    }
    setBusy(true);
    try {
        let frame: Uint8Array;
        try {
            const offer = c.machine.clickPair();
            if (!offer.ok) {
                setStatus("Nie wysłano: " + humanizeSealReason(offer.reason), "error");
                renderPairZone();
                return;
            }
            frame = offer.frame;
        } catch (err) {
            console.error("arkszept keygen error:", err);
            setStatus(MSG_KEYGEN_FAIL, "error");
            return;
        }
        const controlOperationId = registerControlEcho(
            c, frame, "AAA", { kind: "pair-offer", contactName: c.name }, "szept"
        );
        lastSentAt = Date.now();
        const sentRef: SendOperationRef = { contactName: c.name, ctrl: "pair-offer", controlOperationId: controlOperationId };
        lastSentRef = sentRef;
        const r = await sendFrameLines(c, frame, "AAA", "szept", sentRef);
        if (!characterOperationCurrent(operation)) return;
        // Rozpoznany blad tej operacji juz wykonal rollback i ustawil wynik.
        if (sentRef.failed) return;
        if (!r.ok) {
            controlEcho.discard(ctlKey("AAA"), controlOperationId);
            setStatus("Nie wysłano: " + humanizeSealReason(r.reason), "error");
            return;
        }
        sentRef.successEntry = {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Wysłano ofertę parowania dla " + c.name,
        };
        appendHistory(c, sentRef.successEntry);
        printGame("Wysłano zaproszenie do tajemniczej rozmowy dla " + c.name);
        setStatus("Wysłano ofertę parowania dla " + c.name, "success");
        renderHistory();
        renderPairZone();
    } finally {
        if (characterOperationCurrent(operation)) setBusy(false);
    }
}

function doCancelPairOfferClick(): void {
    const c = activeContact();
    if (!c) return;
    const result = c.machine.cancelPairOffer();
    if (!result.ok) {
        setStatus(humanizeSealReason(result.reason), "error");
        return;
    }
    setStatus("Anulowano własną ofertę parowania — nie wysłano żadnej komendy", "info");
    refreshPairUi(c);
}

async function doAcceptClick(): Promise<void> {
    if (!apiRef) return;
    const c = activeContact();
    if (!c) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    // akceptacja parowania tez szeptem - symetrycznie z oferta
    if (!gateForms(c, "szept", "parowanie")) return;
    if (!hasSubtle()) {
        setStatus(MSG_NO_WEBCRYPTO, "error");
        return;
    }
    setBusy(true);
    try {
        let r: { ok: true; frame: Uint8Array } | { ok: false; reason: string };
        try {
            r = await c.machine.clickAccept();
            if (!characterOperationCurrent(operation)) return;
        } catch (err) {
            if (!characterOperationCurrent(operation)) return;
            console.error("arkszept keygen error:", err);
            setStatus(MSG_KEYGEN_FAIL, "error");
            return;
        }
        if (!r.ok) {
            setStatus("Nie wysłano: " + humanizeSealReason(r.reason), "error");
            return;
        }
        const controlOperationId = registerControlEcho(
            c, r.frame, "AAA", { kind: "pair-accept", contactName: c.name }, "szept"
        );
        lastSentAt = Date.now();
        const sentRef: SendOperationRef = { contactName: c.name, ctrl: "pair-accept", controlOperationId: controlOperationId };
        lastSentRef = sentRef;
        const sent = await sendFrameLines(c, r.frame, "AAA", "szept", sentRef);
        if (!characterOperationCurrent(operation)) return;
        if (sentRef.failed) return;
        if (!sent.ok) {
            controlEcho.discard(ctlKey("AAA"), controlOperationId);
            setStatus("Nie wysłano: " + humanizeSealReason(sent.reason), "error");
            return;
        }
        c.desync = false; // akceptacja = nowa sesja, desync przestaje obowiazywac
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: "success",
            text: "Sparowano z " + c.name + " — porównaj kod bezpieczeństwa",
        });
        setStatus("Sparowano z " + c.name + " — porównaj kod bezpieczeństwa", "success");
        renderHistory();
        renderPairZone();
    } finally {
        if (characterOperationCurrent(operation)) setBusy(false);
    }
}

// B6: klik "Odrzuc" w banerze oferty — kasuje oferte lokalnie i wysyla
// PAIR_REJECT, zeby nadawca nie czekal w nieskonczonosc na akceptacje.
async function doRejectClick(): Promise<void> {
    if (!apiRef) return;
    const c = activeContact();
    if (!c) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    if (!gateForms(c, "szept", "odrzucenie oferty")) return;
    const m = c.machine;
    if (!m.incoming) return; // oferta zniknela (reset/zaakceptowana) — cicho
    setBusy(true);
    try {
        const cleared = m.clearIncomingOffer();
        if (!cleared.ok) {
            setStatus("Nie wysłano: " + humanizeSealReason(cleared.reason), "error");
            renderPairZone();
            return;
        }
        refreshPairUi(c); // baner znika od razu — nie czeka na echo odrzucenia
        const frame = buildPairRejectFrame();
        const controlOperationId = registerControlEcho(
            c, frame, "AAA", { kind: "pair-reject", contactName: c.name }, "szept"
        );
        lastSentAt = Date.now();
        const sentRef: SendOperationRef = { contactName: c.name, ctrl: "pair-reject", controlOperationId: controlOperationId };
        lastSentRef = sentRef;
        const sent = await sendFrameLines(c, frame, "AAA", "szept", sentRef);
        if (!characterOperationCurrent(operation)) return;
        // Rozpoznany blad juz ustawil wynik tej operacji.
        if (sentRef.failed) return;
        if (!sent.ok) {
            controlEcho.discard(ctlKey("AAA"), controlOperationId);
            setStatus("Nie wysłano: " + humanizeSealReason(sent.reason), "error");
            return;
        }
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Odrzucono ofertę parowania od " + c.name,
        });
        printGame("Odrzucasz zaproszenie do tajemniczej rozmowy od " + c.name);
        setStatus("Odrzucono ofertę parowania od " + c.name, "info");
        renderHistory();
    } finally {
        if (characterOperationCurrent(operation)) setBusy(false);
    }
}

async function doUnpairClick(): Promise<void> {
    if (!apiRef) return;
    const c = activeContact();
    if (!c) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    if (!gateForms(c, bearerOf(c), "usunięcie parowania")) return;
    setBusy(true);
    try {
        // Seal i persist poprzedzaja transport. Klucze zostaja aktywne przy
        // kazdym bledzie; kasuje je dopiero swiadomie wyslana operacja.
        const prepared = await c.machine.clickUnpair();
        if (!characterOperationCurrent(operation)) return;
        if (!prepared.ok) {
            setStatus("Nie wysłano: " + humanizeSealReason(prepared.reason), "error");
            renderPairZone();
            return;
        }
        const frame = prepared.frame;
        const msgId = msgIdOfMsgFrame(frame);
        const controlOperationId = registerControlEcho(c, frame, msgId, { kind: "unpair", contactName: c.name });
        lastSentAt = Date.now();
        const sentRef: SendOperationRef = { contactName: c.name, ctrl: "unpair", msgId: msgId, controlOperationId: controlOperationId };
        lastSentRef = sentRef;
        const r = await sendFrameLines(c, frame, msgId, undefined, sentRef);
        if (!characterOperationCurrent(operation)) return;
        if (sentRef.failed) return;
        if (!r.ok) {
            controlEcho.discard(ctlKey(msgId), controlOperationId);
            setStatus("Nie wysłano: " + humanizeSealReason(r.reason), "error");
            renderPairZone();
            return;
        }
        const removed = c.machine.removePairingLocally();
        if (!removed.ok) {
            setStatus(
                "Wysłano żądanie usunięcia parowania, ale nie zapisano stanu lokalnego: " +
                    humanizeSealReason(removed.reason),
                "error"
            );
            renderPairZone();
            return;
        }
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Parowanie usunięte — klucze sesji skasowane",
        });
        setStatus("Parowanie usunięte", "info");
        c.desync = false;
        sasViewOpen = false;
        renderPairZone();
    } finally {
        if (characterOperationCurrent(operation)) setBusy(false);
    }
}

async function doResetNotifyClick(): Promise<void> {
    if (!apiRef) return;
    const c = activeContact();
    if (!c) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    if (!gateForms(c, bearerOf(c), "naprawa szyfrowania")) return;
    setBusy(true);
    try {
        const prepared = c.machine.clickResetNotify();
        if (!prepared.ok) {
            setStatus("Nie wysłano: " + humanizeSealReason(prepared.reason), "error");
            renderPairZone();
            return;
        }
        const frame = prepared.frame;
        const controlOperationId = registerControlEcho(c, frame, "AAA", { kind: "reset", contactName: c.name });
        lastSentAt = Date.now();
        const sentRef: SendOperationRef = { contactName: c.name, ctrl: "reset", controlOperationId: controlOperationId };
        lastSentRef = sentRef;
        const r = await sendFrameLines(c, frame, "AAA", undefined, sentRef);
        if (!characterOperationCurrent(operation)) return;
        if (sentRef.failed) return;
        if (!r.ok) {
            controlEcho.discard(ctlKey("AAA"), controlOperationId);
            setStatus("Nie wysłano: " + humanizeSealReason(r.reason), "error");
            renderPairZone();
            return;
        }
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Wysłano żądanie naprawy — sparuj ponownie",
        });
        setStatus("Wysłano żądanie naprawy", "info");
        c.desync = false;
        sasViewOpen = false;
        renderPairZone();
    } finally {
        if (characterOperationCurrent(operation)) setBusy(false);
    }
}

function doVerifyClick(): void {
    const c = activeContact();
    if (!c) return;
    const verified = c.machine.markVerified();
    if (!verified.ok) {
        setStatus("Nie zapisano weryfikacji: " + humanizeSealReason(verified.reason), "error");
        renderPairZone();
        return;
    }
    setStatus("Kontakt oznaczony jako zweryfikowany", "success");
    renderPairZone();
}

function renderAll(): void {
    if (!ui) return;
    renderContactList();
    renderConvName();
    renderMenuBtn(); // W3b: ikona/akcja przycisku menu zalezy od kontaktu
    renderHistory();
    renderPairZone();
    renderEncryptToggle();
    renderPaneVisibility();
    renderNewBelow();
    ui.enterCheck.checked = enterSends;
    updateControlsEnabled();
    if (contacts.size === 0) {
        setStatus("Brak kontaktów — dodaj pierwszy przyciskiem „+ Dodaj kontakt”");
    }
}

// The content node is not laid out yet when buildContent runs, so scrollHeight
// reads as 0 and a single rAF can still fire before async layout (fonts etc).
// Otwarcie okna = dol historii wiadomosci (dla empty state: gora, F-5);
// scroll ponawiany, az scrollHeight sie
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
        scrollHistoryToTarget();
        const c = activeContactName !== null ? contacts.get(activeContactName) || null : null;
        if (c) {
            c.scrollTop = ui.history.scrollTop;
            if (atBottom(ui.history)) c.unseenCount = 0;
        }
        renderBackBadge();
        renderNewBelow();
        renderContactList();
        const h = ui.history.scrollHeight;
        if (attempts < OPEN_SCROLL_RETRIES && h !== lastHeight) {
            lastHeight = h;
            schedule();
        }
    };
    schedule();
}

// U1: openConversation = klik w wiersz listy w trybie jednopanelowym
// przechodzi do panelu rozmowy (UI-v3 pkt 9)
function switchTo(name: string, openConversation = false): void {
    // brudny formularz inline: pytanie Zapisz/Odrzuc/Wroc zamiast cichej
    // utraty danych; lista wraca na aktywny kontakt do czasu decyzji
    if (inlineMode !== null && inlineDirty && ui) {
        renderContactList();
        showInlineGuard(() => switchTo(name, openConversation));
        return;
    }
    cancelInline();
    sasViewOpen = false;
    helpOpen = false;
    ttlMenuOpen = false;
    settingsOpen = false;
    bearerMenuOpen = false;
    delConfirmEntry = null;
    menuOpen = false;
    pendingConfirm = null;
    // U3: zaznaczenie multicastu resetuje sie przy przelaczeniu rozmowy -
    // wysylka zawsze do zestawu widocznego na etykiecie Do:
    pickerOpen = false;
    mcMode = "current";
    mcPicked = new Set<string>();
    mcAutoNote = null; // 1d: notka auto-zaznaczenia ginie z pickerem
    // U4b: podglad/nagrywanie glosowki porzucane przy przelaczeniu rozmowy
    const recAborted = !!vosRecording; // 4.0.11: komunikat o aborcie nizej
    vosAbort();
    iosAbort(); // U5: podglad obrazu tez
    reactPickerFor = null;
    iosCloseOverlay();
    emojiOpen = false; // U7c: i panel emoji
    noteDraftContact(name);
    activeContactName = name;
    if (openConversation && !twoPane) singlePaneView = "conversation";
    if (!ui) return;
    renderContactList();
    renderConvName();
    renderHistory();
    renderPairZone();
    renderEncryptToggle();
    applyScrollForActive();
    renderPaneVisibility();
    renderNewBelow();
    updateControlsEnabled();
    renderPicker();
    setStatus(recAborted ? "Nagrywanie przerwane" : "");
}

// klik w wierszu listy kontaktow (U1)
function rowSelect(name: string): void {
    switchTo(name, true);
}

// strzalka wstecz w naglowku rozmowy (tryb jednopanelowy) - dirty guard
// obejmuje tez te nawigacje (UI-v3 pkt 14 kryteria U1)
function goBackToList(): void {
    if (inlineMode !== null && inlineDirty && ui) {
        showInlineGuard(() => goBackToList());
        return;
    }
    // 1i (B5d): wyjscie z rozmowy (persistent popup zostaje otwarty)
    // konczy nagrywanie — spojnie ze switchTo, ktory abortuje
    if (vosRecording) void finishVosRecording();
    cancelInline();
    singlePaneView = "list";
    renderPaneVisibility();
}

// U1 (UI-v3 pkt 2): auto-dobor layoutu z faktycznej szerokosci roota
function applyLayout(width: number): void {
    twoPane = width >= TWO_PANE_MIN_PX;
    if (!ui) return;
    ui.root.classList.toggle("arkszept-two-pane", twoPane);
    ui.root.dataset.layout = twoPane ? "two" : "single";
    renderPaneVisibility();
}

// U1: widocznosc paneli wg trybu; strzalka wstecz tylko w 1-panelowym
function renderPaneVisibility(): void {
    if (!ui) return;
    if (twoPane) {
        ui.listPane.classList.remove("arkszept-hidden");
        ui.convPane.classList.remove("arkszept-hidden");
        ui.backBtn.classList.add("arkszept-hidden");
    } else {
        const showList = singlePaneView === "list";
        ui.listPane.classList.toggle("arkszept-hidden", !showList);
        ui.convPane.classList.toggle("arkszept-hidden", showList);
        ui.backBtn.classList.toggle("arkszept-hidden", showList);
    }
    renderBackBadge();
}

// U1: naglowek rozmowy = awatar + imie aktywnego kontaktu
function renderConvName(): void {
    if (!ui) return;
    const c = activeContact();
    ui.convName.replaceChildren();
    if (!c) return;
    const av = document.createElement("span");
    av.className = "arkszept-avatar";
    av.style.color = avatarColor(c.name);
    av.textContent = c.name.charAt(0).toUpperCase();
    av.setAttribute("aria-hidden", "true");
    const nm = document.createElement("span");
    nm.textContent = c.name;
    ui.convName.appendChild(av);
    ui.convName.appendChild(nm);
}

// U2 (UI-v3 pkt 4): chip nosnika w naglowku - pigulka z EFEKTYWNYM
// nosnikiem (bearerOf = bearer kontaktu); klik rozwija
// przelacznik Szept/Telepatia (dropdown w menuHost)
function renderBearerChip(): void {
    if (!ui) return;
    const c = activeContact();
    const eff = c ? bearerOf(c) : "szept";
    // W3a: chip chowany przy braku kontaktu (nie martwy disabled)
    ui.bearerChip.classList.toggle("arkszept-hidden", !c);
    // 4.7.0-dev.1: chip dziennika zyje w tym samym rytmie co chip nosnika
    ui.logChip.classList.toggle("arkszept-hidden", !c);
    ui.bearerChip.textContent = (eff === "telepatia" ? "Telepatia" : "Szept") + " ▾";
    ui.bearerChip.title = "Nośnik wychodzący — kliknij, aby zmienić";
    ui.bearerChip.disabled = false;
    ui.bearerChip.setAttribute("aria-expanded", bearerMenuOpen ? "true" : "false");
}

function toggleBearerMenu(): void {
    if (bearerMenuOpen) {
        bearerMenuOpen = false;
    } else {
        if (!activeContact()) return;
        bearerMenuOpen = true;
        menuOpen = false; // wzajemnie rozlaczne z menu trojkropkowym
        pickerOpen = false; // i z pickerem odbiorcow (U3)
        emojiOpen = false; // W32: i z overlayem emoji
        renderPicker();
        pendingConfirm = null;
    }
    renderMenu();
    if (bearerMenuOpen) focusFirstMenuItem();
    renderBearerChip();
}

// U2 (UI-v3 pkt 4): chip TTL w naglowku - widoczny tylko przy wlaczonym
// TTL; klik otwiera widok presetow (jak v2)
function renderTtlChip(): void {
    if (!ui) return;
    const c = activeContact();
    // W3e/G1: przy wyl. szyfrowaniu jawne wiadomosci nie znikaja - chip
    // klamalby (preferencja zostaje w localStorage i wraca z szyfrowaniem)
    const sec = c && c.encryptOut ? loadTtlSec(c.name) : null;
    ui.ttlChip.classList.toggle("arkszept-hidden", sec === null);
    if (sec !== null) {
        ui.ttlChip.textContent = "⏱ " + TTL_LABELS[sec];
        ui.ttlChip.title = "Znikające wiadomości: " + TTL_LABELS[sec] + " — kliknij, aby zmienić";
    }
}

// U2 (UI-v3 pkt 7.1): licznik linii telepatii - estymata arytmetyczna
// (wire.js estimateMsgLines, NIGDY seal()); dim -> accent przy 2/2 ->
// danger + Wyslij disabled przy przekroczeniu. Przy szepcie brak licznika.
// U3 (pkt 7.2): etykieta Do: - biezacy kontakt albo zestaw Wybranych
// (pierwsze dwa nazwiska alfabetycznie + "+K"); przy nosniku telepatia
// zawsze biezacy kontakt (multicast zakazany - ARKSZEPT-v1 v1.4)
function mcLabel(): string {
    const c = activeContact();
    if (!c) return "—";
    if (mcMode !== "picked" || bearerOf(c) === "telepatia") return c.name;
    const names = [...mcPicked].sort((a, b) => a.localeCompare(b, "pl"));
    if (names.length === 0) return c.name;
    const head = names.slice(0, 2).join(", ");
    return names.length > 2 ? head + " +" + (names.length - 2) : head;
}

function renderDoBtn(): void {
    if (!ui) return;
    const c = activeContact();
    ui.doBtn.textContent = "Odbiorcy: " + mcLabel() + " ▾";
    ui.doBtn.disabled = !c;
    ui.doBtn.setAttribute("aria-expanded", String(pickerOpen));
}

function renderComposerMeta(): void {
    if (!ui) return;
    const c = activeContact();
    const tele = !!c && bearerOf(c) === "telepatia";
    ui.lineCounter.classList.toggle("arkszept-hidden", !tele);
    renderDoBtn();
    if (!tele || !c) return;
    const bytes = new TextEncoder().encode(normalizeComposerText(ui.textarea.value)).length;
    const lines = estimateMsgLines(bytes, loadTtlSec(c.name) !== null);
    ui.lineCounter.textContent = "linie: " + lines + "/" + TELEPATHY_MAX_LINES;
    ui.lineCounter.classList.toggle("arkszept-accent-text", lines === TELEPATHY_MAX_LINES);
    ui.lineCounter.classList.toggle("arkszept-danger-text", lines > TELEPATHY_MAX_LINES);
    ui.lineCounter.title =
        lines > TELEPATHY_MAX_LINES
            ? "Za długie na telepatię — skróć albo przełącz nośnik na szept"
            : "Szacunkowa liczba linii przekazu telepatycznego";
}

// U4b (spec 16.4): caps gate kontrolki VoS - odblokowana dla sparowanego
// peera z caps bit0; disabled Z POWODEM w pozostalych stanach.
// U4c: przycisk "z pliku" dzieli ten sam gate (ta sama funkcja glosowa)
function renderMicGate(): void {
    if (!ui) return;
    const c = activeContact();
    const paired = !!(c && c.machine.state === "sparowany" && c.machine.session.active);
    const capsOk = !!(c && (c.machine.peerCaps & 1) !== 0);
    const enabled = paired && capsOk && !busy && !(c && !c.encryptOut);
    const reason = !paired
        ? "Wiadomości głosowe — sparuj najpierw"
        : !capsOk
          ? "Rozmówca ma starszą wersję pluginu bez głosu — sparujcie się ponownie po aktualizacji"
          : c && !c.encryptOut
            ? "Wiadomości głosowe wymagają szyfrowania — włącz „Szyfruj szepty”"
            : "";
    // V6 (spec 16.3, v1.8): cooldown 120 s — jeden licznik na mic+file;
    // nagrywanie w trakcie nie jest przerywane przez cooldown
    const vosLeft = vosCooldownLeft();
    const vosCdTxt = (left: number): string => {
        const s = Math.ceil(left / 1000);
        return "Kolejna wiadomość głosowa za " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    };
    if (vosRecording) {
        ui.micBtn.disabled = false;
        ui.micBtn.title = "Zatrzymaj nagrywanie";
        ui.micBtn.classList.add("arkszept-tool-active");
    } else {
        ui.micBtn.classList.remove("arkszept-tool-active");
        ui.micBtn.disabled = !enabled || vosLeft > 0;
        ui.micBtn.title = !enabled ? reason : vosLeft > 0 ? vosCdTxt(vosLeft) : "Wiadomość głosowa — nagrywanie";
    }
    // z pliku: nigdy nie blokuje nagrywania w trakcie (to nie start/stop)
    ui.fileBtn.disabled = !enabled || !!vosRecording || vosLeft > 0;
    ui.fileBtn.title = !enabled ? reason : vosLeft > 0 ? vosCdTxt(vosLeft) : "Wiadomość głosowa z pliku";
    // odliczanie na ikonach (ten sam styl co .arkszept-img-cd u IoS)
    const s = Math.ceil(vosLeft / 1000);
    const cdTxt = vosLeft > 0 ? Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") : "";
    const micCd = ui.micBtn.querySelector(".arkszept-img-cd");
    if (micCd) micCd.textContent = cdTxt;
    const fileCd = ui.fileBtn.querySelector(".arkszept-img-cd");
    if (fileCd) fileCd.textContent = cdTxt;
    if (vosLeft > 0 && vosCooldownTimer === null) {
        vosCooldownTimer = window.setInterval(() => {
            if (vosCooldownLeft() <= 0 && vosCooldownTimer !== null) {
                window.clearInterval(vosCooldownTimer);
                vosCooldownTimer = null;
            }
            renderMicGate();
        }, 1000);
    }
}

// ---------------------------------------------------------------------------
// U3: picker odbiorcow (UI-v3 pkt 7.2)
// ---------------------------------------------------------------------------

function togglePicker(): void {
    if (!pickerOpen && !activeContact()) return;
    pickerOpen = !pickerOpen;
    if (pickerOpen) {
        // wzajemnie rozlaczny z menu trojkropkowym, dropdownem nosnika
        // i panelem emoji (U7c)
        menuOpen = false;
        bearerMenuOpen = false;
        emojiOpen = false;
        renderMenu();
    }
    renderPicker();
    renderDoBtn();
}

// kontakty w kolejnosci alfabetycznej (stabilna, przewidywalna - lista
// rozmow sortuje po aktywnosci, checklista ma sie nie ruszac pod rekami)
function mcSortedContacts(): Contact[] {
    return [...contacts.values()].sort((a, b) => a.name.localeCompare(b.name, "pl"));
}

function isPaired(c: Contact): boolean {
    return c.machine.state === "sparowany" && c.machine.session.active;
}

// auto-zaznaczenie: NIGDY nie wysyla - tylko ustawia zaznaczenie (UI-v3
// pkt 7.2); wysylka zawsze swiadomym [Wyslij]
// 1d: GMCP desc to pelny opis postaci (MUD anonimowy), nigdy czyste
// imie — dopasowanie po normalizacji (lowercase + strip diakrytykow,
// obie strony) i imieniu jako SLOWIE w opisie (word-boundary).
function mcNorm(s: string): string {
    return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
function mcWordRe(name: string): RegExp {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(?:^|\\W)" + esc + "(?:$|\\W)");
}

// 1d: trwala notka w pickerze po auto-zaznaczeniu z 0 dopasowaniami
// (cicha porazka zakazana); kasowana przy kazdej recznej zmianie.
let mcAutoNote: string | null = null;

function mcAutoSelect(names: string[], emptyNote: string): void {
    const wanted = names.map((n) => mcNorm(n));
    mcPicked = new Set(
        mcSortedContacts()
            .filter((c) => isPaired(c) && wanted.some((w) => w.length > 0 && mcWordRe(mcNorm(c.name)).test(w)))
            .map((c) => c.name)
    );
    if (mcPicked.size === 0) {
        // brak imienia w opisie = brak oficjalnego poznania — 0 jest
        // POPRAWNE; wracamy na Biezacy kontakt i pokazujemy notke
        mcMode = "current";
        mcAutoNote = emptyNote.replace(/^(.)/, (m) => m.toUpperCase()) + " — wybrano: 0 (opisy z gry ≠ imiona kontaktów)";
    } else {
        mcMode = "picked";
        mcAutoNote = null;
    }
    renderPicker();
    renderDoBtn();
}

function renderPicker(): void {
    if (!ui) return;
    const renderContext = "picker:" + (activeContactName || "");
    const pickerState = captureRenderState(ui.pickerHost, renderContext);
    const emojiState = captureRenderState(ui.emojiHost, renderContext);
    ui.pickerHost.replaceChildren();
    // W32: emoji ma wlasny host-overlay; renderPicker czysci go przy
    // kazdym przerenderowaniu warstw (zamkniecie, przelaczenie, menu)
    ui.emojiHost.replaceChildren();
    ui.pickerHost.setAttribute("data-arkszept-render-context", renderContext);
    ui.emojiHost.setAttribute("data-arkszept-render-context", renderContext);
    try {
    renderEmojiPanel();
    const c = activeContact();
    if (!pickerOpen || !c) return;

    const panel = document.createElement("div");
    panel.className = "arkszept-picker";

    const tele = bearerOf(c) === "telepatia";
    if (tele) {
        // multicast zakazany na telepatii (ARKSZEPT-v1 v1.4): picker
        // pokazuje tylko Biezacy kontakt z notka
        const r = makeButton("arkszept-picker-radio", "● Bieżący kontakt (" + c.name + ")", "Telepatia jest 1:1");
        setRenderFocusKey(r, "picker-current");
        r.setAttribute("role", "radio");
        r.setAttribute("aria-checked", "true");
        r.disabled = true;
        panel.appendChild(r);
        const note = document.createElement("div");
        note.className = "arkszept-picker-note";
        note.textContent = "Telepatia jest 1:1 — wysyłka do wielu odbiorców działa tylko szeptem";
        panel.appendChild(note);
        ui.pickerHost.appendChild(panel);
        return;
    }

    const head = document.createElement("div");
    head.className = "arkszept-picker-head";
    head.textContent = "Odbiorcy";
    panel.appendChild(head);

    const radioCurrent = makeButton(
        "arkszept-picker-radio",
        (mcMode === "current" ? "● " : "○ ") + "Bieżący kontakt (" + c.name + ")",
        "Wysyłka tylko do rozmowy, którą widzisz"
    );
    setRenderFocusKey(radioCurrent, "picker-current");
    radioCurrent.setAttribute("role", "radio");
    radioCurrent.setAttribute("aria-checked", mcMode === "current" ? "true" : "false");
    radioCurrent.addEventListener("click", () => {
        mcMode = "current";
        mcAutoNote = null; // 1d: reczna zmiana kasuje notke auto-zaznaczenia
        renderPicker();
        renderDoBtn();
    });
    panel.appendChild(radioCurrent);

    const radioPicked = makeButton(
        "arkszept-picker-radio",
        (mcMode === "picked" ? "● " : "○ ") + "Wybrani:",
        "Wysyłka do zaznaczonych sparowanych kontaktów"
    );
    setRenderFocusKey(radioPicked, "picker-picked");
    radioPicked.setAttribute("role", "radio");
    radioPicked.setAttribute("aria-checked", mcMode === "picked" ? "true" : "false");
    radioPicked.addEventListener("click", () => {
        mcMode = "picked";
        mcAutoNote = null; // 1d: reczna zmiana kasuje notke auto-zaznaczenia
        renderPicker();
        renderDoBtn();
    });
    panel.appendChild(radioPicked);

    const list = document.createElement("div");
    list.className = "arkszept-pick-list";
    for (const k of mcSortedContacts()) {
        const paired = isPaired(k);
        const item = document.createElement("label");
        item.className = "arkszept-pick-item";
        if (!paired) item.title = "Sparuj najpierw";
        const cb = document.createElement("input");
        setRenderFocusKey(cb, "picker-contact:" + k.name);
        cb.type = "checkbox";
        cb.checked = mcPicked.has(k.name);
        cb.disabled = !paired;
        cb.addEventListener("change", () => {
            if (cb.checked) mcPicked.add(k.name);
            else mcPicked.delete(k.name);
            mcMode = "picked";
            mcAutoNote = null; // 1d: reczna zmiana kasuje notke auto-zaznaczenia
            renderPicker();
            renderDoBtn();
        });
        item.appendChild(cb);
        item.appendChild(document.createTextNode(k.name));
        list.appendChild(item);
    }
    panel.appendChild(list);

    const auto = document.createElement("div");
    auto.className = "arkszept-pick-auto";
    const teamBtn = makeButton("popup-btn popup-btn--control popup-btn--solid arkszept-pick-team", "Cała drużyna", "Zaznacz sparowane kontakty z aktualnej drużyny");
    setRenderFocusKey(teamBtn, "picker-team");
    teamBtn.addEventListener("click", () => {
        const names = apiRef && apiRef.team ? apiRef.team.getMembers() : [];
        mcAutoSelect(names, "Drużyna: brak sparowanych kontaktów do zaznaczenia");
    });
    const locBtn = makeButton("popup-btn popup-btn--control popup-btn--solid arkszept-pick-location", "Wszyscy na lokacji", "Zaznacz sparowane kontakty obecne na lokacji");
    setRenderFocusKey(locBtn, "picker-location");
    locBtn.addEventListener("click", () => {
        const objs = apiRef && apiRef.objects ? apiRef.objects.getObjectsOnLocation() : [];
        // B1: w Dargothie __category "player" = my sami, a inni gracze bez
        // druzyny siedza w "rest-noncombat" — bez filtra allowlist; wybor
        // robia nazwy kontaktow w mcAutoSelect (obcy NPC nie zostanie
        // zaznaczony, bo nie ma swojego kontaktu).
        const names = objs
            .filter((o) => o.__category !== "player")
            .map((o) => o.desc || "");
        mcAutoSelect(names, "Lokacja: brak sparowanych kontaktów do zaznaczenia");
    });
    auto.appendChild(teamBtn);
    auto.appendChild(locBtn);
    panel.appendChild(auto);

    const count = document.createElement("div");
    count.className = "arkszept-pick-count";
    count.textContent = "wybrano: " + mcPicked.size + " — sparowani";
    panel.appendChild(count);

    // 1d: trwala notka po auto-zaznaczeniu z 0 dopasowaniami
    if (mcAutoNote) {
        const note = document.createElement("div");
        note.className = "arkszept-picker-note";
        note.textContent = mcAutoNote;
        panel.appendChild(note);
    }

    ui.pickerHost.appendChild(panel);
    } finally {
        restoreRenderState(ui.pickerHost, pickerState);
        restoreRenderState(ui.emojiHost, emojiState);
    }
}

// U2 (UI-v3 pkt 8): widok Ustawien - podmiana strefy historii (wzorzec
// Pomocy). W3a: bez master Telepatia; autoplay glosowek (domyslnie
// ON, konsumowany przez VoS w fali U4), odnosnik do licencji.
function renderSettingsView(): void {
    if (!ui) return;
    const view = document.createElement("div");
    view.className = "arkszept-settings";

    const head = document.createElement("div");
    head.className = "arkszept-settings-head";
    const back = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-settings-back", "", "Wróć");
    back.innerHTML = swIcon("arrow-back");
    back.setAttribute("aria-label", "Wróć");
    back.addEventListener("click", () => {
        closeSettingsView();
    });
    head.appendChild(back);
    const h = document.createElement("h3");
    h.textContent = "Ustawienia";
    head.appendChild(h);
    view.appendChild(head);

    const autoplayLabel = document.createElement("label");
    autoplayLabel.className = "popup-check";
    autoplayLabel.title = "Automatyczne odtwarzanie przychodzących wiadomości głosowych";
    const autoplayCheck = document.createElement("input");
    autoplayCheck.type = "checkbox";
    autoplayCheck.checked = loadVoiceAutoplay();
    const autoplayText = document.createElement("span");
    autoplayText.textContent = "Automatyczne odtwarzanie";
    autoplayLabel.appendChild(autoplayCheck);
    autoplayLabel.appendChild(autoplayText);
    autoplayCheck.addEventListener("change", () => {
        void (async () => {
            const previous = loadVoiceAutoplay();
            const next = autoplayCheck.checked;
            autoplayCheck.disabled = true;
            const saved = await saveVoiceAutoplay(next);
            autoplayCheck.disabled = false;
            if (!saved) {
                autoplayCheck.checked = previous;
                setStatus("Nie zapisano ustawienia automatycznego odtwarzania", "error");
                return;
            }
            setStatus(next ? "Automatyczne odtwarzanie włączone" : "Automatyczne odtwarzanie wyłączone", "info");
        })();
    });
    view.appendChild(autoplayLabel);

    // U6b: bind nagrywania glosowki (key-capture; wlasny nasluch,
    // nie slot functional bind klienta)
    const bindSection = document.createElement("div");
    bindSection.className = "arkszept-bind-section";
    const bindHead = document.createElement("h4");
    bindHead.textContent = "Bind nagrywania";
    bindSection.appendChild(bindHead);
    // W3e: nazwa zostaje (decyzja ownera), ale sekcja musi mowic, co to
    // jest: klawisz szybkiego nagrywania wiadomosci glosowej
    const bindSub = document.createElement("p");
    bindSub.className = "arkszept-bind-sub";
    bindSub.textContent = "Klawisz szybkiego nagrywania wiadomości głosowej";
    bindSection.appendChild(bindSub);
    const bindRow = document.createElement("div");
    bindRow.className = "arkszept-bind-row";
    const bindLabel = document.createElement("span");
    bindLabel.className = "arkszept-bind-label";
    bindLabel.textContent = bindCapturing
        ? "Ustawianie — naciśnij kombinację klawiszy (Esc anuluje)…"
        : "Aktualny: " + formatVoiceBind(loadVoiceBind());
    bindRow.appendChild(bindLabel);
    const setBtn = makeButton("popup-btn popup-btn--control popup-btn--solid arkszept-bind-set", "Ustaw bind", "Przechwycenie następnej kombinacji klawiszy");
    setBtn.addEventListener("click", () => {
        bindCapturing = true;
        renderHistory();
    });
    bindRow.appendChild(setBtn);
    if (loadVoiceBind()) {
        const clearBtn = makeButton("popup-btn popup-btn--control popup-btn--ghost arkszept-bind-clear", "Wyczyść bind", "Kasuje zapisany bind nagrywania");
        clearBtn.addEventListener("click", () => {
            void (async () => {
                clearBtn.disabled = true;
                const saved = await saveVoiceBind(null);
                clearBtn.disabled = false;
                if (!saved) {
                    setStatus("Nie zapisano usunięcia bindu nagrywania — poprzednia kombinacja pozostała aktywna", "error");
                    return;
                }
                setStatus("Bind nagrywania wyczyszczony", "info");
                renderHistory();
            })();
        });
        bindRow.appendChild(clearBtn);
    }
    bindSection.appendChild(bindRow);
    // W3e: tryb przelacznik / PTT (przytrzymaj); mysz zawsze przelacznik,
    // PTT dotyczy wylacznie bindu klawiszowego
    const pttRow = document.createElement("div");
    pttRow.className = "arkszept-bind-row";
    const pttLabel = document.createElement("span");
    pttLabel.className = "arkszept-bind-label";
    pttLabel.textContent = "Tryb bindu:";
    pttRow.appendChild(pttLabel);
    const pttSelect = document.createElement("select");
    pttSelect.className = "popup-input popup-input--control arkszept-bind-select";
    for (const opt of [["off", "Przełącznik"], ["on", "PTT (przytrzymaj)"]]) {
        const o = document.createElement("option");
        o.value = opt[0];
        o.textContent = opt[1];
        pttSelect.appendChild(o);
    }
    pttSelect.value = loadVoicePtt() ? "on" : "off";
    pttSelect.title = "Tryb przełącznika: naciśnij, aby nagrać, i ponownie, aby zakończyć. PTT: przytrzymaj klawisz i mów — puszczenie kończy nagrywanie";
    pttSelect.addEventListener("change", () => {
        void (async () => {
            const previous = loadVoicePtt();
            const on = pttSelect.value === "on";
            pttSelect.disabled = true;
            const saved = await saveVoicePtt(on);
            pttSelect.disabled = false;
            if (!saved) {
                pttSelect.value = previous ? "on" : "off";
                setStatus("Nie zapisano trybu bindu nagrywania", "error");
                return;
            }
            setStatus(on ? "Tryb bindu: PTT (przytrzymaj)" : "Tryb bindu: przełącznik", "info");
        })();
    });
    pttRow.appendChild(pttSelect);
    bindSection.appendChild(pttRow);
    view.appendChild(bindSection);

    // W3d: notka o komponentach 3. stron usunieta z Ustawien (decyzja
    // ownera 2026-09-24) - plik notatek licencyjnych w repo wystarczy

    ui.history.appendChild(view);
}

function openSettingsView(): void {
    if (!ui) return;
    if (inlineMode !== null && inlineDirty) {
        showInlineGuard(() => openSettingsView());
        return;
    }
    // widoki modalne wzajemnie rozlaczne (jak SAS/Pomoc/TTL)
    sasViewOpen = false;
    helpOpen = false;
    ttlMenuOpen = false;
    bearerMenuOpen = false;
    menuOpen = false;
    pendingConfirm = null;
    pickerOpen = false; // U3: widok Ustawien zamyka picker odbiorcow
    renderPicker();
    vosAbort(); // U4b: widok Ustawien porzuca podglad/nagrywanie glosowki
    iosAbort(); // U5: i podglad obrazu
    settingsOpen = true;
    if (!twoPane) singlePaneView = "conversation";
    renderPaneVisibility();
    renderHistory();
}

function closeSettingsView(): void {
    settingsOpen = false;
    if (!twoPane) {
        // ustawienia otwiera sie z panelu listy - powrot do listy
        singlePaneView = "list";
        renderPaneVisibility();
    }
    renderHistory();
    applyScrollForActive(); // 1c: przywroc pozycje scrolla po modalu
}

// U1 (UI-v3 pkt 2): otwarcie okna - nieprzeczytane wygrywaja (rozmowa z
// najswiezszymi nieprzeczytanymi), inaczej stan z RAM (lista przy
// pierwszym otwarciu / ostatnia aktywna przy kolejnych)
function applyOpenLanding(): void {
    let target: Contact | null = null;
    for (const c of contacts.values()) {
        if (c.unseenCount > 0 && (!target || lastActivity(c) > lastActivity(target))) {
            target = c;
        }
    }
    if (target && target.name !== activeContactName) {
        switchTo(target.name, true);
    } else {
        if (target) singlePaneView = "conversation";
        renderPaneVisibility();
    }
}

function renderEmptyState(): void {
    activeContactName = null;
    singlePaneView = "list"; // U1: bez kontaktow lądujemy na liscie
    settingsOpen = false;
    helpOpen = false;
    ttlMenuOpen = false;
    sasViewOpen = false;
    cancelInline();
    resetTransientOverlays();
    vosAbort();
    iosAbort();
    mcMode = "current";
    mcPicked = new Set<string>();
    mcAutoNote = null;
    if (!ui) return;
    renderContactList();
    renderConvName();
    renderMenuBtn(); // W3b: bez kontaktu przycisk menu -> Pomoc
    renderHistory();
    renderPairZone();
    renderPaneVisibility();
    renderNewBelow();
    updateControlsEnabled();
    renderPicker();
    setStatus("Brak kontaktów — dodaj pierwszy przyciskiem „+ Dodaj kontakt”");
}

// ---------------------------------------------------------------------------
// Inline modes (add / confirm delete / confirm wipe)
// ---------------------------------------------------------------------------

function clearInlineHosts(): void {
    if (!ui) return;
    ui.contactInlineHost.replaceChildren();
}

function cancelInline(): void {
    inlineMode = null;
    inlineDirty = false;
    inlineSubmit = null;
    inlineGuardAction = null;
    clearInlineHosts();
    updateControlsEnabled();
    // W3b: add/edit to widoki w strefie historii - trzeba przerysowac
    renderHistory();
    applyScrollForActive(); // 1c: przywroc pozycje scrolla po modalu
}

function enterInline(mode: Exclude<InlineMode, null>): void {
    if (!ui) return;
    if (inlineMode !== null && inlineDirty) {
        // brudny formularz: pytanie przed podmiana na inny tryb
        showInlineGuard(() => enterInline(mode));
        return;
    }
    cancelInline();
    vosAbort(); // K2: formularz inline wzajemnie rozlaczny z podgladami
    iosAbort();
    inlineMode = mode;
    if (mode === "add" || mode === "edit") {
        // W3b: pelny widok - wzajemnie rozlaczny z Ustawieniami/Pomoca
        settingsOpen = false;
        helpOpen = false;
        renderHistory();
    } else if (mode === "confirmDelete") {
        buildConfirmDeleteInline();
    }
    updateControlsEnabled();
}

// Pasek pytania o niezapisane zmiany (dirty guard): formularz zostaje w
// DOM (wartosci nietkniete), pasek doklejany NA GORZE hosta (przed
// formularzem). Zapisz = submit aktywnego formularza + dopiero po sukcesie
// odlozona akcja; Odrzuc = porzucenie zmian + akcja; Wroc = zostaje.
function showInlineGuard(after: () => void): void {
    if (!ui) {
        after();
        return;
    }
    inlineGuardAction = after;
    const existing = ui.contactInlineHost.querySelector(".arkszept-inline-guard");
    if (existing) return; // pasek juz widoczny - podmieniono tylko akcje
    const bar = document.createElement("div");
    bar.className = "arkszept-inline arkszept-inline-guard";
    bar.setAttribute("role", "alertdialog");
    bar.setAttribute("aria-label", "Niezapisane zmiany");
    bar.setAttribute("aria-modal", "false");
    const text = document.createElement("span");
    text.className = "arkszept-inline-text arkszept-grow arkszept-c-info";
    text.id = "arkszept-inline-guard-description";
    text.textContent = "Masz niezapisane zmiany.";
    bar.setAttribute("aria-describedby", text.id);
    const save = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Zapisz");
    const discard = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Odrzuć");
    const back = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Wróć");
    save.addEventListener("click", async () => {
        // akcje odlozona bierzemy PRZED submit - pomyslny submit robi
        // cancelInline, ktory czysci inlineGuardAction. Zapis jest asynchroniczny,
        // wiec decyzje i odlozona akcje wykonujemy dopiero po jego zakonczeniu.
        const a = inlineGuardAction;
        const submit = inlineSubmit;
        if (submit) await submit();
        if (inlineMode === null) {
            // submit przeszedl (sam zrobil cancelInline) - odlozona akcja
            inlineGuardAction = null;
            if (a) a();
        } else {
            // walidacja nie przeszla - formularz z bledami zostaje
            removeInlineGuard();
        }
    });
    discard.addEventListener("click", () => {
        const a = inlineGuardAction;
        inlineDirty = false;
        cancelInline();
        if (a) a();
    });
    back.addEventListener("click", () => {
        removeInlineGuard();
    });
    bar.appendChild(text);
    bar.appendChild(save);
    bar.appendChild(discard);
    bar.appendChild(back);
    ui.contactInlineHost.prepend(bar);
}

function removeInlineGuard(): void {
    if (!ui) return;
    inlineGuardAction = null;
    const bar = ui.contactInlineHost.querySelector(".arkszept-inline-guard");
    if (bar) bar.remove();
}

// Wspolna walidacja zbiorcza pol formularza: wypisuje WSZYSTKIE braki
// i niepoprawne wartosci naraz (nie pierwszy z brzegu).
function validateFormFields(fields: { label: string; value: string; input?: HTMLInputElement }[], errEl: HTMLElement): boolean {
    const missing: string[] = [];
    const invalid: string[] = [];
    if (!errEl.id) errEl.id = "arkszept-contact-form-error";
    errEl.setAttribute("role", "alert");
    errEl.setAttribute("aria-atomic", "true");
    for (const f of fields) {
        if (f.input) f.input.setAttribute("aria-describedby", errEl.id);
        const isMissing = f.value === "";
        const isInvalid = !isMissing && !NAME_RE.test(f.value);
        if (f.input) f.input.setAttribute("aria-invalid", isMissing || isInvalid ? "true" : "false");
        if (isMissing) missing.push(f.label);
        else if (isInvalid) invalid.push(f.label);
    }
    if (missing.length === 0 && invalid.length === 0) {
        errEl.textContent = "";
        errEl.style.display = "none";
        return true;
    }
    const parts: string[] = [];
    if (missing.length > 0) parts.push("Uzupełnij: " + missing.join(", "));
    for (const l of invalid) parts.push(l + ": tylko litery, bez polskich znaków i spacji (a–z)");
    errEl.textContent = parts.join("; ");
    errEl.style.display = "block";
    return false;
}

function buildAddInline(host: HTMLElement): void {
    if (!ui) return;
    const wrap = document.createElement("div");
    wrap.className = "arkszept-add";

    const inputs = document.createElement("div");
    inputs.className = "arkszept-add-inputs";

    const nameInput = document.createElement("input");
    setRenderFocusKey(nameInput, "contact-add-name");
    nameInput.type = "text";
    nameInput.className = "popup-input popup-input--control";
    nameInput.placeholder = "Imię";
    nameInput.setAttribute("aria-label", "Imię");
    nameInput.setAttribute("aria-describedby", "arkszept-contact-form-error");
    nameInput.autocomplete = "off";

    const genitiveInput = document.createElement("input");
    setRenderFocusKey(genitiveInput, "contact-add-genitive");
    genitiveInput.type = "text";
    genitiveInput.className = "popup-input popup-input--control";
    genitiveInput.placeholder = "Dopełniacz (kogo? czego?)";
    genitiveInput.setAttribute("aria-label", "Dopełniacz (kogo? czego?)");
    genitiveInput.setAttribute("aria-describedby", "arkszept-contact-form-error");
    genitiveInput.autocomplete = "off";

    const dativeInput = document.createElement("input");
    setRenderFocusKey(dativeInput, "contact-add-dative");
    dativeInput.type = "text";
    dativeInput.className = "popup-input popup-input--control";
    dativeInput.placeholder = "Celownik (komu? czemu?)";
    dativeInput.setAttribute("aria-label", "Celownik (komu? czemu?)");
    dativeInput.setAttribute("aria-describedby", "arkszept-contact-form-error");
    dativeInput.autocomplete = "off";

    inputs.appendChild(nameInput);
    inputs.appendChild(genitiveInput);
    inputs.appendChild(dativeInput);

    const btns = document.createElement("div");
    btns.className = "arkszept-add-btns";
    const ok = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Dodaj");
    const cancel = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Anuluj");
    setRenderFocusKey(ok, "contact-form-submit");
    setRenderFocusKey(cancel, "contact-form-cancel");
    btns.appendChild(ok);
    btns.appendChild(cancel);

    const err = document.createElement("div");
    err.className = "arkszept-inline-text arkszept-c-error";
    err.id = "arkszept-contact-form-error";
    err.setAttribute("role", "alert");
    err.setAttribute("aria-atomic", "true");
    err.style.display = "none";

    const submit = () => {
        return confirmAddContact(nameInput.value, genitiveInput.value, dativeInput.value, err, nameInput, genitiveInput, dativeInput);
    };
    const onKey = (ev: KeyboardEvent) => {
        if (isImeKeyboardEvent(ev)) return;
        if (ev.key === "Enter") {
            ev.preventDefault();
            ev.stopPropagation();
            submit();
        } else if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            if (inlineDirty) showInlineGuard(() => {});
            else cancelInline();
        }
    };
    const recomputeDirty = () => {
        inlineDirty =
            nameInput.value !== "" || genitiveInput.value !== "" || dativeInput.value !== "";
    };

    ok.onclick = submit;
    cancel.onclick = () => cancelInline();
    nameInput.addEventListener("keydown", onKey);
    genitiveInput.addEventListener("keydown", onKey);
    dativeInput.addEventListener("keydown", onKey);
    nameInput.addEventListener("input", recomputeDirty);
    genitiveInput.addEventListener("input", recomputeDirty);
    dativeInput.addEventListener("input", recomputeDirty);
    inlineSubmit = submit;

    wrap.appendChild(inputs);
    wrap.appendChild(btns);
    host.appendChild(wrap);
    host.appendChild(err);
    try {
        nameInput.focus();
    } catch {
        // ignore
    }
}

// Edycja form kontaktu (MG moze zmienic odmiane imienia - edycja zamiast
// usun + dodaj, bo to drugie zabija parowanie). Mianownik read-only:
// maszyna v2 snapshotowana pod nazwa, zmiana imienia = nowy kontakt.
function buildEditInline(host: HTMLElement): void {
    if (!ui || activeContactName === null) return;
    const c = contacts.get(activeContactName);
    if (!c) return;
    const wrap = document.createElement("div");
    wrap.className = "arkszept-add";

    const title = document.createElement("div");
    title.className = "arkszept-inline-text arkszept-c-info";
    title.textContent = "Edycja: " + c.name + " (imię bez zmian)";

    const inputs = document.createElement("div");
    inputs.className = "arkszept-add-inputs";

    const genitiveInput = document.createElement("input");
    setRenderFocusKey(genitiveInput, "contact-edit-genitive");
    genitiveInput.type = "text";
    genitiveInput.className = "popup-input popup-input--control";
    genitiveInput.placeholder = "Dopełniacz (kogo? czego?)";
    genitiveInput.setAttribute("aria-label", "Dopełniacz (kogo? czego?)");
    genitiveInput.setAttribute("aria-describedby", "arkszept-contact-form-error");
    genitiveInput.autocomplete = "off";
    genitiveInput.value = c.genitive;

    const dativeInput = document.createElement("input");
    setRenderFocusKey(dativeInput, "contact-edit-dative");
    dativeInput.type = "text";
    dativeInput.className = "popup-input popup-input--control";
    dativeInput.placeholder = "Celownik (komu? czemu?)";
    dativeInput.setAttribute("aria-label", "Celownik (komu? czemu?)");
    dativeInput.setAttribute("aria-describedby", "arkszept-contact-form-error");
    dativeInput.autocomplete = "off";
    dativeInput.value = c.dative;

    inputs.appendChild(genitiveInput);
    inputs.appendChild(dativeInput);

    const btns = document.createElement("div");
    btns.className = "arkszept-add-btns";
    const ok = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Zapisz");
    const cancel = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Anuluj");
    setRenderFocusKey(ok, "contact-form-submit");
    setRenderFocusKey(cancel, "contact-form-cancel");
    btns.appendChild(ok);
    btns.appendChild(cancel);

    const err = document.createElement("div");
    err.className = "arkszept-inline-text arkszept-c-error";
    err.id = "arkszept-contact-form-error";
    err.setAttribute("role", "alert");
    err.setAttribute("aria-atomic", "true");
    err.style.display = "none";

    const submit = () => {
        return confirmEditContact(c, genitiveInput.value, dativeInput.value, err, genitiveInput, dativeInput);
    };
    const onKey = (ev: KeyboardEvent) => {
        if (isImeKeyboardEvent(ev)) return;
        if (ev.key === "Enter") {
            ev.preventDefault();
            ev.stopPropagation();
            submit();
        } else if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            if (inlineDirty) showInlineGuard(() => {});
            else cancelInline();
        }
    };
    const recomputeDirty = () => {
        inlineDirty = genitiveInput.value !== c.genitive || dativeInput.value !== c.dative;
    };

    ok.onclick = submit;
    cancel.onclick = () => cancelInline();
    genitiveInput.addEventListener("keydown", onKey);
    dativeInput.addEventListener("keydown", onKey);
    genitiveInput.addEventListener("input", recomputeDirty);
    dativeInput.addEventListener("input", recomputeDirty);
    inlineSubmit = submit;

    wrap.appendChild(title);
    wrap.appendChild(inputs);
    wrap.appendChild(btns);
    host.appendChild(wrap);
    host.appendChild(err);
    try {
        genitiveInput.focus();
    } catch {
        // ignore
    }
}

function buildConfirmDeleteInline(): void {
    if (!ui || activeContactName === null) return;
    const wrap = document.createElement("div");
    wrap.className = "arkszept-inline";

    const text = document.createElement("span");
    text.className = "arkszept-inline-text arkszept-grow arkszept-c-info";
    text.textContent = "Usunąć kontakt " + activeContactName + "?";

    const ok = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost arkszept-del-contact", "Usuń");
    const cancel = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost", "Anuluj");

    ok.onclick = () => { void confirmDeleteContact(); };
    cancel.onclick = () => cancelInline();

    wrap.appendChild(text);
    wrap.appendChild(ok);
    wrap.appendChild(cancel);
    ui.contactInlineHost.appendChild(wrap);
}

function normalizeName(s: string): string {
    const lower = s.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
}

async function confirmAddContact(rawName: string, rawGenitive: string, rawDative: string, errEl: HTMLElement, nameInput?: HTMLInputElement, genitiveInput?: HTMLInputElement, dativeInput?: HTMLInputElement): Promise<void> {
    const name = trimEdges(rawName);
    const genitive = trimEdges(rawGenitive);
    const dative = trimEdges(rawDative);
    // wszystkie trzy formy wymagane przy dodawaniu - gracz wpisuje raz
    // i ma z glowy; gating w funkcjach to tylko dodatkowe bezpieczenstwo
    const ok = validateFormFields([
        { label: "Imię", value: name, input: nameInput },
        { label: "Dopełniacz", value: genitive, input: genitiveInput },
        { label: "Celownik", value: dative, input: dativeInput },
    ], errEl);
    if (!ok) return;
    const normName = normalizeName(name);
    const existing = findContactCi(normName);
    if (existing) {
        cancelInline();
        switchTo(existing.name);
        setStatus("Kontakt już jest na liście — przełączono na niego", "info");
        return;
    }
    const operation = captureCharacterOperation();
    if (!operation) return;
    const contact = newContact(normName, genitive.toLowerCase(), dative.toLowerCase());
    const candidate = new Map(contacts);
    candidate.set(normName, contact);
    const saved = await saveContacts(candidate);
    if (!characterOperationCurrent(operation)) return;
    if (!saved) {
        const text = "Nie zapisano kontaktu " + normName + ". Spróbuj ponownie.";
        errEl.textContent = text;
        errEl.style.display = "block";
        setStatus(text, "error");
        return;
    }
    contacts.set(normName, contact);
    cancelInline();
    switchTo(normName);
    setStatus("", "info");
}

// Zapis edycji: tylko dopelniacz + celownik (mianownik read-only).
async function confirmEditContact(c: Contact, rawGenitive: string, rawDative: string, errEl: HTMLElement, genitiveInput?: HTMLInputElement, dativeInput?: HTMLInputElement): Promise<void> {
    const genitive = trimEdges(rawGenitive);
    const dative = trimEdges(rawDative);
    const ok = validateFormFields([
        { label: "Dopełniacz", value: genitive, input: genitiveInput },
        { label: "Celownik", value: dative, input: dativeInput },
    ], errEl);
    if (!ok) return;
    const nextGenitive = genitive.toLowerCase();
    const nextDative = dative.toLowerCase();
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    const candidate = new Map(contacts);
    candidate.set(c.name, { ...c, genitive: nextGenitive, dative: nextDative });
    const saved = await saveContacts(candidate);
    if (!characterOperationCurrent(operation)) return;
    if (!saved) {
        const text = "Nie zapisano form kontaktu dla " + c.name + ". Spróbuj ponownie.";
        errEl.textContent = text;
        errEl.style.display = "block";
        setStatus(text, "error");
        return;
    }
    c.genitive = nextGenitive;
    c.dative = nextDative;
    cancelInline();
    setStatus("Zapisano formy kontaktu dla " + c.name, "success");
}

async function confirmDeleteContact(): Promise<void> {
    if (activeContactName === null) {
        cancelInline();
        return;
    }
    const name = activeContactName;
    if (!contacts.has(name)) {
        cancelInline();
        return;
    }
    const contact = contacts.get(name) as Contact;
    const operation = captureCharacterOperation(contact);
    if (!operation) return;
    const candidate = new Map(contacts);
    candidate.delete(name);
    const saved = await saveContacts(candidate);
    if (!characterOperationCurrent(operation)) return;
    if (!saved) {
        setStatus("Nie zapisano usunięcia kontaktu " + name + ". Kontakt pozostał bez zmian.", "error");
        return;
    }
    if (!deleteMachineSnapshot(name)) {
        const restored = await saveContacts(contacts);
        if (!characterOperationCurrent(operation)) return;
        setStatus(
            restored
                ? "Nie zapisano usunięcia danych szyfrowania dla " + name + ". Kontakt pozostał na liście."
                : "Nie zapisano usunięcia danych szyfrowania dla " + name + " i nie udało się przywrócić poprzedniej listy kontaktów.",
            "error"
        );
        return;
    }
    releaseContactImageUrls(contact);
    contacts.delete(name);
    cancelInline();
    const remaining = Array.from(contacts.keys());
    if (remaining.length > 0) {
        switchTo(remaining[0]);
    } else {
        renderEmptyState();
    }
}

// Jedyny lokalny commit WIPE. Wykonuje sie po przekazaniu wszystkich linii,
// wiec blad przygotowania albo czesciowy transport nie wymaga odtwarzania
// historii i nie moze usunac wpisow odebranych w trakcie oczekiwania.
function commitWipeLocal(c: Contact): void {
    releaseContactImageUrls(c);
    vosPurgeContact(c.name); // U4b: wipe obejmuje glos (16.7)
    for (const entry of c.history) entry.deleteRemovalPending = false;
    c.history = [];
    c.unseenCount = 0;
    if (isWindowOpen() && ui) {
        renderHistory();
        renderBackBadge();
        renderNewBelow();
        renderContactList();
    }
}

async function runWipe(): Promise<void> {
    cancelInline();
    if (!apiRef || activeContactName === null) return;
    const c = contacts.get(activeContactName);
    if (!c || !c.machine.session.active) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    if (!gateForms(c, bearerOf(c), "wyczyszczenie rozmowy")) return;
    setStatus("Wysyłanie żądania wyczyszczenia do rozmówcy…", "info");

    try {
        const sealed = await c.machine.session.seal(buildWipeHistoryInner());
        if (!characterOperationCurrent(operation)) return;
        if (!sealed.ok) {
            setStatus(sealErrorMessage(sealed.reason), "error");
            return;
        }
        const msgId = msgIdOfMsgFrame(sealed.frame);
        const controlOperationId = registerControlEcho(c, sealed.frame, msgId, { kind: "wipe", contactName: c.name });
        lastSentAt = Date.now();
        const sentRef: SendOperationRef = { contactName: c.name, ctrl: "wipe", msgId: msgId, controlOperationId: controlOperationId };
        lastSentRef = sentRef;
        const r = await sendFrameLines(c, sealed.frame, msgId, undefined, sentRef);
        if (!characterOperationCurrent(operation)) return;
        if (sentRef.failed) return;
        if (!r.ok) {
            controlEcho.discard(ctlKey(msgId), controlOperationId);
            if (r.status === "wyslano-czesciowo") {
                setStatus(
                    "Wysłano częściowo żądanie wyczyszczenia: " + r.sentLines + " z " + r.totalLines +
                        " linii. Historia i media pozostały bez zmian; pozostałych linii nie ponowiono.",
                    "error"
                );
            } else {
                setStatus(
                    "Nie wysłano wyczyszczenia: " + humanizeSealReason(r.reason) +
                        ". Historia i media pozostały bez zmian.",
                    "error"
                );
            }
            return;
        }
        commitWipeLocal(c);
        setStatus("Wysłano żądanie wyczyszczenia do rozmówcy", "success");
    } catch (err) {
        if (!characterOperationCurrent(operation)) return;
        console.error("arkszept wipe error:", err);
        setStatus("Błąd wysyłki żądania", "error");
    }
}

// Usun wpis lokalnie (F10): ciche usuniecie z historii, clamp licznika.
function removeEntry(c: Contact, e: HistoryEntry): void {
    revokeImageUrl(e);
    c.history = c.history.filter((x) => x !== e);
    c.unseenCount = Math.min(c.unseenCount, c.history.length);
    if (isWindowOpen() && ui) {
        renderHistory();
        renderBackBadge();
        renderNewBelow();
    }
}

// "Usun u obu stron" (F10): wpis znika lokalnie dopiero po pomyslnym
// wyslaniu żądania DELETE. Nie jest to potwierdzenie usunięcia u odbiorcy.
// Zero auto-send: jedyna ramka wystrzeliwana klikiem uzytkownika.
// Rozpoznany blad gry albo porazka sendFrameLines pozostawia wpis do recznej
// decyzji. Guard: jeden delete 1:1 w locie (deletingEntries). Ramka DELETE
// jest szyfrowana w FRAME_MSG, a korelacja echa zawiera pelny kontekst.
const deletingEntries = new Set<HistoryEntry>();
async function doDeleteRemote(c: Contact, e: HistoryEntry): Promise<void> {
    if (!apiRef || e.counter === undefined || !c.machine.session.active) return;
    const operation = captureCharacterOperation(c);
    if (!operation || deletingEntries.has(e)) return;
    if (!gateForms(c, bearerOf(c), "usunięcie wiadomości")) return;
    deletingEntries.add(e);
    try {
        const sealed = await c.machine.session.seal(buildDeleteInner([e.counter]));
        if (!characterOperationCurrent(operation)) return;
        if (!sealed.ok) {
            setStatus(sealErrorMessage(sealed.reason), "error");
            return;
        }
        const msgId = msgIdOfMsgFrame(sealed.frame);
        const controlOperationId = registerControlEcho(c, sealed.frame, msgId, {
            kind: "del", contactName: c.name, entry: e,
        });
        lastSentAt = Date.now();
        const sentRef: SendOperationRef = {
            contactName: c.name, entry: e, ctrl: "del", msgId: msgId,
            controlOperationId: controlOperationId,
            entryIndex: c.history.indexOf(e),
        };
        lastSentRef = sentRef;
        const r = await sendFrameLines(c, sealed.frame, msgId, undefined, sentRef);
        if (!characterOperationCurrent(operation)) return;
        if (sentRef.failed) return;
        if (!r.ok) {
            controlEcho.discard(ctlKey(msgId), controlOperationId);
            setStatus("Nie wysłano usunięcia do " + c.name, "error");
            return;
        }
        removeEntry(c, e);
        sentRef.entryRemovedByDelete = !c.history.includes(e);
        setStatus("Wysłano żądanie usunięcia do " + c.name, "success");
    } catch (err) {
        if (!characterOperationCurrent(operation)) return;
        console.error("arkszept delete error:", err);
        setStatus("Błąd wysyłki żądania", "error");
    } finally {
        deletingEntries.delete(e);
    }
}

// C2: żądanie usunięcia pojedynczej nogi multicastu, DELETE na counter nogi
// (C1). Sukces oznacza świadome wysłanie bez rozpoznanego błędu serwera.
// Noga otrzymuje opis wysłanego żądania, bez twierdzenia o usunięciu u
// odbiorcy. Rozpoznany błąd gry obsługuje ref ctrl "del-leg" w
// handleSendError; korelację echa usuwamy selektywnie po identyfikatorze
// operacji. Echo służy wyłącznie do wyciszenia własnej ramki i nie zmienia
// wyniku. Ramka DELETE jest szyfrowana w FRAME_MSG — msgId pochodzi z
// licznika sesji. mcDeleteAll wysyła kolejne żądania sekwencyjnie.
async function mcDeleteLeg(host: Contact, entry: HistoryEntry, leg: McLeg, announce = true): Promise<boolean> {
    if (!apiRef || leg.counter === undefined || leg.deleted) return false;
    const rc = contacts.get(leg.name);
    if (!rc || !rc.machine.session.active) return false;
    const operation = captureCharacterOperation(rc);
    if (!operation) return false;
    if (!gateForms(rc, bearerOf(rc), "usunięcie wiadomości")) return false;
    try {
        const sealed = await rc.machine.session.seal(buildDeleteInner([leg.counter]));
        if (!characterOperationCurrent(operation)) return false;
        if (!sealed.ok) {
            setStatus(sealErrorMessage(sealed.reason), "error");
            return false;
        }
        const msgId = msgIdOfMsgFrame(sealed.frame);
        const controlOperationId = registerControlEcho(rc, sealed.frame, msgId, {
            kind: "mc-del-leg", contactName: rc.name,
            hostName: host.name, entry: entry, leg: leg, announce: announce,
        });
        lastSentAt = Date.now();
        const sentRef: SendOperationRef = {
            contactName: rc.name, entry: entry, mcLeg: leg,
            ctrl: "del-leg", msgId: msgId, controlOperationId: controlOperationId,
            hostName: host.name, entryIndex: host.history.indexOf(entry),
        };
        lastSentRef = sentRef;
        const r = await sendFrameLines(rc, sealed.frame, msgId, undefined, sentRef);
        if (!characterOperationCurrent(operation)) return false;
        if (sentRef.failed) return false;
        if (!r.ok) {
            controlEcho.discard(ctlKey(msgId), controlOperationId);
            setStatus("Nie wysłano usunięcia do " + rc.name, "error");
            return false;
        }
        const completed = mcDelLegSent({ hostName: host.name, entry: entry, leg: leg });
        if (completed || announce) setStatus("Wysłano żądanie usunięcia do " + rc.name, "success");
        return true;
    } catch (err) {
        if (!characterOperationCurrent(operation)) return false;
        console.error("arkszept mc delete error:", err);
        setStatus("Błąd wysyłki żądania", "error");
        return false;
    }
}

// C2: "Usuń u wszystkich odbiorców" — DELETE szeregowo dla każdej
// wysłanej nogi. Każde żądanie jest świadomą operacją, a kolejna noga
// rusza po zakończeniu transportu poprzedniej. Oznaczanie nóg i lokalne
// usunięcie wpisu następuje po wysłaniu żądań; rozpoznany błąd jednej
// nogi nie zatrzymuje kolejki (status per noga, retry przez ×).
async function mcDeleteAll(c: Contact, entry: HistoryEntry): Promise<void> {
    if (!apiRef || !entry.recipients) return;
    for (const leg of entry.recipients) {
        if (leg.status !== "wyslano" || leg.deleted || leg.counter === undefined) continue;
        // fala B: "Usuń u wszystkich" nie ogłasza sukcesu per noga —
        // komunikat końcowy dopiero przy domkniętym wpisie; błąd jednej
        // nogi ma pierwszeństwo przed sukcesem innej
        await mcDeleteLeg(c, entry, leg, false);
    }
}

// C2: po wysłaniu DELETE nogi — oznacz żądanie jako wysłane; gdy obsłużono
// wszystkie wysłane nogi wpisu grupowego, wpis znika lokalnie. Noga pending
// blokuje usunięcie wpisu; noga niewysłana nie ma zdalnej kopii do kasowania
// i nie blokuje sprzątania. Nie jest to potwierdzenie usunięcia u odbiorcy.
function mcDelLegSent(meta: { hostName?: string; entry?: HistoryEntry; leg?: McLeg }): boolean {
    if (!meta.leg || !meta.entry) return false;
    meta.leg.deleted = true;
    mcAggregate(meta.entry);
    const legs = meta.entry.recipients || [];
    // Domknięty = wszystkie wysłane nogi mają wysłane żądanie usunięcia;
    // noga niewysłana nie ma zdalnej kopii i nie blokuje sprzątania. Wynik
    // decyduje też o komunikacie końcowym bez przykrywania błędu innej nogi.
    const completed = legs.every((l) => l.deleted || l.status === "nie-wyslano");
    if (completed) {
        const host = meta.hostName ? contacts.get(meta.hostName) : null;
        if (host && host.history.includes(meta.entry)) {
            removeEntry(host, meta.entry);
            meta.entry.deleteRemovalPending = true;
        }
    }
    if (isWindowOpen() && ui && activeContactName !== null) renderHistory();
    return completed;
}

// ---------------------------------------------------------------------------
// Sending text (from the plugin window)
// ---------------------------------------------------------------------------

// F12: autoGrow - pole rosnie z trescia do max-height (5 rem / 3.4 rem
// w compact); "auto" najpierw, zeby scrollHeight liczyl sie od 1 linii
function autoGrowTextarea(): void {
    if (!ui) return;
    const ta = ui.textarea;
    ta.style.height = "auto";
    ta.style.height = ta.scrollHeight + "px";
    if (emojiOpen) positionEmojiPanel();
}

// Wersja szkicu wiaze wysylke z dokladnie kliknietym tekstem i rozmowa.
// Ta sama wersja moze miec jedna operacje; nowa edycja dostaje nowa wersje.
function draftKey(draft: DraftOperation): string {
    return JSON.stringify([draft.contactName, draft.version]);
}

function captureDraftOperation(contactName: string): DraftOperation {
    if (!ui) throw new Error("brak kompozera");
    if (draftContactName !== contactName) {
        draftContactName = contactName;
        draftVersion += 1;
    }
    return { contactName: contactName, value: ui.textarea.value, version: draftVersion };
}

function claimDraft(draft: DraftOperation): boolean {
    const key = draftKey(draft);
    if (claimedDrafts.has(key)) return false;
    claimedDrafts.add(key);
    return true;
}

function releaseDraft(draft: DraftOperation): void {
    claimedDrafts.delete(draftKey(draft));
}

function noteDraftInput(): void {
    if (!ui || activeContactName === null) return;
    draftContactName = activeContactName;
    draftVersion += 1;
}

function noteDraftContact(contactName: string): void {
    draftContactName = contactName;
    draftVersion += 1;
}

function clearDraftIfCurrent(draft: DraftOperation): boolean {
    if (!ui || activeContactName !== draft.contactName || draftContactName !== draft.contactName) return false;
    if (draftVersion !== draft.version || ui.textarea.value !== draft.value) return false;
    const hadFocus = document.activeElement === ui.textarea;
    ui.textarea.value = "";
    draftVersion += 1;
    if (hadFocus) {
        ui.textarea.focus();
        ui.textarea.setSelectionRange(0, 0);
    }
    autoGrowTextarea();
    updateControlsEnabled();
    return true;
}

async function sendText(): Promise<void> {
    if (!apiRef || !ui || activeContactName === null) return;
    const c = contacts.get(activeContactName);
    if (!c) return;
    const m = normalizeComposerText(ui.textarea.value);
    if (m === "") return;
    const draft = captureDraftOperation(c.name);
    if (!claimDraft(draft)) return;
    try {
        const bearer = bearerOf(c);
        if (!gateForms(c, bearer, "wysyłka wiadomości")) return;

        // U3 (UI-v3 pkt 7.2): jawny wybor "Wybrani" przy nosniku szept =
        // multicast szeregowy; telepatia zawsze 1:1 (picker zablokowany)
        if (mcMode === "picked" && bearer === "szept") {
            await sendMulticast(c, m, draft);
            return;
        }

        if (!c.encryptOut) {
            // Checkbox OFF: jawna wiadomość przez grę. Atrybucja błędu jest
            // aktywna przed transportem; wpis publikujemy dopiero po sukcesie.
            const plainOperation = captureCharacterOperation(c);
            const plainEntry: HistoryEntry = { ts: Date.now(), dir: "out", text: m, plain: true, bearer: bearer };
            const plainSentRef = noteSent(c.name, plainEntry);
            const plainSent = await sendConsciousCommand(plainOperation, bearerCommandFor(bearer, c, m), plainSentRef);
            if (!characterOperationCurrent(plainOperation)) return;
            if (!plainSentRef.failed && plainSent) {
                pushCapped(c.history, plainEntry, HISTORY_CAP, revokeImageUrl);
                c.unseenCount = 0;
                if (isWindowOpen() && ui) {
                    renderHistory();
                    scrollHistoryToBottom();
                    c.scrollTop = ui.history.scrollHeight;
                    renderBackBadge();
                    renderNewBelow();
                    renderContactList();
                }
                clearDraftIfCurrent(draft);
                setStatus("", "info");
                return;
            }
            if (!plainSentRef.failed) setStatus("Błąd wysyłki", "error");
            return;
        }

        if (!c.machine.session.active) {
            // 4.0.9: jeden komunikat o stanie nieparowania w całym UI
            setStatus("Ta rozmowa nie jest jeszcze szyfrowana — kliknij Sparuj", "error");
            return;
        }

        // znikajace wiadomosci (F9): toggle per kontakt; wlaczony = ramka
        // czasowa 0x03, wylaczony = zwykly TEXT (nieretroaktywnosc)
        const ttlSec = loadTtlSec(c.name);
        const body = new TextEncoder().encode(m);
        let inner: Uint8Array;
        if (ttlSec !== null) {
            inner = buildTextTimedInner(ttlSec, m);
        } else {
            inner = new Uint8Array(1 + body.length);
            inner[0] = INNER2_TEXT;
            inner.set(body, 1);
        }

        const operation = captureCharacterOperation(c);
        if (!operation) return;
        let sealed: { ok: true; frame: Uint8Array } | { ok: false; reason: string };
        try {
            sealed = await c.machine.session.seal(inner);
        } catch (err) {
            if (!characterOperationCurrent(operation)) return;
            console.error("arkszept seal error:", err);
            setStatus("Błąd szyfrowania", "error");
            return;
        }
        if (!characterOperationCurrent(operation)) return;
        if (!sealed.ok) {
            setStatus(sealErrorMessage(sealed.reason), "error");
            return;
        }

        const msgId = msgIdOfMsgFrame(sealed.frame);
        const entry: HistoryEntry = {
            ts: Date.now(),
            dir: "out",
            text: m,
            status: "pending",
            bearer: bearer,
        };
        // F10: licznik ramki + epoka sesji na wpisie (zdalne kasowanie)
        const sealedFrame = parseFrame2(sealed.frame);
        if (sealedFrame && sealedFrame.type === "msg") entry.counter = sealedFrame.counter;
        entry.sessionFp = fp8Hex(c.machine.fp8);
        if (ttlSec !== null) {
            // Własna kopia znikającej wiadomości: treść widoczna, TTL od wysłania.
            entry.ttlSec = ttlSec;
            entry.revealed = true;
        }
        pushCapped(c.history, entry, HISTORY_CAP, revokeImageUrl);
        const sentRef = noteSent(c.name, entry);
        // Pelna korelacja istnieje przed pierwszym await transportu. Natychmiastowe
        // echo lub rozpoznany blad gry trafia zatem do tej wlasnie operacji.
        const contactName = c.name;
        const pKey = pendingKey(contactName, msgId);
        const timer = window.setTimeout(() => {
            if (pendingSends.get(pKey)?.timer === timer) pendingSends.delete(pKey);
        }, SEND_ECHO_TIMEOUT_MS);
        registerPendingSend(pKey, { contactName: contactName, entry: entry, timer: timer });
        const discardPending = () => {
            window.clearTimeout(timer);
            if (pendingSends.get(pKey)?.timer === timer) pendingSends.delete(pKey);
        };
        const result = await sendFrameLines(c, sealed.frame, msgId, bearer, sentRef);
        if (!characterOperationCurrent(operation)) {
            discardPending();
            return;
        }
        if (sentRef.failed) {
            discardPending();
            return;
        }
        entry.status = result.status;
        if (!result.ok) {
            discardPending();
            if (result.status === "wyslano-czesciowo") {
                setStatus(
                    "Wysłano częściowo: " + result.sentLines + " z " + result.totalLines +
                        " linii. Pozostałych nie ponowiono; szkic zachowano.",
                    "error"
                );
            } else {
                setStatus("Nie wysłano: " + humanizeSealReason(result.reason), "error");
            }
            if (isWindowOpen() && ui && activeContactName === c.name) renderHistory();
            return;
        }

        // Sukces jest lokalnym wynikiem świadomego transportu. Echo służy tylko
        // do korelacji notki, a jego brak nigdy nie cofa tego wyniku.
        if (ttlSec !== null) entry.expiresAt = Date.now() + ttlSec * 1000;

        c.unseenCount = 0;
        if (isWindowOpen() && ui) {
            renderHistory();
            scrollHistoryToBottom();
            c.scrollTop = ui.history.scrollTop;
            renderBackBadge();
            renderNewBelow();
            renderContactList();
        }
        clearDraftIfCurrent(draft);
        setStatus("", "info");
    } finally {
        releaseDraft(draft);
    }
}

// ---------------------------------------------------------------------------
// U3: multicast (UI-v3 pkt 6, 7.2)
// ---------------------------------------------------------------------------

// ramka wewnetrzna tekstu (wspolna dla nog): TEXT albo TEXT_TIMED
function mcTextInner(m: string, ttlSec: number | null): Uint8Array {
    if (ttlSec !== null) return buildTextTimedInner(ttlSec, m);
    const body = new TextEncoder().encode(m);
    const inner = new Uint8Array(1 + body.length);
    inner[0] = INNER2_TEXT;
    inner.set(body, 1);
    return inner;
}

// Agregat stanu dymka multicast: przekazywanie, wyslano, nie-wyslano
// albo wyslano-czesciowo dla mieszanego wyniku nog.
function mcAggregate(entry: HistoryEntry): void {
    const legs = entry.recipients;
    if (!legs) return;
    if (legs.some((l) => l.status === "pending")) entry.status = "pending";
    else if (legs.every((l) => l.status === "wyslano")) entry.status = "wyslano";
    else if (legs.every((l) => l.status === "nie-wyslano")) entry.status = "nie-wyslano";
    else entry.status = "wyslano-czesciowo";
}

// Jedna szyfrowana noga multicastu: seal sesją odbiorcy + ramki szeptem
// (forceBearer — multicast jest zakazany na telepatii) + korelacja echa.
// Promise kończy się po lokalnym transporcie albo rozpoznanym błędzie gry,
// co serializuje kolejkę i atrybucję błędów. Echo nie zmienia wyniku nogi.
// U4b: inner przekazane z zewnątrz (tekst wspólny / głos per wariant).
function sendMulticastLeg(
    host: Contact,
    rc: Contact,
    entry: HistoryEntry,
    leg: McLeg,
    inner: Uint8Array,
    forceBearer?: Bearer
): Promise<void> {
    return new Promise((resolve) => {
        void (async () => {
            const bearer = forceBearer || bearerOf(rc);
            const operation = captureCharacterOperation(rc);
            if (!apiRef || !operation) {
                leg.status = "nie-wyslano";
                leg.reason = "błąd wysyłki";
                mcAggregate(entry);
                resolve();
                return;
            }
            let sealed: { ok: true; frame: Uint8Array } | { ok: false; reason: string };
            try {
                sealed = await rc.machine.session.seal(inner);
            } catch (err) {
                if (!characterOperationCurrent(operation)) { resolve(); return; }
                console.error("arkszept multicast seal error:", err);
                leg.status = "nie-wyslano";
                leg.reason = "błąd szyfrowania";
                mcAggregate(entry);
                resolve();
                return;
            }
            if (!characterOperationCurrent(operation)) { resolve(); return; }
            if (!sealed.ok) {
                leg.status = "nie-wyslano";
                leg.reason = sealed.reason ? humanizeSealReason(sealed.reason) : "błąd szyfrowania";
                mcAggregate(entry);
                resolve();
                return;
            }
            // U6c: wpisy 1:1 (glos/obraz) dostaja licznik ramki + epoke -
            // cel reakcji i zdalnego kasowania. Multicast: wpis grupowy
            // celowo bez countera (jedna tresc, wiele ramek o roznych
            // licznikach - ratchet przesuwa sie per odbiorca), zamiast
            // tego counter + fp epoki sesji zapisujemy PER NOGA (cel:
            // reakcje i zdalne kasowanie per odbiorca, fala C)
            if (entry.recipients) {
                const fr = parseFrame2(sealed.frame);
                if (fr && fr.type === "msg") {
                    leg.counter = fr.counter;
                    leg.sessionFp = fp8Hex(rc.machine.fp8);
                }
            } else if (entry.counter === undefined) {
                const fr = parseFrame2(sealed.frame);
                if (fr && fr.type === "msg") {
                    entry.counter = fr.counter;
                    entry.sessionFp = fp8Hex(rc.machine.fp8);
                }
            }
            const msgId = msgIdOfMsgFrame(sealed.frame);
            const sentRef = noteSent(rc.name, entry, leg);
            const legKey = pendingKey(rc.name, msgId);
            const timer = window.setTimeout(() => {
                if (pendingSends.get(legKey)?.timer === timer) pendingSends.delete(legKey);
            }, SEND_ECHO_TIMEOUT_MS);
            registerPendingSend(legKey, {
                contactName: rc.name,
                entry: entry,
                timer: timer,
                mcLeg: leg,
                viewName: host.name,
            });
            const discardPending = () => {
                window.clearTimeout(timer);
                if (pendingSends.get(legKey)?.timer === timer) pendingSends.delete(legKey);
            };
            const result = await sendFrameLines(rc, sealed.frame, msgId, bearer, sentRef);
            if (!characterOperationCurrent(operation)) {
                discardPending();
                resolve();
                return;
            }
            if (sentRef.failed) {
                discardPending();
                resolve();
                return;
            }
            leg.status = result.status;
            if (!result.ok) {
                discardPending();
                leg.reason = result.status === "wyslano-czesciowo"
                    ? "wysłano częściowo: " + result.sentLines + " z " + result.totalLines + " linii"
                    : result.reason
                      ? humanizeSealReason(result.reason)
                      : "błąd wysyłki";
                mcAggregate(entry);
                resolve();
                return;
            }
            delete leg.reason;
            mcAggregate(entry);
            if (isWindowOpen() && ui && activeContactName === host.name) renderHistory();
            resolve();
        })().catch((err: unknown) => {
            // Zadna nieoczekiwana awaria nogi nie moze pozostawic pending ani
            // odrzucic wspolnej operacji bez ustalenia lokalnego wyniku.
            console.error("arkszept multicast leg error:", err);
            leg.status = "nie-wyslano";
            leg.reason = "błąd wysyłki";
            mcAggregate(entry);
            resolve();
        });
    });
}

async function sendMulticast(host: Contact, m: string, draft: DraftOperation): Promise<void> {
    if (!apiRef || !ui) return;
    // odfiltrowanie niesparowanych przy wysylce (moga stracic parowanie
    // po zaznaczeniu); pomijani wypisani w statusie z powodem (pkt 7.2)
    const ordered = mcSortedContacts().filter((k) => mcPicked.has(k.name));
    const skipped: { name: string; reason: string }[] = [];
    const targets: Contact[] = [];
    for (const k of ordered) {
        if (isPaired(k)) targets.push(k);
        else skipped.push({ name: k.name, reason: "niesparowany" });
    }
    if (targets.length === 0) {
        setStatus(
            skipped.length === 0
                ? "Zaznacz co najmniej jednego odbiorcę"
                : "Pominięto: " + skipped.map((s) => s.name + " (" + humanizeSealReason(s.reason) + ")").join(", "),
            "error"
        );
        return;
    }

    // jeden dymek w aktywnej rozmowie (host); TTL z aktywnej rozmowy
    const ttlSec = loadTtlSec(host.name);
    const legs: McLeg[] = targets.map((t) => ({ name: t.name, status: "pending" as SendStatus }));
    const entry: HistoryEntry = {
        ts: Date.now(),
        dir: "out",
        text: m,
        status: "pending",
        recipients: legs,
    };
    if (ttlSec !== null) {
        entry.ttlSec = ttlSec;
        entry.revealed = true;
    }
    pushCapped(host.history, entry, HISTORY_CAP, revokeImageUrl);
    host.unseenCount = 0;
    if (isWindowOpen() && ui) {
        renderHistory();
        scrollHistoryToBottom();
        renderBackBadge();
        renderNewBelow();
        renderContactList();
    }
    const failed: { name: string; reason: string }[] = [];
    for (let i = 0; i < targets.length; i++) {
        const rc = targets[i];
        const leg = legs[i];
        if (!rc.encryptOut) {
            // noga jawna: encryptOut odbiorcy OFF - jak 1:1, bez sledzenia
            const plainOperation = captureCharacterOperation(rc);
            const plainSentRef = noteSent(rc.name, entry, leg);
            const plainSent = await sendConsciousCommand(plainOperation, bearerCommandFor("szept", rc, m), plainSentRef);
            if (!characterOperationCurrent(plainOperation)) return;
            if (plainSentRef.failed) continue;
            if (plainSent) {
                leg.status = "wyslano";
                leg.plain = true;
            } else {
                leg.status = "nie-wyslano";
                leg.reason = "błąd wysyłki";
            }
            mcAggregate(entry);
            if (leg.status === "nie-wyslano") failed.push({ name: leg.name, reason: leg.reason as string });
            continue;
        }
        if (!gateForms(rc, "szept", "wysyłka multicast")) {
            leg.status = "nie-wyslano";
            leg.reason = "zła forma";
            mcAggregate(entry);
            failed.push({ name: leg.name, reason: leg.reason });
            continue;
        }
        try {
            await sendMulticastLeg(host, rc, entry, leg, mcTextInner(m, ttlSec), "szept");
        } catch (err) {
            console.error("arkszept multicast leg error:", err);
            leg.status = "nie-wyslano";
            leg.reason = "błąd wysyłki";
            mcAggregate(entry);
        }
        if (leg.status !== "wyslano") failed.push({ name: leg.name, reason: leg.reason || "nie wysłano" });
    }
    // Pozny blad gry moze zmienic wczesniejsza noge podczas obslugi kolejnej.
    // Koncowy komunikat zawsze korzysta z aktualnych stanow wszystkich nog.
    failed.length = 0;
    for (const leg of legs) {
        if (leg.status !== "wyslano") failed.push({ name: leg.name, reason: leg.reason || "nie wysłano" });
    }
    mcAggregate(entry);
    if (entry.status === "wyslano") {
        if (ttlSec !== null) entry.expiresAt = Date.now() + ttlSec * 1000;
        clearDraftIfCurrent(draft);
    } else {
        delete entry.expiresAt;
    }
    const parts: string[] = [];
    if (skipped.length)
        parts.push("Pominięto: " + skipped.map((s) => s.name + " (" + humanizeSealReason(s.reason) + ")").join(", "));
    if (failed.length) {
        const hasPartial = legs.some((leg) => leg.status === "wyslano-czesciowo");
        parts.push((hasPartial ? "Niepełny wynik: " : "Nie wysłano do ") +
            failed.map((s) => s.name + " (" + humanizeSealReason(s.reason) + ")").join(", "));
    }
    setStatus(parts.join(" · "), parts.length ? "error" : "info");
    if (isWindowOpen() && ui && activeContactName === host.name) renderHistory();
}

// ---------------------------------------------------------------------------
// U4b: VoS — nagrywanie, podglad, odtwarzanie (spec pkt. 16, UI-v3 pkt 7-8)
// ---------------------------------------------------------------------------

// mode v1.8 (V5): "solo" = jeden odbiorca (cap 30 s), "multi" = wielu
// (cap 10 s); tryb liczony z pickerow Wybrani w chwili startu nagrywania
let vosRecording: { tickTimer: number; stopTimer: number; startedAt: number; mode: "solo" | "multi"; capMs: number; opusRungBps: number | null } | null = null;
let vosStartPending: { generation: number; promise: Promise<void>; watchdog: number } | null = null;
let vosStopPending: { generation: number; promise: Promise<void> } | null = null;
let vosGeneration = 0;
// Odczyt obrazu ma wlasna generacje juz przed rozpoczeciem przetwarzania.
let iosFileReadGeneration = 0;
// F-4a (audyt W8): id interwalu sweep + URL podgladu obrazu do teardown
let sweepTimerId: number | null = null;
type IosPreviewUrlRecord = { owner: IosPreview; url: string; released: boolean };
let iosPreviewUrl: IosPreviewUrlRecord | null = null;

// Blob URL należy do konkretnej wersji podglądu. Zwolnienie starej wersji
// nigdy nie może usunąć ani odwołać zasobu przypisanego nowszemu podglądowi.
function clearIosPreviewUrl(owner: IosPreview | null = null): void {
    const held = iosPreviewUrl;
    if (!held || (owner && held.owner !== owner)) return;
    iosPreviewUrl = null;
    if (held.released) return;
    held.released = true;
    try { URL.revokeObjectURL(held.url); } catch { /* jsdom: brak revoke */ }
}

function iosPreviewUrlFor(owner: IosPreview): string | null {
    if (iosPreview !== owner || iosSt.preview !== owner) return null;
    if (iosPreviewUrl && iosPreviewUrl.owner !== owner) clearIosPreviewUrl(iosPreviewUrl.owner);
    if (!iosPreviewUrl) {
        const held: IosPreviewUrlRecord = {
            owner,
            url: ios.createImageUrl(owner.encoded, owner.format),
            released: false,
        };
        // Jeśli właściciel przestał być aktualny, nowy URL pozostaje lokalny
        // i jest zwalniany bez przypisywania go do globalnego UI.
        if (iosPreview !== owner || iosSt.preview !== owner) {
            try { URL.revokeObjectURL(held.url); } catch { /* jsdom: brak revoke */ }
            return null;
        }
        iosPreviewUrl = held;
    }
    return iosPreviewUrl.owner === owner && !iosPreviewUrl.released ? iosPreviewUrl.url : null;
}

// fala 4.0.21: feedback z enkodu/dekodu — stany posrednie renderowane od razu
let iosEncoding = false; // drabinka AVIF w toku (pick obrazu lub re-enkod szarosci)
// 7K-B1: sredni czas enkodu per format (pomiar w iosProcessBytes /
// iosReencodeGray) — adaptacyjny start drabinki: wolny enkoder (np. WASM
// na WebKitGTK) nie placi za rungi 1024, ktore i tak przekrocza budzet
// czasu UI. Lustro 1:1 www arkszept_logic.js (7K-B1).
const iosSpeed: Record<number, { avg: number; n: number }> = {
    0: { avg: 0, n: 0 },
    3: { avg: 0, n: 0 },
};
let vosProcessingFile = false; // dekod + enkod Opus pliku audio w toku
// W9 (audyt): klon blob URL na czas zycia overlayu zoomu — wpis moze
// dostac revoke (sweep TTL / ewiccja) POD OTWARTYM overlayem; klon
// przezywa i jest zwalniany przy zamknieciu/destroy
let iosOverlayUrl: string | null = null;
let iosOverlayReturnFocus: HTMLElement | null = null;
// bezpiecznik blur (alt-tab nie dostarcza keyupu) — named, zdejmowalny
function onWindowBlur(): void {
    if (vosRecording || vosStartPending || vosStopPending) void finishVosRecording();
}

// F-4c (audyt W8): URL obrazu pamietany na wpisie (jeden na wpis zamiast
// nowego co renderHistory) i zwalniany przy ewiccji/TTL/destroy — stary
// kod tworzyl nowy blob URL przy kazdym renderze i nigdy nie revokowal
function imageUrlFor(e: HistoryEntry): string {
    if (!e.image) return "";
    if (!e.image.url) e.image.url = ios.createImageUrl(e.image.bytes, e.image.format);
    return e.image.url;
}
function revokeImageUrl(e: HistoryEntry): void {
    if (e.image && e.image.url) {
        try { URL.revokeObjectURL(e.image.url); } catch { /* jsdom: brak revoke */ }
        e.image.url = undefined;
    }
}

// Wspolne zwolnienie zasobow kontaktu. Podglad i overlay naleza do aktywnej
// rozmowy, wiec WIPE nieaktywnego kontaktu nie moze usunac zasobow innej.
function releaseContactImageUrls(c: Contact): void {
    if (activeContactName === c.name) {
        iosAbort();
        iosCloseOverlay(false);
    }
    for (const entry of c.history) revokeImageUrl(entry);
}
// W6: diet-Opus (codec_id 6) - suchy kontener zamiast WebM. Pakiety
// identyczne jak w webm, wiec demux + repack wystarcza; awaria demux
// (MediaRecorder dal cos dziwnego) = diet null i drabinka normalnie
// spada na Codec2 (W7: legacy codec 4 wyciety).
function dietFromWebm(webm: Uint8Array | null): Uint8Array | null {
    if (!webm) return null;
    // W7: adapter moze zwrocic bufor z innego realmu (inny Uint8Array
    // global) - demux daje wtedy pakiety, ktore packOpusDiet odrzuci
    // (instanceof). Normalizacja do lokalnego realmu przez kopiujacy
    // konstruktor (wejsciowo ~1-2 KB, koszt pomijalny).
    const local = new Uint8Array(webm);
    try {
        return packOpusDiet(demuxOpusWebM(local).packets);
    } catch {
        return null;
    }
}

// odtworzenie bitstreamu diet: unpack (walidacja -> null przy uszkodzeniu)
// + mux z powrotem do WebM, bo playWebm przyjmuje WebM (decodeAudioData
// albo demux + dekoder WASM w Safari)
async function playDietBits(diet: Uint8Array): Promise<void> {
    const d = unpackOpusDiet(diet);
    if (!d) throw new Error("diet: uszkodzony kontener");
    await vos.playWebm(muxOpusWebM(d.packets));
}

const VOICE_SHORT_OR_INCOMPLETE = "Nagranie jest za krótkie lub niekompletne — spróbuj ponownie";

type VosPreview = {
    pcm: Int16Array;
    sampleRate: number; // fala 4.0.19: nagrywanie 8000; plik = oryginalna
    durationMs: number;
    diet: Uint8Array | null; // W6: kandydat codec_id 6 (null = brak/awaria)
    caption: string;
    revision: number; // kazda edycja podpisu uniewaznia oczekujaca wysylke
    sourceName?: string; // U4c: "z pliku: <nazwa>" (nagrywanie = brak)
    cut?: boolean; // U4c: plik przyciety twardo do capa trybu
    cutToMs?: number; // v1.8: wartosc capa (plan drabinki / 10 s multi) do notki
};
let vosPreview: VosPreview | null = null;
// Blokada dotyczy konkretnego podgladu: nowszy plik moze rozpoczac wlasna
// operacje, natomiast drugi klik tego samego podgladu nie duplikuje wysylki.
let vosSendPending: VosPreview | null = null;
// kolejka odtwarzania sekwencyjna, cap 4 (anty-spam, pkt. 16.7 pkt 4)
const vosQueue: { c: Contact; e: HistoryEntry }[] = [];
let vosPlaying = false;
let vosPlaybackGeneration = 0;
const VOS_QUEUE_CAP = 4;

function voiceLabelText(durationMs: number, caption: string): string {
    const sec = (durationMs / 1000).toFixed(1).replace(".", ",");
    return "wiadomość głosowa (" + sec + " s)" + (caption ? " — " + caption : "");
}

// odbiorcy glosowki: jak w U3 (biezacy kontakt albo Wybrani), ale tylko
// sparowani; noga glosu zawsze szyfrowana (encryptOut OFF pomija z powodem)
function mcVoiceTargets(c: Contact): { targets: Contact[]; skipped: { name: string; reason: string }[] } {
    const skipped: { name: string; reason: string }[] = [];
    let targets: Contact[];
    if (mcMode === "picked" && bearerOf(c) === "szept") {
        targets = mcSortedContacts().filter((k) => mcPicked.has(k.name));
        targets = targets.filter((k) => {
            if (!isPaired(k)) {
                skipped.push({ name: k.name, reason: "niesparowany" });
                return false;
            }
            return true;
        });
    } else {
        targets = [c];
    }
    targets = targets.filter((k) => {
        if (!k.encryptOut) {
            skipped.push({ name: k.name, reason: "szyfrowanie wyłączone (kontakt)" });
            return false;
        }
        return true;
    });
    return { targets, skipped };
}

// drabinka 1.1.0 (pkt 16.5): jedna drabinka dla wszystkich nosnikow —
// rungi Opus CBR 12k/8k/6k (caps 0x20 odbiorcy), potem Codec2
// 3200/2400/1300. Cap nagrania = min(twardy stop trybu, cap najgorszego
// rungu dla budzetu linii): szept 1:1 -> 30 000 ms, multicast -> 10 000 ms,
// telepatia (2 linie, solo) -> 15 460 ms. Cap liczony dla pustego
// captiona: caption wpisany pozniej i tak schodzi z planu drabinki
// (vosPreviewPlan), cap to limit czasu.
function vosLadderPlan(budgetBytes: number, mode: "solo" | "multi"): { capMs: number } {
    return { capMs: voiceCapMs(budgetBytes, mode) };
}

// budzet linii glosowki dla planu drabinki: jak vosPreviewPlan — noga tele
// solo capowana do TELEPATHY_MAX_LINES, reszta tier z liczby odbiorcow
function vosBudgetLines(n: number, targets: Contact[]): number {
    if (n === 0) return 1;
    const soloTele = n === 1 && bearerOf(targets[0]) === "telepatia";
    return soloTele ? Math.min(voiceTierLines(n), TELEPATHY_MAX_LINES) : voiceTierLines(n);
}

// najlepszy (najwyzszy) rung Opus, w ktorym nagranie o zadanej dlugosci
// miesci sie w budzecie; null = za dlugie na kazdy rung Opus (drabinka
// spada na Codec2, a gdy nie miesci sie tez tam — odmowa wysylki)
function bestOpusRung(budgetBytes: number, durationMs: number): number | null {
    for (const bps of VOICE_OPUS_RUNGS) {
        if (opusDietBytes(bps, durationMs) <= budgetBytes) return bps;
    }
    return null;
}

// pliki ida wylacznie po rungach plikowych [24k, 12k] (podloga 12k): krotsze
// nagranie niz cap rungu 24k dostaje pelne pasmo, reszta schodzi na 12k;
// null = plik nie miesci sie nawet w 12k po cieciu (diet null, terminal C2)
function bestFileOpusRung(budgetBytes: number, durationMs: number): number | null {
    for (const bps of VOICE_OPUS_FILE_RUNGS) {
        if (opusDietBytes(bps, durationMs) <= budgetBytes) return bps;
    }
    return null;
}

async function startVosRecording(): Promise<void> {
    if (vosStartPending) return vosStartPending.promise;
    if (!apiRef || !ui || vosRecording || vosPreview) return;
    const c = activeContact();
    if (!c) return;
    if (!c.encryptOut) {
        setStatus("Wiadomości głosowe wymagają szyfrowania — włącz „Szyfruj szepty”", "error");
        return;
    }
    const generation = vosGeneration;
    const VOS_START_TIMEOUT_MS = 10000;
    const token = {
        generation,
        promise: Promise.resolve(),
        watchdog: 0,
    };
    vosStartPending = token;
    const operation = (async () => {
        // plan drabinki PRZED startem adaptera: cap nagrania musi byc znany
        // przed startem stop-timera; rung Opus ustalany jest dopiero PO
        // trimie w finishVosRecording — best-fit po faktycznej dlugosci,
        // nie zalozonej (dawniej: bitrate tieru zapamietany przy starcie)
        const voiceTargets = mcVoiceTargets(c).targets;
        const targetN = voiceTargets.length;
        const startMode: "solo" | "multi" = targetN >= 2 ? "multi" : "solo";
        const ladder = targetN > 0 ? vosLadderPlan(voiceBudgetBytes(vosBudgetLines(targetN, voiceTargets)), startMode) : null;
        const watchdog = new Promise((_, reject) => {
            token.watchdog = window.setTimeout(() => {
                token.watchdog = 0;
                if (generation !== vosGeneration) return;
                try {
                    const pending = vos.abort ? vos.abort() : vos.stop();
                    void pending.catch(() => undefined);
                } catch {
                    // adapter jest juz zamkniety albo odrzucil przerwanie synchronicznie
                }
                reject(new Error("Przekroczono limit uruchomienia mikrofonu"));
            }, VOS_START_TIMEOUT_MS);
        });
        try {
            await Promise.race([vos.start(), watchdog]);
        } catch (err) {
            if (generation !== vosGeneration) return;
            console.error("arkszept vos start error:", err);
            setStatus("Brak dostępu do mikrofonu — sprawdź uprawnienia przeglądarki", "error");
            return;
        } finally {
            if (token.watchdog > 0) {
                window.clearTimeout(token.watchdog);
                token.watchdog = 0;
            }
        }
        if (generation !== vosGeneration) return;
        // 4.0.11: start zamyka widoki z toggle'ami (⏱/⚙) - gate blokady tych
        // przyciskow jest bezwzgledny (disabled = !!vosRecording), wiec nie
        // moga zostac otwarte widoki zamykane tymi samymi przyciskami (ESC/
        // toggle w trakcie nagrywania bylaby dziura w blokadzie)
        ttlMenuOpen = false;
        settingsOpen = false;
        sasViewOpen = false;
        helpOpen = false;
        renderHistory();
        const startedAt = Date.now();
        const tickTimer = window.setInterval(() => {
            if (!ui || !vosRecording) return;
            const el = ui.root.querySelector(".arkszept-rec-time");
            if (el) {
                const s = Math.floor((Date.now() - startedAt) / 1000);
                el.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
            }
        }, 500);
        // drabinka 1.2.0: twardy stop = cap z planu (min ze stopu trybu i
        // najgorszego rungu budzetu) — szept solo 30 s, multicast 10 s
        // (N>=4: 7 680 ms), telepatia 15 460 ms — z auto-podgladem
        const mode: "solo" | "multi" = targetN >= 2 ? "multi" : "solo";
        const capMs = ladder ? ladder.capMs : mode === "multi" ? VOICE_HARD_STOP_MS : VOICE_HARD_STOP_SOLO_MS;
        const stopTimer = window.setTimeout(() => {
            void finishVosRecording();
        }, capMs);
        // drabinka 1.1.0: przy starcie rung nieznany (null) — wybór best-fit
        // po faktycznej dlugosci dopiero w finishVosRecording
        vosRecording = { tickTimer, stopTimer, startedAt, mode, capMs, opusRungBps: null };
        // Dopiero skuteczny start zastępuje ostatni obraz aktywnym nagraniem.
        iosAbort();
        renderVosRecIndicator();
        const capSecTxt = capMs % 1000 === 0 ? String(capMs / 1000) : (capMs / 1000).toFixed(1).replace(".", ",");
        const maxTxt = mode === "multi" ? "max " + capSecTxt + " s — wielu odbiorców" : "max " + capSecTxt + " s";
        setStatus(
            loadVoicePtt()
                ? "Nagrywanie… puść klawisz, aby zakończyć (" + maxTxt + ")"
                : "Nagrywanie… kliknij ponownie 🎤, aby zakończyć (" + maxTxt + ")",
            "info"
        );
        updateControlsEnabled();
    })();
    token.promise = operation;
    try {
        await operation;
    } finally {
        if (vosStartPending === token) vosStartPending = null;
    }
}

async function finishVosRecording(): Promise<void> {
    if (vosStopPending) return vosStopPending.promise;
    if (vosStartPending) {
        vosAbort();
        return;
    }
    if (!vosRecording) return;
    const generation = vosGeneration;
    window.clearInterval(vosRecording.tickTimer);
    window.clearTimeout(vosRecording.stopTimer);
    // V5 + drabinka 1.1.0: cap nagrania z planu (przed zerowaniem stanu)
    const recCapMs = vosRecording.capMs;
    vosRecording = null;
    const operation = (async () => {
        let res: VosStopResult;
        try {
            res = await vos.stop();
        } catch (err) {
            if (generation !== vosGeneration) {
                updateControlsEnabled();
                return;
            }
            console.error("arkszept vos stop error:", err);
            setStatus("Błąd nagrywania", "error");
            renderVosRecIndicator();
            // fala 4.0.10/1: micBtn/fileBtn licza stan z vosRecording - bez
            // odswiezenia klasa "nagrywa" i blokada pliku wisi do bodzca
            // z zewnatrz (np. toggle szyfrowania)
            updateControlsEnabled();
            return;
        }
        if (generation !== vosGeneration) {
            updateControlsEnabled();
            return;
        }
        renderVosRecIndicator();
        const trimmed = trimSilence(res.pcm, res.sampleRate);
        if (trimmed.durationMs < 1) {
            setStatus("Za cicho — nic nie nagrano", "info");
            // fala 4.0.10/1: j.w. - cisza tez wraca z nagrywania, gate ikonek
            // musi sie przeliczyc (mic "wylaczony", plik odblokowany)
            updateControlsEnabled();
            return;
        }
        // Limit dotyczy danych, nie tylko etykiety czasu. Po trimie PCM jest
        // mono Int16; wspolny cap przytnie go przed kazdym kodekiem.
        const capped = cutVoiceCap(trimmed.pcm, res.sampleRate, "solo", recCapMs);
        const cappedDurationMs = Math.floor(capped.pcm.length * 1000 / res.sampleRate);
        // drabinka 1.1.0: rung Opus wybierany analitycznie PO trimie —
        // najlepszy rung mieszczacy nagranie w budzecie linii; enkodowanie
        // tylko gdy ktorys obecny odbiorca ma caps 0x20 (bez 0x20 Opus i tak
        // nie przeszedlby pickera). Enkod deterministyczny z capped.pcm —
        // nie z webm MediaRecorder; awaria = diet null i spadek na Codec2,
        // nigdy błąd "niekompletne".
        let micDiet: Uint8Array | null = null;
        {
            const hostNow = activeContact();
            const nowTargets = hostNow ? mcVoiceTargets(hostNow).targets : [];
            const opusEligible = nowTargets.some((t) => ((t.machine?.peerCaps ?? 0) & 0x20) !== 0);
            const rungBps = opusEligible && nowTargets.length > 0
                ? bestOpusRung(voiceBudgetBytes(vosBudgetLines(nowTargets.length, nowTargets)), cappedDurationMs)
                : null;
            if (rungBps !== null) {
                // drabinka 1.2.0: awaria enkodera rungu = zejscie o schodek
                // w rungach Opus; 3200/2400 dobiera wysylka lancuchem, wiec
                // tu diete daje pierwszy rung Opus, ktory sie uda
                const startIdx = VOICE_OPUS_RUNGS.indexOf(rungBps);
                for (const bps of VOICE_OPUS_RUNGS.slice(startIdx)) {
                    try {
                        const dietWebm = await vos.encodeOpusWebm(capped.pcm, res.sampleRate, bps, 0);
                        micDiet = dietFromWebm(dietWebm);
                        if (micDiet) break;
                    } catch {
                        micDiet = null;
                    }
                }
            }
        }
        if (capped.pcm.length < voiceMinimumSamples(res.sampleRate)) {
            setStatus(VOICE_SHORT_OR_INCOMPLETE, "error");
            updateControlsEnabled();
            return;
        }
        vosPreview = {
            pcm: capped.pcm,
            sampleRate: res.sampleRate, // nagrywanie zawsze 8000 (adapter)
            durationMs: cappedDurationMs,
            diet: micDiet,
            caption: "",
            revision: 0,
        };
        settingsOpen = false;
        helpOpen = false;
        ttlMenuOpen = false;
        sasViewOpen = false;
        pickerOpen = false;
        iosAbort(); // K2: podglad VoS wzajemnie rozlaczny z podgladem IoS
        renderPicker();
        renderHistory();
        setStatus("");
        updateControlsEnabled();
    })();
    const token = { generation, promise: operation };
    vosStopPending = token;
    try {
        await operation;
    } finally {
        if (vosStopPending === token) vosStopPending = null;
    }
}

function renderVosRecIndicator(): void {
    if (!ui) return;
    const el = ui.root.querySelector(".arkszept-rec");
    if (!el) return;
    el.classList.toggle("arkszept-hidden", !vosRecording);
}

// warianty kodeka dla biezacego podgladu (caption wchodzi do budzetu,
// wiec przeliczane przy kazdej edycji)
function vosPreviewPlan(
    preview: VosPreview | null = vosPreview,
    c: Contact | null = activeContact()
): ReturnType<typeof planMulticastVariants> & { targets: Contact[]; lines: number } {
    const { targets, skipped } = c
        ? mcVoiceTargets(c)
        : { targets: [] as Contact[], skipped: [] as { name: string; reason: string }[] };
    const capLen = new TextEncoder().encode(preview ? preview.caption : "").length;
    // v1.8: budzet = tier z liczby odbiorcow (1->6, 2->3, 3->2, >=4->1 linii);
    // VoS po telepatii capuje do 2 linii (pkt 19) — noga tele jest zawsze
    // solo, wiec plan-wide wystarczy min(tier, 2) dla solo tele
    const n = targets.length;
    const soloTele = n === 1 && bearerOf(targets[0]) === "telepatia";
    const budgetLines =
        n === 0 ? 1 : soloTele ? Math.min(voiceTierLines(n), TELEPATHY_MAX_LINES) : voiceTierLines(n);
    const plan = planMulticastVariants({
        durationMs: preview ? preview.durationMs : 0,
        captionLen: capLen,
        recipients: targets.map((t) => ({ name: t.name, caps: t.machine.peerCaps })),
        budgetBytes: voiceBudgetBytes(budgetLines),
    });
    return { ...plan, skipped: [...skipped, ...plan.skipped], targets, lines: budgetLines };
}

// odmiana licznika linii w etykiecie odbiorcy: 1 linia / 2-4 linie / 5-6 linii
function voiceLinesWord(lines: number): string {
    if (lines === 1) return "linia";
    if (lines >= 2 && lines <= 4) return "linie";
    return "linii";
}

// fala 4.0.19: tor plikowy trzyma PCM w oryginalnej probkowaniu (pelne
// pasmo dla Opusa); sciezka Codec2 dostaje tu dopiero resample 8 k z FIR
// antyaliasingu. Nagrywanie z mikrofonu: probkowanie juz 8000 -> passthrough.
function vosPreviewPcm8k(preview: VosPreview | null = vosPreview): Int16Array {
    const p = preview;
    if (!p) return new Int16Array(0);
    if (p.sampleRate === 8000) return p.pcm;
    const f32 = new Float32Array(p.pcm.length);
    for (let i = 0; i < p.pcm.length; i++) f32[i] = p.pcm[i] / 32768;
    return resampleTo8k(f32, p.sampleRate);
}

// odsłuch ZDEKODOWANEGO bitstreamu (slyszysz to, co uslyszy odbiorca)
async function vosPreviewPlay(codecId: number): Promise<void> {
    if (!vosPreview) return;
    await paintYield(); // busy przycisku Odtwórz zdąży się namalować przed enkodem
    try {
        if (codecId === 6) {
            if (vosPreview.diet) await playDietBits(vosPreview.diet);
        } else {
            const bits = await vos.encodeCodec2(vosPreviewPcm8k(), codecId);
            const pcm = await vos.decodeCodec2(bits, codecId);
            await vos.playPcm(pcm, 8000);
        }
    } catch (err) {
        console.error("arkszept vos preview play error:", err);
        setStatus("Błąd odtwarzania podglądu", "error");
    }
}

async function sendVosPreview(): Promise<void> {
    if (!apiRef || !ui || !vosPreview) return;
    const sourcePreview = vosPreview;
    if (vosSendPending === sourcePreview) return;
    vosSendPending = sourcePreview;
    try {
    const host = activeContact();
    if (!host) return;
    const operation = captureCharacterOperation(host);
    if (!operation) return;
    // Klikniecie zamraza tresc, wersje podpisu, odbiorcow, nosniki i sesje.
    // Zadna pozniejsza zmiana nie moze podmienic danych starej akcji.
    const snapshot = {
        source: sourcePreview,
        revision: sourcePreview.revision,
        preview: {
            ...sourcePreview,
            pcm: new Int16Array(sourcePreview.pcm),
            diet: sourcePreview.diet ? new Uint8Array(sourcePreview.diet) : null,
        },
    };
    const plan = vosPreviewPlan(snapshot.preview, host);
    const recipients = new Map<string, { contact: Contact; session: Contact["machine"]["session"]; bearer: Bearer }>();
    for (const target of plan.targets) {
        recipients.set(target.name, { contact: target, session: target.machine.session, bearer: bearerOf(target) });
    }
    const snapshotCurrent = (): boolean => {
        if (!characterOperationCurrent(operation) || vosPreview !== snapshot.source ||
            snapshot.source.revision !== snapshot.revision) return false;
        for (const [name, recipient] of recipients) {
            if (contacts.get(name) !== recipient.contact || recipient.contact.machine.session !== recipient.session) return false;
        }
        return true;
    };
    if (plan.targets.length === 0) {
        // multicast tekstowy uzywa tego samego stringa (rt multicast.spec 06)
        setStatus("Zaznacz co najmniej jednego odbiorcę wiadomości głosowej", "error");
        return;
    }
    const capBytes = new TextEncoder().encode(snapshot.preview.caption);
    const caption = snapshot.preview.caption;
    const durationMs = snapshot.preview.durationMs;
    // V5 (spec 16.3, v1.8): cap czasu multicastu — deterministyczna odmowa
    // PRZED jakakolwiek ramka; cooldown V6 NIE startuje (nie bylo wysylki)
    if (plan.targets.length >= 2 && durationMs > VOICE_HARD_STOP_MS) {
        setStatus("Nagranie ponad 10 s może iść tylko do jednego odbiorcy", "error");
        return;
    }
    if (plan.variants.length === 0) {
        // cele byly, ale kazdy wypadl w planowaniu (caps/szyfrowanie) —
        // inny komunikat niz pusta checklista (V3, pkt 16.3)
        setStatus(
            "Wszyscy odbiorcy pominięci: " +
                plan.skipped.map((s) => s.name + " (" + humanizeSealReason(s.reason) + ")").join(", "),
            "error"
        );
        return;
    }

    // drabinka 1.2.0: lancuch bezpieczenstwa enkodera — rungChain daje
    // rungi od best-fit do floor 2400 (mikrofon); enkod probuje po kolei,
    // pierwszy sukces wygrywa; wyczerpany lancuch = odmowa calej wysylki.
    // Rung faktycznie zakodowany decyduje o codecId nog (grupa Opus moze
    // spasc na C2 3200 — dedupe po codecId daje jeden enkod na obie grupy).
    const bitsByCodec = new Map<number, Uint8Array>();
    const variantCodec = new Map<(typeof plan.variants)[number], number>();
    try {
        await paintYield(); // busy przycisku zdąży się namalować przed enkodem
        if (!snapshotCurrent()) return;
        for (const v of plan.variants) {
            if (!snapshotCurrent()) return;
            const fitBudget = voiceBudgetBytes(plan.lines) - capBytes.length;
            const chain = rungChain(fitBudget, durationMs, v.codecId === 6 ? 0x20 : 0, 1);
            if (chain.length === 0) {
                setStatus(VOICE_SHORT_OR_INCOMPLETE, "error");
                return;
            }
            let chosen: number | null = null;
            let encodeError = false;
            for (const rung of chain) {
                if (!snapshotCurrent()) return;
                // PCM ponizej minimum rungu = zejscie o schodek, nie abort
                if (snapshot.preview.pcm.length < voiceMinimumSamples(snapshot.preview.sampleRate, rung.codecId)) continue;
                const cached = bitsByCodec.get(rung.codecId);
                if (cached) {
                    chosen = rung.codecId;
                    break;
                }
                try {
                    let bits: Uint8Array | null = null;
                    if (rung.codecId === 6) {
                        // dieta z podgladu, ktora pasuje do budzetu =
                        // bez redundowanego re-enkodu
                        const diet = snapshot.preview.diet;
                        if (diet && diet.length <= fitBudget && voiceBitstreamComplete(6, diet)) {
                            bits = diet;
                        } else {
                            const rungWebm = await vos.encodeOpusWebm(snapshot.preview.pcm, snapshot.preview.sampleRate, rung.bps as number);
                            bits = dietFromWebm(rungWebm);
                        }
                    } else {
                        bits = await vos.encodeCodec2(vosPreviewPcm8k(snapshot.preview), rung.codecId);
                    }
                    if (!snapshotCurrent()) return;
                    if (!voiceBitstreamComplete(rung.codecId, bits)) continue;
                    bitsByCodec.set(rung.codecId, bits as Uint8Array);
                    chosen = rung.codecId;
                    break;
                } catch (err) {
                    // awaria enkodera rungu = zejscie o schodek (16.5 1.2.0)
                    encodeError = true;
                    console.error("arkszept vos encode rung error:", err);
                }
            }
            if (chosen === null) {
                if (!snapshotCurrent()) return;
                if (encodeError) {
                    setStatus("Błąd przetwarzania nagrania", "error");
                } else {
                    setStatus(VOICE_SHORT_OR_INCOMPLETE, "error");
                }
                return;
            }
            variantCodec.set(v, chosen);
        }
    } catch (err) {
        if (!snapshotCurrent()) return;
        console.error("arkszept vos encode error:", err);
        setStatus("Błąd przetwarzania nagrania", "error");
        return;
    }

    if (!snapshotCurrent()) return;
    // jeden dymek w aktywnej rozmowie; nogi szeregowo (jak U3)
    const legsAll: { rc: Contact; leg: McLeg; codecId: number; bearer: Bearer }[] = [];
    for (const v of plan.variants) {
        for (const name of v.names) {
            const recipient = recipients.get(name);
            if (recipient) legsAll.push({ rc: recipient.contact, leg: { name, status: "pending" }, codecId: variantCodec.get(v) ?? v.codecId, bearer: recipient.bearer });
        }
    }
    // F-6: odbiorca mogl zniknac ze stanu w trakcie enkodowania (np. usuniety
    // kontakt) — bez guarda TypeError na pierwszym elemencie pustej listy
    if (legsAll.length === 0) {
        setStatus("Odbiorcy niedostępni — wiadomość głosowa nie wysłana", "error");
        return;
    }
    const firstBits = bitsByCodec.get(legsAll[0].codecId) as Uint8Array;
    const entry: HistoryEntry = {
        ts: Date.now(),
        dir: "out",
        text: voiceLabelText(durationMs, caption),
        status: "pending",
        voice: { codecId: legsAll[0].codecId, durationMs, caption, bitstream: firstBits },
        bearer: legsAll.length === 1 ? legsAll[0].bearer : "szept"
    };
    if (legsAll.length > 1) entry.recipients = legsAll.map((l) => l.leg);
    if (!snapshotCurrent()) return;
    pushCapped(host.history, entry, HISTORY_CAP, revokeImageUrl);
    host.unseenCount = 0;
    const vosSrc = snapshot.preview.sourceName ? "file" : "mic"; // V6: zrodlo do .src
    vosPreview = null;
    if (isWindowOpen() && ui) {
        renderHistory();
        scrollHistoryToBottom();
        renderBackBadge();
        renderNewBelow();
        renderContactList();
    }

    const failed: { name: string; reason: string }[] = [];
    let vosCdStarted = false;
    let vosCooldownSaveFailed = false;
    for (const { rc, leg, codecId, bearer } of legsAll) {
        if (!characterOperationCurrent(operation)) return;
        const recipient = recipients.get(leg.name);
        if (!recipient || contacts.get(leg.name) !== rc || rc.machine.session !== recipient.session) {
            leg.status = "nie-wyslano";
            leg.reason = "zmieniono odbiorcę lub sesję";
            mcAggregate(entry);
            failed.push({ name: leg.name, reason: leg.reason });
            continue;
        }
        const bits = bitsByCodec.get(codecId);
        if (!bits) {
            leg.status = "nie-wyslano";
            leg.reason = "brak bitstreamu";
            mcAggregate(entry);
            failed.push({ name: leg.name, reason: leg.reason });
            continue;
        }
        if (!gateForms(rc, bearer === "telepatia" && legsAll.length === 1 ? "telepatia" : "szept", "wysyłka wiadomości głosowej")) {
            leg.status = "nie-wyslano";
            leg.reason = "zła forma";
            mcAggregate(entry);
            failed.push({ name: leg.name, reason: leg.reason });
            continue;
        }
        // v1.8: budzet per noga — tier z liczby odbiorcow, noga telepatii
        // capowana do 2 linii (pkt 19); plan liczyl to samo, guard na wypadek
        // rozjazdu (budget throw = noga failed, nie wywala wysylki)
        const teleLeg = legsAll.length === 1 && bearer === "telepatia";
        const legLines = teleLeg
            ? Math.min(voiceTierLines(legsAll.length), TELEPATHY_MAX_LINES)
            : voiceTierLines(legsAll.length);
        let inner: Uint8Array;
        try {
            inner = buildVoiceInner(codecId, durationMs, capBytes, bits, voiceBudgetBytes(legLines));
        } catch (err) {
            console.error("arkszept vos budget error:", err);
            leg.status = "nie-wyslano";
            leg.reason = "nagranie nie mieści się w limicie linii";
            mcAggregate(entry);
            failed.push({ name: leg.name, reason: leg.reason });
            continue;
        }
        try {
            await sendMulticastLeg(host, rc, entry, leg, inner, legsAll.length === 1 ? bearer : "szept");
        } catch (err) {
            console.error("arkszept voice leg error:", err);
            leg.status = "nie-wyslano";
            leg.reason = "błąd wysyłki";
            mcAggregate(entry);
        }
        if (!characterOperationCurrent(operation)) return;
        if (leg.status !== "wyslano") failed.push({ name: leg.name, reason: leg.reason || "nie wysłano" });
        // V6: cooldown globalny 120 s — start PO pierwszej udanej nodze
        if (leg.status !== "nie-wyslano" && !vosCdStarted) {
            vosCdStarted = true;
            const cooldownSaved = await vosCooldownStart(vosSrc);
            if (!characterOperationCurrent(operation)) return;
            if (!cooldownSaved) vosCooldownSaveFailed = true;
            renderMicGate();
        }
    }
    if (!characterOperationCurrent(operation)) return;
    if (entry.recipients) mcAggregate(entry);
    else entry.status = legsAll[0].leg.status;
    const parts: string[] = [];
    if (plan.skipped.length)
        parts.push("Pominięto: " + plan.skipped.map((s) => s.name + " (" + humanizeSealReason(s.reason) + ")").join(", "));
    if (failed.length) {
        const hasPartial = legsAll.some((item) => item.leg.status === "wyslano-czesciowo");
        parts.push((hasPartial ? "Niepełny wynik: " : "Nie wysłano do ") +
            failed.map((s) => s.name + " (" + humanizeSealReason(s.reason) + ")").join(", "));
    }
    if (vosCooldownSaveFailed)
        parts.push("Nie zapisano blokady czasowej wiadomości głosowej — przed kolejną wysyłką odczekaj 120 sekund");
    setStatus(parts.join(" · "), parts.length ? "error" : "info");
    if (isWindowOpen() && ui && activeContactName === host.name) renderHistory();
    } finally {
        if (vosSendPending === sourcePreview) vosSendPending = null;
    }
}

function cancelVosPreview(): void {
    vosPreview = null;
    renderHistory();
    applyScrollForActive(); // 1c: przywroc pozycje scrolla po modalu
    setStatus("Wiadomość głosowa anulowana", "info");
}

// ---------------------------------------------------------------------------
// U4c: glosowka z pliku (spec 16.6 pkt 1b) - wejscie plik/paste, potem TEN
// SAM pipeline co nagranie (trim -> cap 10 s -> drabinka -> podglad)
// ---------------------------------------------------------------------------

async function vosPickFile(): Promise<void> {
    if (!ui) return;
    const inp = ui.root.querySelector(".arkszept-audio-input") as HTMLInputElement | null;
    if (!inp) return;
    inp.value = "";
    inp.click();
}

// fala 4.0.21: oddech dla UI (macrotask) przy enkodzie — AVIF/Codec2 to
// synchroniczny WASM blokujący wątek; bez oddania pętli zdarzeń stan
// "Enkodowanie…"/busy zostaje w DOM, ale nigdy nie zostaje namalowany
// ani zaobserwowany (e2e chromium: cała drabinka w jednym zadaniu,
// 16x resolved na gotowym podglądzie). 0 ms wystarcza: zwraca sterowanie
// do pętli zdarzeń, placeholder trwa w DOM przez cały czas pracy.
function paintYield(): Promise<void> {
    return new Promise<void>((res) => window.setTimeout(res, 0));
}

async function readFileForCharacter(file: Blob, readCurrent = () => true): Promise<Uint8Array | null> {
    const operation = captureCharacterOperation();
    if (!operation) return null;
    try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!characterOperationCurrent(operation) || !readCurrent()) return null;
        return bytes;
    } catch (err) {
        // Stary odczyt nie moze nadpisac nowszego wyboru ani zglosic bledu po destroy.
        if (!characterOperationCurrent(operation) || !readCurrent()) return null;
        console.error("arkszept file read error:", err);
        setStatus("Nie udało się odczytać pliku — wybierz go ponownie", "error");
        return null;
    }
}

async function vosProcessPickedFile(file: File): Promise<void> {
    // Tozsamosc operacji powstaje przy wyborze, nie po await arrayBuffer():
    // starszy odczyt konczacy sie pozniej nie moze wyprzedzic nowszego pliku.
    const generation = ++vosGeneration;
    const bytes = await readFileForCharacter(file, () => generation === vosGeneration);
    if (!bytes || generation !== vosGeneration) return;
    await vosProcessAudioFile(bytes, file.name, generation);
}

async function vosProcessAudioFile(bytes: Uint8Array, name: string, fileGeneration: number | null = null): Promise<void> {
    const generation = fileGeneration ?? ++vosGeneration;
    if (generation !== vosGeneration || !apiRef || !ui || vosRecording) return;
    const c = activeContact();
    if (!c) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    if (!c.encryptOut) {
        setStatus("Wiadomości głosowe wymagają szyfrowania — włącz „Szyfruj szepty”", "error");
        return;
    }
    // Nowa operacja pliku uniewaznia poprzednia; vosAbort podnosi te sama
    // generacje, wiec pozny decode/encode nie opublikuje podgladu po anulowaniu.
    // fala 4.0.21: stan przetwarzania od razu po picku pliku
    vosProcessingFile = true;
    renderHistory();
    await paintYield(); // placeholder musi zdążyć się namalować przed dekodem
    if (!characterOperationCurrent(operation) || generation !== vosGeneration) return;
    // fala 4.0.19: dekoder zwraca PCM w oryginalnej probkowaniu — pelne
    // pasmo dla toru Opus; resample 8 k (FIR) dopiero na sciezce Codec2
    let decoded: { pcm: Int16Array; sampleRate: number };
    try {
        decoded = await vos.decodeAudioFile(bytes);
    } catch (err) {
        if (!characterOperationCurrent(operation) || generation !== vosGeneration) return;
        console.error("arkszept vos file decode error:", err);
        vosProcessingFile = false;
        renderHistory();
        setStatus("Format nieobsługiwany — nie da się zdekodować pliku audio", "error");
        return;
    }
    if (!characterOperationCurrent(operation) || generation !== vosGeneration) return;
    const trimmed = trimSilence(decoded.pcm, decoded.sampleRate);
    if (trimmed.durationMs < 1) {
        vosProcessingFile = false;
        renderHistory();
        setStatus("Za cicho — plik nie zawiera słyszalnego dźwięku", "info");
        return;
    }
    // drabinka 1.3.1: cap pliku = cap podlogi plikowej (rung 12k) dla
    // budzetu linii: szept 8 720 ms, duo 4 340 ms, trio/telepatia 2 880 ms,
    // N>=4 1 420 ms. Dluzszy plik jest przycinany do tego capu — plik idzie
    // wylacznie Opusem po rungach [24k, 12k] (C2 nigdy planowanym wynikiem)
    const voiceTargets = mcVoiceTargets(c).targets;
    const fileN = voiceTargets.length;
    const vosMode = fileN >= 2 ? "multi" : "solo";
    const vosCapMs = fileN > 0
        ? voiceFileCapMs(voiceBudgetBytes(vosBudgetLines(fileN, voiceTargets)))
        : vosMode === "multi" ? VOICE_HARD_STOP_MS : VOICE_HARD_STOP_SOLO_MS;
    const capped = cutVoiceCap(trimmed.pcm, decoded.sampleRate, vosMode, vosCapMs);
    if (capped.pcm.length < voiceMinimumSamples(decoded.sampleRate)) {
        vosProcessingFile = false;
        renderHistory();
        setStatus(VOICE_SHORT_OR_INCOMPLETE, "error");
        return;
    }
    const durationMs = Math.min(
        Math.round((capped.pcm.length / decoded.sampleRate) * 1000),
        vosCapMs
    );
    // enkod Opus dla pliku czysto z WASM (bez real-time). drabinka 1.3.1:
    // plik po rungach [24k, 12k] z profilem AUDIO (app 1); awaria enkodera
    // rungu = zejscie na rung 12k; gdy padnie i 12k, diet zostaje null —
    // terminal C2 3200 probuje wysylka lancuchem
    let webm: Uint8Array | null = null;
    let encodedDiet: Uint8Array | null = null;
    const fileEligible = fileN > 0 && voiceTargets.some((t) => ((t.machine?.peerCaps ?? 0) & 0x20) !== 0);
    const fileRungBps = fileEligible
        ? bestFileOpusRung(voiceBudgetBytes(vosBudgetLines(fileN, voiceTargets)), durationMs)
        : null;
    if (fileRungBps !== null) {
        const startIdx = VOICE_OPUS_FILE_RUNGS.indexOf(fileRungBps);
        for (const bps of VOICE_OPUS_FILE_RUNGS.slice(startIdx)) {
            try {
                const tryWebm = await vos.encodeOpusWebm(capped.pcm, decoded.sampleRate, bps, 1);
                const tryDiet = dietFromWebm(tryWebm);
                if (tryDiet) {
                    webm = tryWebm;
                    encodedDiet = tryDiet;
                    break;
                }
            } catch (err) {
                console.error("arkszept vos file opus rung error:", err);
            }
        }
        if (!encodedDiet && (!characterOperationCurrent(operation) || generation !== vosGeneration)) return;
    }
    if (!characterOperationCurrent(operation) || generation !== vosGeneration) return;
    vosProcessingFile = false;
    vosPreview = {
        pcm: capped.pcm,
        sampleRate: decoded.sampleRate,
        durationMs,
        diet: encodedDiet,
        caption: "",
        revision: 0,
        sourceName: "z pliku: " + name,
        cut: capped.cut,
        cutToMs: vosCapMs,
    };
    settingsOpen = false;
    helpOpen = false;
    ttlMenuOpen = false;
    sasViewOpen = false;
    pickerOpen = false;
    iosAbort(); // K2: podglad VoS wzajemnie rozlaczny z podgladem IoS
    renderPicker();
    renderHistory();
    setStatus("");
}

// podglad glosowki (UI-v3 pkt 8): odtwarzacz zdekodowanej wiadomosci,
// caption z licznikiem bajtow, jakosc, lista odbiorcow, Wyslij/Anuluj
function renderVosPreview(): void {
    if (!ui) return;
    // fala 4.0.21: stan przetwarzania pliku audio widoczny od razu po picku
    // (dekod + trim + Opus trwaja sekundy — UI wczesniej milczalo)
    if (vosProcessingFile) {
        const pv = document.createElement("div");
        pv.className = "arkszept-vos-preview";
        pv.setAttribute("aria-busy", "true");
        const ph = document.createElement("h3");
        ph.textContent = "Wiadomość głosowa — podgląd";
        pv.appendChild(ph);
        const note = document.createElement("div");
        note.className = "arkszept-vos-processing";
        note.setAttribute("role", "status");
        note.setAttribute("aria-live", "polite");
        note.setAttribute("aria-atomic", "true");
        note.textContent = "Przetwarzanie pliku audio…";
        pv.appendChild(note);
        ui.history.appendChild(pv);
        return;
    }
    if (!vosPreview) return;
    const plan = vosPreviewPlan();
    const view = document.createElement("div");
    view.className = "arkszept-vos-preview";

    const h = document.createElement("h3");
    h.textContent = "Wiadomość głosowa — podgląd";
    view.appendChild(h);

    // U4c: zrodlo (plik) + notka o twardym cieciu do 10 s
    if (vosPreview.sourceName) {
        const src = document.createElement("div");
        src.className = "arkszept-vos-source";
        src.textContent = vosPreview.sourceName;
        view.appendChild(src);
    }
    if (vosPreview.cut) {
        const cut = document.createElement("div");
        cut.className = "arkszept-vos-cut";
        const cutSec = Math.round((vosPreview.cutToMs ?? VOICE_HARD_STOP_MS) / 1000);
        cut.textContent = "Nagranie przycięte do " + cutSec + " s (maksymalny czas)";
        view.appendChild(cut);
    }

    const sec = (vosPreview.durationMs / 1000).toFixed(1).replace(".", ",");
    const meta = document.createElement("div");
    meta.className = "arkszept-vos-meta";
    const qualities = plan.variants.map((v) => CODEC_LABELS[v.codecId] || "?");
    meta.textContent =
        sec + " s · jakość: " + (qualities.length ? [...new Set(qualities)].join(" + ") : "—");
    view.appendChild(meta);

    // odslych per wariant (przy rozszczepieniu multicastu oba, 16.6 pkt 6)
    for (const v of plan.variants) {
        const codecName = v.codecId === 6 ? "Opus" : "Codec2";
        const play = makeButton(
            "popup-btn popup-btn--control popup-btn--solid arkszept-vos-play",
            plan.variants.length > 1 ? "Odtwórz (" + codecName + ")" : "Odtwórz",
            "Odsłuch zdekodowanej wiadomości — dokładnie to usłyszy odbiorca"
        );
        play.addEventListener("click", () => {
            // fala 4.0.21: busy na czas enkodu + dekodu odsłuchu
            play.classList.add("arkszept-busy");
            play.disabled = true;
            void vosPreviewPlay(v.codecId).finally(() => {
                play.classList.remove("arkszept-busy");
                play.disabled = false;
            });
        });
        view.appendChild(play);
    }

    const capLabel = document.createElement("label");
    capLabel.className = "arkszept-vos-caplabel";
    capLabel.textContent = "Podpis (opcjonalny):";
    const capInput = document.createElement("input");
    setRenderFocusKey(capInput, "vos-caption");
    capInput.className = "popup-input popup-input--control arkszept-vos-caption";
    capInput.value = vosPreview.caption;
    capInput.placeholder = "np. atakujemy o świcie";
    const capCount = document.createElement("span");
    capCount.className = "arkszept-vos-capcount";
    const updateCapCount = () => {
        const bytes = new TextEncoder().encode(capInput.value).length;
        capCount.textContent = bytes + "/100 B";
        capCount.classList.toggle("arkszept-danger-text", bytes > 100);
    };
    updateCapCount();
    const captionOwner = vosPreview;
    capInput.addEventListener("input", () => {
        // Odłączone pole należy do starego podglądu i nie może zmienić nowszego szkicu.
        if (vosPreview !== captionOwner) return;
        captionOwner.caption = capInput.value;
        captionOwner.revision += 1;
        updateCapCount();
        renderHistory(); // przeliczenie wariantow (caption je budzet)
    });
    capLabel.appendChild(capInput);
    capLabel.appendChild(capCount);
    view.appendChild(capLabel);

    const rec = document.createElement("div");
    rec.className = "arkszept-vos-recipients";
    // v4.0.1: etykieta per wariant — "Do: Kefir: 3200C, 2 linie · ..." (plan
    // zbiorczy pkt 2): odbiorcy grupowani wg kodeka, per grupa kodek + liczba
    // linii budzetu; warianty laczymy " · ", zeby przy rozjazdach bylo jasne,
    // kto dostaje jaka jakosc (meta zbiorcza "jakość: ..." zostaje).
    const perVariant = plan.variants.map(
        (v) =>
            v.names.join(", ") +
            ": " +
            (CODEC_LABELS[v.codecId] || "?") +
            " (" +
            plan.lines +
            " " +
            voiceLinesWord(plan.lines) +
            ")"
    );
    rec.textContent = "Do: " + (perVariant.join(" · ") || "—");
    view.appendChild(rec);
    if (plan.skipped.length) {
        const sk = document.createElement("div");
        sk.className = "arkszept-vos-skipped";
        sk.textContent =
            "Pominięto: " + plan.skipped.map((s) => s.name + " (" + humanizeSealReason(s.reason) + ")").join(", ");
        view.appendChild(sk);
    }

    const row = document.createElement("div");
    row.className = "arkszept-row";
    const send = makeButton("popup-btn popup-btn--control popup-btn--solid arkszept-vos-send", "Wyślij", "Wyślij wiadomość głosową do wskazanych odbiorców");
    send.disabled = new TextEncoder().encode(vosPreview.caption).length > 100 || plan.variants.length === 0;
    send.addEventListener("click", () => {
        // fala 4.0.21: busy na czas enkodu per wariant (feedback)
        send.classList.add("arkszept-busy");
        send.disabled = true;
        void sendVosPreview().finally(() => {
            send.classList.remove("arkszept-busy");
            send.disabled = false;
        });
    });
    const cancel = makeButton("popup-btn popup-btn--control popup-btn--ghost arkszept-vos-cancel", "Anuluj", "Porzuć nagranie");
    cancel.addEventListener("click", () => cancelVosPreview());
    row.appendChild(send);
    row.appendChild(cancel);
    view.appendChild(row);

    ui.history.appendChild(view);
}

// ---------------------------------------------------------------------------
// U4b: odtwarzanie glosowek (pkt. 16.7)
// ---------------------------------------------------------------------------

async function vosPlayEntry(c: Contact, e: HistoryEntry, generation: number): Promise<void> {
    if (!e.voice || generation !== vosPlaybackGeneration) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    try {
        if (e.voice.codecId === 6) {
            await playDietBits(e.voice.bitstream);
        } else {
            const pcm = await vos.decodeCodec2(e.voice.bitstream, e.voice.codecId);
            if (!characterOperationCurrent(operation) || generation !== vosPlaybackGeneration) return;
            await vos.playPcm(pcm, 8000);
        }
    } catch (err) {
        if (!characterOperationCurrent(operation) || generation !== vosPlaybackGeneration) return;
        if (err && (err as { code?: unknown }).code === "ASK_AUDIO_AUTOPLAY_BLOCKED") {
            setStatus("Dźwięk automatyczny wstrzymany — kliknij „Odtwórz ponownie” przy wiadomości głosowej", "info");
        } else {
            console.error("arkszept vos play error:", err);
            setStatus("Błąd odtwarzania wiadomości głosowej", "error");
        }
    }
}

async function vosPump(): Promise<void> {
    if (vosPlaying) return;
    const generation = vosPlaybackGeneration;
    const next = vosQueue.shift();
    if (!next) return;
    vosPlaying = true;
    try {
        await vosPlayEntry(next.c, next.e, generation);
    } finally {
        // Stary finally nie moze zdjac busy ani uruchomic elementow nowej kolejki.
        if (generation !== vosPlaybackGeneration) return;
        vosPlaying = false;
        // fala 4.0.21: zdejmij busy ze wszystkich replay (wpis odegrany)
        if (ui) {
            ui.root.querySelectorAll(".arkszept-vos-replay.arkszept-busy").forEach((b) => {
                b.classList.remove("arkszept-busy");
                (b as HTMLButtonElement).disabled = false;
            });
        }
    }
    if (generation === vosPlaybackGeneration) void vosPump();
}

// autoplay: toggle w ustawieniach (domyslnie ON) + wyciszenie per kontakt;
// ponad cap 4 -> odrzut z wpisem (anty-spam); replay reczny omija cap
function vosEnqueue(c: Contact, e: HistoryEntry, manual: boolean): void {
    if (manual) {
        vosQueue.push({ c, e });
        void vosPump();
        return;
    }
    if (c.voiceMuted) return;
    if (!loadVoiceAutoplay()) return;
    // cap 4 liczy grajaca + czekajace (anty-spam od sparowanego kontaktu)
    if (vosQueue.length + (vosPlaying ? 1 : 0) >= VOS_QUEUE_CAP) {
        appendHistory(c, {
            ts: Date.now(),
            dir: "info",
            kind: "info",
            text: "Wiadomość głosowa pominięta — kolejka odtwarzania pełna (maks. 4 naraz)",
        });
        return;
    }
    vosQueue.push({ c, e });
    void vosPump();
}

// wipe obejmuje glos (korekta 2026-09-19): wpisy z historii znikaja jak
// kazde inne + kolejka odtwarzania kontaktu czyszczona natychmiast
function vosPurgeContact(name: string): void {
    for (let i = vosQueue.length - 1; i >= 0; i--) {
        if (vosQueue[i].c.name === name) vosQueue.splice(i, 1);
    }
}

// porzucenie nagrywania/podgladu bez wysylki (przelaczenie rozmowy,
// otwarcie innego widoku modalnego)
function vosAbort(): void {
    if (!vosRecording && !vosPreview && !vosStartPending && !vosStopPending && !vosProcessingFile) return;
    const wasRecording = !!(vosRecording || vosStartPending || vosStopPending);
    const shouldAbortAdapter = wasRecording;
    vosGeneration += 1;
    if (vosStartPending && vosStartPending.watchdog > 0) {
        window.clearTimeout(vosStartPending.watchdog);
    }
    vosStartPending = null;
    vosStopPending = null;
    if (vosRecording) {
        window.clearInterval(vosRecording.tickTimer);
        window.clearTimeout(vosRecording.stopTimer);
        vosRecording = null;
    }
    if (shouldAbortAdapter) {
        try {
            const pending = vos.abort ? vos.abort() : vos.stop();
            void pending.catch(() => undefined);
        } catch {
            // adapter jest juz zamkniety albo odrzucil przerwanie synchronicznie
        }
    }
    vosPreview = null;
    vosProcessingFile = false; // fala 4.0.21: stan posredni tez czyscimy
    if (wasRecording) {
        renderVosRecIndicator();
        setStatus("Nagrywanie przerwane", "info");
    }
    updateControlsEnabled();
}

// ---------------------------------------------------------------------------
// U7c: emoji picker (czyste UI - wstawia na kursorze, NIGDY nie wysyla;
// W32: warstwa overlay w emojiHost - wzorzec menu-host; wzajemnie
// rozlaczna z pickerem Do:, menu i dropdownem nosnika)
// ---------------------------------------------------------------------------

let emojiOpen = false;
let emojiQuery = "";
const LS_EMOJI_RECENT_KEY = "arkszept.emoji_recent";
// Twardy limit LRU obowiazuje takze dla danych odczytanych z zewnetrznego storage.
const EMOJI_RECENT_MAX = 16;
const EMOJI_RECENT_KNOWN = new Set(EMOJI_ALL.map((item) => item.ch));

function normalizeEmojiRecent(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of value) {
        if (typeof item !== "string" || !EMOJI_RECENT_KNOWN.has(item) || seen.has(item)) continue;
        seen.add(item);
        result.push(item);
        if (result.length === EMOJI_RECENT_MAX) break;
    }
    return result;
}

function loadEmojiRecent(): string[] {
    try {
        const raw = localStorage.getItem(LS_EMOJI_RECENT_KEY);
        return normalizeEmojiRecent(raw ? JSON.parse(raw) : []);
    } catch {
        return [];
    }
}

async function pushEmojiRecent(ch: string): Promise<boolean> {
    const list = normalizeEmojiRecent([ch, ...loadEmojiRecent()]);
    return checkedStorage.set(LS_EMOJI_RECENT_KEY, JSON.stringify(list));
}

function toggleEmojiPanel(): void {
    if (!emojiOpen && !activeContact()) return;
    emojiOpen = !emojiOpen;
    emojiQuery = "";
    if (emojiOpen) {
        // wzajemnie rozlaczny z pickerem Do:, menu i dropdownem nosnika
        pickerOpen = false;
        menuOpen = false;
        bearerMenuOpen = false;
        renderMenu();
    }
    renderPicker();
}

function emojiInsert(ch: string): void {
    if (!ui) return;
    const ta = ui.textarea;
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? ta.value.length;
    ta.value = ta.value.slice(0, start) + ch + ta.value.slice(end);
    noteDraftInput();
    const pos = start + ch.length;
    ta.setSelectionRange(pos, pos);
    ta.focus();
    void (async () => {
        const saved = await pushEmojiRecent(ch);
        if (!saved) setStatus("Emoji wstawione, ale nie zapisano historii ostatnio używanych emoji", "error");
    })();
    autoGrowTextarea();
    updateControlsEnabled(); // licznik linii liczy bajty (emoji = 4 B)
    renderPicker(); // sekcja ostatnich sie przelicza
}

function renderEmojiPanel(): void {
    if (!ui || !emojiOpen || !activeContact()) return;
    const current = ui;
    const panel = document.createElement("div");
    panel.className = "arkszept-emoji-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Wstaw emoji");
    panel.setAttribute("aria-modal", "false");
    const description = document.createElement("div");
    description.className = "arkszept-sr-only";
    description.id = "arkszept-emoji-description";
    description.textContent = "Wyszukaj lub wybierz emoji do wstawienia do wiadomości.";
    panel.setAttribute("aria-describedby", description.id);
    panel.appendChild(description);

    const search = document.createElement("input");
    setRenderFocusKey(search, "emoji-search");
    search.className = "popup-input popup-input--control arkszept-emoji-search";
    search.placeholder = "Szukaj emoji…";
    search.setAttribute("aria-label", "Szukaj emoji");
    search.value = emojiQuery;
    search.addEventListener("input", () => {
        emojiQuery = search.value;
        renderPicker();
    });
    panel.appendChild(search);

    const makeItem = (ch: string, name: string, recent = false) => {
        const b = makeButton("arkszept-emoji-item", ch, name);
        setRenderFocusKey(b, (recent ? "emoji-recent:" : "emoji-item:") + ch);
        b.addEventListener("click", () => emojiInsert(ch));
        return b;
    };

    const q = emojiQuery.trim().toLowerCase();
    const recent = loadEmojiRecent();
    if (!q && recent.length > 0) {
        const rec = document.createElement("div");
        rec.className = "arkszept-emoji-recent";
        for (const ch of recent) rec.appendChild(makeItem(ch, ch, true));
        panel.appendChild(rec);
    }

    const grid = document.createElement("div");
    grid.className = "arkszept-emoji-grid";
    for (const section of EMOJI_SECTIONS) {
        const items = q
            ? section.items.filter((i) => i.name.toLowerCase().includes(q))
            : section.items;
        if (items.length === 0) continue;
        const head = document.createElement("div");
        head.className = "arkszept-emoji-head";
        head.textContent = section.name;
        grid.appendChild(head);
        const row = document.createElement("div");
        row.className = "arkszept-emoji-row";
        for (const i of items) row.appendChild(makeItem(i.ch, i.name));
        grid.appendChild(row);
    }
    panel.appendChild(grid);
    // W32: kotwica nad przyciskiem emoji; liczone od swiezych rectow
    // przy kazdym renderze (autoGrow textarei, resize okna) - host ma
    // inset:0 w root, wiec rect hosta = rect roota.
    // 4.0.15a: pomiar PO doklejeniu panelu - pusty host chowa regula
    // .arkszept-root>div:empty{display:none} (rect 0x0, kotwica clampowala
    // do 0 i panel ladowal w rogu zamiast nad przyciskiem; e2e W32)
    ui.emojiHost.appendChild(panel);
    positionEmojiPanel();
}

function positionEmojiPanel(): void {
    if (!ui || !emojiOpen) return;
    const panel = ui.emojiHost.querySelector(".arkszept-emoji-panel") as HTMLElement | null;
    if (!panel) return;
    if (!ui.toolEmoji.isConnected) {
        emojiOpen = false;
        renderPicker();
        return;
    }
    const hostRect = ui.emojiHost.getBoundingClientRect();
    const btnRect = ui.toolEmoji.getBoundingClientRect();
    if (btnRect.bottom < hostRect.top || btnRect.top > hostRect.bottom) {
        emojiOpen = false;
        renderPicker();
        return;
    }
    const spaceAbove = btnRect.top - hostRect.top - 8;
    if (spaceAbove < 96) {
        emojiOpen = false;
        renderPicker();
        return;
    }
    const panelW = panel.offsetWidth || 240;
    panel.style.maxWidth = Math.max(0, hostRect.width - 8) + "px";
    const maxLeft = Math.max(4, hostRect.width - panelW - 4);
    const left = Math.min(Math.max(4, btnRect.left - hostRect.left), maxLeft);
    panel.style.left = left + "px";
    panel.style.maxHeight = Math.min(176, spaceAbove) + "px";
    panel.style.bottom = Math.max(0, hostRect.bottom - btnRect.top + 4) + "px";
}

// ---------------------------------------------------------------------------
// U5: IoS — zalaczanie obrazow, podglad, cooldown (spec pkt. 15)
// ---------------------------------------------------------------------------

type IosPreview = {
    decoded: IosDecoded;
    encoded: Uint8Array;
    format: number; // na drut idzie wynik kompresji (I5 wg caps bit2 peera)
    width: number;
    height: number;
    quality: number;
    maxDim: number;
    caption: string;
    lines: number;
    gray: boolean; // A3 (1a): enkod w skali szarosci
    provisional?: boolean; // 7K-B1: natywny WebP rung-0 publikowany przed finalna drabinka AVIF
    generation: number;
    revision: number;
};
let iosPreview: IosPreview | null = null;
// fala B4: jawna maszyna stanow podgladu obrazu (ios_state.js) — zrodlo
// prawdy o stanie; iosPreview/iosEncoding zostaja jako lustro dla
// istniejacych odwolan (K2, Escape, renderHistory), synchronizowane po
// kazdej tranzycji przez iosSyncMirror().
const iosSt = createIosPreviewState();
function iosSyncMirror(): void {
    iosPreview = iosSt.preview;
    iosEncoding = iosSt.encoding;
}

// Jedna bramka dla wszystkich kontynuacji IoS. Generacja odrzuca stare
// przetwarzanie, a operacja wiąże je z kontaktem, postacią i uruchomieniem.
function iosOperationCurrent(gen: number, operation: CharacterOperation | null): boolean {
    return iosSt.generation === gen && characterOperationCurrent(operation);
}

// Jedna bramka gotowosci dla kontrolki i samej wysylki. Podpis nigdy nie
// zastepuje finalnych bajtow, aktualnej wersji, odbiorcy ani szyfrowania.
function iosSendOperation(): CharacterOperation | null {
    if (!apiRef || !ui || !iosPreview || !iosSt.canSend()) return null;
    const c = activeContact();
    if (!c || !c.encryptOut) return null;
    const bearer = bearerOf(c);
    if (bearer !== "szept" && bearer !== "telepatia") return null;
    return captureCharacterOperation(c);
}

function iosSendDisabled(owner: IosPreview | null): boolean {
    if (!owner || iosPreview !== owner || iosSt.preview !== owner || !iosSendOperation()) return true;
    return new TextEncoder().encode(owner.caption).length > 100 || iosCooldownLeft() > 0;
}

let iosCooldownTimer: number | null = null;

function iosCooldownLeft(): number {
    let raw: string | null = null;
    try {
        raw = localStorage.getItem(IOS_COOLDOWN_LS_KEY);
    } catch {
        return 0;
    }
    return cooldownRemaining(Date.now(), raw);
}

// timestamp PRZED pierwszym fragmentem (decyzja 28: reload nie resetuje)
async function iosCooldownStart(): Promise<boolean> {
    return checkedStorage.set(IOS_COOLDOWN_LS_KEY, String(Date.now()));
}

// V6 (spec 16.3, v1.8): cooldown wiadomosci glosowej 120 s — globalny
// (mic + file, jeden licznik), persist w LS jak IoS; .src zapamietuje
// zrodlo ostatniej wysylki (informacyjnie, do diagnostyki)
const VOS_COOLDOWN_LS_KEY = "arkszept.v3.vos.cooldown";
const VOS_COOLDOWN_SRC_LS_KEY = "arkszept.v3.vos.cooldown.src";
let vosCooldownTimer: number | null = null;

function vosCooldownLeft(): number {
    let raw: string | null = null;
    try {
        raw = localStorage.getItem(VOS_COOLDOWN_LS_KEY);
    } catch {
        return 0;
    }
    return cooldownRemaining(Date.now(), raw);
}

// start dopiero PO pierwszej udanej nodze wysylki (spec 16.3 V6)
async function vosCooldownStart(src: string): Promise<boolean> {
    const srcSaved = await checkedStorage.set(VOS_COOLDOWN_SRC_LS_KEY, src);
    if (!srcSaved) return false;
    return checkedStorage.set(VOS_COOLDOWN_LS_KEY, String(Date.now()));
}

function imageLabelText(width: number, height: number, caption: string): string {
    return "obraz (" + width + "×" + height + ")" + (caption ? " — " + caption : "");
}

// gate kontrolki IoS: disabled Z POWODEM (jak VoS); cooldown z odliczaniem
function renderImgGate(): void {
    if (!ui) return;
    const c = activeContact();
    const paired = !!(c && c.machine.state === "sparowany" && c.machine.session.active);
    const capsOk = !!(c && (c.machine.peerCaps & 2) !== 0);
    const tele = !!(c && bearerOf(c) === "telepatia");
    const left = iosCooldownLeft();
    const btn = ui.imgBtn;
    if (vosRecording) {
        // 4.0.11: wybor obrazu abortowal nagrywanie (K2) - blokada
        btn.disabled = true;
        btn.title = "Obrazy — dostępne po zakończeniu nagrywania";
    } else if (!paired) {
        btn.disabled = true;
        btn.title = "Obrazy — sparuj najpierw";
    } else if (!capsOk) {
        btn.disabled = true;
        btn.title = "Rozmówca ma starszą wersję pluginu bez obrazów — sparujcie się ponownie po aktualizacji";
    } else if (c && !c.encryptOut) {
        // U7a: interlock - obrazy to ramki szyfrowane
        btn.disabled = true;
        btn.title = "Obrazy wymagają szyfrowania — włącz „Szyfruj szepty”";
    } else if (tele) {
        // 1f: IoS przez telepatię dozwolony - drabinka capuje do 2 linii
        btn.disabled = busy;
        btn.title = "Przez telepatię: max 2 linie";
    } else if (left > 0) {
        btn.disabled = true;
        const s = Math.ceil(left / 1000);
        btn.title = "Kolejny obraz za " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    } else {
        btn.disabled = busy;
        btn.title = "Wyślij obraz";
    }
    // odliczanie na ikonie (UI-v3 pkt 7): "1:47" przy aktywnym cooldownie
    const cd = btn.querySelector(".arkszept-img-cd");
    if (cd) cd.textContent = left > 0
        ? Math.floor(Math.ceil(left / 1000) / 60) + ":" + String(Math.ceil(left / 1000) % 60).padStart(2, "0")
        : "";
    if (left > 0 && iosCooldownTimer === null) {
        iosCooldownTimer = window.setInterval(() => {
            if (iosCooldownLeft() <= 0 && iosCooldownTimer !== null) {
                window.clearInterval(iosCooldownTimer);
                iosCooldownTimer = null;
            }
            renderImgGate();
        }, 1000);
    }
}

// wejscie z pliku albo schowka: dekodowanie -> drabinka -> podglad
function iosLimitStatus(err: unknown): string | null {
    const code = (err as { code?: string } | null)?.code;
    if (code === "IOS_INPUT_EMPTY") return "Plik obrazu jest pusty";
    if (code === "IOS_INPUT_TOO_LARGE") return "Obraz jest za duży — maksymalny rozmiar pliku to 32 MiB";
    if (code === "IOS_DIMENSIONS_TOO_LARGE" || code === "IOS_PIXELS_TOO_LARGE") {
        return "Obraz ma zbyt duże wymiary — maksymalnie 16 Mpx";
    }
    if (code === "IOS_RUNG_TIMEOUT") return "Przetwarzanie obrazu trwało zbyt długo — wybierz mniejszy obraz";
    return null;
}

async function iosProcessBytes(bytes: Uint8Array): Promise<void> {
    if (!apiRef || !ui) return;
    const c = activeContact();
    if (!c) return;
    try {
        validateImageInputBytes(bytes.byteLength);
    } catch (err) {
        setStatus(iosLimitStatus(err) || "Nieprawidłowy plik obrazu", "error");
        return;
    }
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    if (!c.encryptOut) {
        // U7a: interlock (defense w glebokosci ponad disabled kontrolki)
        setStatus("Obrazy wymagają szyfrowania — włącz „Szyfruj szepty”", "error");
        return;
    }
    // fala B4: nowy pick ZAWSZE wygrywa — stara drabinka uniewazniona
    // (koniec milczacych odrzutow, RED run 41439426331); licznik generacji
    // odrzuci sieroty, gdyby stara drabinka probowala cos opublikowac.
    const pickedAwayPreview = iosPreview;
    const gen = iosSt.beginPick();
    iosSyncMirror();
    renderHistory();
    await paintYield(); // placeholder musi zdążyć się namalować przed dekodem
    if (!iosOperationCurrent(gen, operation)) return;
    let decoded: IosDecoded;
    try {
        decoded = await withIosTimeout(ios.decodeImage(bytes), IOS_DECODE_TIMEOUT_MS);
        validateDecodedImage(decoded);
    } catch (err) {
        if (!iosOperationCurrent(gen, operation)) return;
        console.error("arkszept ios decode error:", err);
        iosSt.fail(gen);
        iosSyncMirror();
        clearIosPreviewUrl(pickedAwayPreview);
        renderHistory();
        setStatus(iosLimitStatus(err) || "Format nieobsługiwany — nie da się zdekodować obrazu", "error");
        return;
    }
    if (!iosOperationCurrent(gen, operation)) return;
    // I5: format na drucie wg caps bit2 peera (1 -> AVIF, 0 -> WebP)
    const format = (c.machine.peerCaps & 4) !== 0 ? IMAGE_FORMAT_AVIF : IMAGE_FORMAT_WEBP;
    // A3 (1a): skala szarosci wg persistu per postac; drabinka .gray/.color
    const gray = loadIosGray();
    const allPresets = IOS_PRESETS[format === IMAGE_FORMAT_AVIF ? "avif" : "webp"][gray ? "gray" : "color"];
    // 7K-B1: natychmiastowy pierwszy rung — zanim wystartuje drabinka
    // AVIF (ravif WASM = sekundy blokady main thread, szczegolnie
    // WebKitGTK), publikujemy natywny WebP (canvas.toBlob, ~0,1 s) jako
    // PROWIZORKE. Szczera etykieta: format=WebP + provisional=true;
    // wysylka zablokowana guardem iosEncoding do konca enkodu (sendIosPreview).
    if (format === IMAGE_FORMAT_AVIF) {
        try {
            const quick = await withIosTimeout(
                ios.encodeImage(decoded, 480, 30, IMAGE_FORMAT_WEBP, gray), IOS_RUNG_TIMEOUT_MS);
            if (!iosOperationCurrent(gen, operation)) return;
            const qScale = Math.min(1, 480 / Math.max(decoded.width, decoded.height));
            const provisionalPublished = iosSt.publishProvisional(gen, {
                decoded,
                encoded: quick,
                format: IMAGE_FORMAT_WEBP,
                width: Math.max(1, Math.round(decoded.width * qScale)),
                height: Math.max(1, Math.round(decoded.height * qScale)),
                quality: 30,
                maxDim: 480,
                caption: "",
                lines: imageWireLines(quick.length, 0, loadTtlSec(c.name) !== null),
                gray,
                provisional: true,
            });
            if (!provisionalPublished) return;
            iosSyncMirror();
            clearIosPreviewUrl(pickedAwayPreview);
            renderHistory(); // prowizorka widoczna od razu
        } catch (err) {
            // Timeout konczy cala operacje: nie wolno uruchomic kolejnego enkodu
            // rownolegle z nadal rozstrzyganym szybkim podgladem.
            if ((err as { code?: string } | null)?.code === "IOS_RUNG_TIMEOUT") {
                if (!iosOperationCurrent(gen, operation)) return;
                iosSt.fail(gen);
                iosSyncMirror();
                clearIosPreviewUrl(pickedAwayPreview);
                renderHistory();
                setStatus(iosLimitStatus(err) || "Przetwarzanie obrazu trwało zbyt długo", "error");
                return;
            }
            // Inny blad prowizorki nie blokuje wlasciwej drabinki.
        }
    }
    // 7K-B1: adaptacyjny start — wolny enkoder (avg > 1200 ms) pomija
    // rungi > 640 px; pierwszy pomiar zawsze od pelnej drabinki.
    let presets = allPresets;
    const speed = iosSpeed[format];
    if (speed && speed.n > 0 && speed.avg > 1200) {
        const idx = allPresets.findIndex((preset: number[]) => preset[0] <= 640);
        if (idx > 0) presets = allPresets.slice(idx);
    }
    const capLen = 0; // caption dopiero w podgladzie; budzet liczony z zapasem
    const timed = loadTtlSec(c.name) !== null;
    const teleCap = bearerOf(c) === "telepatia"; // 1f: IoS tele dozwolony, cap 2 linie
    const lineCap = teleCap ? TELEPATHY_MAX_LINES : 6;
    let chosen: { encoded: Uint8Array; maxDim: number; quality: number } | null = null;
    try {
        chosen = await runIosLadder({
            presets,
            captionBytes: capLen,
            timed,
            lineCap,
            encodeRung: async (maxDim, quality) => {
                // oddech między rungami: stan widoczny, wątek nie zamrożony
                await paintYield();
                if (!iosOperationCurrent(gen, operation)) throw new Error("Operacja obrazu nieaktualna");
                const t0 = Date.now();
                const encoded = await ios.encodeImage(decoded, maxDim, quality, format, gray);
                if (!iosOperationCurrent(gen, operation)) throw new Error("Operacja obrazu nieaktualna");
                const dt = Date.now() - t0;
                speed.avg = (speed.avg * speed.n + dt) / (speed.n + 1);
                speed.n += 1;
                return encoded;
            },
        });
    } catch (err) {
        if (!iosOperationCurrent(gen, operation)) return;
        console.error("arkszept ios encode error:", err);
        iosSt.fail(gen);
        iosSyncMirror();
        clearIosPreviewUrl(pickedAwayPreview);
        renderHistory();
        setStatus(iosLimitStatus(err) || "Błąd kompresji obrazu", "error");
        return;
    }
    if (!iosOperationCurrent(gen, operation)) return;
    if (!chosen) {
        iosSt.fail(gen);
        iosSyncMirror();
        clearIosPreviewUrl(pickedAwayPreview);
        renderHistory();
        setStatus("Obraz jest za duży — nie mieści się w limicie nawet po kompresji", "error");
        return;
    }
    if (!iosOperationCurrent(gen, operation)) return;
    const scale = Math.min(1, chosen.maxDim / Math.max(decoded.width, decoded.height));
    // fala B6 (lustro www 1.5.16): final przejmuje podpis z prowizorki —
    // na wolnej drabince AVIF uzytkownik wpisuje podpis na prowizorce,
    // a final z pustym captionem ja nadpisywal i kasowal tekst (RED: e2e
    // image 03, lane firefox×firefox CI run 41562347927).
    const capCarry = iosPreview && iosPreview.provisional ? iosPreview.caption : "";
    const previousPreview = iosPreview;
    const published = iosSt.publishFinal(gen, {
        decoded,
        encoded: chosen.encoded,
        format,
        width: Math.max(1, Math.round(decoded.width * scale)),
        height: Math.max(1, Math.round(decoded.height * scale)),
        quality: chosen.quality,
        maxDim: chosen.maxDim,
        caption: capCarry,
        lines: imageWireLines(chosen.encoded.length, capLen, timed),
        gray,
    });
    if (!published) {
        if (!iosOperationCurrent(gen, operation)) return;
        iosSt.fail(gen);
        iosSyncMirror();
        clearIosPreviewUrl(pickedAwayPreview);
        renderHistory();
        setStatus("Błąd kompresji obrazu", "error");
        return;
    }
    clearIosPreviewUrl(previousPreview);
    iosSyncMirror();
    settingsOpen = false;
    helpOpen = false;
    ttlMenuOpen = false;
    sasViewOpen = false;
    pickerOpen = false;
    vosAbort(); // K2: podglad IoS wzajemnie rozlaczny z podgladem/nagrywaniem VoS
    renderPicker();
    renderHistory();
    setStatus("");
}

async function iosPickFile(): Promise<void> {
    if (!ui) return;
    const inp = ui.root.querySelector(".arkszept-img-input") as HTMLInputElement | null;
    if (!inp) return;
    inp.value = "";
    inp.click();
}

async function iosProcessPickedFile(file: File): Promise<void> {
    const generation = ++iosFileReadGeneration;
    const bytes = await readFileForCharacter(file, () => generation === iosFileReadGeneration);
    if (!bytes || generation !== iosFileReadGeneration) return;
    await iosProcessBytes(bytes);
}

async function iosOnFilePicked(inp: HTMLInputElement): Promise<void> {
    const f = inp.files && inp.files[0];
    if (!f) return;
    await iosProcessPickedFile(f);
}

// ETA: ~0.65 s na linie (pomiar ToS); podglad pokazuje "N linii, ~X s"
function iosEta(lines: number): string {
    return "~" + Math.max(1, Math.round(lines * 0.65)) + " s";
}

// A3 (1a): przełączenie skali szarosci w podglądzie = ponowny przejazd
// drabinki z flaga gray; stary URL podgladu zwalniamy (F-4c)
async function iosReencodeGray(gray: boolean): Promise<void> {
    if (!iosPreview) return;
    const p = iosPreview;
    const c = activeContact();
    if (!c) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    const timed = loadTtlSec(c.name) !== null;
    const captionBytes = new TextEncoder().encode(p.caption).length;
    // Re-enkod zostawia stary final na ekranie, ale tylko bieżąca generacja
    // może publikować wynik i wykonywać skutki w globalnym UI.
    const gen = iosSt.beginGrayRecalc(gray);
    if (!gen) return; // ten sam cel w toku = no-op maszyny
    iosSyncMirror();
    renderHistory();
    await paintYield();
    if (!iosOperationCurrent(gen, operation)) return;
    const allPresets = IOS_PRESETS[p.format === IMAGE_FORMAT_AVIF ? "avif" : "webp"][gray ? "gray" : "color"];
    const speed = iosSpeed[p.format];
    // Re-enkod ZAWSZE pelna drabinka (ustal. 7 z testow live 2026-12-13):
    // ucinanie rungow > 640 px przy wolnym enkoderze (avg > 1200 ms, blok
    // w swiezym picku) psulo dobor — kolor 5 linii -> gray 3 -> powrot
    // koloru 3 zamiast 5.
    const presets = allPresets;
    const lineCap = bearerOf(c) === "telepatia" ? TELEPATHY_MAX_LINES : 6;
    let chosen: { encoded: Uint8Array; maxDim: number; quality: number } | null = null;
    try {
        chosen = await runIosLadder({
            presets,
            captionBytes,
            timed,
            lineCap,
            encodeRung: async (maxDim, quality) => {
                await paintYield();
                if (!iosOperationCurrent(gen, operation)) throw new Error("Operacja obrazu nieaktualna");
                const t0 = Date.now();
                const encoded = await ios.encodeImage(p.decoded, maxDim, quality, p.format, gray);
                if (!iosOperationCurrent(gen, operation)) throw new Error("Operacja obrazu nieaktualna");
                const dt = Date.now() - t0;
                speed.avg = (speed.avg * speed.n + dt) / (speed.n + 1);
                speed.n += 1;
                return encoded;
            },
        });
    } catch (err) {
        if (!iosOperationCurrent(gen, operation)) return;
        console.error("arkszept ios reencode error:", err);
        iosSt.fail(gen);
        iosSyncMirror();
        renderHistory();
        setStatus(iosLimitStatus(err) || "Błąd kompresji obrazu", "error");
        return;
    }
    if (!iosOperationCurrent(gen, operation)) return;
    if (!chosen) {
        iosSt.fail(gen);
        iosSyncMirror();
        renderHistory();
        setStatus("W tej skali obraz nie mieści się w limicie linii", "error");
        return;
    }
    const scale = Math.min(1, chosen.maxDim / Math.max(p.decoded.width, p.decoded.height));
    const published = iosSt.publishGray(gen, {
        ...p,
        encoded: chosen.encoded,
        quality: chosen.quality,
        maxDim: chosen.maxDim,
        width: Math.max(1, Math.round(p.decoded.width * scale)),
        height: Math.max(1, Math.round(p.decoded.height * scale)),
        lines: imageWireLines(chosen.encoded.length, captionBytes, timed),
        gray,
        provisional: undefined,
    });
    if (!published) {
        if (!iosOperationCurrent(gen, operation)) return;
        iosSt.fail(gen);
        iosSyncMirror();
        renderHistory();
        setStatus("Błąd kompresji obrazu", "error");
        return;
    }
    clearIosPreviewUrl(p);
    iosSyncMirror();
    vosAbort();
    if (!iosOperationCurrent(gen, operation)) return;
    const graySaved = await saveIosGray(gray);
    if (!iosOperationCurrent(gen, operation)) return;
    if (isWindowOpen() && ui) renderHistory();
    if (!graySaved) setStatus("Podgląd obrazu jest gotowy, ale nie zapisano ustawienia skali szarości", "error");
}

function renderIosPreview(): void {
    if (!ui) return;
    const c = activeContact();
    if (!c) return;
    const view = document.createElement("div");
    view.className = "arkszept-ios-preview";
    view.setAttribute("aria-busy", String(iosEncoding));
    // fala 4.0.21: podglad progresywny — stan enkodowania od razu po picku
    // (drabinka AVIF do 10 rungow, na firefoxie nawet minuty dla szumu).
    // 7K-B1: prowizorka WebP (rung-0) wygrywa z placeholderem — pokazujemy
    // ja, dopoki finalna drabinka AVIF nie podmieni podgladu.
    if (iosEncoding && !iosPreview) {
        view.classList.add("arkszept-ios-encoding");
        const eh = document.createElement("h3");
        eh.textContent = "Obraz — podgląd";
        view.appendChild(eh);
        const note = document.createElement("div");
        note.className = "arkszept-ios-encoding-note";
        note.setAttribute("role", "status");
        note.setAttribute("aria-live", "polite");
        note.setAttribute("aria-atomic", "true");
        note.textContent = IMG_NOTE_PROCESSING; // kontrakt B4 (po ludzku)
        view.appendChild(note);
        ui.history.appendChild(view);
        return;
    }
    if (!iosPreview) return;

    const h = document.createElement("h3");
    h.textContent = "Obraz — podgląd";
    view.appendChild(h);

    const img = document.createElement("img");
    img.className = "arkszept-ios-img";
    const urlOwner = iosPreview;
    const previewUrl = iosPreviewUrlFor(urlOwner);
    if (!previewUrl) return;
    img.src = previewUrl;
    const urlIsCurrent = () => {
        const held = iosPreviewUrl;
        return iosPreview === urlOwner && iosSt.preview === urlOwner &&
            !!held && held.owner === urlOwner && held.url === previewUrl && !held.released;
    };
    // Zdarzenie starego elementu może jedynie zwolnić własny, już
    // nieaktualny zasób. Nie wolno mu zmieniać nowszego podglądu.
    img.addEventListener("load", () => {
        if (!urlIsCurrent()) clearIosPreviewUrl(urlOwner);
    });
    img.addEventListener("error", () => {
        if (!urlIsCurrent()) clearIosPreviewUrl(urlOwner);
    });
    img.alt = "Podgląd obrazu po kompresji";
    view.appendChild(img);

    const meta = document.createElement("div");
    meta.className = "arkszept-ios-meta";
    // fala B4: etykieta z ios_state.js — jedno brzmienie w obu klientach;
    // final po kontrakcie «AVIF · W×H · jakość Q» (stary «px q» zostaje
    // tylko w etykiecie prowizorki)
    meta.textContent = imagePreviewLabel(iosPreview, iosPreview.lines, iosEta(iosPreview.lines));
    view.appendChild(meta);

    // fala B4: notka przetwarzania POD podgladem — prowizorka czeka na
    // final, re-enkod szarosci zostawia stary final z notka kontraktowa
    // (regresja 4.0.22 wyciszyla ja warunkiem iosEncoding && !iosPreview)
    if (iosEncoding) {
        const note = document.createElement("div");
        note.className = "arkszept-ios-encoding-note";
        note.setAttribute("role", "status");
        note.setAttribute("aria-live", "polite");
        note.setAttribute("aria-atomic", "true");
        note.textContent = iosSt.grayRecalc ? IMG_NOTE_GRAY : IMG_NOTE_PROCESSING;
        view.appendChild(note);
    }

    // A3 (1a): checkbox skali szarosci — przełączenie = re-enkod drabinki
    const grayRow = document.createElement("label");
    grayRow.className = "popup-check";
    const grayBox = document.createElement("input");
    setRenderFocusKey(grayBox, "ios-gray");
    grayBox.type = "checkbox";
    grayBox.className = "arkszept-ios-gray";
    // fala B5: w trakcie przeliczania checkbox pokazuje CEL, nie stary
    // final (inaczej po kliku wygląda odznaczony i każdy kolejny klik
    // restartował drabinkę — pętla bez końca na wolnym silniku)
    grayBox.checked = iosSt.grayRecalc ? iosSt.grayTarget === true : iosPreview.gray;
    grayBox.addEventListener("change", () => {
        void iosReencodeGray(grayBox.checked);
    });
    grayRow.appendChild(grayBox);
    grayRow.appendChild(document.createTextNode(" Wyślij w skali szarości"));
    view.appendChild(grayRow);

    const capLabel = document.createElement("label");
    capLabel.className = "arkszept-vos-caplabel";
    capLabel.textContent = "Podpis (opcjonalny):";
    const capInput = document.createElement("input");
    setRenderFocusKey(capInput, "ios-caption");
    capInput.className = "popup-input popup-input--control arkszept-ios-caption";
    const captionOwner = iosPreview;
    capInput.value = captionOwner.caption;
    const capCount = document.createElement("span");
    capCount.className = "arkszept-ios-capcount";
    const updateCapCount = () => {
        const bytes = new TextEncoder().encode(capInput.value).length;
        capCount.textContent = bytes + "/100 B";
        capCount.classList.toggle("arkszept-danger-text", bytes > 100);
    };
    updateCapCount();
    capInput.addEventListener("input", () => {
        iosSt.updateCaption(captionOwner, capInput.value);
        updateCapCount();
        // Ten sam warunek przy renderze, edycji i bezposrednio przed wysylka.
        send.disabled = iosSendDisabled(captionOwner);
    });
    capLabel.appendChild(capInput);
    capLabel.appendChild(capCount);
    view.appendChild(capLabel);

    const rec = document.createElement("div");
    rec.className = "arkszept-ios-recipients";
    rec.textContent = "Do: " + c.name;
    view.appendChild(rec);
    // IoS wylacznie 1-do-1 (15.1): aktywny picker multicastu ignorowany
    if (mcMode === "picked") {
        const note = document.createElement("div");
        note.className = "arkszept-ios-note";
        note.textContent = "Obrazy wysyłasz zawsze do jednej osoby — do bieżącego kontaktu";
        view.appendChild(note);
    }

    const row = document.createElement("div");
    row.className = "arkszept-row";
    const send = makeButton("popup-btn popup-btn--control popup-btn--solid arkszept-ios-send", "Wyślij", "Wyślij obraz do rozmówcy");
    // fala B4: wysylka mozliwa tylko z GOTOWY (final, nie prowizorka,
    // nie w trakcie przeliczania) — dymek kontraktowy zamiast milczenia
    send.disabled = iosSendDisabled(captionOwner);
    if (!iosSt.canSend()) send.title = IMG_NOTE_SEND_WAIT;
    send.addEventListener("click", () => {
        send.disabled = true;
        void sendIosPreview();
    });
    const cancel = makeButton("popup-btn popup-btn--control popup-btn--ghost arkszept-ios-cancel", "Anuluj", "Porzuć obraz");
    cancel.addEventListener("click", () => {
        iosSt.clear();
        clearIosPreviewUrl(captionOwner);
        iosSyncMirror();
        renderHistory();
        applyScrollForActive(); // 1c: przywroc pozycje scrolla po modalu
        setStatus("Obraz anulowany", "info");
    });
    row.appendChild(send);
    row.appendChild(cancel);
    view.appendChild(row);

    ui.history.appendChild(view);
}

async function sendIosPreview(): Promise<void> {
    if (!apiRef || !ui || !iosPreview) return;
    if (!iosSt.canSend()) {
        setStatus(IMG_NOTE_SEND_WAIT, "info");
        return;
    }
    const operation = iosSendOperation();
    if (!operation) return;
    const c = operation.contact;
    if (!c) return;
    if (iosCooldownLeft() > 0) {
        setStatus("Kolejny obraz możesz wysłać po zakończeniu odliczania", "info");
        return;
    }
    const p = iosSt.snapshot();
    if (!p) return;
    const capBytes = new TextEncoder().encode(p.caption);
    if (capBytes.length > 100) return; // straznik (przycisk disabled)
    const ttlSec = loadTtlSec(c.name);
    let inner: Uint8Array;
    try {
        inner = buildImageInner({
            format: p.format,
            width: p.width,
            height: p.height,
            ttlSec,
            caption: capBytes,
            bytes: p.encoded,
        });
    } catch (err) {
        console.error("arkszept ios frame error:", err);
        setStatus("Błąd przygotowania obrazu", "error");
        return;
    }
    // Koncowa kontrola uzywa tych samych bajtow co serializer i limit nosnika.
    const lineCap = bearerOf(c) === "telepatia" ? TELEPATHY_MAX_LINES : 6;
    try {
        assertImageWireFit(p.encoded, capBytes.length, ttlSec !== null, lineCap);
    } catch {
        setStatus("Obraz z podpisem przekracza limit " + lineCap + " linii" + (lineCap === TELEPATHY_MAX_LINES ? " na telepatię" : "") + " — zmniejsz obraz lub usuń podpis", "error");
        return;
    }
    const entry: HistoryEntry = {
        ts: Date.now(),
        dir: "out",
        text: imageLabelText(p.width, p.height, p.caption),
        bearer: bearerOf(c),
        status: "pending",
        image: { format: p.format, width: p.width, height: p.height, caption: p.caption, bytes: p.encoded },
    };
    if (ttlSec !== null) {
        entry.ttlSec = ttlSec;
        entry.revealed = true;
    }
    // F-4c: ewiccja przez HISTORY_CAP zwalnia blob URL wpisu
    pushCapped(c.history, entry, HISTORY_CAP, revokeImageUrl);
    c.unseenCount = 0;
    iosSt.clear();
    iosSyncMirror();
    clearIosPreviewUrl();
    if (isWindowOpen() && ui) {
        renderHistory();
        scrollHistoryToBottom();
        renderBackBadge();
        renderNewBelow();
        renderContactList();
    }
    // IoS 1-do-1: jedna noga, szeptem (telepatia zakazana - v1.4)
    const leg: McLeg = { name: c.name, status: "pending" };
    if (!gateForms(c, bearerOf(c), "wysyłka obrazu")) {
        leg.status = "nie-wyslano";
        leg.reason = "zła forma";
        entry.status = "nie-wyslano";
        if (isWindowOpen() && ui && activeContactName === c.name) renderHistory();
        return;
    }
    try {
        await sendMulticastLeg(c, c, entry, leg, inner, bearerOf(c) === "telepatia" ? undefined : "szept");
    } catch (err) {
        console.error("arkszept image leg error:", err);
        leg.status = "nie-wyslano";
        leg.reason = "błąd wysyłki";
    }
    if (!characterOperationCurrent(operation)) return;
    entry.status = leg.status;
    if (leg.status === "wyslano") {
        if (ttlSec !== null) entry.expiresAt = Date.now() + ttlSec * 1000;
    } else {
        delete entry.expiresAt;
    }
    const cooldownSaved = leg.status !== "nie-wyslano" ? await iosCooldownStart() : true;
    if (!characterOperationCurrent(operation)) return; // 1f: dopiero za pierwszym pomyslnym fragmentem (F-7)
    const parts: string[] = [];
    if (leg.status === "nie-wyslano") {
        parts.push("Nie wysłano do " + c.name + " (" + humanizeSealReason(leg.reason) + ")");
    } else if (leg.status === "wyslano-czesciowo") {
        parts.push("Niepełny wynik: " + c.name + " (" + humanizeSealReason(leg.reason) + ")");
    }
    if (!cooldownSaved) {
        parts.push("Nie zapisano blokady czasowej obrazu — przed kolejną wysyłką odczekaj 120 sekund");
    }
    if (parts.length) setStatus(parts.join(" · "), "error");
    if (isWindowOpen() && ui && activeContactName === c.name) renderHistory();
    renderImgGate(); // cooldown odswiezony od razu po starcie wysylki
}

// porzucenie podgladu obrazu (przelaczenie rozmowy, inny widok modalny)
function iosAbort(): void {
    iosFileReadGeneration += 1; // uniewaznia takze odczyt przed rozpoczeciem przetwarzania
    iosSt.clear(); // fala B4: stan czysty + biezacy enkod uniewazniony
    iosSyncMirror();
    clearIosPreviewUrl();
}

function iosCloseOverlay(restoreFocus = true): void {
    if (ui) ui.root.querySelector(".arkszept-img-overlay")?.remove();
    const returnFocus = iosOverlayReturnFocus;
    iosOverlayReturnFocus = null;
    if (iosOverlayUrl) {
        try { URL.revokeObjectURL(iosOverlayUrl); } catch { /* jsdom: brak revoke */ }
        iosOverlayUrl = null;
    }
    if (restoreFocus && returnFocus && returnFocus.isConnected && returnFocus.getClientRects().length > 0) {
        returnFocus.focus();
    }
}
function resetCharacterRuntime(): void {
    reassembly.clear();
    for (const p of pendingSends.values()) {
        window.clearTimeout(p.timer);
    }
    pendingSends.clear();
    ambiguousPendingSends.clear();
    // controlEcho celowo nietknięte: wpisy wygasają własnym timeoutem, a
    // relogin w oknie echa ma nadal gaggować własną ramkę kontrolną
    // (owner 2026-12-15: po reloginie nie chce widzieć szyfrogramów).
    noticedEchoes.clear();
    if (iosCooldownTimer !== null) {
        window.clearTimeout(iosCooldownTimer);
        iosCooldownTimer = null;
    }
    if (vosCooldownTimer !== null) {
        window.clearTimeout(vosCooldownTimer);
        vosCooldownTimer = null;
    }
    vosAbort();
    iosAbort();
    vosPlaybackGeneration += 1;
    vosQueue.length = 0;
    vosPlaying = false;
    deletingEntries.clear();
    resetTransientOverlays();
    for (const c of contacts.values()) {
        for (const e of c.history) revokeImageUrl(e);
    }
    contacts.clear();
    activeContactName = null;
    draftContactName = null;
    draftVersion += 1;
    claimedDrafts.clear();
    inlineMode = null;
    inlineDirty = false;
    inlineSubmit = null;
    inlineGuardAction = null;
    lastSentAt = -1e15;
    lastSentRef = null;
    sendErrors.clear();
    busy = false;
    mcMode = "current";
    mcPicked = new Set<string>();
    mcAutoNote = null;
    listSearch = "";
    if (ui) {
        ui.textarea.value = "";
        ui.search.value = "";
    }
}

function syncCharacterContext(): boolean {
    const change = characterContext.refresh();
    if (!change.changed) return false;
    resetCharacterRuntime();
    loadContacts();
    if (contacts.size > 0) {
        const first = contacts.keys().next();
        activeContactName = first.done ? null : first.value;
    }
    if (ui) renderAll();
    return true;
}

function onCharacterStorage(event: StorageEvent): void {
    if (event.key === null || event.key === LS_CURRENT_CHAR_KEY) syncCharacterContext();
}

function onCharacterGmcp(): void {
    syncCharacterContext();
}

// Reopen/destroy zamyka wylacznie transienty. Szkic formularza, historia,
// kontakty, parowanie i trwale ustawienia nie sa danymi tej funkcji.
function resetTransientOverlays(): void {
    menuOpen = false;
    bearerMenuOpen = false;
    emojiOpen = false;
    pickerOpen = false;
    pendingConfirm = null;
    reactPickerFor = null;
    delConfirmEntry = null;
    removeInlineGuard();
    iosCloseOverlay(false);
    if (ui) {
        renderMenu();
        renderPicker();
        // Brudny formularz zostaje w cache DOM razem z wartosciami pol.
        // Poza formularzem render przywraca tresc po reakcjach/confirmach.
        if (inlineMode === null) renderHistory();
    }
}

// overlay powiekszenia obrazu (15.6 pkt 2): klik miniaturki otwiera,
// klik w overlay zamyka
function iosOpenOverlay(e: HistoryEntry): void {
    if (!ui || !e.image) return;
    if (ui.root.querySelector(".arkszept-img-overlay")) return;
    iosOverlayReturnFocus = document.activeElement as HTMLElement | null;
    const ov = document.createElement("div");
    ov.className = "arkszept-img-overlay";
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-modal", "true");
    ov.setAttribute("aria-label", "Podgląd obrazu");
    ov.tabIndex = 0;
    const description = document.createElement("div");
    description.className = "arkszept-sr-only";
    description.id = "arkszept-img-overlay-description";
    description.textContent = "Kliknij podgląd lub naciśnij Escape, aby zamknąć.";
    ov.setAttribute("aria-describedby", description.id);
    ov.appendChild(description);
    const img = document.createElement("img");
    // W9 (audyt): klon URL na czas zycia overlayu — stary kod dzielil URL
    // z wpisem i sweep TTL/ewiccja zabieral obraz spod otwartego zoomu
    if (!iosOverlayUrl) iosOverlayUrl = ios.createImageUrl(e.image.bytes, e.image.format);
    img.src = iosOverlayUrl;
    img.alt = e.text;
    ov.appendChild(img);
    ov.addEventListener("click", () => {
        iosCloseOverlay();
    });
    ui.root.appendChild(ov);
    ov.focus();
}

// ---------------------------------------------------------------------------
// 4.7.0-dev.1: surowy dziennik wyslanych ramek — widok modalny
// (wzorzec iosOpenOverlay; z-62 nad zoomem obrazu z-60). RAM-only: zero
// zapisow do localStorage, "Wyczysc" rusza wyłącznie bufor dziennika.
// ---------------------------------------------------------------------------

// Ksztalt wpisu dziennika (struktura z sentlog.js).
type SentLogEntryView = {
    ts: number;
    contact: string;
    frameType: string;
    bearer: string;
    msgId: string;
    lines: readonly string[];
    partial: boolean;
};

function sentLogTypeLabel(frameType: string): string {
    const labels = SENTLOG_TYPE_LABELS as Record<string, string>;
    return labels[frameType] || frameType;
}

function formatSentLogEntry(e: SentLogEntryView): string {
    return [
        "# " + formatTs(e.ts) +
            " | " + sentLogTypeLabel(e.frameType) +
            " | " + e.contact +
            " | " + (e.bearer === "telepatia" ? "Telepatia" : "Szept") +
            " | " + e.msgId +
            (e.partial ? " | wysłano częściowo" : ""),
        ...e.lines,
    ].join("\n");
}

function formatSentLogText(list: SentLogEntryView[]): string {
    return list.map(formatSentLogEntry).join("\n\n");
}

async function copySentLogText(text: string): Promise<void> {
    try {
        if (typeof navigator !== "undefined" && navigator.clipboard &&
            typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(text);
            return;
        }
    } catch {
        // clipboard API wymaga uprawnien/focusu — fallback ponizej
    }
    try {
        const ta = document.createElement("textarea");
        ta.className = "popup-input popup-input--control";
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
    } catch {
        // ignore — kopiowanie jest udogodnieniem, nie warunkiem dzialania
    }
}

function flashLogButton(btn: HTMLButtonElement, text: string): void {
    const old = btn.textContent;
    btn.textContent = text;
    setTimeout(() => {
        if (btn.isConnected) btn.textContent = old;
    }, 1200);
}

function closeSentLogView(): void {
    sentLogViewOpen = false;
    if (!ui) return;
    const ov = ui.root.querySelector(".arkszept-log-overlay");
    if (ov) ov.remove();
}

function openSentLogView(): void {
    if (!ui || !isWindowOpen()) return;
    if (ui.root.querySelector(".arkszept-log-overlay")) return;
    sentLogViewOpen = true;
    sentLogFilterAll = false;
    renderSentLogView();
}

function renderSentLogView(): void {
    if (!ui) return;
    const old = ui.root.querySelector(".arkszept-log-overlay");
    if (old) old.remove();
    const c = activeContact();
    // Bez kontaktu zakres globalny jest jedynym sensownym — toggle wylaczony.
    const filterName = sentLogFilterAll || !c ? null : c.name;
    const list = (filterName === null ? sentLog.entries() : sentLog.entries(filterName)) as SentLogEntryView[];

    const ov = document.createElement("div");
    // backdrop: celowo REUZYWA scrim zoomu obrazu (klasa ponizej) —
    // audyt rgba dopuszcza dokladnie 4 ciemne scrimy, bez nowych.
    ov.className = "arkszept-img-overlay arkszept-log-overlay";
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-modal", "true");
    ov.setAttribute("aria-label", "Surowy dziennik wysłanych ramek");
    ov.tabIndex = 0;
    ov.addEventListener("click", (ev) => {
        if (ev.target === ov) closeSentLogView();
    });

    const panel = document.createElement("div");
    panel.className = "arkszept-log-panel";

    const head = document.createElement("div");
    head.className = "arkszept-log-head";
    const title = document.createElement("b");
    title.textContent = "Surowy dziennik ramek — " + (filterName === null ? "wszystkie kontakty" : filterName);
    head.appendChild(title);

    const filterBtn = makeButton("popup-btn popup-btn--control popup-btn--sm arkszept-log-btn", sentLogFilterAll && c ? "Tylko " + c.name : "Wszystkie kontakty", "Przełącz zakres dziennika");
    filterBtn.disabled = !c;
    filterBtn.addEventListener("click", () => {
        sentLogFilterAll = !sentLogFilterAll;
        renderSentLogView();
    });
    head.appendChild(filterBtn);

    const copyAllBtn = makeButton("popup-btn popup-btn--control popup-btn--sm arkszept-log-btn", "Kopiuj całość", "Kopiuj widoczne wpisy do schowka");
    copyAllBtn.addEventListener("click", () => {
        void copySentLogText(formatSentLogText(list));
        flashLogButton(copyAllBtn, "Skopiowano");
    });
    head.appendChild(copyAllBtn);

    const clearBtn = makeButton("popup-btn popup-btn--control popup-btn--sm arkszept-log-btn", "Wyczyść dziennik", "Usuwa wpisy dziennika z pamięci — rozmowy i historia pozostają nietknięte");
    clearBtn.addEventListener("click", () => {
        sentLog.clear();
        renderSentLogView();
    });
    head.appendChild(clearBtn);

    const closeBtn = makeButton("popup-btn popup-btn--control popup-btn--sm arkszept-log-btn", "Zamknij", "Zamknij dziennik (Escape)");
    closeBtn.addEventListener("click", () => {
        closeSentLogView();
    });
    head.appendChild(closeBtn);

    panel.appendChild(head);

    const bodyEl = document.createElement("div");
    bodyEl.className = "arkszept-log-list";
    if (list.length === 0) {
        const empty = document.createElement("div");
        empty.className = "arkszept-log-empty";
        empty.textContent = "Brak wysłanych ramek" + (filterName !== null ? " dla " + filterName : "") + " w tej sesji.";
        bodyEl.appendChild(empty);
    }
    for (const e of list) {
        const entry = document.createElement("div");
        entry.className = "arkszept-log-entry";
        const meta = document.createElement("div");
        meta.className = "arkszept-log-meta";
        meta.textContent =
            formatTs(e.ts) +
            " | " + sentLogTypeLabel(e.frameType) +
            " | " + e.contact +
            " | " + (e.bearer === "telepatia" ? "Telepatia" : "Szept") +
            " | " + e.msgId +
            " | " + e.lines.length + (e.partial ? " linii (częściowo)" : " linii");
        const copyBtn = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--ghost arkszept-log-copy", "Kopiuj", "Kopiuj ten wpis do schowka");
        copyBtn.addEventListener("click", () => {
            void copySentLogText(formatSentLogEntry(e));
            flashLogButton(copyBtn, "Skopiowano");
        });
        meta.appendChild(copyBtn);
        entry.appendChild(meta);
        const pre = document.createElement("pre");
        pre.className = "arkszept-log-payload";
        pre.textContent = e.lines.join("\n");
        entry.appendChild(pre);
        bodyEl.appendChild(entry);
    }
    panel.appendChild(bodyEl);
    ov.appendChild(panel);
    ui.root.appendChild(ov);
    ov.focus();
}

// ---------------------------------------------------------------------------
// U6c: reakcje emoji (ramka REACTION 0x07, caps bit4)
// ---------------------------------------------------------------------------

// picker otwarty dla tego wpisu (RAM-only; jeden naraz)
let reactPickerFor: HistoryEntry | null = null;

// reakcje tylko na wpisy biezacej epoki sesji (jak zdalne kasowanie F10:
// licznik ramki ma sens tylko w obecnej epoce); peer musi miec caps bit4
function canReact(c: Contact, e: HistoryEntry): boolean {
    if (e.counter === undefined) return false;
    if (e.dir !== "in" && e.dir !== "out") return false;
    if (e.sessionFp !== fp8Hex(c.machine.fp8)) return false;
    if (!c.machine.session.active) return false;
    if (!c.encryptOut) return false; // U7a: reakcje to ramki szyfrowane
    return (c.machine.peerCaps & 0x10) !== 0;
}

// toggle lokalny: ta sama emotka od tej samej osoby zdejmuje, inna zamienia
function toggleReactionLocal(e: HistoryEntry, emoji: number, from: string): void {
    const list = e.reactions || [];
    const idx = list.findIndex((r) => r.from === from);
    if (idx >= 0 && list[idx].emoji === emoji) list.splice(idx, 1);
    else if (idx >= 0) list[idx] = { emoji, from };
    else list.push({ emoji, from });
    e.reactions = list;
    if (from === "ja") e.reactionVersion = (e.reactionVersion ?? 0) + 1;
}

// Jedna kolejka na wpis ustala kolejnosc swiadomych klikniec. Slaba mapa nie
// trzyma historii przy zyciu, a ogon zawsze konczy sie obsluzonym wynikiem.
const reactionQueues = new WeakMap<HistoryEntry, Promise<void>>();

async function sendReaction(c: Contact, e: HistoryEntry, emoji: number): Promise<void> {
    if (!apiRef || e.counter === undefined) return;
    if (!gateForms(c, bearerOf(c), "reakcja")) return;
    const previous = reactionQueues.get(e) || Promise.resolve();
    const current = previous.then(() => sendReactionQueued(c, e, emoji));
    const settled = current.catch((err: unknown) => {
        console.error("arkszept reaction error:", err);
        setStatus("Błąd wysyłki reakcji", "error");
    });
    reactionQueues.set(e, settled);
    await settled;
}

// Cofa wylacznie wlasny slot z wersja tej operacji. Reakcje rozmowcy dodane
// podczas awaita zostaja, a wpis usuniety lub wygaszony nie jest reanimowany.
function rollbackReactionLocal(
    c: Contact,
    e: HistoryEntry,
    version: number,
    previousOwn: { emoji: number; from: string } | null
): void {
    if (!c.history.includes(e) || e.reactionVersion !== version) return;
    const list = (e.reactions || []).filter((r) => r.from !== "ja");
    if (previousOwn) list.push(previousOwn);
    e.reactions = list;
}

async function sendReactionQueued(c: Contact, e: HistoryEntry, emoji: number): Promise<void> {
    if (!c.history.includes(e) || e.counter === undefined) return;
    const operation = captureCharacterOperation(c);
    if (!operation) return;
    const previousOwn = (e.reactions || []).find((r) => r.from === "ja") || null;
    toggleReactionLocal(e, emoji, "ja");
    const version = e.reactionVersion;
    if (version === undefined) return;
    const rollback = () => {
        rollbackReactionLocal(c, e, version, previousOwn);
        renderHistory();
    };
    reactPickerFor = null;
    renderHistory();
    let sealed: { ok: true; frame: Uint8Array } | { ok: false; reason: string };
    try {
        sealed = await c.machine.session.seal(buildReactionInner(emoji, e.counter, e.dir));
        if (!characterOperationCurrent(operation)) return;
    } catch (err) {
        if (!characterOperationCurrent(operation)) return;
        rollback();
        console.error("arkszept reaction seal error:", err);
        setStatus("Błąd szyfrowania", "error");
        return;
    }
    if (!sealed.ok) {
        rollback();
        setStatus(sealErrorMessage(sealed.reason), "error");
        return;
    }
    const msgId = msgIdOfMsgFrame(sealed.frame);
    const controlOperationId = registerControlEcho(c, sealed.frame, msgId, { kind: "react", contactName: c.name });
    lastSentAt = Date.now();
    const sentRef: SendOperationRef = { contactName: c.name, ctrl: "react", msgId: msgId, controlOperationId: controlOperationId };
    lastSentRef = sentRef;
    const r = await sendFrameLines(c, sealed.frame, msgId, undefined, sentRef);
    if (!characterOperationCurrent(operation)) return;
    if (sentRef.failed) {
        rollback();
        return;
    }
    if (!r.ok) {
        rollback();
        controlEcho.discard(ctlKey(msgId), controlOperationId);
        setStatus("Błąd wysyłki reakcji: " + humanizeSealReason(r.reason), "error");
        return;
    }
    setStatus("Wysłano reakcję", "success");
}

// odebrana reakcja: toggle na wpisie z biezacej epoki; brak wpisu = cicho
// (idempotentne, replay-safe, zero odpowiedzi na drut - jak DELETE)
function reactionIncoming(contact: Contact, emoji: number, counter: number, sourceDir: "in" | "out" | undefined): void {
    const fp = fp8Hex(contact.machine.fp8);
    const targetDir = sourceDir === "in" ? "out" : sourceDir === "out" ? "in" : null;
    const target = contact.history.find(
        (e) => (targetDir === null || e.dir === targetDir) && e.counter === counter && e.sessionFp === fp
    );
    if (target) {
        toggleReactionLocal(target, emoji, contact.name);
        if (isWindowOpen() && ui && activeContactName === contact.name) renderHistory();
        return;
    }
    // C3: multicast — ramka od odbiorcy niesie counter RAMKI, ktora
    // odbiorca dostal; u nadawcy lookup trafia w NOGE wpisu grupowego
    // (counter+fp per noga z C1), nie w sam wpis (celowo bez countera)
    for (const c of contacts.values()) {
        const e = c.history.find(
            (h) => h.recipients && h.recipients.some(
                (l) => l.counter === counter && l.sessionFp === fp
            )
        );
        if (!e || !e.recipients) continue;
        const leg = e.recipients.find(
            (l) => l.counter === counter && l.sessionFp === fp
        );
        if (!leg) continue;
        toggleReactionLeg(leg, emoji, contact.name);
        if (isWindowOpen() && ui && activeContactName === c.name) renderHistory();
        return;
    }
}

// C3: toggle reakcji na nodze multicastu (per odbiorca; agregat w
// renderReactionsRow sumuje reakcje z nog, „😊 Imię · 👍 Imię2”)
function toggleReactionLeg(leg: McLeg, emoji: number, from: string): void {
    const list = leg.reactions || [];
    const idx = list.findIndex((r) => r.from === from);
    if (idx >= 0 && list[idx].emoji === emoji) list.splice(idx, 1);
    else if (idx >= 0) list[idx] = { emoji: emoji, from: from };
    else list.push({ emoji: emoji, from: from });
    leg.reactions = list;
}

function renderReactionsRow(c: Contact, e: HistoryEntry, msg: HTMLElement): void {
    // C3: wpis grupowy — agregat = suma reakcji z nóg
    let items = e.reactions || [];
    if (e.recipients) {
        items = [];
        for (const l of e.recipients) {
            for (const r of (l.reactions || [])) items.push(r);
        }
        if (items.length === 0) return;
    }
    if (items.length === 0) return;
    const row = document.createElement("div");
    row.className = "arkszept-reactions";
    for (const r of items) {
        const s = document.createElement("span");
        s.className = "arkszept-reaction";
        s.textContent = REACTION_EMOJIS[r.emoji] + " " + r.from;
        row.appendChild(s);
    }
    msg.appendChild(row);
}

// rzadek wyboru emoji pod dymkiem (picker otwarty dla wpisu)
function renderReactPicker(c: Contact, e: HistoryEntry, msg: HTMLElement): void {
    const row = document.createElement("div");
    row.className = "arkszept-react-row";
    for (let i = 0; i < REACTION_EMOJIS.length; i++) {
        const emoji = REACTION_EMOJIS[i];
        const b = makeButton("arkszept-react-pick", emoji, "Reaguj: " + emoji);
        b.addEventListener("click", (ev) => {
            ev.stopPropagation();
            void sendReaction(c, e, i);
        });
        row.appendChild(b);
    }
    msg.appendChild(row);
}

// ---------------------------------------------------------------------------
// Content build
// ---------------------------------------------------------------------------

// U2 (UI-v3 pkt 7): toolbar ikon kompozera. VoS/IoS to puste kontrolki
// w tej fali - disabled Z POWODEM (tooltip), nigdy ukryte; kontekstowe
// powody (caps bit0, nosnik) wpinaja fale U4/U5. ⏱ otwiera presety TTL.
function buildComposerTools(): {
    host: HTMLElement;
    micBtn: HTMLButtonElement;
    imgBtn: HTMLButtonElement;
    fileBtn: HTMLButtonElement;
    ttlBtn: HTMLButtonElement;
    emojiBtn: HTMLButtonElement;
} {
    const host = document.createElement("div");
    host.className = "arkszept-composer-tools";

    // U4b: nagrywanie VoS - klik start/stop; dostepnosc wg caps peera
    // (spec 16.4): renderMicGate liczy stan i tooltip
    const micBtn = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-tool arkszept-tool-mic", "", "Wiadomość głosowa — nagrywanie");
    micBtn.innerHTML = swIcon("mic") + "<span class=\"arkszept-img-cd\"></span>";
    micBtn.setAttribute("aria-label", "Nagraj wiadomość głosową");
    micBtn.addEventListener("click", () => {
        if (vosRecording) void finishVosRecording();
        else void startVosRecording();
    });

    // U5: zalaczanie obrazow IoS - dostepnosc wg caps peera (I5) i
    // cooldownu (I2): renderImgGate liczy stan, tooltip i odliczanie
    const imgBtn = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-tool arkszept-tool-img", "", "Wyślij obraz");
    imgBtn.innerHTML = swIcon("image") + "<span class=\"arkszept-img-cd\"></span>";
    imgBtn.setAttribute("aria-label", "Wyślij obraz");
    imgBtn.addEventListener("click", () => {
        void iosPickFile();
    });

    // U4c: glosowka z pliku - ten sam gate caps co nagrywanie (renderMicGate)
    const fileBtn = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-tool arkszept-tool-file", "", "Wiadomość głosowa z pliku");
    fileBtn.innerHTML = swIcon("file") + "<span class=\"arkszept-img-cd\"></span>";
    fileBtn.setAttribute("aria-label", "Wiadomość głosowa z pliku");
    fileBtn.addEventListener("click", () => {
        void vosPickFile();
    });

    const ttlBtn = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-tool arkszept-tool-ttl", "", "Znikające wiadomości — wybierz czas");
    ttlBtn.innerHTML = swIcon("clock");
    ttlBtn.setAttribute("aria-label", "Znikające wiadomości");
    ttlBtn.addEventListener("click", () => {
        // 4.0.9 pkt 1: ⏱ w kompozerze dziala jak toggle (wzorcem ⚙ W3b
        // i chipa TTL z B4) — drugi klik zamyka; ESC zamyka od zawsze
        if (ttlMenuOpen) {
            ttlMenuOpen = false;
            renderHistory();
            applyScrollForActive();
        } else {
            openTtlView();
        }
    });

    // U7c: emoji picker - czyste UI (wstawia do pola, nigdy nie wysyla)
    const emojiBtn = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-tool arkszept-tool-emoji", "", "Wstaw emoji");
    emojiBtn.innerHTML = swIcon("smile");
    emojiBtn.setAttribute("aria-label", "Wstaw emoji");
    emojiBtn.setAttribute("aria-haspopup", "dialog");
    emojiBtn.setAttribute("aria-controls", "arkszept-emoji-host");
    emojiBtn.addEventListener("click", () => toggleEmojiPanel());

    // W3c: TTL nie zyje w toolbarze - laduje miedzy textarea a Wyślij
    host.appendChild(micBtn);
    host.appendChild(fileBtn);
    host.appendChild(imgBtn);
    host.appendChild(emojiBtn);
    return { host, micBtn, imgBtn, fileBtn, ttlBtn, emojiBtn };
}

function buildContent(): HTMLElement {
    injectStyle();

    const root = document.createElement("div");
    root.className = "arkszept-root";

    root.addEventListener("compositionstart", onImeCompositionStart);
    root.addEventListener("compositionend", onImeCompositionEnd);

    // Enter inside this window must not reach the client's global command-submit
    // handler (it fires when focus is not in an input). Own handlers run first.
    root.addEventListener("keydown", (ev: KeyboardEvent) => {
        if (ev.key === "Enter") ev.stopPropagation();
    });

    // U1 (UI-v3 pkt 3): panel listy kontaktow - wyszukiwarka, listbox,
    // stały przycisk [+ Dodaj kontakt] poza menu
    const listPane = document.createElement("div");
    listPane.className = "arkszept-list-pane";

    const search = document.createElement("input");
    search.className = "popup-input popup-input--control arkszept-search";
    search.type = "text";
    search.placeholder = "Szukaj";
    search.setAttribute("aria-label", "Szukaj kontaktu");

    const list = document.createElement("div");
    list.className = "arkszept-contact-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Lista kontaktów");
    list.tabIndex = 0;

    const addBtn = makeButton("popup-btn popup-btn--control popup-btn--solid arkszept-add-btn", "+ Dodaj kontakt");
    addBtn.addEventListener("click", () => {
        if (!twoPane) {
            singlePaneView = "conversation";
            renderPaneVisibility();
        }
        enterInline("add");
    });

    // U2 (UI-v3 pkt 3/8): stopka listy = [+ Dodaj kontakt] + [⚙ Ustawienia]
    const settingsBtn = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-settings-btn", "", "Ustawienia");
    settingsBtn.innerHTML = swIcon("gear");
    settingsBtn.setAttribute("aria-label", "Ustawienia");
    settingsBtn.addEventListener("click", () => {
        // W3b: ⚙ dziala jak toggle - ponowny klik zamyka ustawienia
        if (settingsOpen) {
            closeSettingsView();
        } else {
            openSettingsView();
        }
    });

    const listFoot = document.createElement("div");
    listFoot.className = "arkszept-list-foot";
    listFoot.appendChild(addBtn);
    listFoot.appendChild(settingsBtn);

    listPane.appendChild(search);
    listPane.appendChild(list);
    listPane.appendChild(listFoot);

    // Naglowek rozmowy (U1): [strzalka wstecz (tryb 1-panel)] [awatar+imie]
    // [tarcza] [menu]; strzalka ma sumaryczny badge nieprzeczytanych
    const contactRow = document.createElement("div");
    contactRow.className = "arkszept-row";

    const backBtn = makeButton("popup-btn popup-btn--control popup-btn--sm popup-btn--icon arkszept-back", "", "Wróć do listy rozmów");
    backBtn.innerHTML = swIcon("arrow-back");
    backBtn.setAttribute("aria-label", "Wróć do listy rozmów");
    const backBadge = document.createElement("span");
    backBadge.className = "arkszept-back-badge arkszept-hidden";
    backBadge.textContent = "0";
    backBtn.appendChild(backBadge);
    backBtn.addEventListener("click", () => {
        goBackToList();
    });

    const convName = document.createElement("span");
    convName.className = "arkszept-conv-name arkszept-grow";

    // U2 (UI-v3 pkt 4): chip nosnika (przelacznik Szept/Telepatia) i chip
    // TTL (tylko gdy wlaczone) w naglowku, miedzy imieniem a tarcza
    const bearerChip = makeButton("arkszept-chip arkszept-bearer-chip", "Szept ▾", "Nośnik wychodzący — kliknij, aby zmienić");
    bearerChip.setAttribute("aria-haspopup", "menu");
    bearerChip.setAttribute("aria-expanded", "false");
    bearerChip.addEventListener("click", () => {
        toggleBearerMenu();
    });
    const ttlChip = makeButton("arkszept-chip arkszept-ttl-chip arkszept-hidden", "", "Znikające wiadomości — kliknij, aby zmienić");
    ttlChip.addEventListener("click", () => {
        // B4: chip TTL dziala jak przelacznik (wzorzec W3b z ustawien)
        if (ttlMenuOpen) {
            ttlMenuOpen = false;
            renderHistory();
            applyScrollForActive(); // 1c
        } else {
            openTtlView();
        }
    });

    // 4.7.0-dev.1: chip dziennika ramek — otwiera surowy dziennik
    // wyslanych ramek z timestampem i liniami armor (RAM-only).
    const logChip = makeButton("arkszept-chip arkszept-log-chip", "Dziennik", "Surowy dziennik wysłanych ramek — kliknij, aby zobaczyć");
    logChip.setAttribute("aria-label", "Surowy dziennik ramek");
    logChip.addEventListener("click", () => {
        openSentLogView();
    });

    // tarcza stanu szyfrowania (UI-v2 par. 3): klikalna ikona, 4 stany
    const shieldBtn = makeButton("arkszept-shield arkszept-shield-dim", "", "Stan szyfrowania");
    shieldBtn.addEventListener("click", () => {
        onShieldClick();
    });

    // menu trojkropkowe (UI-v2 par. 1): jedyne zrodlo akcji
    const menuBtn = makeButton("arkszept-menu-btn", "", "Menu akcji");
    menuBtn.innerHTML = swIcon("dots");
    menuBtn.setAttribute("aria-label", "Menu akcji");
    menuBtn.setAttribute("aria-haspopup", "menu");
    menuBtn.setAttribute("aria-controls", "arkszept-menu-host");
    menuBtn.addEventListener("click", () => {
        onMenuBtn();
    });

    contactRow.appendChild(backBtn);
    contactRow.appendChild(convName);
    contactRow.appendChild(bearerChip);
    contactRow.appendChild(ttlChip);
    contactRow.appendChild(logChip);
    contactRow.appendChild(shieldBtn);
    contactRow.appendChild(menuBtn);

    // F-1b: menu rozwija sie jako warstwa (overlay) nad trescia popupu,
    // zeby nigdy nie zostalo przyciete przez maly rozmiar panelu klienta
    const menuHost = document.createElement("div");
    menuHost.className = "arkszept-menu-host";
    menuHost.id = "arkszept-menu-host";

    const contactInlineHost = document.createElement("div");

    // Row 2: baner warunkowy (UI-v2 par. 1 strefa 2): desync / oferta / SAS
    const bannerHost = document.createElement("div");

    // Row 3: history
    const history = document.createElement("div");
    history.className = "arkszept-history";
    // B2: wrapper kotwiczy chip 'nowe ponizej' (absolute) bez scrollu —
    // wczesniej chip byl dzieckiem scrolla i znikal po przesunieciu
    const historyWrap = document.createElement("div");
    historyWrap.className = "arkszept-history-wrap";
    historyWrap.appendChild(history);

    const newBelow = document.createElement("button");
    newBelow.type = "button";
    newBelow.className = "arkszept-newbelow";
    newBelow.style.display = "none";
    const newBelowChevron = document.createElement("span");
    newBelowChevron.textContent = "v";
    const newBelowText = document.createElement("span");
    newBelowText.textContent = "nowe poniżej";
    const newBelowCount = document.createElement("span");
    newBelowCount.className = "arkszept-newbelow-count";
    newBelowCount.textContent = "0";
    newBelow.appendChild(newBelowChevron);
    newBelow.appendChild(newBelowText);
    newBelow.appendChild(newBelowCount);
    historyWrap.appendChild(newBelow);

    // Row 4: kompozer (U2, UI-v3 pkt 7): [toolbar ikon | textarea | Wyslij]
    const textarea = document.createElement("textarea");
    textarea.className = "popup-input popup-input--control arkszept-textarea";
    textarea.placeholder = "Treść szeptu";
    // F12: rows=1 - domyslne rows=2 Chromium trzyma puste pole na ~41.6 px
    // mimo min-height:1.6rem (min-height to podloga, nie sufit) i psuje
    // autoGrow (scrollHeight liczylby 2 linie na pustym polu)
    textarea.rows = 1;

    // U5: ukryty input pliku dla 🖼 + wklejanie obrazu do textarei (15.5 pkt 1)
    const imgInput = document.createElement("input");
    imgInput.type = "file";
    imgInput.accept = "image/*";
    imgInput.className = "arkszept-img-input arkszept-hidden";
    imgInput.addEventListener("change", () => {
        void iosOnFilePicked(imgInput);
    });
    // U4c: ukryty input pliku audio dla ikony pliku
    const audioInput = document.createElement("input");
    audioInput.type = "file";
    audioInput.accept = "audio/*";
    audioInput.className = "arkszept-audio-input arkszept-hidden";
    audioInput.addEventListener("change", () => {
        const f = audioInput.files && audioInput.files[0];
        if (f) void vosProcessPickedFile(f);
    });
    textarea.addEventListener("paste", (ev) => {
        const items = (ev as ClipboardEvent).clipboardData?.items;
        if (!items) return;
        for (const it of items) {
            if (it.type.startsWith("image/")) {
                const f = it.getAsFile();
                if (f) {
                    ev.preventDefault();
                    void iosProcessPickedFile(f);
                }
                return;
            }
            // U4c: wklejanie pliku audio do textarei (jak obraz)
            if (it.type.startsWith("audio/")) {
                const f = it.getAsFile();
                if (f) {
                    ev.preventDefault();
                    void vosProcessPickedFile(f);
                }
                return;
            }
        }
    });

    const sendBtn = makeButton(
        "popup-btn popup-btn--control popup-btn--solid arkszept-send",
        "Wyślij"
    );

    const composerRow = document.createElement("div");
    composerRow.className = "arkszept-composer";
    const toolRefs = buildComposerTools();
    const toolTtl = toolRefs.ttlBtn;
    composerRow.appendChild(toolRefs.host);
    composerRow.appendChild(textarea);
    composerRow.appendChild(toolRefs.ttlBtn); // W3c: TTL miedzy polem a Wyślij
    composerRow.appendChild(sendBtn);

    // meta-wiersz pod kompozerem: licznik linii telepatii (pkt 7.1) +
    // wiersz "Do:" (multicast, pkt 7.2); picker odbiorcow nad meta-wierszem
    const metaRow = document.createElement("div");
    metaRow.className = "arkszept-composer-meta";
    const lineCounter = document.createElement("span");
    lineCounter.className = "arkszept-line-counter arkszept-hidden";
    metaRow.appendChild(lineCounter);
    const doBtn = makeButton("arkszept-do-btn", "Odbiorcy: —", "Odbiorcy — kliknij, aby zmienić");
    doBtn.addEventListener("click", () => togglePicker());
    metaRow.appendChild(doBtn);
    // U4b: wskaznik nagrywania przy textarei (czerwona kropka + czas, pkt 7)
    const recInd = document.createElement("span");
    recInd.className = "arkszept-rec arkszept-hidden";
    const recDot = document.createElement("span");
    recDot.className = "arkszept-rec-dot";
    recInd.appendChild(recDot);
    const recTime = document.createElement("span");
    recTime.className = "arkszept-rec-time";
    recTime.textContent = "0:00";
    recInd.appendChild(recTime);
    metaRow.appendChild(recInd);
    const pickerHost = document.createElement("div");
    pickerHost.className = "arkszept-picker-host";
    // W32: host overlay pickera emoji - absolutny w root (wzorzec
    // menu-host); doklejany do root, nie do convPane (layout nietkniety)
    const emojiHost = document.createElement("div");
    emojiHost.className = "arkszept-emoji-host";
    emojiHost.id = "arkszept-emoji-host";

    // Row 5: checkboxy rozmowy (Szyfruj szepty zostaje - pkt 7; Enter
    // wysyla - zachowanie v2). W3a: master Telepatia usuniety calkowicie
    const checkRow = document.createElement("div");
    checkRow.className = "arkszept-row";

    const encryptLabel = document.createElement("label");
    encryptLabel.className = "popup-check arkszept-encrypt";
    encryptLabel.title = "Wyłącza tylko szyfrowanie wychodzące; ustawienie chwilowe (po restarcie klienta zawsze włączone)";
    const encryptCheck = document.createElement("input");
    encryptCheck.type = "checkbox";
    encryptCheck.checked = true;
    const encryptText = document.createElement("span");
    encryptText.textContent = "Szyfruj szepty";
    encryptLabel.appendChild(encryptCheck);
    encryptLabel.appendChild(encryptText);

    const enterLabel = document.createElement("label");
    enterLabel.className = "popup-check arkszept-check";
    const enterCheck = document.createElement("input");
    enterCheck.type = "checkbox";
    const enterText = document.createElement("span");
    enterText.textContent = "Enter wysyła";
    enterLabel.appendChild(enterCheck);
    enterLabel.appendChild(enterText);

    checkRow.appendChild(encryptLabel);
    checkRow.appendChild(enterLabel);

    // Row 6: pasek statusu (strefa 5): status + stopka w jednym wierszu (F-7);
    // akcje destrukcyjne zyja w menu
    const bottomRow = document.createElement("div");
    bottomRow.className = "arkszept-row-spread arkszept-status-row";

    const status = document.createElement("div");
    status.className = "arkszept-status arkszept-grow";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.setAttribute("aria-atomic", "true");
    status.textContent = "";

    // Footer
    const footer = document.createElement("div");
    footer.className = "arkszept-footer";
    footer.textContent = "v" + PLUGIN_VERSION + " | " + PLUGIN_BUILD_DATE;

    bottomRow.appendChild(status);
    bottomRow.appendChild(footer);

    // U1: kolumna rozmowy = dawna zawartosc roota; root = [lista | rozmowa]
    const convPane = document.createElement("div");
    convPane.className = "arkszept-conv-pane";
    convPane.appendChild(contactRow);
    convPane.appendChild(contactInlineHost);
    convPane.appendChild(bannerHost);
    convPane.appendChild(historyWrap);
    convPane.appendChild(composerRow);
    convPane.appendChild(imgInput);
    convPane.appendChild(audioInput);
    convPane.appendChild(pickerHost);
    convPane.appendChild(metaRow);
    convPane.appendChild(checkRow);
    convPane.appendChild(bottomRow);

    const bodyRow = document.createElement("div");
    bodyRow.className = "arkszept-body";
    bodyRow.appendChild(listPane);
    bodyRow.appendChild(convPane);
    const scrollContent = document.createElement("div");
    scrollContent.className = "arkszept-scroll-content";
    scrollContent.appendChild(bodyRow);
    root.appendChild(scrollContent);
    root.appendChild(menuHost);
    root.appendChild(emojiHost);
    // U6b: nasluch binda nagrywania; U8d (poprawka E3 2026-09-22): listener
    // na WINDOW w fazie capture, nie na roocie - klik checkboxa w pickerze
    // powoduje renderPicker() i fokus spada na body, wiec Esc trafial poza
    // root i klient zamykal cale okno zamiast warstwy. Capture + stopPropagation
    // (klient ignoruje defaultPrevented) zatrzymuje window-level zamykajke
    // klienta; bez otwartej warstwy handler przepuszcza Esc dalej.
    window.addEventListener("keydown", onRootKeydown, true);
    window.addEventListener("click", onOutsideClick, true);
    // W3e: PTT (keyup konczy nagrywanie) + bezpiecznik blur - puszczenie
    // klawisza poza oknem (alt-tab) nie dostarczy keyupu, wiec bez
    // tego nagrywanie pobiegloby do recznego stopu
    window.addEventListener("keyup", onVoiceBindKeyup);
    // F-4a (audyt W8): named handler — anonymous arrow nie dawal sie
    // zdjac w destroy(), wiec kazdy cykl init/destroy doklejal listener
    window.addEventListener("blur", onWindowBlur);
    // 4.0.20: bez wymuszonego domyslu "two" — persistent popup handle (v4.0.18)
    // potrafil zakonczyc rozmiar okna bez ponownego odpalenia RO, wiec klasa
    // z inita zostawala w waskim oknie (~350 px) i ucinala content. Pierwszy
    // pomiar doklejamy synchronicznie po przypisaniu ui (ponizej); RO pilnuje
    // dalszych zmian na zywo.

    // F12: drugi stopien kompresji ponizej 240 px wysokosci roota.
    // Pomiar border-box (getBoundingClientRect), NIE contentRect z entry:
    // contentRect nie liczy paddingu, a .arkszept-compact zmienia padding roota,
    // wiec pomiar contentRect oscylowalby wokol progu (petla sprzezenia:
    // ON zmniejsza padding -> pomiar rosnie -> OFF -> ... -> flapping,
    // "element is not stable" w e2e)
    if (typeof ResizeObserver !== "undefined") {
        rootResizeObserver = new ResizeObserver(() => {
            if (!ui || ui.root !== root) return;
            const rect = root.getBoundingClientRect();
            root.classList.toggle("arkszept-compact", rect.height < 240);
            // U1: auto-dobor layoutu z szerokosci (prog 640 px, UI-v3 pkt 2);
            // pomiar border-box jak wyzej - klasa layoutu nie rusza
            // poziomego paddingu roota, wiec nie ma petli sprzezenia
            applyLayout(rect.width);
            positionEmojiPanel();
        });
        rootResizeObserver.observe(root);
    }

    ui = {
        root: root,
        listPane: listPane,
        convPane: convPane,
        contactList: list,
        search: search,
        backBtn: backBtn,
        backBadge: backBadge,
        convName: convName,
        bearerChip: bearerChip,
        ttlChip: ttlChip,
        logChip: logChip,
        shieldBtn: shieldBtn,
        menuBtn: menuBtn,
        contactInlineHost: contactInlineHost,
        menuHost: menuHost,
        bannerHost: bannerHost,
        history: history,
        historyWrap: historyWrap,
        newBelow: newBelow,
        newBelowCount: newBelowCount,
        textarea: textarea,
        encryptCheck: encryptCheck,
        enterCheck: enterCheck,
        toolTtl: toolTtl,
        settingsBtn: settingsBtn,
        toolEmoji: toolRefs.emojiBtn,
        micBtn: toolRefs.micBtn,
        imgBtn: toolRefs.imgBtn,
        fileBtn: toolRefs.fileBtn,
        lineCounter: lineCounter,
        doBtn: doBtn,
        pickerHost: pickerHost,
        emojiHost: emojiHost,
        sendBtn: sendBtn,
        status: status,
    };

    // 4.0.20: pierwszy pomiar szerokosci juz na starcie (zamiast wymuszonego
    // domyslu two) — waskie okno dostaje single-pane od razu, szerokie dwa
    // panele; RO dopina zmiany rozmiaru na zywo. Detached content (popup
    // budowany przed otwarciem) mierzy 0 = single, RO po otwarciu poprawia.
    applyLayout(root.getBoundingClientRect().width);

    // Events
    search.addEventListener("input", () => {
        listSearch = search.value;
        renderContactList();
    });

    // U1 (UI-v3 pkt 11): klawiatura na liscie - strzalki poruszaja fokus
    // od aktywnego wiersza, Enter aktywuje rozmowe
    list.addEventListener("keydown", onContactListKeydown);


    history.addEventListener("scroll", () => {
        onHistoryScroll();
    });

    newBelow.addEventListener("click", () => {
        if (!ui) return;
        scrollHistoryToBottom();
        onHistoryScroll();
    });

    scrollContent.addEventListener("scroll", positionEmojiPanel);

    textarea.addEventListener("input", () => {
        noteDraftInput();
        autoGrowTextarea();
        updateControlsEnabled(); // U2: licznik linii + blokada Wyslij (pkt 7.1)
    });

    textarea.addEventListener("keydown", onComposerKeydown);

    encryptCheck.addEventListener("change", () => {
        if (!ui || activeContactName === null) return;
        const c = contacts.get(activeContactName);
        if (!c) return;
        c.encryptOut = ui.encryptCheck.checked;
        setStatus(
            c.encryptOut
                ? MSG_CRYPTO_ON
                : "Szyfrowanie wyłączone — szepty wychodzą jawnie",
            c.encryptOut ? "success" : "info"
        );
        updateControlsEnabled();
        // W3e: pigulka "bez szyfr." / zegarek TTL na lisci zaleza od
        // encryptOut - bez tego wiersz pokazywal stary stan do nastepnego
        // renderContactList
        renderContactList();
        // F-2: renderPairZone (tarcza L10 + baner + menu) - sam renderShield
        // zostawial baner "Zweryfikuj" po wylaczeniu szyfrowania
        renderPairZone();
        // U7a: interlock rusza widocznosc kontrolek w dymkach (reakcje,
        // zdalne kasowanie) - historia musi sie przerenderowac
        renderHistory();
    });

    enterCheck.addEventListener("change", () => {
        if (!ui) return;
        void (async () => {
            if (!ui) return;
            const previous = enterSends;
            const next = ui.enterCheck.checked;
            ui.enterCheck.disabled = true;
            const saved = await saveEnterSends(next);
            if (!ui) return;
            ui.enterCheck.disabled = false;
            if (!saved) {
                ui.enterCheck.checked = previous;
                setStatus("Nie zapisano ustawienia klawisza Enter", "error");
                return;
            }
            enterSends = next;
        })();
    });

    sendBtn.addEventListener("click", () => {
        void sendText();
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
            // brudny formularz inline: zamkniecie okna nie moze skasowac
            // zmian bez pytania (popup jest persistent - tresc i tak
            // zostaje, ale pytanie daje jawną decyzje uzytkownika)
            if (inlineMode !== null && inlineDirty) {
                showInlineGuard(() => {
                    // 1i (B5d): zamkniecie okna w trakcie nagrywania je
                    // konczy (persistent popup zyje dalej — po reopen
                    // wskaznik nagrywania ma byc martwy)
                    if (vosRecording || vosStartPending || vosStopPending) void finishVosRecording();
                    if (popup) {
                        // self-close: nie licz jako client-close (guard)
                        selfCloseInProgress = true;
                        try {
                            popup.close();
                        } finally {
                            selfCloseInProgress = false;
                        }
                    }
                });
                return;
            }
            // 1i (B5d): jak wyzej — prosta sciezka zamkniecia
            if (vosRecording || vosStartPending || vosStopPending) void finishVosRecording();
            selfCloseInProgress = true;
            try {
                popup.close();
            } finally {
                selfCloseInProgress = false;
            }
        } else {
            // v4.0.18: klient zamknal okno na pointerdown (footer button
            // zyje poza panelem — useDockablePopup zamyka przed onClick).
            // Komenda toggle z tej samej gesty ma je zamknac, a nie otworzyc
            // — pomijamy reopen. Guard zuzywa sie jednorazowo.
            if (lastClientCloseAt && Date.now() - lastClientCloseAt < CLIENT_CLOSE_GUARD_MS) {
                lastClientCloseAt = 0;
                return;
            }
            void popup.open();
            resetTransientOverlays();
            // U1: lądowanie w trybie jednopanelowym (nieprzeczytane
            // wygrywaja); bezpieczne tez przy pierwszym otwarciu (ui
            // jeszcze nie istnieje -> renderPaneVisibility odpada)
            applyOpenLanding();
            // Klient keszuje tresc persistent popupu, wiec createContent (i
            // scheduleInitialScroll z buildContent) odpala sie tylko przy
            // pierwszym otwarciu. Przy re-openie scroll na dol idzie stad.
            // Przy pierwszym otwarciu ui jeszcze nie istnieje i scheduler
            // z buildContent robi swoje - podwojne odpalenie jest bezbolesne.
            scheduleInitialScroll();
        }
    } catch (err) {
        console.error("arkszept toggle error:", err);
    }
}

export async function init(api: PluginApi): Promise<PluginInfo> {
    if (pluginLifecycleActive || pluginDestroyPromise) await destroy();
    const lifecycle = ++pluginLifecycleGeneration;
    pluginLifecycleActive = true;
    apiRef = api;
    const info: PluginInfo = {
        name: "ArkSzept",
        version: PLUGIN_VERSION,
        author: "Isithunzi000",
        description: "E2E szyfrowany komunikator: teksty, obrazki i wiadomości głosowe między sparowanymi graczami. Serwer gry widzi wyłącznie zaszyfrowane ramki (alias /arkszept).",
    };
    enterSends = loadEnterSends();

    if (!syncCharacterContext()) {
        resetCharacterRuntime();
        loadContacts();
    }
    if (contacts.size > 0) {
        const first = contacts.keys().next();
        activeContactName = first.done ? null : first.value;
    }

    const registeredPopup = (await api.ui.registerPersistentPopup({
        id: POPUP_ID,
        title: "ArkSzept",
        createContent: async () => {
            if (!pluginLifecycleActive || lifecycle !== pluginLifecycleGeneration) return "";
            return buildContent();
        },
        // v4.0.18: startowy rozmiar okna — po wejsciu w ustawienia wszystko
        // widac bez scrolla (dawny domysl klienta 640x288 ucinal sekcje
        // bindu). Kapy 85vw/85vh: okno zawsze miesci sie w viewportcie;
        // rozmiar ustawiony przez usera (resize) zawsze wygrywa z initial.
        initialWidth: "min(1000px, 85vw)",
        initialHeight: "min(650px, 85vh)",
    })) as PopupHandle;
    if (!pluginLifecycleActive || lifecycle !== pluginLifecycleGeneration) {
        if (registeredPopup) {
            try { if (registeredPopup.isOpen) registeredPopup.close(); } catch { /* ignore */ }
        }
        return info;
    }
    if (!registeredPopup) throw new Error("Nie udało się zarejestrować okna ArkSzept.");
    popup = registeredPopup;

    // v4.0.18: guard footer-toggle — onClose odpala sie tez przy
    // zamknieciu inicjowanym przez klienta (pointerdown poza panelem,
    // X, Escape); self-close oznacza togglePopup/destroy i guarda nie
    // uzbraja (bez tego klawiaturowy alias sam siebie blokowalby).
    // Klient odpala closeCallbacks NAWET gdy popup byl juz zamkniety
    // (PluginApi.closePopup nie sprawdza isOpen), wiec guard uzbrajamy
    // tylko przy faktycznie otwartym oknie — inaczej pierwszy klik
    // w stopke wlasnym pointerdownem zjadalby sam siebie.
    registeredPopup.onClose(() => {
        if (lifecycle === pluginLifecycleGeneration && pluginLifecycleActive &&
            !selfCloseInProgress && popup && popup.isOpen) lastClientCloseAt = Date.now();
    });

    menuHandle = api.ui.addPopupMenuEntry("ArkSzept", () => {
        togglePopup();
    }) as MenuHandle;

    // v4.0.18: footer button w globalnym pasku klawiszy klienta (ten sam
    // mechanizm co ArkMail). DOKLADNIE to, co oferuje API klienta:
    // tone "danger" (czerwony styl klienta), bez state (brak is-on/
    // kropki), bez order, bez wlasnego CSS — dashed border dokleja sam
    // klient przez .footer-button--plugin.
    footerHandle = api.ui.registerFooterButton(POPUP_ID, {
        label: "ArkSzept",
        command: "/arkszept",
        tone: "danger",
    });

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
        (line: AnsiAwareBuffer, matches: RegExpMatchArray) => handleEcho(line, matches, "szept"),
        TAG
    );
    api.triggers.register(
        TELEPATHY_ECHO_RE,
        (line: AnsiAwareBuffer, matches: RegExpMatchArray) => handleEcho(line, matches, "telepatia"),
        TAG
    );
    api.triggers.register(
        TELEPATHY_REMOTE_RE,
        (line: AnsiAwareBuffer, matches: RegExpMatchArray) => handleIncomingTeleRemote(line, matches),
        TAG
    );
    api.triggers.register(
        TELEPATHY_LOCAL_RE,
        (line: AnsiAwareBuffer, matches: RegExpMatchArray) => handleIncomingTeleLocal(line, matches),
        TAG
    );
        api.triggers.register(
        ERR_WHISPER_RE,
        (line: AnsiAwareBuffer) => handleSendError(line, "generic", "szept"),
        TAG
    );
    api.triggers.register(
        ERR_TELEPATHY_RE,
        (line: AnsiAwareBuffer) => handleSendError(line, "generic", "telepatia"),
        TAG
    );
    api.triggers.register(
        ERR_TELEPATHY_OFFLINE_RE,
        (line: AnsiAwareBuffer) => handleSendError(line, "offline", "telepatia"),
        TAG
    );
    api.triggers.register(
        ERR_TELEPATHY_INACTIVE_RE,
        (line: AnsiAwareBuffer) => handleSendError(line, "inactive", "telepatia"),
        TAG
    );

    window.addEventListener("storage", onCharacterStorage);
    api.events.on("gmcp.char.info", onCharacterGmcp);

    // W9 (audyt): init bez destroy (bug klienta) nie moze dokleic sweepa —
    // ta sama klasa wycieku co F-4a; listenery deduplikuje addEventListener
    if (sweepTimerId !== null) {
        window.clearInterval(sweepTimerId);
        sweepTimerId = null;
    }
    // znikajace wiadomosci (F9): sweep wygaslonych wpisow co 1 s
    // F-4a (audyt W8): id zapamietane — destroy() musi zatrzymac interwal,
    // inaczej kazdy restart pluginu dokleja kolejny sweep
    sweepTimerId = window.setInterval(sweepExpired, 1000);

    return info;
}

export async function destroy(): Promise<void> {
    if (pluginDestroyPromise) {
        await pluginDestroyPromise;
        return;
    }
    if (!pluginLifecycleActive && pluginLifecycleGeneration > 0) return;
    pluginLifecycleActive = false;
    const lifecycle = ++pluginLifecycleGeneration;
    pluginDestroyPromise = (async () => {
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
        try {
            apiRef.events.off("gmcp.char.info", onCharacterGmcp);
        } catch {
            // ignore
        }
    }
    window.removeEventListener("storage", onCharacterStorage);

    if (menuHandle) {
        try {
            menuHandle.remove();
        } catch {
            // ignore
        }
        menuHandle = null;
    }

    // v4.0.18: teardown footer buttona — restart pluginu nie moze
    // zostawiac wiszacego klawisza w pasku klienta
    if (footerHandle) {
        try {
            footerHandle.remove();
        } catch {
            // ignore
        }
        footerHandle = null;
    }

    if (popup) {
        try {
            if (popup.isOpen) {
                // self-close: destroy nie moze zostawiac uzbrojonego guarda
                selfCloseInProgress = true;
                try {
                    popup.close();
                } finally {
                    selfCloseInProgress = false;
                }
            }
        } catch {
            // ignore
        }
        popup = null;
    }
    lastClientCloseAt = 0;
    selfCloseInProgress = false;

    removeStyle();
    resetCharacterRuntime();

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
        ambiguousPendingSends.clear();
    } catch {
        // ignore
    }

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

    // F-4a/b/c (audyt W8): teardown cyklu zycia — bez tego kazdy restart
    // pluginu doklejal sweep/listenery, a nagrywanie i blob URL wisiably
    if (sweepTimerId !== null) {
        window.clearInterval(sweepTimerId);
        sweepTimerId = null;
    }
    window.removeEventListener("keydown", onRootKeydown, true);
    window.removeEventListener("click", onOutsideClick, true);
    rootResizeObserver?.disconnect();
    rootResizeObserver = null;
    window.removeEventListener("keyup", onVoiceBindKeyup);
    window.removeEventListener("blur", onWindowBlur);
    singlePaneView = "list";
    settingsOpen = false;
    helpOpen = false;
    ttlMenuOpen = false;
    sasViewOpen = false;
    bindCapturing = false;
    resetTransientOverlays();
    vosAbort();
    iosAbort();
    try { await vos.close?.(); } catch { /* ignore */ }
    try { await ios.close?.(); } catch { /* ignore */ }
    for (const c of contacts.values()) {
        for (const e of c.history) revokeImageUrl(e);
    }
    // W9 (audyt): klon URL otwartego overlayu zoomu
    if (iosOverlayUrl) {
        try { URL.revokeObjectURL(iosOverlayUrl); } catch { /* ignore */ }
        iosOverlayUrl = null;
    }

    // stan silnika NIE jest kasowany - snapshoty w localStorage pozwalaja
    // wznowic sesje po restarcie klienta (pkt. 11)
    contacts.clear();
    activeContactName = null;
    ui = null;
    inlineMode = null;
    inlineDirty = false;
    inlineSubmit = null;
    inlineGuardAction = null;
    lastSentAt = -1e15;
    lastSentRef = null;
    sendErrors.clear();
    // 4.7.0-dev.1: dziennik zyje w RAM — destroy musi go zerowac razem
    // z reszta zasobow (po przeladowaniu /reload-plugin zaczyna od pustego)
    sentLog.clear();
    sentLogViewOpen = false;
    busy = false;
    apiRef = null;
    // A5: stan wyboru odbiorcow multicastu nie moze przetrwac destroy() -
    // wisi z zaznaczeniami po kontaktach, ktorych juz nie ma w pamieci
    mcMode = "current";
    mcPicked = new Set<string>();
    mcAutoNote = null;
    })();
    try {
        await pluginDestroyPromise;
    } finally {
        if (pluginLifecycleGeneration === lifecycle) pluginDestroyPromise = null;
    }
}
