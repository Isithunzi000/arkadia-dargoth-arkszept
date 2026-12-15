/* ArkSzept VoS - minimal WebM muxer/demuxer for an Opus stream (1 audio track).
 * Muxer: Opus packets from the WASM module -> a complete WebM file compatible with
 * decodeAudioData (EBML + Segment + Info + Tracks A_OPUS + Cluster/SimpleBlock).
 * Demuxer: WebM (ours or from MediaRecorder) -> Opus packets + timestamps +
 * pre-skip; handles unknown-size segments (MediaRecorder streaming).
 * Diet (codec_id 6): raw Opus packets without a container on the wire -
 * savings of the MediaRecorder WebM overhead at identical quality.
 * Zero dependencies, pure JS. Spec: sec. 16.2 (codec_id 4 = WebM, 6 = diet).
 */

// ---------------------------------------------------------------------------
// EBML helpers
// ---------------------------------------------------------------------------

function vintSize(n) {
    // smallest vint size holding n (up to 7 bytes is enough);
    // A3: 2** - << wraps at 7*w >= 32 and breaks the w >= 5 boundary
    for (let w = 1; w <= 7; w++) if (n < 2 ** (7 * w) - 1) return w;
    return 8;
}

export function writeVint(out, n) {
    // F-3 (W8 wave C): ebml requires size >= 1; n <= 0 = a broken element
    if (n <= 0) throw new Error("ASK_WEBM_VINT_SIZE: size must be > 0");
    const w = vintSize(n);
    // A3: the marker is added by sum (n | (1 << 7w) wraps for w >= 5)
    const v = 2 ** (7 * w) + n; // length marker in the first byte
    for (let i = w - 1; i >= 0; i--) out.push(Math.floor(v / 2 ** (8 * i)) & 0xff); // MSB first
}

function writeId(out, id) {
    // id as a number; the ID bytes are written directly (no marker masking)
    const bytes = [];
    let v = id;
    while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
    out.push(...bytes);
}

function el(id, payload) {
    const out = [];
    writeId(out, id);
    writeVint(out, payload.length);
    out.push(...payload);
    return out;
}

function uintEl(id, v, width = 0) {
    const bytes = [];
    let x = v;
    while (x > 0) { bytes.unshift(x & 0xff); x >>= 8; }
    while (bytes.length < width) bytes.unshift(0);
    return el(id, bytes);
}

function strEl(id, s) {
    return el(id, [...s].map((c) => c.charCodeAt(0) & 0xff));
}

function float64El(id, v) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, false);
    return el(id, [...b]);
}

function subEl(id, bytes) { // payload is already a Uint8Array
    const out = [];
    writeId(out, id);
    writeVint(out, bytes.length);
    return [...out, ...bytes];
}

// EBML/WebM element IDs
const ID = {
    EBML: 0x1a45dfa3, EBMLVersion: 0x4286, EBMLReadVersion: 0x42f7,
    EBMLMaxIDLength: 0x42f2, EBMLMaxSizeLength: 0x42f3, DocType: 0x4282,
    DocTypeVersion: 0x4287, DocTypeReadVersion: 0x4285,
    Segment: 0x18538067, Info: 0x1549a966, TimecodeScale: 0x2ad7b1,
    MuxingApp: 0x4d80, WritingApp: 0x5741, Duration: 0x4489,
    Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7,
    TrackUID: 0x73c5, TrackType: 0x83, FlagEnabled: 0xb9,
    FlagDefault: 0x88, CodecID: 0x86, CodecPrivate: 0x63a2,
    CodecDelay: 0x56aa, SeekPreRoll: 0x56bb, Audio: 0xe1,
    SamplingFrequency: 0xb5, Channels: 0x9f,
    Cluster: 0x1f43b675, Timecode: 0xe7, SimpleBlock: 0xa3,
};

const PRE_SKIP = 312;          // 48k encoder lookahead (opus_encoder_lookahead)
const CODEC_DELAY_NS = 6500000; // 312/48000 s in ns
const SEEK_PRE_ROLL_NS = 80000000; // 80 ms - Opus standard in WebM

function opusHead() {
    const b = new Uint8Array(19);
    b.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0); // "OpusHead"
    b[8] = 1; // version
    b[9] = 1; // channels
    new DataView(b.buffer).setUint16(10, PRE_SKIP, true);  // pre-skip LE
    new DataView(b.buffer).setUint32(12, 48000, true);     // rate LE
    new DataView(b.buffer).setInt16(16, 0, true);          // gain
    b[18] = 0; // mapping family
    return b;
}

// ---------------------------------------------------------------------------
// Muxer
// ---------------------------------------------------------------------------

