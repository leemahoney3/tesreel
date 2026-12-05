// Driving analysis from telemetry: automatic highlights (hard braking, swerves, high G) and trip stats.
//
// Shared by the main process (event summaries for the sidebar, cached on disk) and the renderer
// (live timeline markers as each minute's telemetry loads), so both always agree.
//
// Many firmwares leave the accelerometer fields at zero, so accelerations are derived instead:
//   longitudinal = change in speed over time
//   lateral      = speed × yaw rate (from the GPS heading), or from the steering angle without GPS
// If the car does report accelerometer data, it's used for the G-force check as well.
import { fmtSpeed } from './format.js';
import type { Telemetry, Units } from './types.js';

/** Bump when thresholds or the output shape change: cached summaries with another version are ignored. */
export const ANALYSIS_VERSION = 3;

export const G = 9.80665; // m/s²

export type HighlightType = 'brake' | 'swerve' | 'gforce';

export const HIGHLIGHT_TYPES: Record<HighlightType, { label: string }> = {
    brake: { label: 'Hard braking' },
    swerve: { label: 'Sharp swerve' },
    gforce: { label: 'High G-force' },
};

export interface Highlight {
    type: HighlightType;
    t: number;     // seconds: the peak moment
    start: number; // seconds: when the condition began…
    end: number;   // …and ended
    peak: number;  // brake: deceleration m/s² · swerve: steering °/s · gforce: m/s²
    speed: number; // m/s (for braking: the speed it started from)
    seg?: number;  // which minute of the event (set by summarizeEvent)
}

export interface TripStats {
    samples: number;
    duration: number; // seconds of telemetry
    distance: number; // metres
    moving: number;   // seconds faster than walking pace
    top: number;      // m/s
    avg: number;      // m/s while moving
    ap: number[];     // seconds per Autopilot state; index = SEI value (1 FSD, 2 Autosteer, 3 TACC)
    apTotal: number;  // seconds on any of them
}

/** [latitude, longitude], rounded to about a metre */
export type RoutePoint = [number, number];

export interface SegmentAnalysis {
    highlights: Highlight[];
    stats: TripStats;
    route: RoutePoint[]; // a GPS point every few seconds, for maps of many events
}

export interface EventSummary {
    version: number;
    complete: boolean;     // every minute was analysed
    hasTelemetry: boolean;
    drove: boolean;        // moved more than a few metres
    stats: TripStats;
    highlights: Highlight[];
    counts: Partial<Record<HighlightType, number>>;
    route: RoutePoint[];
}

// Thresholds, calibrated against normal driving: braking stays under ~2.5 m/s², steering moves under
// ~95°/s above 40 km/h, and combined G is under 4.7 m/s² for 99.9% of the time.
const THRESHOLDS = {
    brakeDecel: 3.5,    // m/s² (≈0.36 g) of slowing down…
    brakeMinSpeed: 4,   // …from at least 4 m/s (≈15 km/h)
    swerveRate: 120,    // °/s of steering wheel movement…
    swerveMinSpeed: 11, // …at 11 m/s (≈40 km/h) or more
    gforce: 4.9,        // m/s² (0.5 g) combined horizontal acceleration
    minDuration: 0.25,  // s the condition must last (filters out single-frame glitches)
    mergeGap: 3,        // s: detections of the same type closer than this become one highlight
};

const HALF_WINDOW = 0.25;  // s: speed and heading changes are measured over ±0.25 s to smooth out noise
const STEER_WINDOW = 0.1;  // s: a swerve flick is too quick for the wider window
const MAX_YAW = 1.2;       // rad/s: anything faster is a GPS heading glitch
const STEER_RATIO = 10.3;  // steering wheel angle → road wheel angle (Model 3/Y)
const WHEELBASE = 2.875;   // m
const MAX_GAP = 0.5;       // s: gaps between frames longer than this are missing data, not driving
const MOVING = 0.5;        // m/s: slower counts as stopped
const ROUTE_SPACING = 5;   // s between points in the simplified route

