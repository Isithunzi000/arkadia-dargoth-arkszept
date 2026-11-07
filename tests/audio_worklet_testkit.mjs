import vm from "node:vm";

export function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function namedError(name, message = "syntetyczny blad audio") {
  const error = new Error(message);
  error.name = name;
  return error;
}

export function compileWorklet(source, sampleRate = 8000) {
  let Processor = null;
  let activePort = null;
  class AudioWorkletProcessor {
    constructor() { this.port = activePort; }
  }
  vm.runInNewContext(source, {
    AudioWorkletProcessor,
    sampleRate,
    registerProcessor(name, ctor) {
      if (name !== "arkszept-pcm") throw new Error("nieoczekiwana nazwa procesora: " + name);
      Processor = ctor;
    },
  }, { filename: "arkszept_audio_worklet.js" });
  if (!Processor) throw new Error("worklet nie zarejestrowal procesora");
  return {
    create(port) {
      activePort = port;
      try { return new Processor(); } finally { activePort = null; }
    },
  };
}

export function makeAudioEnv(opts = {}) {
  const kit = {
    contexts: [], nodes: [], tracks: [], recorders: [],
    createdUrls: 0, revokedUrls: 0, gumCalls: 0, flushCalls: 0,
    modules: [], moduleCalls: [], blobs: new Map(), outputs: [], events: [],
  };
  let nextUrl = 0;

  function makeStream() {
    const track = { stopped: false, stop() { this.stopped = true; } };
    kit.tracks.push(track);
    return { getTracks: () => [track] };
  }

  class FakeAudioContext {
    constructor(options = {}) {
      this.requestedRate = options.sampleRate || null;
      if (opts.constructorError && this.requestedRate) {
        throw namedError(opts.constructorError, "syntetyczny blad konstruktora");
      }
      this.sampleRate = options.sampleRate || opts.deviceRate || 44100;
      if (opts.ignoreRate) this.sampleRate = opts.deviceRate || 48000;
      this.destination = {};
      this.state = "running";
      this.closed = false;
      this.closeCalls = 0;
      this.audioWorklet = {
        addModule: async (url) => {
          kit.moduleCalls.push(url);
          if (opts.moduleGate) await opts.moduleGate.promise;
          const blob = kit.blobs.get(url);
          if (!blob) throw new Error("Blob URL workleta zostal za wczesnie zwolniony");
          if (opts.moduleError && (!opts.moduleErrorOnce || kit.moduleCalls.length === 1)) {
            throw namedError(opts.moduleError, "syntetyczny blad addModule");
          }
          const source = await blob.text();
          this.compiled = compileWorklet(source, this.sampleRate);
          kit.modules.push(source);
        },
      };
      kit.contexts.push(this);
    }
    createMediaStreamSource(stream) {
      this.stream = stream;
      const ctx = this;
      return {
        disconnected: false,
        connect() {
          kit.events.push("source-connect");
          if (opts.connectError && ctx.requestedRate) {
            throw namedError(opts.connectError, "syntetyczny blad polaczenia");
          }
        },
        disconnect() { this.disconnected = true; },
      };
    }
    createBuffer(_channels, length, sampleRate) {
      const data = new Float32Array(length);
      return { sampleRate, getChannelData: () => data };
    }
    createBufferSource() {
      return {
        buffer: null,
        onended: null,
        connect() {},
        start() { queueMicrotask(() => { if (this.onended) this.onended(); }); },
      };
    }
    async decodeAudioData(_buf) {
      if (opts.decodeAudioData) return opts.decodeAudioData();
      throw namedError("NotSupportedError", "decodeAudioData niedostepne w tescie");
    }
    async resume() { this.state = "running"; }
    async close() {
      this.closeCalls += 1;
      this.closed = true;
      this.state = "closed";
      kit.events.push("context-close");
    }
  }

  class FakeAudioWorkletNode {
    constructor(ctx, name) {
      if (name !== "arkszept-pcm") throw new Error("zla nazwa workleta");
      if (!ctx.compiled) throw new Error("worklet nie zaladowany");
      const node = this;
      node.context = ctx;
      node.disconnected = false;
      const workletPort = {
        onmessage: null,
        postMessage(data) {
          queueMicrotask(() => {
            if (node.port.onmessage) node.port.onmessage({ data });
          });
        },
      };
      node.port = {
        onmessage: null,
        postMessage(data) {
          if (data && data.type === "flush") {
            kit.flushCalls += 1;
            kit.events.push("flush");
          }
          if (opts.noAck && data && data.type === "flush") return;
          queueMicrotask(() => {
            if (workletPort.onmessage) workletPort.onmessage({ data });
          });
        },
      };
      node.processor = ctx.compiled.create(workletPort);
      ctx.processorNode = node;
      kit.nodes.push(node);
    }
    connect() {}
    disconnect() { this.disconnected = true; }
  }

  class FakeMediaRecorder {
    static isTypeSupported() { return opts.mediaRecorder === true; }
    constructor(_stream, options = {}) {
      this.state = "inactive";
      this.options = options;
      this.startCalls = 0;
      this.stopCalls = 0;
      this.ondataavailable = null;
      this.onstop = null;
      this.onerror = null;
      kit.recorders.push(this);
    }
    start() {
      this.startCalls += 1;
      this.state = "recording";
      kit.events.push("recorder-start");
    }
    stop() {
      this.stopCalls += 1;
      this.state = "inactive";
      kit.events.push("recorder-stop");
      queueMicrotask(() => {
        if (opts.recorderError && this.onerror) {
          this.onerror({ error: new Error("syntetyczny blad MediaRecorder") });
        }
        const suppressStop = opts.noRecorderStop === "first"
          ? kit.recorders[0] === this
          : opts.noRecorderStop === true;
        if (!suppressStop && this.onstop) this.onstop();
      });
    }
  }

  const originals = new Map();
  function replace(key, value) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const urlCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  const urlRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");

  kit.install = () => {
    replace("AudioContext", FakeAudioContext);
    replace("AudioWorkletNode", FakeAudioWorkletNode);
    replace("MediaRecorder", FakeMediaRecorder);
    replace("navigator", { mediaDevices: { getUserMedia: async () => {
      kit.gumCalls += 1;
      if (opts.gumGate) await opts.gumGate.promise;
      return makeStream();
    } } });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value(blob) {
      const url = "blob:worklet-test-" + (++nextUrl);
      kit.createdUrls += 1;
      kit.blobs.set(url, blob);
      return url;
    } });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value(url) {
      kit.revokedUrls += 1;
      kit.blobs.delete(url);
    } });
  };
  kit.restore = () => {
    for (const [key, desc] of originals) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    if (urlCreate) Object.defineProperty(URL, "createObjectURL", urlCreate);
    else delete URL.createObjectURL;
    if (urlRevoke) Object.defineProperty(URL, "revokeObjectURL", urlRevoke);
    else delete URL.revokeObjectURL;
  };
  kit.pump = (values) => {
    const ctx = [...kit.contexts].reverse().find((c) => c.processorNode && !c.closed);
    if (!ctx) throw new Error("brak aktywnego workleta");
    const frame = values instanceof Float32Array ? values : Float32Array.from(values);
    const output = new Float32Array(frame.length).fill(9);
    const keepGoing = ctx.processorNode.processor.process([[frame]], [[output]]);
    kit.outputs.push(output);
    return keepGoing;
  };
  return kit;
}
