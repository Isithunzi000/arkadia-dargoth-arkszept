import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const OPTS = { timeout: 20000 };
const sourcePath = process.env.ARKSZEPT_TEST_INDEX
    ? resolve(process.env.ARKSZEPT_TEST_INDEX)
    : new URL("../index.ts", import.meta.url);
const source = readFileSync(sourcePath, "utf8");

function extracted(name) {
    const match = new RegExp("(?:async )?function " + name + "\\(").exec(source);
    assert.ok(match, `brak funkcji ${name}`);
    const openParen = source.indexOf("(", match.index);
    let parens = 0;
    let closeParen = -1;
    for (let i = openParen; i < source.length; i += 1) {
        if (source[i] === "(") parens += 1;
        else if (source[i] === ")") {
            parens -= 1;
            if (parens === 0) {
                closeParen = i;
                break;
            }
        }
    }
    assert.ok(closeParen > openParen, `niezamkniete argumenty ${name}`);
    const open = source.indexOf("{", closeParen);
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
        if (source[i] === "{") depth += 1;
        else if (source[i] === "}") {
            depth -= 1;
            if (depth === 0) {
                return {
                    header: source.slice(match.index, open + 1),
                    body: source.slice(open + 1, i),
                    full: source.slice(match.index, i + 1),
                };
            }
        }
    }
    assert.fail(`niezamknieta funkcja ${name}`);
}

function body(name) {
    return extracted(name).body;
}

class FakeElement {
    constructor(tagName) {
        this.tagName = tagName.toUpperCase();
        this.children = [];
        this.parentNode = null;
        this.attrs = new Map();
        this.listeners = new Map();
        this.className = "";
        this.id = "";
        this.type = "";
        this.title = "";
        this.alt = "";
        this.disabled = false;
        this.tabIndex = -1;
        this.focusCount = 0;
        this.style = { display: "" };
        this.classList = { add() {}, remove() {}, toggle() {} };
        this._textContent = "";
    }
    set textContent(value) {
        this._textContent = String(value);
        this.children = [];
    }
    get textContent() {
        return this._textContent + this.children.map((child) => child.textContent).join("");
    }
    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }
    prepend(child) {
        child.parentNode = this;
        this.children.unshift(child);
        return child;
    }
    replaceChildren(...children) {
        for (const child of this.children) child.parentNode = null;
        this.children = [];
        for (const child of children) this.appendChild(child);
    }
    setAttribute(name, value) {
        this.attrs.set(name, String(value));
        if (name === "id") this.id = String(value);
    }
    getAttribute(name) {
        return this.attrs.has(name) ? this.attrs.get(name) : null;
    }
    addEventListener(type, listener) {
        const list = this.listeners.get(type) || [];
        list.push(listener);
        this.listeners.set(type, list);
    }
    focus() {
        this.focusCount += 1;
        fakeDocument.activeElement = this;
        this.dispatch("focus", { target: this, bubbles: false });
    }
    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }
    querySelectorAll(selector) {
        const out = [];
        const visit = (node) => {
            for (const child of node.children) {
                if (matches(child, selector)) out.push(child);
                visit(child);
            }
        };
        visit(this);
        return out;
    }
    dispatch(type, init = {}) {
        const ev = {
            type,
            target: init.target || this,
            currentTarget: this,
            key: init.key || "",
            prevented: 0,
            stopped: 0,
            preventDefault() { this.prevented += 1; },
            stopPropagation() { this.stopped += 1; },
        };
        let node = this;
        while (node) {
            ev.currentTarget = node;
            for (const listener of node.listeners.get(type) || []) listener(ev);
            if (!init.bubbles || ev.stopped) break;
            node = node.parentNode;
        }
        return ev;
    }
}

function matches(element, selector) {
    if (selector === ".arkszept-img-overlay") return element.className.split(" ").includes("arkszept-img-overlay");
    if (selector === '[role="menuitem"], [role="menuitemradio"]') {
        return ["menuitem", "menuitemradio"].includes(element.getAttribute("role"));
    }
    return false;
}

const fakeDocument = {
    activeElement: null,
    createElement: (tag) => new FakeElement(tag),
};

function makeButton(className, label, title = "") {
    const button = new FakeElement("button");
    button.className = className;
    button.type = "button";
    button.textContent = label;
    button.title = title;
    return button;
}

