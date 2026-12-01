// Event summaries (automatic highlights + trip stats, see shared/analysis.ts), cached on disk per
// event so the sidebar can flag events without re-reading any video.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ANALYSIS_VERSION, analyzeSegment, summarizeEvent, type EventSummary, type SegmentAnalysis } from '../shared/analysis.js';
import type { EventRef } from '../shared/types.js';
import { userDataPath } from './paths.js';
import { telemetryForSegment } from './telemetry/index.js';

const jobs = new Map<string, Promise<EventSummary>>(); // cache file → summary being computed

// ---- Pausing: background analysis waits while video plays, so it doesn't compete for the disk ----
let paused = false;
let waiting: (() => void)[] = [];

export function pauseSummaries(pause: boolean): void {
    paused = pause;
    if (!paused) {
        waiting.forEach((resume) => resume());
        waiting = [];
    }
}

const untilResumed = () => (paused ? new Promise<void>((resume) => waiting.push(resume)) : Promise.resolve());

// ---- Public ----

/** The cached summary, or null if this event hasn't been analysed yet */
export async function cachedSummary(ev: EventRef): Promise<EventSummary | null> {
    try {
        return JSON.parse(await fs.promises.readFile(cacheFile(ev), 'utf8')) as EventSummary;
    } catch {
        return null;
    }
}

/** The summary, analysing the event (and caching the result) if needed */
export async function getSummary(ev: EventRef): Promise<EventSummary> {
    const cached = await cachedSummary(ev);
    if (cached) return cached;

    const key = cacheFile(ev);
    let job = jobs.get(key);
    if (!job) {
        job = analyse(ev).finally(() => jobs.delete(key));
        jobs.set(key, job);
    }
    return job;
}

// ---- Internals ----

async function analyse(ev: EventRef): Promise<EventSummary> {
    const base = ev.segments[0].start;
    const offsets = ev.segments.map((s) => (s.start - base) / 1000);
    const parts: (SegmentAnalysis | null)[] = [];

    for (const seg of ev.segments) {
        await untilResumed();
        try {
            parts.push(analyzeSegment(await telemetryForSegment(seg)));
        } catch {
            parts.push(null); // unreadable: leave this minute out, and don't cache the result
        }
    }

    const summary = summarizeEvent(parts, offsets);
    if (summary.complete) {
        try {
            await fs.promises.mkdir(path.dirname(cacheFile(ev)), { recursive: true });
            await fs.promises.writeFile(cacheFile(ev), JSON.stringify(summary));
        } catch (err) {
            console.error('Could not cache event summary:', err);
        }
    }
    return summary;
}

/** One file per event and analysis version. Recent drives grow as clips are added, so the minutes are part of the key. */
function cacheFile(ev: EventRef): string {
    const id = `${ev.key}|${ev.segments.map((s) => s.start).join(',')}|v${ANALYSIS_VERSION}`;
    return userDataPath('summary-cache', crypto.createHash('sha1').update(id).digest('hex') + '.json');
}
