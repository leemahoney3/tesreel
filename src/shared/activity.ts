// Finding movement in Sentry footage, where the car is parked and most of the recording is still.
//
// For each camera, the main process compares consecutive keyframes (shrunk to a tiny greyscale
// image) and scores the fraction of pixels that changed noticeably (src/main/activity.ts). Here,
// those scores become "movement" moments: stretches where a camera changed well above its own
// background level (trees, rain and flickering lights keep some cameras busier than others).
import type { Camera } from './types.js';

/** Scores for one camera across the event: score[i] is the change between keyframe i-1 and i, at time t[i] */
export interface CameraScores { t: number[]; score: number[] }

export interface ActivityMark {
    t: number;          // seconds on the event timeline: the peak
    start: number;
    end: number;
    cameras: Camera[];  // cameras that saw it, most movement first
}

const MIN_SCORE = 0.05;         // at least 5% of the picture changed…
const BACKGROUND_MULTIPLE = 3;  // …and 3× the camera's usual level (its 90th percentile)
const MERGE_GAP = 3;            // s: movement closer together than this is one moment

export function findActivity(cameras: Partial<Record<Camera, CameraScores>>): ActivityMark[] {
    // Per camera: stretches above its threshold, with the peak
    const spans: { camera: Camera; start: number; end: number; t: number; peak: number }[] = [];
    for (const [camera, { t, score }] of Object.entries(cameras) as [Camera, CameraScores][]) {
        if (!score.length) continue;
        const sorted = [...score].sort((a, b) => a - b);
        const threshold = Math.max(MIN_SCORE, BACKGROUND_MULTIPLE * sorted[Math.floor(0.9 * (sorted.length - 1))]);
        for (let i = 0; i < score.length; i++) {
            if (score[i] < threshold) continue;
            const last = spans.at(-1);
            if (last?.camera === camera && t[i] - last.end <= MERGE_GAP) {
                last.end = t[i];
                if (score[i] > last.peak) Object.assign(last, { t: t[i], peak: score[i] });
            } else {
                spans.push({ camera, start: t[i], end: t[i], t: t[i], peak: score[i] });
            }
        }
    }

    // Across cameras: overlapping stretches are one moment (e.g. someone walking round the car)
    spans.sort((a, b) => a.start - b.start);
    const marks: (ActivityMark & { peaks: Map<Camera, number>; best: number })[] = [];
    for (const s of spans) {
        const last = marks.at(-1);
        if (last && s.start - last.end <= MERGE_GAP) {
            last.end = Math.max(last.end, s.end);
            if (s.peak > last.best) Object.assign(last, { t: s.t, best: s.peak });
            last.peaks.set(s.camera, Math.max(last.peaks.get(s.camera) ?? 0, s.peak));
        } else {
            marks.push({ t: s.t, start: s.start, end: s.end, cameras: [], best: s.peak, peaks: new Map([[s.camera, s.peak]]) });
        }
    }
    return marks.map(({ t, start, end, peaks }) => ({
        t,
        start,
        end,
        cameras: [...peaks].sort((a, b) => b[1] - a[1]).map(([camera]) => camera),
    }));
}
