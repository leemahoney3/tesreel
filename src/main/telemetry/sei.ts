// Extracts Tesla's per-frame telemetry from a dashcam MP4.
//
// Recent Tesla firmware embeds a protobuf message (resources/dashcam.proto) in the H.264 stream as an
// SEI NAL unit before each video frame. This walks the MP4 boxes to find the video data, scans its NAL
// units, and decodes each SEI message. Based on Tesla's reference parser: github.com/teslamotors/dashcam
import fs from 'node:fs';
import protobuf from 'protobufjs';
import type { Telemetry } from '../../shared/types.js';

/** Fields of the SeiMetadata message, as decoded by protobufjs (camelCase, missing = default) */
interface SeiMessage {
    vehicleSpeedMps?: number;
    acceleratorPedalPosition?: number;
    steeringWheelAngle?: number;
    brakeApplied?: boolean;
    blinkerOnLeft?: boolean;
    blinkerOnRight?: boolean;
    gearState?: number;
    autopilotState?: number;
    latitudeDeg?: number;
    longitudeDeg?: number;
    headingDeg?: number;
    linearAccelerationMps2X?: number;
    linearAccelerationMps2Y?: number;
    linearAccelerationMps2Z?: number;
}

const FALLBACK_FRAME = 1 / 30;           // seconds, if the MP4's frame timing can't be read
const PROBE_WINDOWS = 8;                 // places in the file to look for telemetry…
const PROBE_WINDOW_BYTES = 384 * 1024;   // …and how much to read at each (3 MB in all)
const SEI_MARKER = Buffer.from([0x42, 0x42, 0x42, 0x69]);
const NAL_SEI = 6;
const NAL_SLICE = 1;
const NAL_IDR_SLICE = 5;
const SEI_USER_DATA_UNREGISTERED = 5;    // the SEI payload type Tesla uses

export function loadSeiType(protoPath: string): protobuf.Type {
    return protobuf.parse(fs.readFileSync(protoPath, 'utf8')).root.lookupType('SeiMetadata');
}

export function emptyTelemetry(): Telemetry {
    return {
        frames: 0, duration: 0, count: 0,
        t: [], speed: [], accel: [], steer: [], brake: [], left: [], right: [], gear: [], ap: [],
        lat: [], lon: [], heading: [], ax: [], ay: [], az: [],
    };
}

/** Telemetry for every video frame that carries an SEI message */
export function extractTelemetry(buf: Buffer, SeiMetadata: protobuf.Type): Telemetry {
    const out = emptyTelemetry();
    const mdat = findBox(buf, 0, buf.length, 'mdat');
    if (!mdat) return out;

    const durations = frameDurations(buf);
    let frame = 0;
    let time = 0;
    let pending: SeiMessage | null = null; // an SEI message applies to the frame that follows it

    // Video data is a sequence of NAL units, each prefixed with its 4-byte length
    for (let pos = mdat.start; pos + 4 <= mdat.end;) {
        const len = buf.readUInt32BE(pos);
        pos += 4;
        if (len < 1 || pos + len > buf.length) break;

        const type = buf[pos] & 0x1f;
        if (type === NAL_SEI) {
            pending = decodeSei(buf.subarray(pos, pos + len), SeiMetadata) ?? pending;
        } else if ((type === NAL_SLICE || type === NAL_IDR_SLICE) && buf[pos + 1] & 0x80) {
            // A slice whose first_mb_in_slice is 0 starts a new frame
            if (pending) {
                addSample(out, time, pending);
                pending = null;
            }
            time += durations?.[frame] ?? FALLBACK_FRAME;
            frame++;
        }
        pos += len;
    }

    out.frames = frame;
    out.duration = time;
    out.count = out.t.length;
    return out;
}

/**
 * Cheap check for clips with no telemetry (most recorded while parked): samples small windows spread
 * across the file and looks for the start of Tesla's SEI message. Spreading them out matters: a clip
 * where the car starts driving partway through only has telemetry from that point on.
 * Returns false only if no window contains it.
 */
export async function hasTelemetry(filePath: string): Promise<boolean> {
    const fh = await fs.promises.open(filePath, 'r');
    try {
        const { size } = await fh.stat();
        const buf = Buffer.alloc(Math.min(PROBE_WINDOW_BYTES, size));
        for (let w = 0; w < PROBE_WINDOWS; w++) {
            const pos = Math.floor(((size - buf.length) * w) / (PROBE_WINDOWS - 1));
            const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
            if (containsSeiMarker(buf.subarray(0, bytesRead))) return true;
        }
        return false;
    } finally {
        await fh.close();
    }
}

/** Tesla's SEI NAL units begin 06 05 <size> 42 42 42 69 (header, payload type, size, marker) */
function containsSeiMarker(buf: Buffer): boolean {
    for (let i = buf.indexOf(SEI_MARKER, 3); i !== -1; i = buf.indexOf(SEI_MARKER, i + 1)) {
        if (buf[i - 3] === NAL_SEI && buf[i - 2] === SEI_USER_DATA_UNREGISTERED) return true;
    }
    return false;
}

