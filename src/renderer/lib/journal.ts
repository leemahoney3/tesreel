// Totals for the drive journal: every drive's trip stats, added up by week or month.
import type { EventSummary } from '../../shared/analysis';
import type { NaiveMs, TeslaEvent } from '../../shared/types';

export type PeriodLength = 'week' | 'month';

export interface Totals {
    drives: number;
    distance: number;  // metres
    moving: number;    // seconds
    duration: number;  // seconds of telemetry
    top: number;       // m/s
    apTotal: number;   // seconds on Autopilot / FSD
    brakes: number;    // hard braking highlights
}

export interface Period extends Totals {
    start: NaiveMs; // Monday of the week, or the 1st of the month
}

const empty = (): Totals => ({ drives: 0, distance: 0, moving: 0, duration: 0, top: 0, apTotal: 0, brakes: 0 });

/**
 * The events to count, each drive once. The same minutes often appear twice: a Saved event is a copy
 * of the last few minutes of RecentClips. So longer events are counted first, and an event whose
 * minutes were mostly counted already is skipped.
 */
export function uniqueDrives(events: TeslaEvent[], summaries: Record<string, EventSummary>) {
    const seen = new Set<number>();
    const drives: { event: TeslaEvent; summary: EventSummary }[] = [];
    const longestFirst = [...events].sort((a, b) => b.segments.length - a.segments.length);
    for (const event of longestFirst) {
        const summary = summaries[event.key];
        if (!summary?.drove) continue;
        const starts = event.segments.map((s) => s.start);
        if (starts.filter((s) => seen.has(s)).length > starts.length / 2) continue;
        starts.forEach((s) => seen.add(s));
        drives.push({ event, summary });
    }
    return drives;
}

/** Start of the week (Monday) or month containing a time. Naive times, so UTC getters. */
export function periodStart(ms: NaiveMs, length: PeriodLength): NaiveMs {
    const d = new Date(ms);
    if (length === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const daysSinceMonday = (d.getUTCDay() + 6) % 7;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday);
}

/** The following period's start */
function nextPeriod(start: NaiveMs, length: PeriodLength): NaiveMs {
    const d = new Date(start);
    return length === 'month'
        ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
        : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 7);
}

function add(into: Totals, s: EventSummary): void {
    into.drives++;
    into.distance += s.stats.distance;
    into.moving += s.stats.moving;
    into.duration += s.stats.duration;
    into.top = Math.max(into.top, s.stats.top);
    into.apTotal += s.stats.apTotal;
    into.brakes += s.counts.brake ?? 0;
}

/** Totals overall and per period, oldest first, with empty periods filled in so the chart has no gaps */
export function journal(drives: { event: TeslaEvent; summary: EventSummary }[], length: PeriodLength) {
    const total = empty();
    const byStart = new Map<NaiveMs, Period>();
    for (const { event, summary } of drives) {
        add(total, summary);
        const start = periodStart(event.start, length);
        if (!byStart.has(start)) byStart.set(start, { start, ...empty() });
        add(byStart.get(start)!, summary);
    }

    const periods: Period[] = [];
    const starts = [...byStart.keys()].sort((a, b) => a - b);
    for (let s = starts[0]; starts.length && s <= starts.at(-1)!; s = nextPeriod(s, length)) {
        periods.push(byStart.get(s) ?? { start: s, ...empty() });
    }
    return { total, periods };
}
