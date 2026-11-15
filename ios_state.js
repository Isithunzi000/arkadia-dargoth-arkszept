// Maszyna stanów podglądu obrazu (fala B4) — identyczny moduł w dg i www
// (strażnik parity porównuje 1:1). Jawny stan zastępuje wiszące flagi
// iosEncoding/iosPreview; licznik generacji unieważnia sieroty drabinki;
// wysyłka możliwa tylko ze stanu GOTOWY i tylko z zamrożonej migawki.
//
// Stany:  PUSTY -> (pick) -> PROWIZORKA -> (final) -> GOTOWY
//               \-> (błąd) -------------/        \-> (re-enkod szarości) -> GOTOWY
// Zasady:
//   * nowy pick ZAWSZE wygrywa — koniec milczących odrzutów;
//   * wynik rungu z obcej generacji ląduje w koszu (sierota drabinki
//     nie nadpisze nowszego podglądu);
//   * re-enkod szarości zostawia stary final na ekranie z notką;
//   * porażka zachowuje ostatni dobry podgląd, gdy taki istniał.

export const IMG_STATE_EMPTY = "empty";
export const IMG_STATE_PROVISIONAL = "provisional";
export const IMG_STATE_READY = "ready";

// Kontrakt napisów B4 (zamrożony, identyczny w obu klientach, znak do znaku)
export const IMG_NOTE_PROCESSING =
    "Szybki podgląd — obraz pełnej jakości jeszcze się przetwarza…";
export const IMG_NOTE_GRAY =
    "Przeliczam na wersję szarą — to chwilę potrwa…";
export const IMG_NOTE_SEND_WAIT =
    "Poczekaj na obraz pełnej jakości";
export const IMG_ERR_WITH_PREV =
    "Nie udało się przetworzyć obrazu. Ostatni dobry podgląd jest zachowany — możesz wybrać obraz ponownie.";
export const IMG_ERR_NO_PREV =
    "Nie udało się przetworzyć obrazu. Spróbuj wybrać go ponownie.";

function validFinalPreview(value) {
    return !!value && value.provisional !== true &&
        (value.format === 0 || value.format === 3) &&
        value.encoded instanceof Uint8Array && value.encoded.length > 0 &&
        Number.isSafeInteger(value.width) && value.width > 0 &&
        Number.isSafeInteger(value.height) && value.height > 0 &&
        typeof value.caption === "string";
}