function statusHarness() {
    let writes = 0;
    const status = {
        _text: "",
        set textContent(value) { this._text = value; writes += 1; },
        get textContent() { return this._text; },
        title: "",
        classList: { remove() {}, add() {} },
    };
    const factory = new Function("ui", `let currentUi = ui; ${extracted("setStatus").header.replace("function setStatus(text: string, kind: StatusKind = \"info\"): void {", "function setStatus(text, kind = \"info\") {")}${body("setStatus")}}\nreturn setStatus;`);
    const setStatus = factory({ status });
    return { setStatus, status, writes: () => writes };
}

test("6.7 status jest pojedynczym regionem na zywo", OPTS, () => {
    assert.match(source, /status\.setAttribute\("role", "status"\)/);
    assert.match(source, /status\.setAttribute\("aria-live", "polite"\)/);
    assert.match(source, /status\.setAttribute\("aria-atomic", "true"\)/);
});

test("6.7 niezmieniony status nie jest ponownie oglaszany", OPTS, () => {
    const h = statusHarness();
    h.setStatus("Wysłano", "success");
    h.setStatus("Wysłano", "success");
    h.setStatus("Wysłano", "success");
    assert.equal(h.writes(), 1);
    h.setStatus("Nie wysłano", "error");
    assert.equal(h.writes(), 2);
});

function validationHarness() {
    const declaration = `function validateFormFields(fields, errEl) {${body("validateFormFields")}}`
        .replace("const missing: string[] = [];", "const missing = [];")
        .replace("const invalid: string[] = [];", "const invalid = [];")
        .replace("const parts: string[] = [];", "const parts = [];");
    return new Function("NAME_RE", `${declaration}\nreturn validateFormFields;`)(/^[a-z]+$/);
}

test("6.7 blad formularza wskazuje dokladnie niepoprawne pola", OPTS, () => {
    const validate = validationHarness();
    const err = new FakeElement("div");
    const name = new FakeElement("input");
    const genitive = new FakeElement("input");
    const dative = new FakeElement("input");
    const ok = validate([
        { label: "Imię", value: "", input: name },
        { label: "Dopełniacz", value: "poprawna", input: genitive },
        { label: "Celownik", value: "zła forma", input: dative },
    ], err);
    assert.equal(ok, false);
    assert.equal(err.getAttribute("role"), "alert");
    assert.equal(err.getAttribute("aria-atomic"), "true");
    assert.ok(err.id);
    assert.equal(name.getAttribute("aria-invalid"), "true");
    assert.equal(genitive.getAttribute("aria-invalid"), "false");
    assert.equal(dative.getAttribute("aria-invalid"), "true");
    for (const input of [name, genitive, dative]) assert.equal(input.getAttribute("aria-describedby"), err.id);
    assert.equal(err.style.display, "block");
});

test("6.7 poprawna walidacja usuwa stary blad i oznaczenia pol", OPTS, () => {
    const validate = validationHarness();
    const err = new FakeElement("div");
    err.textContent = "Stary błąd";
    err.style.display = "block";
    const input = new FakeElement("input");
    input.setAttribute("aria-invalid", "true");
    const ok = validate([{ label: "Imię", value: "poprawne", input }], err);
    assert.equal(ok, true);
    assert.equal(input.getAttribute("aria-invalid"), "false");
    assert.equal(err.textContent, "");
    assert.equal(err.style.display, "none");
});

test("6.7 wszystkie pola kontaktu maja nazwy i relacje bledu", OPTS, () => {
    const add = extracted("buildAddInline").full;
    const edit = extracted("buildEditInline").full;
    for (const [fragment, fields] of [[add, ["nameInput", "genitiveInput", "dativeInput"]], [edit, ["genitiveInput", "dativeInput"]]]) {
        for (const field of fields) {
            assert.match(fragment, new RegExp(field + "\\.setAttribute\\(\"aria-label\""));
            assert.match(fragment, new RegExp(field + "\\.setAttribute\\(\"aria-describedby\""));
        }
    }
    for (const fragment of [add, edit]) {
        assert.match(fragment, /err\.setAttribute\("role", "alert"\)/);
        assert.match(fragment, /err\.setAttribute\("aria-atomic", "true"\)/);
        assert.ok(fragment.includes("err.id ="));
    }
});

