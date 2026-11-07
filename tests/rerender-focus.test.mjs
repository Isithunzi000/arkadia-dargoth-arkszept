import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = readFileSync(process.env.ARKSZEPT_INDEX || new URL("../index.ts", import.meta.url), "utf8");

function body(name) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) return "";
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `nie domknieto ${name}`);
  return source.slice(start, end + 3);
}

function js(code, name) {
  return code
    .replace(`function ${name}(host: HTMLElement): void`, `function ${name}(host)`)
    .replace(`function ${name}(host: HTMLElement)`, `function ${name}(host)`)
    .replace(`function ${name}(): void`, `function ${name}()`)
    .replaceAll(" as HTMLInputElement | null", "")
    .replaceAll(" as HTMLElement | null", "")
    .replaceAll(" as HTMLElement", "")
    .replaceAll(" as HTMLButtonElement", "")
    .replaceAll("(ev: KeyboardEvent)", "(ev)")
    .replace(`function ${name}(ev): void`, `function ${name}(ev)`)
    .replaceAll("(ch: string, name: string)", "(ch, name)")
    .replaceAll("(ch: string, name: string, recent = false)", "(ch, name, recent = false)")
    .replaceAll(" as Contact", "")
    .replaceAll("function stableRenderObjectId(value: object): number", "function stableRenderObjectId(value)")
    .replaceAll("function historyEntryFocusKey(e: HistoryEntry): string", "function historyEntryFocusKey(e)")
    .replaceAll("function historyRenderContext(): string", "function historyRenderContext()")
    .replaceAll("function setRenderFocusKey(el: Element, key: string): void", "function setRenderFocusKey(el, key)")
    .replaceAll("function ensureRenderFocusKeys(host: HTMLElement): void", "function ensureRenderFocusKeys(host)")
    .replaceAll("(el: Element): string =>", "(el) =>")
    .replaceAll("const segments: string[] = []", "const segments = []")
    .replaceAll("let current: Element = el", "let current = el")
    .replaceAll("function renderTextOffset(root: Node, node: Node, offset: number): number | null", "function renderTextOffset(root, node, offset)")
    .replaceAll("function renderTextPoint(root: HTMLElement, offset: number): { node: Node; offset: number } | null", "function renderTextPoint(root, offset)")
    .replaceAll("(current: Node): number | null =>", "(current) =>")
    .replaceAll("(current: Node): { node: Node; offset: number } | null =>", "(current) =>")
    .replaceAll(" as HTMLInputElement | undefined", "")
    .replaceAll(" as HTMLInputElement | null", "")
    .replaceAll(" as HTMLInputElement", "")
    .replaceAll(" as HTMLElement[]", "")
    .replaceAll("(target as HTMLButtonElement).disabled", "target.disabled")
    .replaceAll("new Map<string, HTMLElement>()", "new Map()")
    .replaceAll("querySelectorAll<HTMLElement>", "querySelectorAll")
    .replaceAll("new WeakMap<object, number>()", "new WeakMap()")
    .replaceAll("function captureRenderState(host: HTMLElement, context: string)", "function captureRenderState(host, context)")
    .replaceAll("function restoreRenderState(host: HTMLElement, snapshot): void", "function restoreRenderState(host, snapshot)")
    .replaceAll("let last: { node: Node; offset: number } | null = null", "let last = null")
    .replaceAll("const fields: { key: string | null; value: string }[] = []", "const fields = []")
    .replaceAll("let textSelection: { anchor: number; focus: number } | null = null", "let textSelection = null")
    .replaceAll("))[]", "))");
}

class FakeNode {
  constructor(document, nodeType, text = "") {
    this.ownerDocument = document;
    this.nodeType = nodeType;
    this.data = text;
    this.parentNode = null;
    this.tagName = "#text";
    this.className = "";
  }
  get textContent() { return this.data; }
  set textContent(value) { this.data = String(value); }
  getAttribute() { return null; }
  hasAttribute() { return false; }
}

