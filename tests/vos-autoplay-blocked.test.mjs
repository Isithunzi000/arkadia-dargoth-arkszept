// Wstrzymany autoplay audio w Dargoth: komunikat o recznym odtworzeniu zamiast
// bledu lub cichego zawieszenia, kolejka kontynuuje po odmowie autoplay.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as esbuild from "esbuild";
import { packOpusDiet, unpackOpusDiet, muxOpusWebM } from "../webm.js";
import { createWebVosAdapter } from "../arkszept_audio.js";

const AUTOPLAY_TEXT = "Dźwięk automatyczny wstrzymany — kliknij „Odtwórz ponownie” przy wiadomości głosowej";
const ERROR_TEXT = "Błąd odtwarzania wiadomości głosowej";
const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");

function sliceFn(startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    assert.ok(start >= 0, "brak " + startMarker);
    const end = source.indexOf(endMarker, start);
    assert.ok(end > start, "brak konca dla " + startMarker);
    return source.slice(start, end);
}

const TS_SNIPPET = [
    sliceFn("async function playDietBits(", "\nconst VOICE_SHORT_OR_INCOMPLETE"),
    sliceFn("async function vosPlayEntry(", "\n// autoplay: toggle"),
    sliceFn("function vosEnqueue(", "\n// wipe obejmuje glos"),
].join("\n");

const JS_SNIPPET = esbuild.transformSync(TS_SNIPPET, { loader: "ts", format: "esm" }).code;

function makeEntry(codecId) {
    const bitstream = codecId === 6 ? packOpusDiet([new Uint8Array([0xf8, 0xff, 0xfe])]) : new Uint8Array([1, 2, 3]);
    return { ts: 1, dir: "in", kind: "voice", text: "", voice: { codecId, bitstream } };
}

