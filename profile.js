/**
 * profile.js - host profile: every game-specific string and rule of the core
 * modules lives here. The default profile ({arkadia_profile}) targets the
 * Arkadia MUD: Polish on-screen strings and Arkadia carrier commands
 * ("szepnij" / "pomysl do"). Bearer ids are host-defined strings; the Arkadia
 * clients use "szept" (whisper) and "telepatia" (telepathy).
 *
 * To retarget the library at another game or app, build your own profile
 * object with the same shape and pass it to the functions (every parameterized
 * function falls back to {arkadia_profile} when called without one).
 *
 * All string literals below are byte-identical with the source plugin
 * (provenance: IMPORT-MANIFEST.json, source pin 0a096360).
 */

/** @param {[key: string]: any} obj @returns {[key: string]: any} */
function deepFreeze(obj) {
    for (const value of Object.values(obj)) {
        if (value && typeof value === "object" && !Object.isFrozen(value)) deepFreeze(value);
    }
    return Object.freeze(obj);
}

export const arkadiaProfile = deepFreeze({
    carriers: {
        // bearer id -> wire rules. echoAppendsDot: the game echo of this carrier
        // may end with a sentence dot that base32 armor never carries.
        szept:     { echoAppendsDot: false },
        telepatia: { echoAppendsDot: true },
    },
    commandWhisper:   (dative, payload)   => "szepnij " + String(dative) + " " + String(payload),
    commandTelepathy: (genitive, payload) => "pomysl do " + String(genitive) + " " + String(payload),
    notices: {
        incoming:          (sender)   => String(sender) + " szepcze do Ciebie tajemniczą wiadomość",
        echo:              (genitive) => "Szepczesz do " + String(genitive) + " tajemniczą wiadomość",
        telepathyIncoming: (sender)   => "Telepatia od " + String(sender) + ": tajemnicza wiadomość",
        telepathyEcho:     (genitive) => "Telepatia do " + String(genitive) + ": tajemnicza wiadomość",
        telepathyInvalid:  (sender)   => "Telepatia od " + String(sender) + ": niezgodna wiadomość (zignorowano)",
    },
    image: {
        noteProcessing: "Szybki podgląd — obraz pełnej jakości jeszcze się przetwarza…",
        noteGray:       "Przeliczam na wersję szarą — to chwilę potrwa…",
        noteSendWait:   "Poczekaj na obraz pełnej jakości",
        errWithPrev:    "Nie udało się przetworzyć obrazu. Ostatni dobry podgląd jest zachowany — możesz wybrać obraz ponownie.",
        errNoPrev:      "Nie udało się przetworzyć obrazu. Spróbuj wybrać go ponownie.",
        // Preview label builders (B4 contract). fmtName is "AVIF" for format 3,
        // "WebP" otherwise - the codec names stay universal.
        previewLabelProvisional: (p, lines, etaText) => {
            const fmtName = p.format === 3 ? "AVIF" : "WebP";
            return lines + " linii, " + etaText + " \u00b7 " +
                fmtName + " " + p.maxDim + " px q" + p.quality +
                " \u00b7 " + p.width + "\u00d7" + p.height +
                (p.gray ? " \u00b7 skala szaro\u015bci" : "");
        },
        previewLabelFinal: (p, lines, etaText) => {
            const fmtName = p.format === 3 ? "AVIF" : "WebP";
            return lines + " linii, " + etaText + " \u00b7 " +
                fmtName + " \u00b7 " + p.width + "\u00d7" + p.height +
                " \u00b7 jako\u015b\u0107 " + p.quality +
                (p.gray ? " \u00b7 skala szaro\u015bci" : "");
        },
    },
    voice: {
        skipNoVoice:    "starsza wersja — brak głosu (VoS)",
        skipOverBudget: "nagranie nie mieści się w budżecie",
    },
    // Web audio adapter session errors (consumed by arkszept-js-media).
    // Shown to the user verbatim by the clients. Values are byte-identical
    // with the source plugin's adapter (ASCII-folded Polish).
    audio: {
        recordingInProgress: "Nagrywanie juz trwa",
        noActiveRecording:   "Brak aktywnego nagrania",
        closedOrAborted:     "Nagrywanie zamkniete lub przerwane",
        workletAckTimeout:   "AudioWorklet ACK timeout",
    },
});
