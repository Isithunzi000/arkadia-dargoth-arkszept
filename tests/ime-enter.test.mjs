import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const OPTS = { timeout: 20000 };
const sourcePath = process.env.ARKSZEPT_TEST_INDEX
    ? resolve(process.env.ARKSZEPT_TEST_INDEX)
    : new URL("../index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");

function functionSource(name) {
    const match = new RegExp("(?:async )?function " + name + "\\(").exec(source);
    assert.ok(match, `brak funkcji ${name}`);
    const open = source.indexOf("{", match.index);
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
        if (source[i] === "{") depth += 1;
        else if (source[i] === "}") {
            depth -= 1;
            if (depth === 0) return source.slice(match.index, i + 1);
        }
    }
    assert.fail(`niezamknieta funkcja ${name}`);
}

function stripTypes(code) {
    return code
        .replace(/: KeyboardEvent/g, "")
        .replace(/: boolean/g, "")
        .replace(/: void/g, "");
}

function imeHarness() {
    const names = [
        "onImeCompositionStart", "onImeCompositionEnd",
        "isImeKeyboardEvent", "onComposerKeydown",
    ];
    const parts = names.map((name) => stripTypes(functionSource(name))).join("\n");
    const timeouts = [];
    const sends = [];
    const factory = new Function("deps", `
        const { window, sendText } = deps;
        let enterSends = true;
        let imeCompositionActive = false;
        let imeCompositionEndPending = false;
        let imeCompositionGeneration = 0;
        ${parts}
        return {
            onImeCompositionStart, onImeCompositionEnd,
            isImeKeyboardEvent, onComposerKeydown,
        };
    `);
    const h = factory({
        window: { setTimeout: (cb) => { timeouts.push(cb); return timeouts.length; } },
        sendText: () => sends.push(1),
    });
    return {
        ...h,
        sends,
        flushCompositionEnd() { timeouts.splice(0).forEach((cb) => cb()); },
    };
}

function enter(overrides = {}) {
    return {
        key: "Enter", code: "Enter", keyCode: 13,
        isComposing: false, ctrlKey: false, shiftKey: false,
        prevented: 0,
        preventDefault() { this.prevented += 1; },
        ...overrides,
    };
}

test("IME obejmuje flage zdarzenia, compositionstart/end oraz keyCode 229", OPTS, () => {
    const h = imeHarness();
    assert.equal(h.isImeKeyboardEvent(enter()), false);
    assert.equal(h.isImeKeyboardEvent(enter({ isComposing: true })), true);
    assert.equal(h.isImeKeyboardEvent(enter({ keyCode: 229 })), true);
    h.onImeCompositionStart();
    assert.equal(h.isImeKeyboardEvent(enter()), true);
    h.onImeCompositionEnd();
    assert.equal(h.isImeKeyboardEvent(enter()), true, "keydown zamykajacy IME jest tlumiony");
    h.flushCompositionEnd();
    assert.equal(h.isImeKeyboardEvent(enter()), false, "pozniejszy swiadomy Enter nie jest tlumiony");
});

test("Enter IME nie wysyla ani nie przejmuje zdarzenia, zwykly Enter dziala", OPTS, () => {
    const h = imeHarness();
    for (const ev of [enter({ isComposing: true }), enter({ keyCode: 229 })]) {
        h.onComposerKeydown(ev);
        assert.equal(h.sends.length, 0);
        assert.equal(ev.prevented, 0);
    }
    h.onImeCompositionStart();
    h.onImeCompositionEnd();
    const closing = enter({ ctrlKey: true });
    h.onComposerKeydown(closing);
    assert.equal(h.sends.length, 0);
    assert.equal(closing.prevented, 0);
    h.flushCompositionEnd();
    const normal = enter();
    h.onComposerKeydown(normal);
    assert.equal(h.sends.length, 1);
    assert.equal(normal.prevented, 1);
    const newline = enter({ shiftKey: true });
    h.onComposerKeydown(newline);
    assert.equal(h.sends.length, 1);
    assert.equal(newline.prevented, 0);
    const ctrl = enter({ ctrlKey: true });
    h.onComposerKeydown(ctrl);
    assert.equal(h.sends.length, 2);
    assert.equal(ctrl.prevented, 1);
});

test("IME zatrzymuje globalny bind, PTT, liste i formularze", OPTS, () => {
    for (const name of ["onRootKeydown", "onVoiceBindKeyup", "onContactListKeydown"]) {
        assert.ok(
            functionSource(name).includes("if (isImeKeyboardEvent(ev)) return;"),
            `${name}: brak wspolnego guardu IME`,
        );
    }
    for (const name of ["buildAddInline", "buildEditInline"]) {
        assert.ok(
            functionSource(name).includes("if (isImeKeyboardEvent(ev)) return;"),
            `${name}: Enter formularza nie moze potwierdzac IME`,
        );
    }
});

test("komponent odbiera compositionstart/end, a kompozer ma jeden handler", OPTS, () => {
    const body = functionSource("buildContent");
    assert.ok(body.includes('root.addEventListener("compositionstart", onImeCompositionStart)'));
    assert.ok(body.includes('root.addEventListener("compositionend", onImeCompositionEnd)'));
    assert.ok(body.includes('textarea.addEventListener("keydown", onComposerKeydown)'));
    assert.ok(body.includes('list.addEventListener("keydown", onContactListKeydown)'));
});