export function createIosPreviewState() {
    let state = IMG_STATE_EMPTY;
    let generation = 0;
    let revision = 0;
    let preview = null;     // aktualny podgląd (prowizorka albo final)
    let rollback = null;    // ostatni final zachowany na wypadek porażki nowego picku
    let encoding = false;   // drabinka w toku
    let grayRecalc = false; // faza: przeliczanie wersji szarej
    let grayTarget = null;  // cel przeliczania (boolean), fala B5

    function versioned(value) {
        revision += 1;
        return Object.assign({}, value, { generation, revision });
    }

    return {
        get state() { return state; },
        get generation() { return generation; },
        get preview() { return preview; },
        get encoding() { return encoding; },
        get grayRecalc() { return grayRecalc; },
        get grayTarget() { return grayTarget; },

        // Nowy wybór obrazu: ZAWSZE wygrywa — stara drabinka unieważniona.
        // Ostatni final zostaje widoczny do pierwszej udanej publikacji i
        // stanowi punkt powrotu przy każdej porażce nowej operacji.
        beginPick() {
            generation += 1;
            encoding = true;
            grayRecalc = false;
            grayTarget = null;
            if (state === IMG_STATE_READY && validFinalPreview(preview)) {
                rollback = preview;
            } else if (!rollback) {
                state = IMG_STATE_EMPTY;
                preview = null;
            }
            if (rollback) {
                state = IMG_STATE_READY;
                preview = rollback;
            }
            return generation;
        },

        // Publikacja prowizorki WebP (rung-0) — tylko dla bieżącej generacji.
        publishProvisional(gen, prov) {
            if (gen !== generation) return false;
            preview = versioned(prov);
            state = IMG_STATE_PROVISIONAL;
            return true;
        },

        // Publikacja finalu — tylko dla bieżącej generacji.
        publishFinal(gen, final) {
            if (gen !== generation || !validFinalPreview(final)) return false;
            preview = versioned(final);
            state = IMG_STATE_READY;
            encoding = false;
            rollback = null;
            return true;
        },

        // Re-enkod szarości: dozwolony tylko z GOTOWY; stary final zostaje
        // widoczny, wysyłka zablokowana do końca przeliczania. Cel (gray)
        // pamiętany w maszynie: UI renderuje checkbox z celu, a powtórzony
        // klik w ten sam cel NIE restartuje drabinki — restart osieracał
        // bieżący enkod, a na wolnym silniku pętla restartów nigdy nie
        // kończyła się w budżecie czasu (fala B5, RED dg-e2e webkit-a).
        beginGrayRecalc(gray) {
            if (state !== IMG_STATE_READY) return false;
            if (grayRecalc && grayTarget === gray) return false;
            generation += 1;
            encoding = true;
            grayRecalc = true;
            grayTarget = gray;
            rollback = null;
            return generation;
        },

        // Koniec re-enkodu — nowy final podmienia podgląd.
        publishGray(gen, final) {
            if (gen !== generation || !validFinalPreview(final)) return false;
            preview = versioned(final);
            encoding = false;
            grayRecalc = false;
            grayTarget = null;
            state = IMG_STATE_READY;
            return true;
        },

        // Porażka drabinki: komunikat zależy od tego, co było na ekranie.
        // Zwraca kontraktowy napis błędu albo null dla obcej generacji.
        fail(gen) {
            if (gen !== generation) return null;
            generation += 1; // porażka zamyka transakcję i odrzuca jej późne wyniki
            encoding = false;
            grayRecalc = false;
            grayTarget = null;
            if (rollback && validFinalPreview(rollback)) {
                preview = versioned(rollback);
                state = IMG_STATE_READY;
                rollback = null;
                return IMG_ERR_WITH_PREV;
            }
            rollback = null;
            if (state === IMG_STATE_PROVISIONAL) {
                preview = null;
                state = IMG_STATE_EMPTY;
                return IMG_ERR_NO_PREV;
            }
            if (state === IMG_STATE_READY && validFinalPreview(preview)) {
                preview = versioned(preview);
                return IMG_ERR_WITH_PREV;
            }
            return IMG_ERR_NO_PREV;
        },

        // Anulowanie / wysyłka: stan czysty, bieżący enkod unieważniony.
        clear() {
            generation += 1;
            state = IMG_STATE_EMPTY;
            preview = null;
            rollback = null;
            encoding = false;
            grayRecalc = false;
            grayTarget = null;
        },

        // Podpis należy do konkretnego obiektu podglądu. Odłączone pole
        // starszego renderu nie może zmienić nowszego finalu.
        updateCaption(owner, caption) {
            if (!owner || owner !== preview || typeof caption !== "string") return false;
            preview.caption = caption;
            return true;
        },

        // Wysyłka wymaga spokojnego, aktualnego i kompletnego finalu.
        canSend() {
            return state === IMG_STATE_READY && !encoding &&
                validFinalPreview(preview) &&
                preview.generation === generation && preview.revision === revision;
        },

        // Migawka do wysyłki kopiuje także bajty. Późniejsza mutacja podglądu
        // ani samej migawki nie zmienia drugiej strony.
        snapshot() {
            if (!this.canSend()) return null;
            return Object.freeze(Object.assign({}, preview, {
                encoded: new Uint8Array(preview.encoded),
            }));
        },
    };
}

// Etykieta podglądu — jedno brzmienie w obu klientach (kontrakt B4):
// prowizorka: "N linii, ~X s · WebP 480 px q30 · W×H[ · skala szarosci]"
// final:      "N linii, ~X s · AVIF · W×H · jakość Q[ · skala szarosci]"
export function imagePreviewLabel(p, lines, etaText) {
    const fmtName = p.format === 3 ? "AVIF" : "WebP";
    if (p.provisional) {
        return lines + " linii, " + etaText + " · " +
            fmtName + " " + p.maxDim + " px q" + p.quality +
            " · " + p.width + "×" + p.height +
            (p.gray ? " · skala szarości" : "");
    }
    return lines + " linii, " + etaText + " · " +
        fmtName + " · " + p.width + "×" + p.height + " · jakość " + p.quality +
        (p.gray ? " · skala szarości" : "");
}
