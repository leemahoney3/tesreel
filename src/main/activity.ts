// Movement scores for Sentry footage (see shared/activity.ts for how they become timeline marks).
//
// For each clip, ffmpeg decodes only the keyframes (about one every 0.75 s in Tesla clips), shrunk to
// a 64-pixel-wide greyscale image, which is fast: well under a second per clip. Scores are cached on
// disk per clip, so an event is only ever scanned once.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { findActivity, type ActivityMark, type CameraScores } from '../shared/activity.js';
import { CAMERAS } from '../shared/tesla.js';
import type { Camera, EventRef } from '../shared/types.js';
import { untilResumed } from './background.js';
import { ffmpegPath } from './ffmpeg.js';
import { userDataPath } from './paths.js';

const WIDTH = 64;            // px: plenty to see something move, and quick to compare
const PIXEL_CHANGE = 25;     // grey levels (of 255) for a pixel to count as changed
const PARALLEL = 3;          // clips scanned at once
const CACHE_VERSION = 1;

/** Movement marks for an event, scanning (and caching) any clips not scanned before */
export async function getActivity(ev: EventRef): Promise<ActivityMark[]> {
    const base = ev.segments[0].start;
    const jobs: { camera: Camera; file: string; offset: number }[] = [];
    for (const seg of ev.segments) {
        for (const camera of CAMERAS) {
            const file = seg.files[camera];
            if (file) jobs.push({ camera, file, offset: (seg.start - base) / 1000 });
        }
    }

    const results = new Array<CameraScores | null>(jobs.length);
    let next = 0;
    const worker = async () => {
        while (next < jobs.length) {
            const i = next++;
            await untilResumed();
            results[i] = await clipScores(jobs[i].file).catch(() => null);
        }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    // Join each camera's clips into one series on the event timeline
    const cameras: Partial<Record<Camera, CameraScores>> = {};
    jobs.forEach(({ camera, offset }, i) => {
        const r = results[i];
        if (!r) return;
        const series = (cameras[camera] ??= { t: [], score: [] });
        series.t.push(...r.t.map((t) => offset + t));
        series.score.push(...r.score);
    });
    return findActivity(cameras);
}

/** Change scores between consecutive keyframes of one clip (cached by file name + size) */
async function clipScores(file: string): Promise<CameraScores> {
    const { size } = await fs.promises.stat(file);
    const id = crypto.createHash('sha1').update(`${path.basename(file)}|${size}|v${CACHE_VERSION}`).digest('hex');
    const cacheFile = userDataPath('activity-cache', `${id}.json`);
    try {
        return JSON.parse(await fs.promises.readFile(cacheFile, 'utf8')) as CameraScores;
    } catch {
        // not scanned yet
    }

    const { times, frames, frameSize } = await keyframes(file);
    const scores: CameraScores = { t: [], score: [] };
    for (let i = 1; i < times.length; i++) {
        let changed = 0;
        for (let k = 0; k < frameSize; k++) {
            if (Math.abs(frames[i * frameSize + k] - frames[(i - 1) * frameSize + k]) > PIXEL_CHANGE) changed++;
        }
        scores.t.push(times[i]);
        scores.score.push(Math.round((changed / frameSize) * 1000) / 1000);
    }

    await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true });
    await fs.promises.writeFile(cacheFile, JSON.stringify(scores));
    return scores;
}

/** Every keyframe as raw greyscale pixels, with its time (from ffmpeg's showinfo log) */
function keyframes(file: string): Promise<{ times: number[]; frames: Buffer; frameSize: number }> {
    return new Promise((resolve, reject) => {
        const proc = spawn(ffmpegPath, [
            '-hide_banner', '-skip_frame', 'nokey', '-i', file,
            '-vf', `scale=${WIDTH}:-2,format=gray,showinfo`,
            '-fps_mode', 'passthrough', // one output frame per keyframe, no duplicates
            '-f', 'rawvideo', '-',
        ]);
        const chunks: Buffer[] = [];
        let log = '';
        proc.stdout.on('data', (c: Buffer) => chunks.push(c));
        proc.stderr.on('data', (c: Buffer) => { log += c.toString(); });
        proc.on('error', reject);
        proc.on('close', (code) => {
            const times = [...log.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
            const frames = Buffer.concat(chunks);
            if (code !== 0 || !times.length) return reject(new Error(`ffmpeg couldn't read ${path.basename(file)}`));
            resolve({ times, frames, frameSize: frames.length / times.length });
        });
    });
}
