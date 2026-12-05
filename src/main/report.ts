// Incident report: a printable PDF about one moment of an event, for insurers or the police.
//
// The renderer sends what it knows (the moment, telemetry at that point, a map picture, notes);
// this adds a frame from every camera (extracted with ffmpeg), lays it all out as an HTML page,
// and prints that to PDF in a hidden window.
import { app, BrowserWindow } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fmtClock, fmtDay } from '../shared/format.js';
import { CAMERA_LABELS, EVENT_CAMERA_INDEX, GRID_ORDER, reasonLabel } from '../shared/tesla.js';
import type { Camera, ReportOptions } from '../shared/types.js';
import { ffmpegPath } from './ffmpeg.js';

const FRAME_WIDTH = 960; // px: sharp enough to read a number plate in print

export async function createReport(opts: ReportOptions, outPath: string): Promise<void> {
    const ev = opts.event;
    const base = ev.segments[0].start;
    let seg = 0;
    while (seg < ev.segments.length - 1 && (ev.segments[seg + 1].start - base) / 1000 <= opts.time) seg++;
    const local = opts.time - (ev.segments[seg].start - base) / 1000;
    const segment = ev.segments[seg];

    const frames: { camera: Camera; jpeg: string | null }[] = [];
    for (const camera of GRID_ORDER) {
        const file = segment.files[camera];
        frames.push({ camera, jpeg: file ? await frameAt(file, local).catch(() => null) : null });
    }

    const html = reportHtml(opts, frames, Object.values(segment.files));
    const tmp = path.join(os.tmpdir(), `tesreel-report-${Date.now()}.html`);
    fs.writeFileSync(tmp, html);
    // A throwaway window: static content only, no scripts
    const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
    try {
        await win.loadFile(tmp);
        const pdf = await win.webContents.printToPDF({
            pageSize: 'A4',
            printBackground: true,
            margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 },
        });
        fs.writeFileSync(outPath, pdf);
    } finally {
        win.destroy();
        fs.rmSync(tmp, { force: true });
    }
}