class FakeElement {
  constructor(document, tagName) {
    this.ownerDocument = document;
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.className = "";
    this.style = {};
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.selectionStart = null;
    this.selectionEnd = null;
    this.selectionDirection = "none";
    this.tabIndex = -1;
    this.title = "";
    this.type = "";
    this.autocomplete = "";
    this.placeholder = "";
    this.innerHTML = "";
    const classes = () => new Set(this.className.split(/\s+/).filter(Boolean));
    this.classList = {
      add: (...names) => { const c = classes(); names.forEach((n) => c.add(n)); this.className = [...c].join(" "); },
      remove: (...names) => { const c = classes(); names.forEach((n) => c.delete(n)); this.className = [...c].join(" "); },
      toggle: (name, force) => { const c = classes(); const on = force === undefined ? !c.has(name) : !!force; on ? c.add(name) : c.delete(name); this.className = [...c].join(" "); return on; },
      contains: (name) => classes().has(name),
    };
  }
  get childNodes() { return this.children; }
  get textContent() { return this.children.map((c) => c.textContent).join(""); }
  set textContent(value) { this.replaceChildren(new FakeNode(this.ownerDocument, 3, String(value))); }
  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node === this.ownerDocument.root;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  appendChild(node) {
    if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((c) => c !== node);
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  prepend(node) {
    if (node.parentNode) node.parentNode.children = node.parentNode.children.filter((c) => c !== node);
    node.parentNode = this;
    this.children.unshift(node);
  }
  replaceChildren(...nodes) {
    const doc = this.ownerDocument;
    if (doc.activeElement && this.contains(doc.activeElement)) doc.activeElement = null;
    const selection = doc.getSelection();
    if (selection && selection.anchorNode && this.contains(selection.anchorNode)) selection.removeAllRanges();
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    nodes.forEach((node) => this.appendChild(node));
  }
  remove() {
    if (!this.parentNode) return;
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null;
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  contains(node) {
    if (node === this || this.children.includes(node)) return true;
    return this.children.some((child) => child.nodeType === 1 && child.contains(node));
  }
  addEventListener(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(fn);
  }
  dispatch(name, event = {}) {
    for (const fn of this.listeners.get(name) || []) fn({ stopPropagation() {}, preventDefault() {}, ...event });
  }
  focus() { if (!this.disabled) this.ownerDocument.activeElement = this; }
  setSelectionRange(start, end, direction = "none") {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction;
  }
  matches(selector) {
    if (selector === "*") return true;
    if (selector.startsWith(".")) return this.classList.contains(selector.slice(1));
    if (selector === "[data-arkszept-focus]") return this.attributes.has("data-arkszept-focus");
    return this.tagName.toLowerCase() === selector.toLowerCase();
  }
  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.nodeType !== 1) continue;
        if (child.matches(selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getBoundingClientRect() { return { top: 100, bottom: 500, left: 0, width: 600 }; }
}

class FakeSelection {
  constructor() { this.removeAllRanges(); }
  removeAllRanges() { this.anchorNode = null; this.anchorOffset = 0; this.focusNode = null; this.focusOffset = 0; this.rangeCount = 0; }
  setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) {
    this.anchorNode = anchorNode;
    this.anchorOffset = anchorOffset;
    this.focusNode = focusNode;
    this.focusOffset = focusOffset;
    this.rangeCount = 1;
  }
  addRange(range) { this.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset); }
}

function makeDom() {
  const document = {
    activeElement: null,
    selection: new FakeSelection(),
    createElement(tag) { return new FakeElement(document, tag); },
    createTextNode(text) { return new FakeNode(document, 3, text); },
    getSelection() { return document.selection; },
  };
  document.root = new FakeElement(document, "root");
  return document;
}

function helpers() {
  const names = [
    "stableRenderObjectId", "historyRenderContext", "historyEntryFocusKey", "setRenderFocusKey", "ensureRenderFocusKeys",
    "renderTextOffset", "renderTextPoint", "captureRenderState", "restoreRenderState",
  ];
  const available = names.every((name) => body(name) !== "");
  if (!available) {
    return `
      const Node = { TEXT_NODE: 3 };
      const renderObjectIds = new WeakMap();
      let renderObjectSequence = 0;
      function historyEntryFocusKey() { return "entry-0"; }
      function setRenderFocusKey() {}
      function captureRenderState() { return null; }
      function restoreRenderState() {}
    `;
  }
  const generated = `
    const Node = { TEXT_NODE: 3 };
    const renderObjectIds = new WeakMap();
    let renderObjectSequence = 0;
    ${names.map((name) => js(body(name), name)).join("\n")}
  `;
  return generated;
}

function button(document, className, text = "", title = "") {
  const el = document.createElement("button");
  el.className = className;
  el.textContent = text;
  el.title = title;
  return el;
}

function contact(name) {
  return {
    name, genitive: name.toLowerCase(), dative: name.toLowerCase(), bearer: "szept",
    machine: { state: "sparowany", session: { active: true }, fp8: new Uint8Array(8) },
    history: [], unseenCount: 0, scrollTop: -1, encryptOut: true, voiceMuted: false,
  };
}

function compilePicker(document, contacts) {
  const helperCode = helpers();
  const renderPickerCode = js(body("renderPicker"), "renderPicker");
  const renderEmojiCode = js(body("renderEmojiPanel"), "renderEmojiPanel");
  const positionCode = js(body("positionEmojiPanel"), "positionEmojiPanel");
  const ui = {
    pickerHost: document.createElement("div"),
    emojiHost: document.createElement("div"),
    toolEmoji: { isConnected: true, getBoundingClientRect: () => ({ top: 300, bottom: 330, left: 100 }) },
  };
  document.root.appendChild(ui.pickerHost);
  document.root.appendChild(ui.emojiHost);
  const factory = new Function("deps", `
    const { document, contacts, helpers, button } = deps;
    let ui = deps.ui;
    let activeContactName = "KontaktA";
    let pickerOpen = true;
    let emojiOpen = false;
    let emojiQuery = "";
    let mcMode = "current";
    let mcPicked = new Set();
    let mcAutoNote = null;
    let apiRef = null;
    const activeContact = () => contacts.get(activeContactName) || null;
    const bearerOf = (c) => c.bearer;
    const isPaired = () => true;
    const mcSortedContacts = () => [...contacts.values()];
    const makeButton = (cls, text, title) => button(document, cls, text, title);
    const renderDoBtn = () => undefined;
    const loadEmojiRecent = () => [];
    const EMOJI_SECTIONS = [{ name: "Test", items: [{ ch: "🙂", name: "usmiech" }, { ch: "🐈", name: "kot" }] }];
    const emojiInsert = () => undefined;
    ${helperCode}
    ${renderEmojiCode}
    ${positionCode}
    ${renderPickerCode}
    return {
      renderPicker,
      openEmoji() { emojiOpen = true; pickerOpen = false; renderPicker(); },
      setActive(name) { activeContactName = name; },
      state: () => ({ mcMode, mcPicked, emojiQuery }),
    };
  `);
  return factory({ document, contacts, ui, helpers: helpers(), button });
}

function compileContacts(document, contacts) {
  const helperCode = helpers();
  const renderContactsCode = js(body("renderContactList"), "renderContactList");
  const ui = { contactList: document.createElement("div") };
  const calls = { switches: [], pairs: 0, statuses: [] };
  document.root.appendChild(ui.contactList);
  const factory = new Function("deps", `
    const { document, contacts, helpers, calls } = deps;
    let ui = deps.ui;
    let activeContactName = "KontaktA";
    let listSearch = "";
    const sortedContacts = () => [...contacts.values()].sort((a, b) => {
      const at = a.history.length ? a.history[a.history.length - 1].ts : 0;
      const bt = b.history.length ? b.history[b.history.length - 1].ts : 0;
      return bt - at;
    });
    const avatarColor = () => "";
    const contactPreview = () => "podglad";
    const swIcon = () => "";
    const loadTtlSec = () => null;
    const saveContacts = async () => true;
    const captureCharacterOperation = () => ({});
    const characterOperationCurrent = () => true;
    const MSG_CRYPTO_ON = "szyfrowanie wlaczone";
    const setStatus = (...args) => { calls.statuses.push(args); };
    const rowSelect = () => undefined;
    const switchTo = (name) => { calls.switches.push(name); };
    const doPairClick = () => { calls.pairs += 1; };
    const renderEncryptToggle = () => undefined;
    const updateControlsEnabled = () => undefined;
    const renderPairZone = () => undefined;
    ${helperCode}
    ${renderContactsCode}
    return { renderContactList };
  `);
  return { ...factory({ document, contacts, ui, helpers: helpers(), calls }), calls };
}

function compileHistory(document, contacts, mode = "edit") {
  const helperCode = helpers();
  const historyCode = js(body("renderHistory"), "renderHistory");
  const editCode = js(body("buildEditInline"), "buildEditInline");
  const vosCode = js(body("renderVosPreview"), "renderVosPreview");
  const iosUrlClearCode = stripTypeScriptTypes(body("clearIosPreviewUrl"), { mode: "strip" });
  const iosUrlForCode = stripTypeScriptTypes(body("iosPreviewUrlFor"), { mode: "strip" });
  const iosCode = js(body("renderIosPreview"), "renderIosPreview");
  const ui = {
    history: document.createElement("div"),
    historyWrap: document.createElement("div"),
    newBelow: document.createElement("div"),
  };
  const calls = { reveals: [], overlays: [] };
  document.root.appendChild(ui.historyWrap);
  ui.historyWrap.appendChild(ui.history);
  const factory = new Function("deps", `
    const { document, contacts, helpers, button, initialMode, calls } = deps;
    let ui = deps.ui;
    let activeContactName = "KontaktA";
    let inlineMode = initialMode;
    let inlineDirty = false;
    let inlineSubmit = null;
    let settingsOpen = false;
    let helpOpen = false;
    let vosPreview = initialMode === "vos" ? { caption: "abcd", revision: 0, sourceName: null, cut: false, durationMs: 1000 } : null;
    let vosProcessingFile = false;
    let iosPreview = initialMode === "ios" ? { caption: "abcd", encoded: new Uint8Array([1]), format: 1, width: 2, height: 2, lines: 1, gray: false } : null;
    let iosEncoding = false;
    let iosPreviewUrl = null;
    let mcMode = "current";
    let ttlMenuOpen = false;
    let sasViewOpen = false;
    let reactPickerFor = null;
    let delConfirmEntry = null;
    const activeContact = () => contacts.get(activeContactName) || null;
    const makeButton = (cls, text, title) => button(document, cls, text, title);
    const isImeKeyboardEvent = () => false;
    const showInlineGuard = () => undefined;
    const cancelInline = () => undefined;
    const confirmEditContact = () => undefined;
    const renderSettingsView = () => undefined;
    const renderHelpView = () => undefined;
    const buildAddInline = () => undefined;
    const ios = { createImageUrl: () => "blob:ios" };
    const URL = { revokeObjectURL: () => undefined };
    const iosSt = {
      grayRecalc: false,
      grayTarget: false,
      canSend: () => true,
      clear: () => undefined,
      get preview() { return iosPreview; },
      updateCaption(owner, caption) {
        if (owner !== iosPreview) return false;
        owner.caption = caption;
        return true;
      },
    };
    const iosSendDisabled = (owner) => owner !== iosPreview || !iosSt.canSend() ||
      new TextEncoder().encode(owner.caption).length > 100 || iosCooldownLeft() > 0;
    const IMG_NOTE_PROCESSING = "przetwarzanie";
    const IMG_NOTE_GRAY = "skala szarosci";
    const IMG_NOTE_SEND_WAIT = "czekaj";
    const imagePreviewLabel = () => "obraz";
    const iosEta = () => 1;
    const iosReencodeGray = async () => undefined;
    const iosCooldownLeft = () => 0;
    const sendIosPreview = async () => undefined;
    const iosSyncMirror = () => undefined;
    const applyScrollForActive = () => undefined;
    const setStatus = () => undefined;
    const renderTtlView = () => undefined;
    const renderSasView = () => undefined;
    const renderEmptyOnboarding = () => undefined;
    const renderReactionsRow = () => undefined;
    const renderReactPicker = () => undefined;
    const buildMcStatus = () => document.createElement("div");
    const formatTs = () => "00:00";
    const formatCountdown = () => "1:00";
    const revealTimed = (contact, entry) => { calls.reveals.push(entry); };
    const iosOpenOverlay = (entry) => { calls.overlays.push(entry); };
    const swIcon = () => "";
    const canReact = () => false;
    const fp8Hex = () => "";
    const imageUrlFor = () => "blob:test";
    const vosPreviewPlan = () => ({ variants: [{ codecId: 6, names: ["KontaktA"] }], lines: 1, skipped: [] });
    const CODEC_LABELS = { 6: "Opus" };
    const VOICE_HARD_STOP_MS = 10000;
    const vosPreviewPlay = async () => undefined;
    const voiceLinesWord = () => "linia";
    const humanizeSealReason = () => "";
    const sendVosPreview = async () => undefined;
    const cancelVosPreview = () => undefined;
    const vosEnqueue = () => undefined;
    ${helperCode}
    ${editCode}
    ${vosCode}
    ${iosUrlClearCode}
    ${iosUrlForCode}
    ${iosCode}
    ${historyCode}
    return {
      renderHistory,
      setActive(name) { activeContactName = name; },
      setMode(next) { inlineMode = next === "edit" ? "edit" : null; vosPreview = next === "vos" ? { caption: "abcd", revision: 0, sourceName: null, cut: false, durationMs: 1000 } : null; },
      state: () => ({ vosPreview }),
    };
  `);
  return { ...factory({ document, contacts, ui, initialMode: mode, helpers: helpers(), button, calls }), calls };
}

test("6.5 picker zachowuje logiczny fokus checkboxa po zmianie stanu", () => {
  const document = makeDom();
  const contacts = new Map([["KontaktA", contact("KontaktA")], ["KontaktB", contact("KontaktB")]]);
  const h = compilePicker(document, contacts);
  h.renderPicker();
  const boxes = document.root.querySelectorAll("input");
  const target = boxes[1];
  target.focus();
  target.checked = true;
  target.dispatch("change");
  const current = document.activeElement;
  assert.ok(current, "fokus zniknal po rerenderze pickera");
  assert.notEqual(current, target);
  assert.equal(current.type, "checkbox");
  assert.equal(current.checked, true);
  assert.equal(h.state().mcMode, "picked");
});

test("6.5 picker zachowuje fokus wybranego radia po jego aktywacji", () => {
  const document = makeDom();
  const contacts = new Map([["KontaktA", contact("KontaktA")]]);
  const h = compilePicker(document, contacts);
  h.renderPicker();
  const radios = document.root.querySelectorAll(".arkszept-picker-radio");
  radios[1].focus();
  radios[1].dispatch("click");
  const current = document.activeElement;
  assert.ok(current, "radio stracilo fokus po zmianie trybu");
  assert.equal(current.getAttribute("aria-checked"), "true");
  assert.equal(h.state().mcMode, "picked");
});

test("6.5 lista kontaktow zachowuje fokus tego samego kontaktu po zmianie kolejnosci", () => {
  const document = makeDom();
  const a = contact("KontaktA");
  const b = contact("KontaktB");
  const contacts = new Map([["KontaktA", a], ["KontaktB", b]]);
  const h = compileContacts(document, contacts);
  h.renderContactList();
  const rows = document.root.querySelectorAll(".arkszept-contact-row");
  rows[1].focus();
  a.history.push({ ts: 10, text: "nowy wpis" });
  h.renderContactList();
  const active = document.activeElement;
  assert.ok(active, "fokus zniknal po nowym wpisie historii");
  assert.equal(active.getAttribute("aria-selected"), "false");
  assert.equal(active.textContent.includes("KontaktB"), true);
  assert.equal(document.root.querySelectorAll(".arkszept-contact-row")[0].textContent.includes("KontaktA"), true);
});

test("6.5 edycja kontaktu zachowuje niezapisane pola, fokus i karetke przy ticku TTL", () => {
  const document = makeDom();
  const contacts = new Map([["KontaktA", contact("KontaktA")]]);
  const h = compileHistory(document, contacts, "edit");
  h.renderHistory();
  const fields = document.root.querySelectorAll("input");
  fields[0].value = "niezapisany dopelniacz";
  fields[1].value = "niezapisany celownik";
  fields[1].focus();
  fields[1].setSelectionRange(3, 8, "forward");
  h.renderHistory();
  const currentFields = document.root.querySelectorAll("input");
  assert.equal(currentFields[0].value, "niezapisany dopelniacz");
  assert.equal(currentFields[1].value, "niezapisany celownik");
  assert.equal(document.activeElement, currentFields[1]);
  assert.equal(document.activeElement.selectionStart, 3);
  assert.equal(document.activeElement.selectionEnd, 8);
  assert.equal(document.activeElement.selectionDirection, "forward");
});

test("6.5 wyszukiwarka emoji zachowuje zaznaczenie zamiast przenosic karetke na koniec", () => {
  const document = makeDom();
  const contacts = new Map([["KontaktA", contact("KontaktA")]]);
  const h = compilePicker(document, contacts);
  h.openEmoji();
  const search = document.root.querySelector(".arkszept-emoji-search");
  search.value = "kot";
  search.focus();
  search.setSelectionRange(1, 2, "backward");
  search.dispatch("input");
  const current = document.activeElement;
  assert.ok(current && current.classList.contains("arkszept-emoji-search"));
  assert.equal(current.selectionStart, 1);
  assert.equal(current.selectionEnd, 2);
  assert.equal(current.selectionDirection, "backward");
});

test("6.5 podpis VoS zachowuje wartosc, fokus i selection przy przeliczeniu wariantow", () => {
  const document = makeDom();
  const contacts = new Map([["KontaktA", contact("KontaktA")]]);
  const h = compileHistory(document, contacts, "vos");
  h.renderHistory();
  const input = document.root.querySelector(".arkszept-vos-caption");
  input.value = "abcdef";
  input.focus();
  input.setSelectionRange(2, 5, "forward");
  input.dispatch("input");
  const current = document.activeElement;
  assert.ok(current && current.classList.contains("arkszept-vos-caption"), "podpis stracil fokus");
  assert.equal(current.value, "abcdef");
  assert.equal(current.selectionStart, 2);
  assert.equal(current.selectionEnd, 5);
});

test("5.5 podpis VoS przyjmuje kolejne znaki bez ponownego fokusowania", () => {
  const document = makeDom();
  const contacts = new Map([["KontaktA", contact("KontaktA")]]);
  const h = compileHistory(document, contacts, "vos");
  h.renderHistory();
  const input = document.root.querySelector(".arkszept-vos-caption");
  input.focus();
  input.setSelectionRange(4, 4, "forward");
  let expected = "abcd";
  for (const ch of "XYZ") {
    const active = document.activeElement;
    assert.ok(active && active.classList.contains("arkszept-vos-caption"), "fokus zniknal przed znakiem " + ch);
    const start = active.selectionStart;
    const end = active.selectionEnd;
    active.value = active.value.slice(0, start) + ch + active.value.slice(end);
    active.setSelectionRange(start + 1, start + 1, "forward");
    active.dispatch("input");
    expected += ch;
    assert.equal(document.activeElement.value, expected);
    assert.equal(document.activeElement.selectionStart, expected.length);
    assert.equal(document.activeElement.selectionEnd, expected.length);
  }
  assert.equal(h.state().vosPreview.caption, "abcdXYZ");
  assert.equal(h.state().vosPreview.revision, 3);
});

test("5.5 stare pole podpisu nie moze zmienic nowszego podgladu", () => {
  const document = makeDom();
  const contacts = new Map([["KontaktA", contact("KontaktA")]]);
  const h = compileHistory(document, contacts, "vos");
  h.renderHistory();
  const staleInput = document.root.querySelector(".arkszept-vos-caption");
  staleInput.value = "stary podpis";
  h.setMode("history");
  h.renderHistory();
  h.setMode("vos");
  h.renderHistory();
  staleInput.dispatch("input");
  assert.equal(h.state().vosPreview.caption, "abcd");
  assert.equal(h.state().vosPreview.revision, 0);
  assert.equal(document.root.querySelector(".arkszept-vos-caption").value, "abcd");
});

test("6.5 podpis IoS zachowuje fokus i karetke przy zewnetrznym odswiezeniu", () => {
  const document = makeDom();
  const contacts = new Map([["KontaktA", contact("KontaktA")]]);
  const h = compileHistory(document, contacts, "ios");
  h.renderHistory();
  const input = document.root.querySelector(".arkszept-ios-caption");
  input.value = "podpis roboczy";
  input.focus();
  input.setSelectionRange(4, 9, "forward");
  h.renderHistory();
  const current = document.activeElement;
  assert.ok(current && current.classList.contains("arkszept-ios-caption"));
  assert.equal(current.value, "podpis roboczy");
  assert.equal(current.selectionStart, 4);
  assert.equal(current.selectionEnd, 9);
});

test("6.5 tick TTL nie usuwa zaznaczenia tekstu historii", () => {
  const document = makeDom();
  const c = contact("KontaktA");
  c.history.push({ ts: 1, dir: "info", kind: "info", text: "zaznaczony tekst" });
  const contacts = new Map([["KontaktA", c]]);
  const h = compileHistory(document, contacts, "history");
  h.renderHistory();
  const bodyNode = document.root.querySelector(".arkszept-msg-body");
  const text = bodyNode.children[0];
  document.getSelection().setBaseAndExtent(text, 2, text, 10);
  h.renderHistory();
  const selection = document.getSelection();
  assert.equal(selection.rangeCount, 1, "zaznaczenie zniknelo po odswiezeniu TTL");
  assert.equal(selection.anchorOffset, 2);
  assert.equal(selection.focusOffset, 10);
  assert.equal(selection.anchorNode.textContent, "zaznaczony tekst");
});

test("6.5 zmiana kontaktu nie przenosi fokusu ani szkicu do innej rozmowy", () => {
  const document = makeDom();
  const contacts = new Map([["KontaktA", contact("KontaktA")], ["KontaktB", contact("KontaktB")]]);
  const h = compileHistory(document, contacts, "edit");
  h.renderHistory();
  const old = document.root.querySelectorAll("input")[1];
  old.value = "prywatny szkic A";
  old.focus();
  h.setActive("KontaktB");
  h.renderHistory();
  const current = document.activeElement;
  assert.ok(current);
  assert.notEqual(current.value, "prywatny szkic A");
  assert.equal(current.value, "kontaktb");
});


function nativeActivate(element, code) {
  if (!element || element.tagName !== "BUTTON" || element.type !== "button" || element.disabled) return false;
  if (!["Enter", "NumpadEnter", "Space"].includes(code)) return false;
  element.dispatch("click");
  return true;
}

function compileNewBelow() {
  const creationStart = source.indexOf("const newBelow = document.createElement(");
  const creationMarker = "historyWrap.appendChild(newBelow);";
  const creationEnd = source.indexOf(creationMarker, creationStart);
  assert.ok(creationStart >= 0 && creationEnd > creationStart);
  const creation = source.slice(creationStart, creationEnd + creationMarker.length);
  const listenerStart = source.indexOf('newBelow.addEventListener("click"', creationEnd);
  const listenerMarker = "\n    });";
  const listenerEnd = source.indexOf(listenerMarker, listenerStart);
  assert.ok(listenerStart > creationEnd && listenerEnd > listenerStart);
  const listener = source.slice(listenerStart, listenerEnd + listenerMarker.length);
  const calls = { scroll: 0, refresh: 0 };
  const factory = new Function("deps", `
    const { document, calls } = deps;
    const historyWrap = document.createElement("div");
    let ui = {};
    const scrollHistoryToBottom = () => { calls.scroll += 1; };
    const onHistoryScroll = () => { calls.refresh += 1; };
    ${creation}
    ${listener}
    return { newBelow };
  `);
  return { ...factory({ document: makeDom(), calls }), calls };
}

test("6.6 sparuj wykonuje te sama akcje przez Enter i Space", () => {
  const document = makeDom();
  const c = contact("KontaktB");
  c.machine.state = "niesparowany";
  c.machine.session.active = false;
  const contacts = new Map([["KontaktA", contact("KontaktA")], ["KontaktB", c]]);
  const h = compileContacts(document, contacts);
  h.renderContactList();
  const target = document.root.querySelector(".arkszept-pill-sparuj");
  for (const code of ["Enter", "Space"]) {
    assert.equal(nativeActivate(target, code), true, `sparuj nie aktywuje sie przez ${code}`);
  }
  assert.deepEqual(h.calls.switches, ["KontaktB", "KontaktB"]);
  assert.equal(h.calls.pairs, 2);
});

test("6.6 bez szyfr. przywraca szyfrowanie przez Enter i Space", () => {
  const document = makeDom();
  const c = contact("KontaktB");
  c.encryptOut = false;
  const contacts = new Map([["KontaktA", contact("KontaktA")], ["KontaktB", c]]);
  const h = compileContacts(document, contacts);
  for (const code of ["Enter", "Space"]) {
    c.encryptOut = false;
    h.renderContactList();
    const target = document.root.querySelector(".arkszept-pill-plain");
    assert.equal(nativeActivate(target, code), true, `bez szyfr. nie aktywuje sie przez ${code}`);
    assert.equal(c.encryptOut, true);
  }
  assert.equal(h.calls.statuses.length, 2);
});

test("6.6 znikajaca wiadomosc odsłania sie przez Enter i Space", () => {
  const document = makeDom();
  const c = contact("KontaktA");
  const entry = { dir: "in", ttlSec: 60, revealed: false, ts: 1, text: "ukryta", plain: false };
  c.history.push(entry);
  const h = compileHistory(document, new Map([["KontaktA", c]]), null);
  h.renderHistory();
  const target = document.root.querySelector(".arkszept-msg-timed");
  for (const code of ["Enter", "Space"]) {
    assert.equal(nativeActivate(target, code), true, `wiadomosc nie odsłania sie przez ${code}`);
  }
  assert.deepEqual(h.calls.reveals, [entry, entry]);
});

test("6.6 miniatura otwiera overlay przez Enter i Space", () => {
  const document = makeDom();
  const c = contact("KontaktA");
  const entry = { dir: "in", ts: 1, text: "podglad", plain: false, image: {} };
  c.history.push(entry);
  const h = compileHistory(document, new Map([["KontaktA", c]]), null);
  h.renderHistory();
  const thumbnail = document.root.querySelector(".arkszept-img-thumb");
  const target = thumbnail.parentNode && thumbnail.parentNode.tagName === "BUTTON"
    ? thumbnail.parentNode
    : thumbnail;
  for (const code of ["Enter", "Space"]) {
    assert.equal(nativeActivate(target, code), true, `miniatura nie otwiera overlayu przez ${code}`);
  }
  assert.deepEqual(h.calls.overlays, [entry, entry]);
});

test("6.6 nowe ponizej przewija historie przez Enter i Space", () => {
  const h = compileNewBelow();
  for (const code of ["Enter", "Space"]) {
    assert.equal(nativeActivate(h.newBelow, code), true, `nowe ponizej nie dziala przez ${code}`);
  }
  assert.equal(h.calls.scroll, 2);
  assert.equal(h.calls.refresh, 2);
});


function compileContactListKeyboard(document) {
  const code = js(body("onContactListKeydown"), "onContactListKeydown");
  const contactList = document.createElement("div");
  const activeRow = document.createElement("div");
  activeRow.className = "arkszept-contact-row arkszept-row-active";
  const name = document.createElement("span");
  name.className = "arkszept-contact-name";
  name.textContent = "KontaktA";
  activeRow.appendChild(name);
  const control = document.createElement("button");
  control.type = "button";
  activeRow.appendChild(control);
  contactList.appendChild(activeRow);
  document.root.appendChild(contactList);
  control.focus();
  const calls = { selected: [] };
  const factory = new Function("deps", `
    const { document, contactList, calls } = deps;
    let ui = { contactList };
    const isImeKeyboardEvent = () => false;
    const rowSelect = (name) => { calls.selected.push(name); };
    ${code}
    return { onContactListKeydown };
  `);
  return { ...factory({ document, contactList, calls }), control, calls };
}

test("6.6 Enter na przycisku wiersza nie jest przejmowany przez wybor rozmowy", () => {
  const document = makeDom();
  const h = compileContactListKeyboard(document);
  const ev = {
    key: "Enter",
    target: h.control,
    prevented: 0,
    preventDefault() { this.prevented += 1; },
    composedPath() { return [this.target]; },
  };
  h.onContactListKeydown(ev);
  assert.equal(ev.prevented, 0, "handler wiersza zablokowal natywne klikniecie przycisku");
  assert.deepEqual(h.calls.selected, []);
});