function addSample(out: Telemetry, time: number, s: SeiMessage): void {
    out.t.push(time);
    out.speed.push(s.vehicleSpeedMps ?? 0);
    out.accel.push(s.acceleratorPedalPosition ?? 0);
    out.steer.push(s.steeringWheelAngle ?? 0);
    out.brake.push(s.brakeApplied ? 1 : 0);
    out.left.push(s.blinkerOnLeft ? 1 : 0);
    out.right.push(s.blinkerOnRight ? 1 : 0);
    out.gear.push(s.gearState ?? 0);
    out.ap.push(s.autopilotState ?? 0);
    out.lat.push(s.latitudeDeg ?? 0);
    out.lon.push(s.longitudeDeg ?? 0);
    out.heading.push(s.headingDeg ?? 0);
    out.ax.push(s.linearAccelerationMps2X ?? 0);
    out.ay.push(s.linearAccelerationMps2Y ?? 0);
    out.az.push(s.linearAccelerationMps2Z ?? 0);
}

/** Decode an SEI NAL unit, if it's one of Tesla's */
function decodeSei(nal: Buffer, SeiMetadata: protobuf.Type): SeiMessage | null {
    if (nal.length < 4) return null;

    // After the 1-byte NAL header: payload type, then payload size (each may continue with 0xFF bytes)
    let i = 1;
    let payloadType = 0;
    while (i < nal.length && nal[i] === 0xff) { payloadType += 255; i++; }
    payloadType += nal[i++];
    if (payloadType !== SEI_USER_DATA_UNREGISTERED) return null;
    while (i < nal.length && nal[i] === 0xff) i++;
    i++;

    // Tesla's marker: a run of 0x42 bytes, then 0x69, then the protobuf message
    const markerStart = i;
    while (i < nal.length && nal[i] === 0x42) i++;
    if (i === markerStart || i + 1 >= nal.length || nal[i] !== 0x69) return null;

    try {
        // nal.length - 1 drops the trailing RBSP stop byte
        return SeiMetadata.decode(removeEmulationPrevention(nal.subarray(i + 1, nal.length - 1))) as SeiMessage;
    } catch {
        return null;
    }
}

/** H.264 inserts 0x03 after two zero bytes so data can't look like a start code; undo that */
function removeEmulationPrevention(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length);
    let n = 0;
    let zeros = 0;
    for (const b of data) {
        if (zeros >= 2 && b === 0x03) { zeros = 0; continue; }
        out[n++] = b;
        zeros = b === 0 ? zeros + 1 : 0;
    }
    return out.subarray(0, n);
}

// ---------- MP4 boxes ----------

/** Size, type and header length of the box at `pos`; null if it's malformed */
function readBoxHeader(buf: Buffer, pos: number, remaining: number) {
    let size = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    let header = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(pos + 8)); header = 16; } // 64-bit size
    else if (size === 0) size = remaining;                                         // box runs to the end
    return size < header ? null : { size, type, header };
}

/** Find a box by type between start and end; returns where its contents begin and end */
function findBox(buf: Buffer, start: number, end: number, type: string) {
    for (let pos = start; pos + 8 <= end;) {
        const box = readBoxHeader(buf, pos, end - pos);
        if (!box) return null;
        if (box.type === type) return { start: pos + box.header, end: Math.min(pos + box.size, end) };
        pos += box.size;
    }
    return null;
}

/** Duration (s) of each frame of the first (video) track, from its stts and mdhd boxes */
function frameDurations(buf: Buffer): number[] | null {
    try {
        return readFrameDurations(buf);
    } catch {
        return null; // malformed boxes: fall back to 30 fps timing
    }
}

function readFrameDurations(buf: Buffer): number[] | null {
    const inside = (box: { start: number; end: number } | null, type: string) => (box ? findBox(buf, box.start, box.end, type) : null);
    const mdia = inside(inside(findBox(buf, 0, buf.length, 'moov'), 'trak'), 'mdia');
    const mdhd = inside(mdia, 'mdhd');
    const stts = inside(inside(inside(mdia, 'minf'), 'stbl'), 'stts');
    if (!mdhd || !stts) return null;

    const version = buf.readUInt8(mdhd.start);
    const timescale = buf.readUInt32BE(mdhd.start + (version === 1 ? 20 : 12));

    // stts: a list of (frame count, frame duration) runs
    const durations: number[] = [];
    const runs = buf.readUInt32BE(stts.start + 4);
    for (let i = 0, p = stts.start + 8; i < runs; i++, p += 8) {
        const count = buf.readUInt32BE(p);
        const delta = buf.readUInt32BE(p + 4) / timescale;
        for (let j = 0; j < count; j++) durations.push(delta);
    }
    return durations;
}
