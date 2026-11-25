// Formatting for times, speeds and distances.
//
// Tesla times are local wall-clock times with no time zone, stored as "naive" UTC milliseconds
// (see NaiveMs in types.ts). So they're always formatted with the UTC getters, never the local ones.
import type { NaiveMs, Units } from './types.js';

const pad = (n: number) => String(n).padStart(2, '0');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "19:08:44" */
export function fmtClock(ms: NaiveMs): string {
    const d = new Date(ms);
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** "Tue 1 Dec 2026" */
export function fmtDay(ms: NaiveMs): string {
    const d = new Date(ms);
    return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "2026-12-01" */
export function fmtDate(ms: NaiveMs): string {
    return new Date(ms).toISOString().slice(0, 10);
}

/** Seconds → "4:05" */
export function fmtDuration(sec: number): string {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    return `${Math.floor(sec / 60)}:${pad(Math.floor(sec % 60))}`;
}

/** Seconds → "45s", "12m", "1h 20m" */
export function fmtMinutes(sec: number): string {
    if (sec < 60) return `${Math.round(sec)}s`;
    const m = Math.round(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

/** m/s → "62 km/h" or "39 mph" */
export function fmtSpeed(mps: number, units: Units): string {
    return units === 'mph' ? `${Math.round(mps * 2.23694)} mph` : `${Math.round(mps * 3.6)} km/h`;
}

/** m/s → the number alone, in the chosen units */
export function speedValue(mps: number, units: Units): number {
    return mps * (units === 'mph' ? 2.23694 : 3.6);
}

export const speedUnit = (units: Units) => (units === 'mph' ? 'mph' : 'km/h');

/** Metres → "2.4 km", "15 km", or the same in miles */
export function fmtDistance(m: number, units: Units): string {
    const v = units === 'mph' ? m / 1609.344 : m / 1000;
    return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units === 'mph' ? 'mi' : 'km'}`;
}

/** Bytes → "1.2 GB" */
export const fmtGB = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