test("6.7 wyszukiwarka emoji i wyciszenie maja dostepne nazwy", OPTS, () => {
    assert.match(extracted("renderEmojiPanel").full, /search\.setAttribute\("aria-label", "Szukaj emoji"\)/);
    assert.match(extracted("renderContactList").full, /mt\.setAttribute\("aria-label"/);
});

function menuHarness(pendingConfirm = null, bearer = false) {
    const host = new FakeElement("div");
    const contact = {
        name: "KontaktA",
        bearer: "szept",
        encryptOut: true,
        desync: false,
        machine: { state: "niesparowany", session: { active: false } },
    };
    const prefix = extracted("menuItem").header.replace("function menuItem(label: string, title: string, cls: string, onClick: () => void): HTMLButtonElement {", "function menuItem(label, title, cls, onClick) {");
    const renderPrefix = extracted("renderMenu").header.replace("function renderMenu(): void {", "function renderMenu() {");
    const renderBody = body("renderMenu").replace('for (const b of ["szept", "telepatia"] as Bearer[])', 'for (const b of ["szept", "telepatia"])');
    const menuKeyboard = source.includes("function wireMenuKeyboard(")
        ? `function wireMenuKeyboard(menu) {${body("wireMenuKeyboard")}}`
            .replace("const allItems = () => Array.from(", "const allItems = () => Array.from(")
            .replaceAll("menu.querySelectorAll<HTMLButtonElement>", "menu.querySelectorAll")
            .replace("const target = ev.target as HTMLButtonElement | null;", "const target = ev.target;")
            .replace('menu.addEventListener("keydown", (ev: KeyboardEvent) => {', 'menu.addEventListener("keydown", (ev) => {')
        : "const wireMenuKeyboard = () => undefined;";
    const factory = new Function("deps", `
        const { document, makeButton, ui, activeContact } = deps;
        let menuOpen = !deps.bearer;
        let bearerMenuOpen = deps.bearer;
        let pendingConfirm = deps.pendingConfirm;
        let vosRecording = false;
        const renderMenuBtn = () => undefined;
        ${prefix}${body("menuItem")}}
        ${menuKeyboard}
        ${renderPrefix}${renderBody}}
        return renderMenu;
    `);
    const render = factory({
        document: fakeDocument,
        makeButton,
        ui: { menuHost: host },
        activeContact: () => contact,
        pendingConfirm,
        bearer,
    });
    render();
    return { host, menu: host.children[0], render };
}

function keydown(target, key) {
    return target.dispatch("keydown", { key, target, bubbles: true });
}

test("6.7 menu ma role pozycji i jeden aktywny punkt Tab", OPTS, () => {
    const h = menuHarness();
    const items = h.menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]');
    assert.ok(items.length >= 4);
    assert.equal(items.filter((item) => item.tabIndex === 0).length, 1);
    assert.equal(items[0].tabIndex, 0);
    for (const item of items.slice(1)) assert.equal(item.tabIndex, -1);
});

test("6.7 strzalki Home i End obsluguja roving focus w menu", OPTS, () => {
    const h = menuHarness();
    const items = h.menu.children.filter((child) => child.tagName === "BUTTON" && !child.disabled);
    items[0].focus();
    let ev = keydown(items[0], "ArrowDown");
    assert.equal(ev.prevented, 1);
    assert.equal(fakeDocument.activeElement, items[1]);
    assert.equal(items[0].tabIndex, -1);
    assert.equal(items[1].tabIndex, 0);
    ev = keydown(items[1], "End");
    assert.equal(fakeDocument.activeElement, items.at(-1));
    ev = keydown(items.at(-1), "Home");
    assert.equal(fakeDocument.activeElement, items[0]);
    ev = keydown(items[0], "ArrowUp");
    assert.equal(fakeDocument.activeElement, items.at(-1));
    ev = keydown(items.at(-1), "ArrowRight");
    assert.equal(fakeDocument.activeElement, items[0]);
});

test("6.7 strzalka w gore bez aktywnej pozycji wybiera ostatnia", OPTS, () => {
    const h = menuHarness();
    const items = h.menu.children.filter((child) => child.tagName === "BUTTON" && !child.disabled);
    const ev = keydown(h.menu, "ArrowUp");
    assert.equal(ev.prevented, 1);
    assert.equal(fakeDocument.activeElement, items.at(-1));
});

test("6.7 dropdown nosnika uzywa tych samych regul roving focus", OPTS, () => {
    const h = menuHarness(null, true);
    const items = h.menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]');
    assert.equal(items.length, 2);
    assert.ok(items.every((item) => item.getAttribute("role") === "menuitemradio"));
    items[0].focus();
    keydown(items[0], "ArrowDown");
    assert.equal(fakeDocument.activeElement, items[1]);
});

