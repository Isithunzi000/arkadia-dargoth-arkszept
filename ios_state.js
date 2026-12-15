// Image preview state machine (wave B4) - identical module in dg and www
// (the parity guard compares 1:1). An explicit state replaces dangling
// iosEncoding/iosPreview flags; a generation counter invalidates ladder orphans;
// sending is possible only from the READY state and only from a frozen snapshot.
//
// States:  EMPTY -> (pick) -> PROVISIONAL -> (final) -> READY
//               \-> (error) -------------/        \-> (grayscale re-encode) -> READY
// Rules:
//   * a new pick ALWAYS wins - an end to silent rejections;
//   * a rung result from a foreign generation lands in the trash (a ladder
//     orphan must not overwrite a newer preview);
//   * grayscale re-encode leaves the old final on screen with a note;
//   * failure keeps the last good preview, if one existed.

import { arkadiaProfile } from "./profile.js";

export const IMG_STATE_EMPTY = "empty";
export const IMG_STATE_PROVISIONAL = "provisional";
export const IMG_STATE_READY = "ready";

// B4 label contract (frozen, identical in both clients, character for character).
// Values come from the host profile; the constants stay exported for client
// compatibility (Arkadia defaults = arkadiaProfile.image).
export const IMG_NOTE_PROCESSING = arkadiaProfile.image.noteProcessing;
export const IMG_NOTE_GRAY = arkadiaProfile.image.noteGray;
export const IMG_NOTE_SEND_WAIT = arkadiaProfile.image.noteSendWait;
export const IMG_ERR_WITH_PREV = arkadiaProfile.image.errWithPrev;
export const IMG_ERR_NO_PREV = arkadiaProfile.image.errNoPrev;

function validFinalPreview(value) {
    return !!value && value.provisional !== true &&
        (value.format === 0 || value.format === 3) &&
        value.encoded instanceof Uint8Array && value.encoded.length > 0 &&
        Number.isSafeInteger(value.width) && value.width > 0 &&
        Number.isSafeInteger(value.height) && value.height > 0 &&
        typeof value.caption === "string";
}

export function createIosPreviewState(profile = arkadiaProfile) {
    let state = IMG_STATE_EMPTY;
    let generation = 0;
    let revision = 0;
    let preview = null;     // current preview (provisional or final)
    let rollback = null;    // last final kept in case the new pick fails
    let encoding = false;   // ladder in progress
    let grayRecalc = false; // phase: grayscale version recomputation
    let grayTarget = null;  // recompute target (boolean), wave B5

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

        // New image pick: ALWAYS wins - the old ladder is invalidated.
        // The last final stays visible until the first successful publication and
        // is the return point on every failure of the new operation.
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

        // Publication of the provisional WebP (rung-0) - only for the current generation.
        publishProvisional(gen, prov) {
            if (gen !== generation) return false;
            preview = versioned(prov);
            state = IMG_STATE_PROVISIONAL;
            return true;
        },

        // Publication of the final - only for the current generation.
        publishFinal(gen, final) {
            if (gen !== generation || !validFinalPreview(final)) return false;
            preview = versioned(final);
            state = IMG_STATE_READY;
            encoding = false;
            rollback = null;
            return true;
        },

        // Grayscale re-encode: allowed only from READY; the old final stays
        // visible, sending blocked until the recomputation ends. The target (gray)
        // is remembered by the machine: the UI renders the checkbox from the target, and a repeated
        // click at the same target does NOT restart the ladder - a restart would orphan
        // the current encode, and on a slow engine a restart loop never
        // ended within the time budget (wave B5, RED dg-e2e webkit).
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

        // End of re-encode - the new final replaces the preview.
        publishGray(gen, final) {
            if (gen !== generation || !validFinalPreview(final)) return false;
            preview = versioned(final);
            encoding = false;
            grayRecalc = false;
            grayTarget = null;
            state = IMG_STATE_READY;
            return true;
        },

        // Ladder failure: the message depends on what was on screen.
        // Returns the contractual error string or null for a foreign generation.
        fail(gen) {
            if (gen !== generation) return null;
            generation += 1; // failure closes the transaction and discards its late results
            encoding = false;
            grayRecalc = false;
            grayTarget = null;
            if (rollback && validFinalPreview(rollback)) {
                preview = versioned(rollback);
                state = IMG_STATE_READY;
                rollback = null;
                return profile.image.errWithPrev;
            }
            rollback = null;
            if (state === IMG_STATE_PROVISIONAL) {
                preview = null;
                state = IMG_STATE_EMPTY;
                return profile.image.errNoPrev;
            }
            if (state === IMG_STATE_READY && validFinalPreview(preview)) {
                preview = versioned(preview);
                return profile.image.errWithPrev;
            }
            return profile.image.errNoPrev;
        },

        // Cancel / send: clean state, the current encode invalidated.
        clear() {
            generation += 1;
            state = IMG_STATE_EMPTY;
            preview = null;
            rollback = null;
            encoding = false;
            grayRecalc = false;
            grayTarget = null;
        },

        // The signature belongs to a specific preview object. A detached field
        // of an older render must not change a newer final.
        updateCaption(owner, caption) {
            if (!owner || owner !== preview || typeof caption !== "string") return false;
            preview.caption = caption;
            return true;
        },

        // Sending requires a calm, current and complete final.
        canSend() {
            return state === IMG_STATE_READY && !encoding &&
                validFinalPreview(preview) &&
                preview.generation === generation && preview.revision === revision;
        },

        // The send snapshot also copies the bytes. A later mutation of the preview
        // or of the snapshot itself does not change the other side.
        snapshot() {
            if (!this.canSend()) return null;
            return Object.freeze(Object.assign({}, preview, {
                encoded: new Uint8Array(preview.encoded),
            }));
        },
    };
}

// Preview label - one wording in both clients (B4 contract); the builders
// live in the host profile (default: arkadiaProfile.image).
// provisional: "N lines, ~X s - WebP 480 px q30 - WxH[ - grayscale scale]"
// final:       "N lines, ~X s - AVIF - WxH - quality Q[ - grayscale scale]"
export function imagePreviewLabel(p, lines, etaText, profile = arkadiaProfile) {
    if (p.provisional) return profile.image.previewLabelProvisional(p, lines, etaText);
    return profile.image.previewLabelFinal(p, lines, etaText);
}
