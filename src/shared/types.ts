// Data shared between the main process and the renderer (everything that crosses IPC).

/** Tesla camera names, as they appear in clip file names */
export type Camera = 'front' | 'back' | 'left_repeater' | 'right_repeater' | 'left_pillar' | 'right_pillar';

/** Which TeslaCam folder an event came from */
export type EventKind = 'sentry' | 'saved' | 'recent' | 'track' | 'other';

/**
 * Times in this app are Tesla's local wall-clock times (they carry no time zone), stored as
 * milliseconds as if they were UTC. Always format them with the UTC getters; see shared/format.ts.
 */
export type NaiveMs = number;

/** One minute of footage: up to six camera files that start at the same moment */
export interface Segment {
    start: NaiveMs;
    files: Partial<Record<Camera, string>>;
}

/** What Tesla wrote in an event folder's event.json */
export interface EventMeta {
    timestamp: NaiveMs | null; // the moment that triggered the event
    reason: string | null;     // e.g. "sentry_aware_object_detection"
    city: string | null;
    street: string | null;
    lat: number | null;
    lon: number | null;
    camera: string | null;     // Tesla's camera number for the trigger (see EVENT_CAMERA_INDEX)
}

/** A Sentry/Saved event folder, or a continuous drive from RecentClips */
export interface TeslaEvent {
    id: string;   // unique within one scan (folder + index)
    key: string;  // stable across drives and the library, e.g. "saved:2026-12-01_19-08-44"
    dir: string;
    kind: EventKind;
    name: string; // folder name
    start: NaiveMs;
    segments: Segment[];
    cameras: Camera[];
    thumb: string | null;
    meta: EventMeta | null;
}

export interface ScanResult {
    root: string;
    events: TeslaEvent[];
}

/** Just what the main process needs to analyse an event (keeps IPC messages small) */
export type EventRef = Pick<TeslaEvent, 'key' | 'segments'>;

/**
 * Telemetry for one clip, stored by column: index k is one video frame that carried SEI data.
 * Columns, rather than an array of objects, keep the JSON cache small and analysis fast.
 */
export interface Telemetry {
    frames: number;    // video frames in the clip
    duration: number;  // seconds
    count: number;     // frames with telemetry (length of every column)
    t: number[];       // seconds from the start of the clip
    speed: number[];   // m/s (negative while reversing)
    accel: number[];   // accelerator pedal, percent 0–100
    steer: number[];   // steering wheel angle, degrees (positive = left)
    brake: number[];   // 1 = brake pedal pressed
    left: number[];    // 1 = left blinker on
    right: number[];   // 1 = right blinker on
    gear: number[];    // 0 P, 1 D, 2 R, 3 N
    ap: number[];      // 0 manual, 1 FSD, 2 Autosteer, 3 TACC
    lat: number[];     // degrees (0 = no GPS fix)
    lon: number[];
    heading: number[]; // degrees from north
    ax: number[];      // accelerometer, m/s² (zero on many firmwares)
    ay: number[];
    az: number[];
}

/** Names, notes, tags and favourites the user adds to an event */
export interface Annotation {
    name?: string;
    notes?: string;
    tags?: string[];
    favorite?: boolean;
    updatedAt?: string; // ISO time of the last edit (the newest edit wins when merging)
}

export type Annotations = Record<string, Annotation>;

export interface Drive {
    volume: string;   // mount point, e.g. /Volumes/TESLA
    name: string;
    teslacam: string; // the TeslaCam folder on it
}

export interface LibraryInfo {
    path: string;
    autoImport: boolean;
}

export interface ImportProgress {
    eventsTotal: number;
    eventsDone: number;
    bytesTotal: number;
    bytesDone: number;
    current: string; // name of the event being copied
}

export type ImportResult =
    | { error: string }
    | {
        imported: string[];
        skipped: string[];
        failed: { key: string; name: string; error: string }[];
        cancelled: boolean;
    };

export type Units = 'kmh' | 'mph';

export interface ExportOptions {
    event: TeslaEvent;
    start: number;          // seconds on the event timeline
    end: number;
    layout: 'grid' | Camera;
    overlay: boolean;       // burn in the info bar and camera labels
    speed: number;          // 1 = real time; 4, 8 or 16 for a timelapse
    map?: ExportMap;        // the map in the corner, with the car moving on it
    blur?: BlurAreas;       // areas to blur, per camera
    units: Units;
    title: string;
    suggestedName: string;  // default file name in the save dialog
}

/** A rectangle to blur, as fractions of the camera's picture (0..1 from the top-left) */
export interface BlurBox { x: number; y: number; w: number; h: number }
export type BlurAreas = Partial<Record<Camera, BlurBox[]>>;

/** A picture of the map, and where the car is on it over time (fractions of its size) */
export interface ExportMap {
    image: string;   // PNG data URL
    width: number;
    height: number;
    positions: { t: number; x: number; y: number }[];
}

export type ExportResult =
    | { ok: true; path: string; overlay: boolean }
    | { cancelled: true }
    | { error: string };

/** What the bundled ffmpeg can do */
export type ExportCapabilities =
    | { available: true; overlay: boolean; encoder: 'h264_videotoolbox' | 'libx264' | 'mpeg4' }
    | { available: false; error: string };

/** What the renderer sends to make an incident report (src/main/report.ts) */
export interface ReportOptions {
    event: TeslaEvent;
    time: number;              // seconds on the event timeline: the moment the report is about
    name?: string;
    notes?: string;
    tags?: string[];
    mapImage?: string;         // PNG data URL of the map, if it was open
    /** Telemetry at that moment, already formatted for reading */
    telemetry?: { speed: string; gear: string; accel: string; brake: string; steer: string; autopilot: string; heading: string; lat: number; lon: number };
    suggestedName: string;     // default file name in the save dialog
}

export type ReportResult = { ok: true; path: string } | { cancelled: true } | { error: string };

export type EjectResult = { ok: true } | { ok: false; error: string };

/** A newer version of TesReel (see src/main/updates.ts) */
export type UpdateStatus =
    | { state: 'available'; version: string; url: string } // released: download it from url (macOS)
    | { state: 'ready'; version: string };                 // downloaded: restart to install (Windows, Linux)