test("6.7 otwarcie menu przenosi fokus do pierwszej dostepnej pozycji", OPTS, () => {
    for (const name of ["toggleMenu", "toggleBearerMenu"]) {
        const fragment = extracted(name).full;
        assert.match(fragment, /focusFirstMenuItem\(\)/);
    }
});

test("6.7 potwierdzenie w menu jest nazwanym dialogiem z opisem", OPTS, () => {
    const h = menuHarness("wipe");
    assert.equal(h.menu.getAttribute("role"), "alertdialog");
    assert.equal(h.menu.getAttribute("aria-modal"), "false");
    assert.ok(h.menu.getAttribute("aria-label"));
    const descriptionId = h.menu.getAttribute("aria-describedby");
    assert.ok(descriptionId);
    assert.ok(h.menu.children.some((child) => child.id === descriptionId && child.textContent.length > 0));
});

test("6.7 dialogi maja modalnosc i programowy opis", OPTS, () => {
    const guard = extracted("showInlineGuard").full;
    assert.match(guard, /bar\.setAttribute\("aria-modal", "false"\)/);
    assert.match(guard, /bar\.setAttribute\("aria-describedby"/);
    const emoji = extracted("renderEmojiPanel").full;
    assert.match(emoji, /panel\.setAttribute\("aria-modal", "false"\)/);
    assert.match(emoji, /panel\.setAttribute\("aria-describedby"/);
});

function overlayHarness() {
    const root = new FakeElement("div");
    const declaration = `function iosOpenOverlay(e) {${body("iosOpenOverlay")}}`
        .replaceAll("document.activeElement as HTMLElement | null", "document.activeElement");
    const factory = new Function("deps", `
        const { document, ui, ios } = deps;
        let iosOverlayReturnFocus = null;
        let iosOverlayUrl = null;
        const iosCloseOverlay = () => undefined;
        ${declaration}
        return iosOpenOverlay;
    `);
    return factory({
        document: fakeDocument,
        ui: { root },
        ios: { createImageUrl: () => "blob:obraz" },
    });
}

test("6.7 modal obrazu ma nazwe i opis zamkniecia", OPTS, () => {
    const open = overlayHarness();
    open({ text: "Opis obrazu", image: { bytes: new Uint8Array(), format: 1 } });
    const overlay = fakeDocument.activeElement;
    assert.equal(overlay.getAttribute("role"), "dialog");
    assert.equal(overlay.getAttribute("aria-modal"), "true");
    assert.ok(overlay.getAttribute("aria-label"));
    const id = overlay.getAttribute("aria-describedby");
    assert.ok(id);
    assert.ok(overlay.children.some((child) => child.id === id && /Escape/.test(child.textContent)));
});

function processingHarness(kind) {
    const isVos = kind === "vos";
    const name = isVos ? "renderVosPreview" : "renderIosPreview";
    const declaration = `function ${name}() {${body(name)}}`;
    const history = new FakeElement("div");
    const factory = new Function("deps", `
        const { document, ui } = deps;
        let vosProcessingFile = ${isVos};
        let vosPreview = null;
        let iosEncoding = ${!isVos};
        let iosPreview = null;
        const IMG_NOTE_PROCESSING = "Przetwarzanie obrazu…";
        const activeContact = () => ({});
        ${declaration}
        return ${name};
    `);
    const render = factory({ document: fakeDocument, ui: { history } });
    render();
    return history.children[0];
}

for (const kind of ["vos", "ios"]) {
    test(`6.7 przetwarzanie ${kind} ustawia aria-busy i umiarkowany status`, OPTS, () => {
        const view = processingHarness(kind);
        assert.equal(view.getAttribute("aria-busy"), "true");
        const note = view.children.at(-1);
        assert.equal(note.getAttribute("role"), "status");
        assert.equal(note.getAttribute("aria-live"), "polite");
        assert.equal(note.getAttribute("aria-atomic"), "true");
    });
}

test("6.7 wyniki multipart nie deklaruja odbioru ani przeczytania", OPTS, () => {
    const status = extracted("buildMcStatus").full.toLowerCase();
    assert.ok(status.includes("wysłano"));
    assert.ok(!status.includes("delivered"));
    assert.ok(!status.includes("przeczyt"));
    assert.ok(!status.includes("odebr"));
});
