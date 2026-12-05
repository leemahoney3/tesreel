// Exports a clip (the 6-camera grid or one camera) with ffmpeg, optionally with an info bar overlay.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GRID_ORDER } from '../../shared/tesla.js';
import type { BlurBox, ExportOptions, ExportResult, Segment, Telemetry } from '../../shared/types.js';
import { ffmpegCapabilities, ffmpegPath } from '../ffmpeg.js';
import { BAR_HEIGHT, buildOverlay } from './overlay.js';

const FPS = 30;
const GRID_TILE = { w: 640, h: 480 };    // 3×2 grid → 1920×960
const SINGLE_TILE = { w: 1280, h: 960 };
const OVERLAY_FILE = 'overlay.ass';
const MAP_FILE = 'map.png';
const MAP_MARGIN = 16; // px from the corner

interface ExportHooks {
    telemetryFor: (seg: Segment) => Promise<Telemetry | null>;
    onProgress: (fraction: number) => void;
}

export class Exporter {
    private proc: ChildProcess | null = null;
    private cancelled = false;

    get running(): boolean {
        return this.proc !== null;
    }

    cancel(): void {
        this.cancelled = true;
        this.proc?.kill('SIGKILL');
    }

    async run(opts: ExportOptions, outPath: string, hooks: ExportHooks): Promise<ExportResult> {
        const caps = await ffmpegCapabilities();
        if (!caps.available) return { error: `ffmpeg isn't available: ${caps.error}` };
        if (this.proc) return { error: 'An export is already running' };

        const ev = opts.event;
        const offsets = ev.segments.map((s) => (s.start - ev.segments[0].start) / 1000);
        const start = Math.max(0, opts.start);
        const end = opts.end;
        const duration = end - start;
        if (!(duration > 0.2)) return { error: 'The clip is too short' };

        // The minutes covering the range
        let firstSeg = 0;
        while (firstSeg < offsets.length - 1 && offsets[firstSeg + 1] <= start) firstSeg++;
        let lastSeg = firstSeg;
        while (lastSeg < offsets.length - 1 && offsets[lastSeg + 1] < end) lastSeg++;
        const segs = ev.segments.slice(firstSeg, lastSeg + 1);

        const grid = opts.layout === 'grid';
        const cameras = opts.layout === 'grid' ? GRID_ORDER : [opts.layout];
        const tile = grid ? GRID_TILE : SINGLE_TILE;
        const width = grid ? tile.w * 3 : tile.w;
        const videoHeight = grid ? tile.h * 2 : tile.h;
        const withOverlay = opts.overlay && caps.overlay;
        const speed = Math.max(1, opts.speed || 1);
        const outDuration = duration / speed;

        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tesreel-export-'));
        const partPath = outPath + '.part';
        this.cancelled = false;

        try {
            // One input per camera: its minutes joined with the concat demuxer, cut to the range.
            // A camera missing from any minute becomes a black tile.
            const inputs = cameras.flatMap((cam) => {
                if (!segs.every((s) => s.files[cam])) {
                    return ['-f', 'lavfi', '-t', duration.toFixed(3), '-i', `color=c=black:s=${tile.w}x${tile.h}:r=${FPS}`];
                }
                const list = path.join(tmp, `${cam}.txt`);
                fs.writeFileSync(list, segs.map((s) => `file '${escapeListPath(s.files[cam]!)}'`).join('\n'));
                return ['-ss', (start - offsets[firstSeg]).toFixed(3), '-t', duration.toFixed(3), '-f', 'concat', '-safe', '0', '-i', list];
            });

            // Filters: fit each camera into its tile, stack the tiles, then add the bar and overlay
            // Blur first, on the camera's own picture, so the boxes line up whatever the layout
            const blurs = cameras.map((cam, k) => blurFilter(k, opts.blur?.[cam] ?? []));
            const scale = cameras.map((_, k) =>
                `[${blurs[k] ? `b${k}` : `${k}:v`}]scale=${tile.w}:${tile.h}:force_original_aspect_ratio=decrease,` +
                `pad=${tile.w}:${tile.h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,setpts=(PTS-STARTPTS)/${speed},fps=${FPS}[v${k}]`,
            );
            const stack = grid
                ? '[v0][v1][v2]hstack=inputs=3[top];[v3][v4][v5]hstack=inputs=3[bottom];[top][bottom]vstack=inputs=2[stack]'
                : '[v0]null[stack]';
            // The map in the bottom-right corner of the video, if asked for
            let base = '[stack]null[base]';
            let mapBox: { x: number; y: number; w: number; h: number } | undefined;
            if (opts.map) {
                fs.writeFileSync(path.join(tmp, MAP_FILE), Buffer.from(opts.map.image.split(',')[1], 'base64'));
                inputs.push('-loop', '1', '-i', MAP_FILE);
                const w = grid ? 480 : 400;
                const h = Math.round((w * opts.map.height) / opts.map.width / 2) * 2;
                mapBox = { x: width - w - MAP_MARGIN, y: videoHeight - h - MAP_MARGIN, w, h };
                base = `[${cameras.length}:v]scale=${w}:${h}[map];[stack][map]overlay=${mapBox.x}:${mapBox.y}:shortest=1[base]`;
            }

            // Text and the car's dot on the map are drawn by libass, from a subtitle file.
            // A full path ("C:\…" on Windows) would need escaping inside the filter, so ffmpeg runs
            // in the temp folder and the file is named alone.
            const withDot = !!mapBox && caps.overlay;
            let finish = '[base]null[out]';
            if (withOverlay || withDot) {
                fs.writeFileSync(path.join(tmp, OVERLAY_FILE), await buildOverlay({
                    event: ev, start, end, offsets, firstSeg, lastSeg, units: opts.units, title: opts.title,
                    cameras, tile, width, videoHeight, telemetryFor: hooks.telemetryFor,
                    speed, infoBar: withOverlay,
                    map: withDot ? { ...mapBox!, positions: opts.map!.positions } : undefined,
                }));
                const bar = withOverlay ? `pad=${width}:${videoHeight + BAR_HEIGHT}:0:0:black,` : '';
                finish = `[base]${bar}ass=filename=${OVERLAY_FILE}[out]`;
            }

            const encoder = {
                h264_videotoolbox: ['-c:v', 'h264_videotoolbox', '-b:v', grid ? '14M' : '10M'], // Apple hardware encoder
                libx264: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20'],
                mpeg4: ['-c:v', 'mpeg4', '-q:v', '3'],
            }[caps.encoder];

            const result = await this.ffmpeg([
                '-y', '-hide_banner', '-nostats', '-progress', 'pipe:1',
                ...inputs,
                '-filter_complex', [...blurs.filter(Boolean), ...scale, stack, base, finish].join(';'),
                '-map', '[out]', '-an', '-t', outDuration.toFixed(3), '-r', String(FPS),
                ...encoder, '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
                '-f', 'mp4', partPath,
            ], tmp, outDuration, hooks.onProgress);

            if ('ok' in result) {
                fs.renameSync(partPath, outPath);
                return { ok: true, path: outPath, overlay: withOverlay };
            }
            fs.rmSync(partPath, { force: true });
            return result;
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }

    /** Run ffmpeg in `cwd`, reporting progress from its -progress output */
    private ffmpeg(args: string[], cwd: string, duration: number, onProgress: (f: number) => void): Promise<{ ok: true } | { cancelled: true } | { error: string }> {
        return new Promise((resolve) => {
            const proc = spawn(ffmpegPath, args, { cwd });
            this.proc = proc;
            let stderr = '';
            let buffered = '';

            proc.stdout.on('data', (chunk: Buffer) => {
                buffered += chunk.toString();
                const lines = buffered.split('\n');
                buffered = lines.pop() ?? '';
                for (const line of lines) {
                    const m = /^out_time_(?:us|ms)=(\d+)/.exec(line); // microseconds, despite the "ms" name
                    if (m) onProgress(Math.min(1, Number(m[1]) / 1e6 / duration));
                }
            });
            proc.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-4000); });
            proc.on('close', (code) => {
                this.proc = null;
                if (this.cancelled) resolve({ cancelled: true });
                else if (code === 0) resolve({ ok: true });
                else resolve({ error: stderr.trim().split('\n').slice(-3).join('\n') || `ffmpeg exited with code ${code}` });
            });
            proc.on('error', (err) => {
                this.proc = null;
                resolve({ error: err.message });
            });
        });
    }
}