/** Analyse one clip (one minute). Times in the result are seconds from the start of the clip. */
export function analyzeSegment(tel: Telemetry | null): SegmentAnalysis {
    const stats = emptyStats();
    if (!tel?.count) return { highlights: [], stats, route: [] };

    const n = tel.count;
    const { t, speed, steer, heading, lat, lon, ap } = tel;
    const hasImu = tel.ax.some((v, i) => v !== 0 || tel.ay[i] !== 0);

    // ---- Trip stats: add up frame by frame ----
    stats.samples = n;
    for (let k = 0; k < n; k++) {
        const v = Math.abs(speed[k]);
        stats.top = Math.max(stats.top, v);
        if (k === 0) continue;
        const dt = t[k] - t[k - 1];
        if (!(dt > 0) || dt > MAX_GAP) continue;
        const vMid = (v + Math.abs(speed[k - 1])) / 2;
        stats.duration += dt;
        stats.distance += vMid * dt;
        if (vMid > MOVING) stats.moving += dt;
        const state = ap[k - 1];
        if (state >= 1 && state <= 3) stats.ap[state] += dt;
    }

    // ---- Per-frame signals, each measured over a small window around frame k ----
    const value: Record<HighlightType, Float32Array> = {
        brake: new Float32Array(n), // deceleration (positive = slowing down)
        swerve: new Float32Array(n), // steering wheel speed
        gforce: new Float32Array(n), // combined acceleration
    };
    const flagged: Record<HighlightType, Uint8Array> = {
        brake: new Uint8Array(n),
        swerve: new Uint8Array(n),
        gforce: new Uint8Array(n),
    };

    // a..b spans ±HALF_WINDOW around k; sa..sb spans ±STEER_WINDOW (all four only ever move forward)
    let a = 0, b = 0, sa = 0, sb = 0;
    for (let k = 0; k < n; k++) {
        while (t[a] < t[k] - HALF_WINDOW) a++;
        while (b + 1 < n && t[b + 1] <= t[k] + HALF_WINDOW) b++;
        while (t[sa] < t[k] - STEER_WINDOW) sa++;
        while (sb + 1 < n && t[sb + 1] <= t[k] + STEER_WINDOW) sb++;
        const dt = t[b] - t[a];
        if (dt < 0.2) continue;

        const v = Math.abs(speed[k]);
        const va = Math.abs(speed[a]);
        const vb = Math.abs(speed[b]);
        const longitudinal = (vb - va) / dt; // + speeding up, − slowing down

        let lateral: number;
        const hasGps = (lat[a] || lon[a]) && (lat[b] || lon[b]) && v > 2;
        if (hasGps) {
            const yaw = clamp((wrapDegrees(heading[b] - heading[a]) * Math.PI) / 180 / dt, -MAX_YAW, MAX_YAW);
            lateral = Math.abs(v * yaw);
        } else {
            // Bicycle model: lateral = v² · tan(road wheel angle) / wheelbase
            const wheel = ((steer[k] / STEER_RATIO) * Math.PI) / 180;
            lateral = Math.min(15, Math.abs((v * v * Math.tan(wheel)) / WHEELBASE));
        }

        let g = Math.hypot(longitudinal, lateral);
        if (hasImu) g = Math.max(g, Math.hypot(tel.ax[k], tel.ay[k]));

        const sdt = t[sb] - t[sa];
        const steerRate = sdt >= 0.1 ? Math.abs(steer[sb] - steer[sa]) / sdt : 0;

        value.brake[k] = -longitudinal;
        value.swerve[k] = steerRate;
        value.gforce[k] = g;
        flagged.brake[k] = Number(-longitudinal >= THRESHOLDS.brakeDecel && Math.max(va, vb) >= THRESHOLDS.brakeMinSpeed);
        flagged.swerve[k] = Number(steerRate >= THRESHOLDS.swerveRate && v >= THRESHOLDS.swerveMinSpeed);
        flagged.gforce[k] = Number(g >= THRESHOLDS.gforce);
    }

    // ---- Runs of flagged frames become highlights ----
    let highlights: Highlight[] = [];
    for (const type of Object.keys(value) as HighlightType[]) {
        const found = mergeClose(findRuns(type, flagged[type], value[type], tel));
        // For braking, the speed it started from is what you'd want to know
        if (type === 'brake') for (const h of found) h.speed = Math.abs(speed[indexAtTime(t, h.start)]);
        highlights.push(...found);
    }

    // High G during hard braking or a swerve is the same moment: keep only the more specific one
    const specific = highlights.filter((h) => h.type !== 'gforce');
    highlights = highlights.filter(
        (h) => h.type !== 'gforce' || !specific.some((o) => o.start <= h.end + 0.5 && h.start <= o.end + 0.5)
    );

    highlights.sort((x, y) => x.t - y.t);
    return { highlights, stats, route: simplifyRoute(tel) };
}

/**
 * Combine per-minute results into one event summary.
 * parts[i] is the analysis of minute i (null if not loaded yet); offsets[i] is when it starts (s).
 */