/** One frame of a clip as a JPEG data URL */
function frameAt(file: string, seconds: number): Promise<string> {
    return new Promise((resolve, reject) => {
        const proc = spawn(ffmpegPath, [
            '-hide_banner', '-loglevel', 'error',
            '-ss', Math.max(0, seconds).toFixed(3), '-i', file,
            '-frames:v', '1', '-vf', `scale=${FRAME_WIDTH}:-2`, '-q:v', '3',
            '-f', 'image2pipe', '-c:v', 'mjpeg', '-',
        ]);
        const chunks: Buffer[] = [];
        proc.stdout.on('data', (c: Buffer) => chunks.push(c));
        proc.on('error', reject);
        proc.on('close', (code) => {
            const jpeg = Buffer.concat(chunks);
            if (code === 0 && jpeg.length) resolve(`data:image/jpeg;base64,${jpeg.toString('base64')}`);
            else reject(new Error(`No frame from ${path.basename(file)}`));
        });
    });
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const row = (label: string, value: string | null | undefined) => (value ? `<tr><th>${escape(label)}</th><td>${escape(value)}</td></tr>` : '');

function reportHtml(opts: ReportOptions, frames: { camera: Camera; jpeg: string | null }[], files: string[]): string {
    const ev = opts.event;
    const moment = ev.start + opts.time * 1000;
    const where = [ev.meta?.street, ev.meta?.city].filter(Boolean).join(', ');
    const gps = opts.telemetry?.lat ? opts.telemetry : null;
    const lat = gps?.lat ?? ev.meta?.lat;
    const lon = gps?.lon ?? ev.meta?.lon;
    const trigger = ev.meta?.camera != null ? EVENT_CAMERA_INDEX[ev.meta.camera] : null;
    const t = opts.telemetry;
    const title = opts.name || reasonLabel(ev.meta?.reason) || 'Dashcam footage';

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escape(title)}</title><style>
        * { box-sizing: border-box; }
        body { font: 10.5pt -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #111; margin: 0; }
        h1 { font-size: 18pt; margin: 0 0 2px; }
        h2 { font-size: 11pt; margin: 18px 0 6px; text-transform: uppercase; letter-spacing: .06em; color: #555; }
        .sub { color: #555; margin-bottom: 14px; }
        table { border-collapse: collapse; width: 100%; }
        th, td { text-align: left; padding: 4px 8px 4px 0; vertical-align: top; border-bottom: 1px solid #e5e5e5; }
        th { width: 42%; font-weight: 600; color: #444; white-space: nowrap; }
        section { break-inside: avoid; }
        .cols { display: flex; gap: 18px; }
        .cols > div { flex: 1; }
        .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
        figure { margin: 0; break-inside: avoid; }
        figure img { width: 100%; display: block; border-radius: 3px; background: #000; }
        figcaption { font-size: 8.5pt; color: #444; margin-top: 2px; }
        .trigger { color: #c00; font-weight: 600; }
        .map img { width: 100%; max-height: 9cm; object-fit: cover; border-radius: 3px; }
        .notes { white-space: pre-wrap; }
        .files { font: 8pt ui-monospace, Menlo, monospace; color: #444; word-break: break-all; }
        footer { margin-top: 18px; font-size: 8pt; color: #777; }
    </style></head><body>
        <h1>${escape(title)}</h1>
        <div class="sub">Incident report · ${escape(fmtDay(moment))} at ${escape(fmtClock(moment))}${where ? ` · ${escape(where)}` : ''}</div>

        <div class="cols">
            <div>
                <h2>Event</h2>
                <table>
                    ${row('Date', fmtDay(moment))}
                    ${row('Time of this moment', fmtClock(moment))}
                    ${row('Recording started', fmtClock(ev.start))}
                    ${row('Type', reasonLabel(ev.meta?.reason) ?? ev.kind)}
                    ${row('Tesla flagged at', ev.meta?.timestamp ? fmtClock(ev.meta.timestamp) : null)}
                    ${row('Triggered by', trigger ? `${CAMERA_LABELS[trigger]} camera` : null)}
                    ${row('Location', where || null)}
                    ${row('Coordinates', lat != null && lon != null ? `${lat.toFixed(6)}, ${lon.toFixed(6)}` : null)}
                </table>
            </div>
            <div>
                <h2>Car at this moment</h2>
                ${t ? `<table>
                    ${row('Speed', t.speed)}
                    ${row('Gear', t.gear)}
                    ${row('Accelerator', t.accel)}
                    ${row('Brake', t.brake)}
                    ${row('Steering', t.steer)}
                    ${row('Autopilot', t.autopilot)}
                    ${row('Heading', t.heading)}
                </table>` : '<p>No telemetry for this moment (usual for recordings made while parked).</p>'}
            </div>
        </div>

        <h2>Cameras at ${escape(fmtClock(moment))}</h2>
        <div class="grid">
            ${frames.map((f) => `<figure>${f.jpeg ? `<img src="${f.jpeg}">` : '<div style="aspect-ratio:4/3;background:#eee"></div>'}
                <figcaption class="${f.camera === trigger ? 'trigger' : ''}">${escape(CAMERA_LABELS[f.camera])}${f.camera === trigger ? ' (triggered the event)' : ''}</figcaption></figure>`).join('')}
        </div>

        ${opts.mapImage ? `<section><h2>Map</h2><div class="map"><img src="${opts.mapImage}"></div></section>` : ''}
        ${opts.notes ? `<h2>Notes</h2><div class="notes">${escape(opts.notes)}</div>` : ''}
        ${opts.tags?.length ? `<p><b>Tags:</b> ${opts.tags.map((x) => escape(`#${x}`)).join(' ')}</p>` : ''}

        <section><h2>Original footage</h2>
        <div class="files">${escape(ev.dir)}<br>${files.map((f) => escape(path.basename(f))).join('<br>')}</div></section>

        <footer>Times are the car's local time, as recorded by the car. Made with TesReel ${escape(app.getVersion())} from Tesla dashcam footage.
        The original video files are unchanged.</footer>
    </body></html>`;
}