/**
 * Packs Opus packets (20 ms each) into a complete WebM file.
 * @param {Uint8Array[]} packets Opus packets in order
 * @returns {Uint8Array} WebM file
 */
export function muxOpusWebM(packets) {
    const ebmlHead = el(ID.EBML, [
        ...uintEl(ID.EBMLVersion, 1), ...uintEl(ID.EBMLReadVersion, 1),
        ...uintEl(ID.EBMLMaxIDLength, 4), ...uintEl(ID.EBMLMaxSizeLength, 8),
        ...strEl(ID.DocType, "webm"), ...uintEl(ID.DocTypeVersion, 4),
        ...uintEl(ID.DocTypeReadVersion, 2),
    ]);

    const durationMs = packets.length * 20;
    // A4: the SimpleBlock timestamp is int16 BE (sec. 145) - over 32767 ms
    // wraps in the demuxer; a hard cap with a clear message, the stream
    // is split by the layer above (~60 s segments)
    if (durationMs > 32767) throw new Error("ASK_WEBM_MUX_DURATION: stream over 32767 ms - split into segments");
    const info = el(ID.Info, [
        ...uintEl(ID.TimecodeScale, 1000000), // 1 ms
        ...strEl(ID.MuxingApp, "arkszept-vos"),
        ...strEl(ID.WritingApp, "arkszept-vos"),
        ...float64El(ID.Duration, durationMs),
    ]);

    const audio = el(ID.Audio, [
        ...float64El(ID.SamplingFrequency, 48000),
        ...uintEl(ID.Channels, 1),
    ]);
    const trackEntry = el(ID.TrackEntry, [
        ...uintEl(ID.TrackNumber, 1), ...uintEl(ID.TrackUID, 1),
        ...uintEl(ID.TrackType, 2), // 2 = audio (1 = video in WebM!)
        ...uintEl(ID.FlagEnabled, 1), ...uintEl(ID.FlagDefault, 1),
        ...strEl(ID.CodecID, "A_OPUS"),
        ...uintEl(ID.CodecDelay, CODEC_DELAY_NS),
        ...uintEl(ID.SeekPreRoll, SEEK_PRE_ROLL_NS),
        ...subEl(ID.CodecPrivate, opusHead()),
        ...audio,
    ]);
    const tracks = el(ID.Tracks, trackEntry);

    const blocks = [];
    packets.forEach((p, i) => {
        const block = [0x81]; // track 1 as vint
        block.push((i * 20) >> 8 & 0xff, (i * 20) & 0xff); // int16 BE timestamp
        block.push(0x80); // keyframe, no lacing
        blocks.push(...el(ID.SimpleBlock, [...block, ...p]));
    });
    const cluster = el(ID.Cluster, [...uintEl(ID.Timecode, 0, 1), ...blocks]);

    const segmentPayload = [...info, ...tracks, ...cluster];
    const segment = el(ID.Segment, segmentPayload);
    return new Uint8Array([...ebmlHead, ...segment]);
}

// ---------------------------------------------------------------------------
// Demuxer
// ---------------------------------------------------------------------------

function readIdBytes(buf, off) {
    const b0 = buf[off];
    let w = 1;
    if (b0 & 0x80) w = 1; else if (b0 & 0x40) w = 2;
    else if (b0 & 0x20) w = 3; else if (b0 & 0x10) w = 4;
    else throw new Error("ASK_WEBM_ELEMENT_ID: invalid element ID");
    let id = 0;
    for (let i = 0; i < w; i++) id = id * 256 + buf[off + i];
    return { id, width: w };
}

function readSize(buf, off) {
    const b0 = buf[off];
    let w = 1, mask = 0x80;
    while (w <= 8 && !(b0 & mask)) { w++; mask >>= 1; }
    if (w > 8) throw new Error("ASK_WEBM_VINT_WIDTH: invalid vint size");
    let v = b0 & (mask - 1);
    for (let i = 1; i < w; i++) v = v * 256 + buf[off + i];
    const unknown = v === 2 ** (7 * w) - 1; // all ones = unknown size (A3: 2**)
    return { size: unknown ? -1 : v, width: w };
}

function* children(buf, start, end) {
    let off = start;
    while (off < end) {
        const { id, width: iw } = readIdBytes(buf, off);
        const { size, width: sw } = readSize(buf, off + iw);
        const dataStart = off + iw + sw;
        const dataEnd = size < 0 ? end : dataStart + size;
        yield { id, start: dataStart, end: dataEnd };
        off = dataEnd;
    }
}

// ---------------------------------------------------------------------------
// Diet container (codec_id 6)
// ---------------------------------------------------------------------------

