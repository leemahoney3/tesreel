// Loading telemetry in the player, reading it at the playhead, and analysing it live.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { analyzeSegment, indexAtTime, summarizeEvent, type EventSummary, type SegmentAnalysis } from '../../shared/analysis';
import { AUTOPILOT, GEARS, pedalFraction } from '../../shared/tesla';
import type { Segment, Telemetry } from '../../shared/types';

/** Telemetry per minute: missing = not loaded yet, null = none available */
export type TelemetryByMinute = Record<number, Telemetry | null>;
export type TelemetryStatus = 'loading' | 'ok' | 'none';

/**
 * Loads telemetry for every minute of an event.
 * While playing, only the current and next minute (keeps the disk free for video, which matters on USB);
 * while paused, the rest are filled in in the background.
 */
export function useTelemetry(segments: Segment[], currentSeg: number, playing: boolean) {
    const [data, setData] = useState<TelemetryByMinute>({});
    const requested = useRef(new Set<number>());
    const playingRef = useRef(playing);
    playingRef.current = playing;

    const load = useCallback(async (i: number) => {
        if (i < 0 || i >= segments.length || requested.current.has(i)) return;
        requested.current.add(i);
        // Front camera; the rear only if there's no front clip
        const file = segments[i].files.front ?? segments[i].files.back;
        let result: Telemetry | null = null;
        if (file) {
            try { result = await window.tcam.telemetry(file); } catch { /* unreadable: treat as none */ }
        }
        setData((d) => ({ ...d, [i]: result }));
    }, [segments]);

    useEffect(() => {
        load(currentSeg).then(() => load(currentSeg + 1));
    }, [currentSeg, load]);

    useEffect(() => {
        if (playing) return;
        let cancelled = false;
        (async () => {
            for (let i = 0; i < segments.length && !cancelled && !playingRef.current; i++) await load(i);
        })();
        return () => { cancelled = true; };
    }, [segments, load, playing]);

    const loaded = Object.values(data);
    const status: TelemetryStatus = loaded.some((t) => t?.count)
        ? 'ok'
        : loaded.length === segments.length ? 'none' : 'loading';

    return { data, status };
}

/** One frame of telemetry, ready to display */
export interface Sample {
    speed: number;     // m/s
    accel: number;     // pedal 0..1
    steer: number;     // degrees, positive = left
    brake: boolean;
    left: boolean;
    right: boolean;
    gear: string;
    autopilot: string;
    lat: number;
    lon: number;
    heading: number;
    ax: number;
    ay: number;
}

/** The reading at `local` seconds into a clip; null if there's no sample within half a second */
export function sampleAt(tel: Telemetry | null | undefined, local: number): Sample | null {
    if (!tel?.count) return null;
    const k = indexAtTime(tel.t, local);
    if (Math.abs(local - tel.t[k]) > 0.5) return null;
    return {
        speed: tel.speed[k],
        accel: pedalFraction(tel.accel[k]),
        steer: tel.steer[k],
        brake: !!tel.brake[k],
        left: !!tel.left[k],
        right: !!tel.right[k],
        gear: GEARS[tel.gear[k]] ?? '?',
        autopilot: AUTOPILOT[tel.ap[k]] ?? 'Manual',
        lat: tel.lat[k],
        lon: tel.lon[k],
        heading: tel.heading[k],
        ax: tel.ax[k],
        ay: tel.ay[k],
    };
}

const analysed = new WeakMap<Telemetry, SegmentAnalysis>(); // each minute is only analysed once

/** Highlights + trip stats for the minutes loaded so far; fills in as more telemetry arrives */
export function useAnalysis(telemetry: TelemetryByMinute, offsets: number[]): EventSummary {
    return useMemo(() => {
        const parts = offsets.map((_, i) => {
            const tel = telemetry[i];
            if (tel === undefined) return null; // not loaded yet
            if (tel === null) return analyzeSegment(null);
            let result = analysed.get(tel);
            if (!result) analysed.set(tel, (result = analyzeSegment(tel)));
            return result;
        });
        return summarizeEvent(parts, offsets);
    }, [telemetry, offsets]);
}