export function summarizeEvent(parts: (SegmentAnalysis | null)[], offsets: number[]): EventSummary {
    const stats = emptyStats();
    const highlights: Highlight[] = [];

    const route: RoutePoint[] = [];
    parts.forEach((part, i) => {
        if (!part) return;
        route.push(...(part.route ?? []));
        const s = part.stats;
        stats.samples += s.samples;
        stats.duration += s.duration;
        stats.distance += s.distance;
        stats.moving += s.moving;
        stats.top = Math.max(stats.top, s.top);
        for (let k = 1; k <= 3; k++) stats.ap[k] += s.ap[k];
        for (const h of part.highlights) {
            highlights.push({ ...h, t: offsets[i] + h.t, start: offsets[i] + h.start, end: offsets[i] + h.end, seg: i });
        }
    });

    stats.avg = stats.moving > 0 ? stats.distance / stats.moving : 0;
    stats.apTotal = stats.ap[1] + stats.ap[2] + stats.ap[3];
    highlights.sort((x, y) => x.t - y.t);

    const counts: EventSummary['counts'] = {};
    for (const h of highlights) counts[h.type] = (counts[h.type] ?? 0) + 1;

    return {
        version: ANALYSIS_VERSION,
        complete: parts.every(Boolean),
        hasTelemetry: stats.samples > 0,
        drove: stats.distance > 20, // more than shuffling in a parking space
        stats,
        highlights,
        counts,
        route,
    };
}

/** e.g. "Hard braking · 0.41 g from 62 km/h" */
export function describeHighlight(h: Highlight, units: Units): string {
    const { label } = HIGHLIGHT_TYPES[h.type];
    const speed = fmtSpeed(h.speed, units);
    switch (h.type) {
        case 'brake': return `${label} · ${(h.peak / G).toFixed(2)} g from ${speed}`;
        case 'swerve': return `${label} · ${Math.round(h.peak)}°/s at ${speed}`;
        case 'gforce': return `${label} · ${(h.peak / G).toFixed(2)} g at ${speed}`;
    }
}

// ---------- Helpers ----------

/** Consecutive flagged frames lasting at least minDuration → one highlight each, at the peak frame */
function findRuns(type: HighlightType, flags: Uint8Array, values: Float32Array, tel: Telemetry): Highlight[] {
    const { t, speed } = tel;
    const runs: Highlight[] = [];
    for (let k = 0; k < flags.length; k++) {
        if (!flags[k]) continue;
        let end = k;
        let peak = k;
        while (end + 1 < flags.length && flags[end + 1]) {
            end++;
            if (values[end] > values[peak]) peak = end;
        }
        if (t[end] - t[k] >= THRESHOLDS.minDuration) {
            runs.push({ type, t: t[peak], start: t[k], end: t[end], peak: values[peak], speed: Math.abs(speed[peak]) });
        }
        k = end;
    }
    return runs;
}

/** Merge highlights of the same type that are close together (e.g. braking that eases off for a moment) */
function mergeClose(highlights: Highlight[]): Highlight[] {
    const out: Highlight[] = [];
    for (const h of highlights) {
        const prev = out.at(-1);
        if (prev && h.start - prev.end < THRESHOLDS.mergeGap) {
            if (h.peak > prev.peak) Object.assign(prev, { t: h.t, peak: h.peak, speed: h.speed });
            prev.end = h.end;
        } else {
            out.push({ ...h });
        }
    }
    return out;
}

/** A GPS point every ROUTE_SPACING seconds (skipping frames with no fix) */
function simplifyRoute(tel: Telemetry): RoutePoint[] {
    const route: RoutePoint[] = [];
    let last = -Infinity;
    for (let k = 0; k < tel.count; k++) {
        if (tel.t[k] - last < ROUTE_SPACING || (!tel.lat[k] && !tel.lon[k])) continue;
        route.push([Math.round(tel.lat[k] * 1e5) / 1e5, Math.round(tel.lon[k] * 1e5) / 1e5]);
        last = tel.t[k];
    }
    return route;
}

function emptyStats(): TripStats {
    return { samples: 0, duration: 0, distance: 0, moving: 0, top: 0, avg: 0, ap: [0, 0, 0, 0], apTotal: 0 };
}

/** Index of the last sample at or before `time` (binary search) */
export function indexAtTime(t: number[], time: number): number {
    let lo = 0;
    let hi = t.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (t[mid] <= time) lo = mid;
        else hi = mid - 1;
    }
    return lo;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Difference between two compass headings, in -180..180 */
const wrapDegrees = (d: number) => ((d + 540) % 360) - 180;
