// Fala 4.7.0-dev.1: surowy dziennik wyslanych ramek — bufor RAM-only.
// Czysty modul: sentlog.js. Okablowanie pluginu: statyczne asercje na
// index.ts (wzorzec live_f1). Parzystosc: www/tests/sentlog-lifecycle.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SENTLOG_CAP_BYTES, SENTLOG_TYPE_LABELS, createSentLog } from "../sentlog.js";

const OPTS = { timeout: 20000 };

// ---------------------------------------------------------------------------
// Modul czysty: semantyka bufora
// ---------------------------------------------------------------------------

function entry(over = {}) {
    return {
        contact: "Andrzej",
        frameType: "msg",
        bearer: "szept",
        msgId: "ABC",
        lines: ["szepnij andrzejowi 123ABDABC0102TRESC"],
        partial: false,
        ...over,
    };
}

test("append zapisuje wpis z timestampem, kontaktem, typem i liniami drutu", OPTS, () => {
    let t = 1000;
    const log = createSentLog({ now: () => (t += 1000) });
    const e = log.append(entry());
    assert.equal(e.ts, 2000);
    assert.equal(e.contact, "Andrzej");
    assert.equal(e.frameType, "msg");
    assert.equal(e.lines.length, 1);
    assert.equal(log.count, 1);
    assert.equal(log.entries().length, 1);
    assert.equal(log.capBytes, SENTLOG_CAP_BYTES);
});

test("domyslny cap to 1 MB i podaje sie go z deps", OPTS, () => {
    const log = createSentLog();
    assert.equal(log.capBytes, 1024 * 1024);
    const small = createSentLog({ capBytes: 200 });
    assert.equal(small.capBytes, 200);
    const bad = createSentLog({ capBytes: -5 });
    assert.equal(bad.capBytes, SENTLOG_CAP_BYTES);
});

test("cap bajtowy wyrzuca najstarsze wpisy i pilnuje rozmiaru", OPTS, () => {
    const log = createSentLog({ capBytes: 220, now: () => 1 });
    const names = ["A", "B", "C", "D"];
    for (const n of names) {
        log.append(entry({ contact: n, lines: ["x".repeat(80)] }));
    }
    assert.ok(log.sizeBytes <= 220, "sizeBytes=" + log.sizeBytes);
    const rest = log.entries().map((e) => e.contact);
    assert.ok(!rest.includes("A"), "najstarszy wpis nie wyrzucony");
    assert.equal(rest[rest.length - 1], "D");
});

test("pojedynczy wpis wiekszy od cap zostaje jako jedyny", OPTS, () => {
    const log = createSentLog({ capBytes: 100, now: () => 1 });
    log.append(entry({ contact: "Stary", lines: ["y".repeat(50)] }));
    log.append(entry({ contact: "Wielki", lines: ["z".repeat(500)] }));
    const all = log.entries();
    assert.equal(all.length, 1);
    assert.equal(all[0].contact, "Wielki");
    assert.ok(log.sizeBytes > 100, "rozmiar moze chwilowo przekroczyc cap dla jednego wpisu");
});

test("clear usuwa wpisy i zeruje liczniki", OPTS, () => {
    const log = createSentLog({ now: () => 1 });
    log.append(entry());
    log.append(entry({ contact: "Bogdan" }));
    assert.equal(log.count, 2);
    log.clear();
    assert.equal(log.count, 0);
    assert.equal(log.sizeBytes, 0);
    assert.equal(log.entries().length, 0);
});

test("filtr kontaktu zwraca tylko wpisy danego kontaktu, bez filtra wszystko", OPTS, () => {
    const log = createSentLog({ now: () => 1 });
    log.append(entry({ contact: "Anna" }));
    log.append(entry({ contact: "Bogdan" }));
    log.append(entry({ contact: "Anna", msgId: "DEF" }));
    assert.equal(log.entries("Anna").length, 2);
    assert.equal(log.entries("Bogdan").length, 1);
    assert.equal(log.entries("Cyryl").length, 0);
    assert.equal(log.entries(null).length, 3);
    assert.equal(log.entries().length, 3);
});

test("wpis czesciowy zachowuje flag partial i tylko wyslane linie", OPTS, () => {
    const log = createSentLog({ now: () => 1 });
    const e = log.append(entry({
        lines: ["linia-1", "linia-2", "linia-3"],
        partial: true,
    }));
    assert.equal(e.partial, true);
    assert.equal(e.lines.length, 3);
});

test("append odrzuca rekordy niebedace obiektem", OPTS, () => {
    const log = createSentLog({ now: () => 1 });
    assert.equal(log.append(null), null);
    assert.equal(log.append("zart"), null);
    assert.equal(log.count, 0);
});

test("etykiety typow ramek pokrywaja wszystkie typy parseFrame2", OPTS, () => {
    for (const t of ["offer", "accept", "reject", "reset", "msg"]) {
        assert.ok(SENTLOG_TYPE_LABELS[t], "brak etykiety dla " + t);
    }
    assert.ok(SENTLOG_TYPE_LABELS.unknown, "brak etykiety fallback");
});