export const exporter = new Exporter();

/**
 * Filters that blur boxes in input k, ending in [b<k>]; '' if there's nothing to blur.
 * Each box is cropped out, blurred heavily, and laid back over the picture in the same place.
 */
function blurFilter(k: number, boxes: BlurBox[]): string {
    if (!boxes.length) return '';
    const n = boxes.length;
    const parts = [`[${k}:v]split=${n + 1}[k${k}base]${boxes.map((_, i) => `[k${k}c${i}]`).join('')}`];
    boxes.forEach((b, i) => {
        const even = (v: string) => `trunc(${v}/2)*2`; // even sizes suit the video's colour format
        parts.push(
            `[k${k}c${i}]crop=w=${even(`iw*${b.w}`)}:h=${even(`ih*${b.h}`)}:x=${even(`iw*${b.x}`)}:y=${even(`ih*${b.y}`)},` +
            // The colour channels are half size, so they get their own radius
            `boxblur=luma_radius=min(w\\,h)/5:luma_power=3:chroma_radius=min(cw\\,ch)/5:chroma_power=3[k${k}blur${i}]`,
        );
    });
    let below = `k${k}base`;
    boxes.forEach((b, i) => {
        const out = i === n - 1 ? `b${k}` : `k${k}over${i}`;
        parts.push(`[${below}][k${k}blur${i}]overlay=x=trunc(main_w*${b.x}/2)*2:y=trunc(main_h*${b.y}/2)*2[${out}]`);
        below = out;
    });
    return parts.join(';');
}

/** Quote a path for an ffmpeg concat list file (forward slashes work on Windows too, and need no escaping) */
const escapeListPath = (p: string) => p.replace(/\\/g, '/').replace(/'/g, "'\\''");