/**
 * Packs Opus packets into the diet wire format (without the WebM container).
 * Format: count(u16le) + count * [len(u16le) + packet bytes].
 * Overhead 2 + 2*n B (n = number of packets) instead of ~150-1000 B of WebM
 * from MediaRecorder; the packets are identical so quality is unchanged.
 * @param {Uint8Array[]} packets Opus packets in order
 * @returns {Uint8Array}
 */
export function packOpusDiet(packets) {
    if (!Array.isArray(packets) || packets.length < 1 || packets.length > 0xffff) {
        throw new Error("ASK_DIET_PACKET_COUNT: packets must have 1..65535 elements");
    }
    let total = 2 + packets.length * 2;
    for (const p of packets) {
        if (!(p instanceof Uint8Array) || p.length < 1 || p.length > 0xffff) {
            throw new Error("ASK_DIET_PACKET_LEN: a packet must be 1..65535 bytes");
        }
        total += p.length;
    }
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    dv.setUint16(0, packets.length, true);
    let off = 2;
    for (const p of packets) {
        dv.setUint16(off, p.length, true);
        off += 2;
        out.set(p, off);
        off += p.length;
    }
    return out;
}

/**
 * Unpacks the diet format; full validation - on any
 * inconsistency returns null (the recipient shows an error, sends nothing back,
 * zero auto-send). An empty packet (len 0) = corruption.
 * @param {Uint8Array} buf
 * @returns {{packets: Uint8Array[]} | null}
 */
export function unpackOpusDiet(buf) {
    if (!(buf instanceof Uint8Array) || buf.length < 2 + 2 + 1) return null;
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.length);
    const count = dv.getUint16(0, true);
    if (count < 1) return null;
    const packets = [];
    let off = 2;
    for (let i = 0; i < count; i++) {
        if (off + 2 > buf.length) return null;
        const len = dv.getUint16(off, true);
        off += 2;
        if (len < 1 || off + len > buf.length) return null;
        packets.push(buf.slice(off, off + len));
        off += len;
    }
    if (off !== buf.length) return null;
    return { packets };
}

/**
 * Unpacks WebM (our muxer or MediaRecorder) into Opus packets.
 * @param {Uint8Array} buf WebM file
 * @returns {{packets: Uint8Array[], timestampsMs: number[], preSkip: number}}
 */
export function demuxOpusWebM(buf) {
    let segStart = -1, segEnd = -1;
    for (const c of children(buf, 0, buf.length)) {
        if (c.id === ID.Segment) { segStart = c.start; segEnd = c.end; break; }
    }
    if (segStart < 0) throw new Error("ASK_WEBM_NO_SEGMENT: missing Segment");

    let trackNo = -1, preSkip = PRE_SKIP;
    const packets = [], timestampsMs = [];

    for (const c of children(buf, segStart, segEnd)) {
        if (c.id === ID.Tracks) {
            for (const t of children(buf, c.start, c.end)) {
                if (t.id !== ID.TrackEntry) continue;
                let codec = "", tn = -1, ps = PRE_SKIP;
                for (const f of children(buf, t.start, t.end)) {
                    if (f.id === ID.CodecID)
                        codec = String.fromCharCode(...buf.subarray(f.start, f.end));
                    else if (f.id === ID.TrackNumber) tn = buf[f.end - 1];
                    else if (f.id === ID.CodecPrivate && f.end - f.start >= 12)
                        ps = new DataView(buf.buffer, buf.byteOffset + f.start)
                            .getUint16(10, true);
                }
                if (codec === "A_OPUS") { trackNo = tn; preSkip = ps; }
            }
        }
    }
    if (trackNo < 0) throw new Error("ASK_WEBM_NO_OPUS_TRACK: missing A_OPUS track");

    for (const c of children(buf, segStart, segEnd)) {
        if (c.id !== ID.Cluster) continue;
        let clusterTime = 0;
        for (const b of children(buf, c.start, c.end)) {
            if (b.id === ID.Timecode) {
                clusterTime = 0;
                for (let i = b.start; i < b.end; i++) clusterTime = clusterTime * 256 + buf[i];
            } else if (b.id === ID.SimpleBlock) {
                const { size: tn, width: tw } = readSize(buf, b.start);
                if (tn !== trackNo) continue;
                const ts = (buf[b.start + tw] << 8 | buf[b.start + tw + 1]) << 16 >> 16; // int16
                const flags = buf[b.start + tw + 2];
                if ((flags & 0x06) !== 0) throw new Error("ASK_WEBM_LACING: lacing unsupported");
                packets.push(buf.slice(b.start + tw + 3, b.end));
                timestampsMs.push(clusterTime + ts);
            }
        }
    }
    return { packets, timestampsMs, preSkip };
}
