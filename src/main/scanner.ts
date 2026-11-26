// Finds Tesla dashcam clips under a folder and groups them into events.
//
// A TeslaCam drive looks like:
//   TeslaCam/SentryClips/2026-12-01_19-08-44/  ← one event: event.json, thumb.png, and clips
//   TeslaCam/SavedClips/…                       ← same layout
//   TeslaCam/RecentClips/                       ← loose clips from driving, split into drives here
// Each clip is one minute from one camera: 2026-12-01_19-08-44-front.mp4
import fs from 'node:fs';
import path from 'node:path';
import { CAMERAS } from '../shared/tesla.js';
import type { Camera, EventKind, EventMeta, NaiveMs, ScanResult, Segment, TeslaEvent } from '../shared/types.js';

const CLIP_RE = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})-(front|back|left_repeater|right_repeater|left_pillar|right_pillar)\.mp4$/i;
const MAX_DEPTH = 5;
const DRIVE_GAP_MS = 90_000; // in RecentClips, a gap longer than this starts a new drive
const SKIP_DIRS = /^(\$recycle\.bin|system volume information)$/i;

interface ClipFile {
    name: string;
    start: NaiveMs;
    camera: Camera;
}

/** A folder that directly contains clips */
interface ClipFolder {
    dir: string;
    clips: ClipFile[];
    hasEventJson: boolean;
    hasThumb: boolean;
}

export async function scanFolder(root: string): Promise<ScanResult> {
    const folders: ClipFolder[] = [];
    await walk(root, 0, folders);

    const events: TeslaEvent[] = [];
    for (const folder of folders) events.push(...(await eventsIn(folder)));

    events.sort((a, b) => b.start - a.start); // newest first
    return { root, events };
}

/** Collect every folder (down to MAX_DEPTH) that contains clips */
async function walk(dir: string, depth: number, out: ClipFolder[]): Promise<void> {
    let entries: fs.Dirent[];
    try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }

    const clips: ClipFile[] = [];
    const names = new Set<string>();
    for (const ent of entries) {
        if (!ent.isFile() || ent.name.startsWith('.')) continue; // also skips macOS "._" junk files
        names.add(ent.name.toLowerCase());
        const m = CLIP_RE.exec(ent.name);
        if (m) clips.push({ name: ent.name, start: naiveMs(m[1], m[2], m[3], m[4], m[5], m[6]), camera: m[7].toLowerCase() as Camera });
    }
    if (clips.length) {
        out.push({ dir, clips, hasEventJson: names.has('event.json'), hasThumb: names.has('thumb.png') });
    }

    if (depth >= MAX_DEPTH) return;
    const subdirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.test(e.name));
    await Promise.all(subdirs.map((e) => walk(path.join(dir, e.name), depth + 1, out)));
}

/** Event folders (Sentry/Saved) are one event; loose clips (RecentClips) are split into drives */
async function eventsIn(folder: ClipFolder): Promise<TeslaEvent[]> {
    const meta = folder.hasEventJson ? await readEventJson(path.join(folder.dir, 'event.json')) : null;
    let kind = kindFromPath(folder.dir);
    // Event folders outside SentryClips/SavedClips (e.g. in a backup): tell them apart by event.json
    if (kind === 'other' && meta?.reason) kind = meta.reason.startsWith('sentry') ? 'sentry' : 'saved';

    const isEventFolder = !!meta || kind === 'sentry' || kind === 'saved';
    const segments = buildSegments(folder.dir, folder.clips);
    const groups = isEventFolder ? [segments] : splitDrives(segments);

    return groups.map((segs, i) => ({
        id: `${folder.dir}#${i}`,
        // Stable across the USB drive and the library: lets the app recognise an event after import
        key: isEventFolder ? `${kind}:${path.basename(folder.dir)}` : `${kind}:${segs[0].start}`,
        dir: folder.dir,
        kind,
        name: path.basename(folder.dir),
        start: segs[0].start,
        segments: segs,
        cameras: CAMERAS.filter((c) => segs.some((s) => s.files[c])),
        thumb: folder.hasThumb ? path.join(folder.dir, 'thumb.png') : null,
        meta,
    }));
}

/** One segment per minute: the clips that share a start time */
function buildSegments(dir: string, clips: ClipFile[]): Segment[] {
    const byStart = new Map<number, Segment>();
    for (const c of clips) {
        let seg = byStart.get(c.start);
        if (!seg) byStart.set(c.start, (seg = { start: c.start, files: {} }));
        seg.files[c.camera] = path.join(dir, c.name);
    }
    return [...byStart.values()].sort((a, b) => a.start - b.start);
}

function splitDrives(segments: Segment[]): Segment[][] {
    const drives: Segment[][] = [];
    for (const s of segments) {
        const current = drives.at(-1);
        const last = current?.at(-1);
        if (current && last && s.start - last.start <= DRIVE_GAP_MS) current.push(s);
        else drives.push([s]);
    }
    return drives;
}

function kindFromPath(p: string): EventKind {
    const parts = p.toLowerCase().split(path.sep);
    if (parts.includes('sentryclips')) return 'sentry';
    if (parts.includes('savedclips')) return 'saved';
    if (parts.includes('recentclips')) return 'recent';
    if (parts.includes('teslatrackmode')) return 'track';
    return 'other';
}

async function readEventJson(file: string): Promise<EventMeta | null> {
    let raw: Record<string, unknown>;
    try {
        raw = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    } catch {
        return null;
    }
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
    const num = (v: unknown) => (Number.isFinite(parseFloat(String(v))) ? parseFloat(String(v)) : null);
    return {
        timestamp: parseTimestamp(raw.timestamp),
        reason: str(raw.reason),
        city: str(raw.city),
        street: str(raw.street),
        lat: num(raw.est_lat),
        lon: num(raw.est_lon),
        camera: raw.camera != null ? String(raw.camera) : null,
    };
}

/** "2026-12-01T19:08:44" (Tesla's local time, no zone) → naive ms */
function parseTimestamp(ts: unknown): NaiveMs | null {
    if (typeof ts !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})[T _](\d{2}):(\d{2}):(\d{2})/.exec(ts);
    return m ? naiveMs(m[1], m[2], m[3], m[4], m[5], m[6]) : null;
}

/** Tesla's wall-clock time, kept as if it were UTC so file names and event.json compare directly */
function naiveMs(y: string, mo: string, d: string, h: string, mi: string, s: string): NaiveMs {
    return Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
}
