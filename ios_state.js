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

export function createIosPreviewState() {
    let state = IMG_STATE_EMPTY;
    let generation = 0;
    let preview = null;     // aktualny podgląd (prowizorka albo final)
    let encoding = false;   // drabinka w toku
    let grayRecalc = false; // faza: przeliczanie wersji szarej
    let grayTarget = null;  // cel przeliczania (boolean), fala B5

    return {
        get state() { return state; },
        get generation() { return generation; },
        get preview() { return preview; },
        get encoding() { return encoding; },
        get grayRecalc() { return grayRecalc; },
        get grayTarget() { return grayTarget; },

        // Nowy wybór obrazu: ZAWSZE wygrywa — stara drabinka unieważniona,
        // stary podgląd odrzucony natychmiast (nie ma milczących odrzutów).
        beginPick() {
            generation += 1;
            encoding = true;
            grayRecalc = false;
            grayTarget = null;
            state = IMG_STATE_EMPTY;
            preview = null;
            return generation;
        },

        // Publikacja prowizorki WebP (rung-0) — tylko dla bieżącej generacji.
        publishProvisional(gen, prov) {
            if (gen !== generation) return false;
            preview = prov;
            state = IMG_STATE_PROVISIONAL;
            return true;
        },

        // Publikacja finalu — tylko dla bieżącej generacji.
        publishFinal(gen, final) {
            if (gen !== generation) return false;
            preview = final;
            state = IMG_STATE_READY;
            encoding = false;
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
            return generation;
        },

        // Koniec re-enkodu — nowy final podmienia podgląd.
        publishGray(gen, final) {
            if (gen !== generation) return false;
            preview = final;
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
            encoding = false;
            grayRecalc = false;
            grayTarget = null;
            if (state === IMG_STATE_PROVISIONAL) {
                preview = null;
                state = IMG_STATE_EMPTY;
                return IMG_ERR_NO_PREV;
            }
            return IMG_ERR_WITH_PREV;
        },

        // Anulowanie / wysyłka: stan czysty, bieżący enkod unieważniony.
        clear() {
            generation += 1;
            state = IMG_STATE_EMPTY;
            preview = null;
            encoding = false;
            grayRecalc = false;
            grayTarget = null;
        },

        // Wysyłka możliwa tylko ze spokojnego GOTOWY (final, nie prowizorka).
        canSend() {
            return state === IMG_STATE_READY && !encoding;
        },

        // Migawka do wysyłki — zamrożona kopia z momentu GOTOWY; to, co
        // pokazano, idzie na drut, nawet gdyby podgląd się potem zmienił.
        snapshot() {
            if (!this.canSend()) return null;
            return Object.freeze(Object.assign({}, preview));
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