// ---------------------------------------------------------------------------
// Okablowanie pluginu: statyczne asercje na index.ts (funkcje monolityczne)
// ---------------------------------------------------------------------------

const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function fnBody(name) {
    const m = new RegExp("(?:async )?function " + name + "\\(").exec(source);
    if (!m) return "";
    const open = source.indexOf("{\n", m.index);
    if (open < 0) return "";
    let depth = 0;
    for (let i = open; i < source.length; i += 1) {
        if (source[i] === "{") depth += 1;
        else if (source[i] === "}") {
            depth -= 1;
            if (depth === 0) return source.slice(m.index, i + 1);
        }
    }
    return "";
}

test("sendFrameLines rejestruje w dzienniku wylacznie fizycznie wyslane linie", OPTS, () => {
    const body = fnBody("sendFrameLines");
    assert.notEqual(body, "", "brak sendFrameLines");
    assert.ok(body.includes("recordSentFrame"), "sendFrameLines bez recordSentFrame");
    const guard = fnBody("recordSentFrame");
    assert.notEqual(guard, "", "brak recordSentFrame");
    assert.ok(guard.includes("sentLines <= 0"), "recordSentFrame bez guardu sentLines > 0");
    assert.ok(guard.includes("sentLog.append"), "recordSentFrame bez sentLog.append");
    assert.ok(guard.includes("partial"), "recordSentFrame bez flagi partial");
    assert.ok(guard.includes("parseFrame2"), "recordSentFrame bez typu ramki z parseFrame2");
    // werdykt nie-wyslano (0 linii) nie moze trafic do dziennika: guard to
    // jedyne miejsce appendu, a guard zwraca sie przy sentLines <= 0
    const appends = body.split("sentLog.append").length - 1;
    assert.equal(appends, 0, "append poza recordSentFrame — obejscie guardu");
});

test("naglowek rozmowy ma chip dziennika obok chippow nosnika/TTL", OPTS, () => {
    assert.ok(source.includes("arkszept-log-chip"), "brak klasy chipu dziennika");
    assert.ok(source.includes("Surowy dziennik"), "brak tooltipu chipu dziennika");
    // chip wpiety w contactRow za ttlChip
    const i = source.indexOf("ttlChip)");
    const row = source.slice(i, i + 1200);
    assert.ok(row.includes("contactRow.appendChild(logChip)"), "logChip nie wpiety do naglowka");
    // ui refs: typ + przypisanie
    assert.ok(/logChip: HTMLButtonElement/.test(source), "brak logChip w typie ui");
});

test("chip chowany poza rozmowa jak chip nosnika", OPTS, () => {
    const body = fnBody("renderBearerChip");
    assert.ok(body.includes("ui.logChip"), "renderBearerChip nie steruje widocznoscia logChip");
});

test("destroy czysci bufor dziennika", OPTS, () => {
    const body = fnBody("destroy");
    assert.ok(body.includes("sentLog.clear()"), "destroy bez sentLog.clear()");
});

test("Escape zamyka dziennik w lancuchu warstw, a bindy sa blokowane", OPTS, () => {
    const body = fnBody("onRootKeydown");
    assert.ok(body.includes("closeSentLogView"), "Escape nie zamyka dziennika");
    const i = body.indexOf("closeSentLogView");
    const ios = body.indexOf("iosCloseOverlay");
    assert.ok(i >= 0 && ios > i, "dziennik (z-62) musi zamykać sie PRZED zoomem obrazu (z-60)");
    assert.ok(source.includes("sentLogViewOpen"), "stan widoku nie istnieje");
});

test("widok dziennika: tylko RAM, kopiowanie i czyszczenie bez wplywu na historie", OPTS, () => {
    assert.ok(source.includes("arkszept-log-overlay"), "brak overlayu dziennika");
    assert.ok(source.includes("Kopiuj całość") || source.includes("Kopiuj calosc"), "brak kopiowania calego");
    assert.ok(source.includes("Wyczyść dziennik") || source.includes("Wyczysc dziennik"), "brak czyszczenia");
    const clearBtn = source.indexOf("Wyczyść dziennik");
    const near = source.slice(clearBtn, clearBtn + 400);
    assert.ok(near.includes("sentLog.clear()"), "czyszczenie nie czysci bufora");
    // brak zapisu do localStorage w sciezce dziennika
    const d = fnBody("renderSentLogView");
    assert.notEqual(d, "", "brak renderSentLogView");
    assert.ok(!d.includes("localStorage"), "dziennik nie moze zapisywac do localStorage (RAM-only)");
});

test("dg: overlay dziennika osadzony w ui.root (nosnik zmiennych)", OPTS, () => {
    // Parity z www (bug 1.12.0.1): overlay musi trafic do elementu, na
    // ktorym zyja zmienne --arkszept-*; w dg jest to ui.root. Staticke
    // asserty — ui.root jest mockiem w harnessach behawioralnych.
    const d = fnBody("renderSentLogView");
    assert.notEqual(d, "", "brak renderSentLogView");
    assert.ok(d.includes("ui.root.appendChild(ov)"), "overlay nie dokladany do ui.root");
});
