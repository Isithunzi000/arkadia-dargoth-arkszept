/* ArkSzept VoS — minimalny WebM muxer/demuxer dla strumienia Opus (1 tor audio).
 * Muxer: pakiety Opus z modulu WASM -> kompletny plik WebM zgodny z
 * decodeAudioData (EBML + Segment + Info + Tracks A_OPUS + Cluster/SimpleBlock).
 * Demuxer: WebM (nasz albo z MediaRecorder) -> pakiety Opus + timestampy +
 * pre-skip; obsluguje unknown-size segmenty (strumieniowanie MediaRecordera).
 * Diet (codec_id 6): surowe pakiety Opus bez kontenera na drucie —
 * oszczednosc narzutu WebM z MediaRecordera przy identycznej jakosci.
 * Bez zaleznosci, czysty JS. Spec: pkt 16.2 (codec_id 4 = WebM, 6 = diet).
 */

// ---------------------------------------------------------------------------
// EBML pomocnicze
// ---------------------------------------------------------------------------

function vintSize(n) {
    // najmniejszy rozmiar vint mieszczacy n (do 7 bajtow wystarczy);
    // A3: 2** - << zawija sie przy 7*w >= 32 i psuje granice w >= 5
    for (let w = 1; w <= 7; w++) if (n < 2 ** (7 * w) - 1) return w;
    return 8;
}

export function writeVint(out, n) {
    // F-3 (W8 fala C): ebml wymaga rozmiaru >= 1; n <= 0 = uszkodzony element
    if (n <= 0) throw new Error("writeVint: rozmiar musi być > 0");
    const w = vintSize(n);
    // A3: marker dokladany przez sume (n | (1 << 7w) zawija sie dla w >= 5)
    const v = 2 ** (7 * w) + n; // marker dlugosci w pierwszym bajcie
    for (let i = w - 1; i >= 0; i--) out.push(Math.floor(v / 2 ** (8 * i)) & 0xff); // MSB first
}

function writeId(out, id) {
    // id jako liczba; bajty ID zapisuje sie wprost (bez maskowania markera)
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

function subEl(id, bytes) { // payload to juz Uint8Array
    const out = [];
    writeId(out, id);
    writeVint(out, bytes.length);
    return [...out, ...bytes];
}

// ID elementow EBML/WebM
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

const PRE_SKIP = 312;          // lookahead encodera 48k (opus_encoder_lookahead)
const CODEC_DELAY_NS = 6500000; // 312/48000 s w ns
const SEEK_PRE_ROLL_NS = 80000000; // 80 ms — standard Opus w WebM

function opusHead() {
    const b = new Uint8Array(19);
    b.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0); // "OpusHead"
    b[8] = 1; // wersja
    b[9] = 1; // kanaly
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
 * Pakuje pakiety Opus (po 20 ms) w kompletny plik WebM.
 * @param {Uint8Array[]} packets pakiety Opus w kolejnosci
 * @returns {Uint8Array} plik WebM
 */
export function muxOpusWebM(packets) {
    const ebmlHead = el(ID.EBML, [
        ...uintEl(ID.EBMLVersion, 1), ...uintEl(ID.EBMLReadVersion, 1),
        ...uintEl(ID.EBMLMaxIDLength, 4), ...uintEl(ID.EBMLMaxSizeLength, 8),
        ...strEl(ID.DocType, "webm"), ...uintEl(ID.DocTypeVersion, 4),
        ...uintEl(ID.DocTypeReadVersion, 2),
    ]);

    const durationMs = packets.length * 20;
    // A4: timestamp SimpleBlock to int16 BE (pkt 145) - ponad 32767 ms
    // zawija sie w demuxerze; twardy cap z jasnym komunikatem, strumien
    // dzieli warstwa wyzej (segmenty ~60 s)
    if (durationMs > 32767) throw new Error("muxOpusWebM: strumien ponad 32767 ms - podziel na segmenty");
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
        ...uintEl(ID.TrackType, 2), // 2 = audio (1 = video w WebM!)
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
        const block = [0x81]; // track 1 jako vint
        block.push((i * 20) >> 8 & 0xff, (i * 20) & 0xff); // timestamp int16 BE
        block.push(0x80); // keyframe, bez lace'owania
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
    else throw new Error("WebM: nieprawidlowe ID elementu");
    let id = 0;
    for (let i = 0; i < w; i++) id = id * 256 + buf[off + i];
    return { id, width: w };
}

function readSize(buf, off) {
    const b0 = buf[off];
    let w = 1, mask = 0x80;
    while (w <= 8 && !(b0 & mask)) { w++; mask >>= 1; }
    if (w > 8) throw new Error("WebM: nieprawidlowy rozmiar vint");
    let v = b0 & (mask - 1);
    for (let i = 1; i < w; i++) v = v * 256 + buf[off + i];
    const unknown = v === 2 ** (7 * w) - 1; // same jedynki = unknown size (A3: 2**)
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
 * Pakuje pakiety Opus w diet format na drut (bez kontenera WebM).
 * Format: count(u16le) + count * [len(u16le) + bajty pakietu].
 * Narzut 2 + 2*n B (n = liczba pakietow) zamiast ~150-1000 B WebM
 * z MediaRecordera; pakiety sa identyczne wiec jakosc bez zmian.
 * @param {Uint8Array[]} packets pakiety Opus w kolejnosci
 * @returns {Uint8Array}
 */
export function packOpusDiet(packets) {
    if (!Array.isArray(packets) || packets.length < 1 || packets.length > 0xffff) {
        throw new Error("diet: packets musi miec 1..65535 elementow");
    }
    let total = 2 + packets.length * 2;
    for (const p of packets) {
        if (!(p instanceof Uint8Array) || p.length < 1 || p.length > 0xffff) {
            throw new Error("diet: pakiet musi miec 1..65535 bajtow");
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
 * Rozpakowuje diet format; walidacja pelna — przy jakiejkolwiek
 * niespojnosc zwraca null (odbiorca pokazuje blad, nic nie odsyla,
 * zero auto-send). Pakiet pusty (len 0) = uszkodzenie.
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
 * Rozpakowuje WebM (nasz muxer albo MediaRecorder) do pakietow Opus.
 * @param {Uint8Array} buf plik WebM
 * @returns {{packets: Uint8Array[], timestampsMs: number[], preSkip: number}}
 */
export function demuxOpusWebM(buf) {
    let segStart = -1, segEnd = -1;
    for (const c of children(buf, 0, buf.length)) {
        if (c.id === ID.Segment) { segStart = c.start; segEnd = c.end; break; }
    }
    if (segStart < 0) throw new Error("WebM: brak Segment");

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
    if (trackNo < 0) throw new Error("WebM: brak toru A_OPUS");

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
                if ((flags & 0x06) !== 0) throw new Error("WebM: lace'owanie nieobsługiwane");
                packets.push(buf.slice(b.start + tw + 3, b.end));
                timestampsMs.push(clusterTime + ts);
            }
        }
    }
    return { packets, timestampsMs, preSkip };
}