function compileLogic({ vos, statuses, unhandled, autoplayAllowed = true }) {
    const deps = {
        vos,
        unpackOpusDiet,
        muxOpusWebM,
        setStatus: (text, kind) => statuses.push({ text, kind }),
        captureCharacterOperation: (c) => ({ c }),
        characterOperationCurrent: () => true,
        loadVoiceAutoplay: () => autoplayAllowed,
        appendHistory: () => undefined,
        ui: {
            root: {
                querySelectorAll: () => [],
            },
        },
        console: { error: () => undefined },
    };
    const factory = new Function("deps", `
        const {
            vos, unpackOpusDiet, muxOpusWebM, setStatus,
            captureCharacterOperation, characterOperationCurrent,
            loadVoiceAutoplay, appendHistory, ui, console,
        } = deps;
        const vosQueue = [];
        let vosPlaying = false;
        let vosPlaybackGeneration = 0;
        const VOS_QUEUE_CAP = 4;
        ${JS_SNIPPET}
        return {
            vosEnqueue,
            isPlaying: () => vosPlaying,
            queueLength: () => vosQueue.length,
        };
    `);
    return factory(deps);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(cond, timeoutMs = 2000, label = "warunek") {
    const deadline = Date.now() + timeoutMs;
    while (!cond()) {
        if (Date.now() > deadline) throw new Error("timeout oczekiwania na: " + label);
        await sleep(5);
    }
}

function trackUnhandled() {
    const unhandled = [];
    const handler = (err) => unhandled.push(err);
    process.on("unhandledRejection", handler);
    return { unhandled, stop: () => process.removeListener("unhandledRejection", handler) };
}

test("diet (codecId 6): kod blokady autoplay daje status info i wskazowke ponownego odtworzenia", async () => {
    const statuses = [];
    const track = trackUnhandled();
    try {
        const err = new Error("playback context is not running");
        err.code = "ASK_AUDIO_AUTOPLAY_BLOCKED";
        const calls = { playWebm: 0 };
        const vos = {
            async playWebm() {
                calls.playWebm += 1;
                throw err;
            },
        };
        const logic = compileLogic({ vos, statuses, unhandled: track.unhandled });
        logic.vosEnqueue({ name: "Boria" }, makeEntry(6), false);
        await waitFor(() => statuses.length === 1, 2000, "status blokady");
        await waitFor(() => !logic.isPlaying(), 2000, "koniec odtwarzania");
        assert.equal(calls.playWebm, 1);
        assert.deepEqual(statuses, [{ text: AUTOPLAY_TEXT, kind: "info" }]);
        assert.deepEqual(track.unhandled, []);
    } finally {
        track.stop();
    }
});

test("pcm (codecId 0): kod blokady autoplay z playPcm daje ten sam status info", async () => {
    const statuses = [];
    const track = trackUnhandled();
    try {
        const err = new Error("playback context is not running");
        err.code = "ASK_AUDIO_AUTOPLAY_BLOCKED";
        let decoded = 0;
        const vos = {
            async decodeCodec2() {
                decoded += 1;
                return new Int16Array(160);
            },
            async playPcm() {
                throw err;
            },
        };
        const logic = compileLogic({ vos, statuses, unhandled: track.unhandled });
        logic.vosEnqueue({ name: "Boria" }, makeEntry(0), true);
        await waitFor(() => statuses.length === 1, 2000, "status blokady pcm");
        await waitFor(() => !logic.isPlaying(), 2000, "koniec odtwarzania pcm");
        assert.equal(decoded, 1);
        assert.deepEqual(statuses, [{ text: AUTOPLAY_TEXT, kind: "info" }]);
        assert.deepEqual(track.unhandled, []);
    } finally {
        track.stop();
    }
});

test("inny blad odtwarzania zachowuje dotychczasowy komunikat error", async () => {
    const statuses = [];
    const track = trackUnhandled();
    try {
        const vos = {
            async playWebm() {
                throw new Error("uszkodzony strumien opus");
            },
        };
        const logic = compileLogic({ vos, statuses, unhandled: track.unhandled });
        logic.vosEnqueue({ name: "Boria" }, makeEntry(6), false);
        await waitFor(() => statuses.length === 1, 2000, "status bledu");
        await waitFor(() => !logic.isPlaying(), 2000, "koniec odtwarzania po bledzie");
        assert.deepEqual(statuses, [{ text: ERROR_TEXT, kind: "error" }]);
        assert.deepEqual(track.unhandled, []);
    } finally {
        track.stop();
    }
});

test("kolejka kontynuuje po zablokowanym autoplay: nastepna wiadomosc gra normalnie", async () => {
    const statuses = [];
    const track = trackUnhandled();
    try {
        const err = new Error("playback context is not running");
        err.code = "ASK_AUDIO_AUTOPLAY_BLOCKED";
        let calls = 0;
        const vos = {
            async playWebm() {
                calls += 1;
                if (calls === 1) throw err;
            },
        };
        const logic = compileLogic({ vos, statuses, unhandled: track.unhandled });
        const c = { name: "Boria" };
        logic.vosEnqueue(c, makeEntry(6), false);
        logic.vosEnqueue(c, makeEntry(6), false);
        await waitFor(() => statuses.length === 1 && calls === 2 && !logic.isPlaying(), 2000, "obie pozycje obsluzone");
        assert.deepEqual(statuses, [{ text: AUTOPLAY_TEXT, kind: "info" }]);
        assert.equal(logic.queueLength(), 0);
        assert.deepEqual(track.unhandled, []);
    } finally {
        track.stop();
    }
});

test("integracja z adapterem: limit resume bez zaufanej akcji, potem klik odtwarza do konca", async () => {
    const statuses = [];
    const track = trackUnhandled();
    const oldAudio = globalThis.AudioContext;
    try {
        let resumeCalls = 0;
        let sourcesCreated = 0;
        let startedSources = 0;
        let playedRms = 0;
        const activeTimers = new Set();
        const sampleRate = 48000;
        const pcm = new Float32Array(2400);
        for (let i = 0; i < pcm.length; i++) pcm[i] = (i % 20 < 10) ? 0.5 : -0.5;
        const instances = [];

        class FakeAudioContext {
            constructor() {
                this.state = "suspended";
                this.destination = { connect() {} };
                instances.push(this);
            }
            resume() {
                resumeCalls += 1;
                // resume rozwiazuje sie pozno bez zmiany stanu (autoplay nadal zablokowany)
                return new Promise((resolve) => setTimeout(() => resolve(), 80));
            }
            async decodeAudioData() {
                return {
                    length: pcm.length,
                    duration: pcm.length / sampleRate,
                    getChannelData: () => pcm,
                };
            }
            createBufferSource() {
                sourcesCreated += 1;
                const node = {
                    buffer: null,
                    connect() {},
                    start() {
                        startedSources += 1;
                        const data = node.buffer.getChannelData(0);
                        let sum = 0;
                        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
                        playedRms = Math.sqrt(sum / data.length);
                        setTimeout(() => {
                            if (node.onended) node.onended();
                        }, 10);
                    },
                    onended: null,
                };
                return node;
            }
            async close() {}
        }
        globalThis.AudioContext = FakeAudioContext;
        const vos = createWebVosAdapter({
            resumeTimeoutMs: 25,
            setTimeoutFn: (cb, ms) => {
                const id = setTimeout(() => {
                    activeTimers.delete(id);
                    cb();
                }, ms);
                activeTimers.add(id);
                return id;
            },
            clearTimeoutFn: (id) => {
                activeTimers.delete(id);
                clearTimeout(id);
            },
        });
        const logic = compileLogic({ vos, statuses, unhandled: track.unhandled });
        const c = { name: "Boria" };
        const e = makeEntry(6);

        logic.vosEnqueue(c, e, false);
        await waitFor(() => statuses.length === 1, 2000, "status autoplay po limicie");
        await waitFor(() => !logic.isPlaying(), 2000, "pusta kolejka po blokadzie");
        assert.deepEqual(statuses, [{ text: AUTOPLAY_TEXT, kind: "info" }]);
        assert.equal(sourcesCreated, 0, "nie wolno tworzyc zrodla na zablokowanym kontekscie");
        assert.equal(activeTimers.size, 0, "timer limitu musi zostac posprzatany");

        // reczne odtworzenie po zaufanym kliknieciu — kontekst juz running
        await sleep(100);
        assert.deepEqual(track.unhandled, [], "pozne rozwiazanie resume bez unhandledRejection");
        assert.equal(instances.length, 1, "ten sam AudioContext ma byc ponownie uzyty");
        instances[0].state = "running";
        logic.vosEnqueue(c, e, true);
        await waitFor(() => startedSources === 1 && !logic.isPlaying(), 2000, "reczne odtworzenie do konca");
        assert.equal(startedSources, 1);
        assert.ok(playedRms > 0.05, "odtworzony bufor ma niezerowy poziom sygnalu");
        assert.equal(statuses.length, 1, "udane reczne odtworzenie bez nowego komunikatu bledu");
        assert.equal(activeTimers.size, 0);
        assert.deepEqual(track.unhandled, []);
        assert.ok(resumeCalls >= 1);
    } finally {
        if (oldAudio === undefined) delete globalThis.AudioContext;
        else globalThis.AudioContext = oldAudio;
        track.stop();
    }
});
