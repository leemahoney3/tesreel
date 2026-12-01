// Builds the text burned into exported clips as an ASS subtitle file (rendered by ffmpeg's libass):
// camera labels on each tile, and an info bar under the video with the time and telemetry.
import { fmtClock, fmtDay, speedUnit, speedValue } from '../../shared/format.js';
import { AUTOPILOT, CAMERA_LABELS, GEARS, pedalFraction } from '../../shared/tesla.js';
import type { Camera, Telemetry, TeslaEvent, Units } from '../../shared/types.js';

export const BAR_HEIGHT = 64; // px, under the video
const STEP = 0.2;             // s between info bar updates
const MAX_SAMPLE_GAP = 0.6;   // s: further than this from a telemetry sample shows time only

// ASS colours are &HBBGGRR&
const BLUE = '&HFF8B3E&';
const RED = '&H4F4DFF&';
const AMBER = '&H01B3F5&';
const GREY = '&H777777&';
const WHITE = '&HFFFFFF&';
const colour = (c: string, text: string) => `{\\c${c}}${text}{\\c${WHITE}}`;
const bold = (text: string) => `{\\b1}${text}{\\b0}`;

export interface OverlayOptions {
    event: TeslaEvent;
    start: number;            // clip range on the event timeline (s)
    end: number;
    offsets: number[];        // start of each minute (s)
    firstSeg: number;         // minutes covered by the clip
    lastSeg: number;
    units: Units;
    title: string;
    cameras: Camera[];        // in tile order
    tile: { w: number; h: number };
    width: number;            // output size, without the bar
    videoHeight: number;
    telemetryFor: (seg: TeslaEvent['segments'][number]) => Promise<Telemetry | null>;
}

export async function buildOverlay(o: OverlayOptions): Promise<string> {
    const duration = o.end - o.start;
    const barY = o.videoHeight + BAR_HEIGHT / 2;
    const lines: string[] = [];
    const dialogue = (from: number, to: number, style: string, text: string) =>
        lines.push(`Dialogue: 0,${assTime(from)},${assTime(to)},${style},,0,0,0,,${text}`);

    // Camera labels, top-left of each tile (3 tiles per row)
    o.cameras.forEach((cam, k) => {
        const x = (k % 3) * o.tile.w + 10;
        const y = Math.floor(k / 3) * o.tile.h + 10;
        dialogue(0, duration, 'Label', `{\\pos(${x},${y})}${CAMERA_LABELS[cam]}`);
    });

    // Title, right-aligned in the bar
    if (o.title) dialogue(0, duration, 'Bar', `{\\an6\\pos(${o.width - 24},${barY})\\c&HAAAAAA&}${escapeText(o.title)}`);

    // Info bar, left-aligned: one line per STEP, extended while the text stays the same
    const samples = await samplesInRange(o);
    let current: string | null = null;
    let currentStart = 0;
    let si = 0;
    for (let t = o.start; t < o.end + STEP / 2; t += STEP) {
        while (si < samples.length - 1 && Math.abs(samples[si + 1].time - t) <= Math.abs(samples[si].time - t)) si++;
        const sample = samples[si] && Math.abs(samples[si].time - t) < MAX_SAMPLE_GAP ? samples[si] : null;

        const ms = o.event.start + t * 1000;
        let text = `${bold(fmtClock(ms))}   ${fmtDay(ms)}`;
        if (sample) text += `      ${telemetryText(sample.tel, sample.k, o.units)}`;

        if (text !== current) {
            if (current !== null) dialogue(currentStart - o.start, t - o.start, 'Bar', `{\\an4\\pos(24,${barY})}${current}`);
            current = text;
            currentStart = t;
        }
    }
    if (current !== null) dialogue(currentStart - o.start, duration, 'Bar', `{\\an4\\pos(24,${barY})}${current}`);

    return [
        '[Script Info]',
        'ScriptType: v4.00+',
        `PlayResX: ${o.width}`,
        `PlayResY: ${o.videoHeight + BAR_HEIGHT}`,
        'WrapStyle: 2',
        'ScaledBorderAndShadow: yes',
        '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        'Style: Bar,Helvetica,24,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,4,0,0,0,1',
        'Style: Label,Helvetica,18,&H00FFFFFF,&H00FFFFFF,&H90000000,&H90000000,1,0,0,0,100,100,0,0,3,4,0,7,0,0,0,1',
        '',
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
        ...lines,
        '',
    ].join('\n');
}

/** "62 km/h  D  FSD  Accel 12%  brake  Steer 4° L  ←" */
function telemetryText(tel: Telemetry, k: number, units: Units): string {
    const steer = tel.steer[k];
    const steerText = Math.abs(steer) < 1 ? '0°' : `${Math.abs(steer).toFixed(0)}° ${steer > 0 ? 'L' : 'R'}`;
    const autopilot = tel.ap[k] ? AUTOPILOT[tel.ap[k]] : '';
    return [
        bold(`${Math.round(speedValue(tel.speed[k], units))} ${speedUnit(units)}`),
        GEARS[tel.gear[k]] ?? '',
        autopilot && colour(BLUE, autopilot),
        `Accel ${Math.round(pedalFraction(tel.accel[k]) * 100)}%`,
        tel.brake[k] ? `{\\b1}${colour(RED, 'BRAKE')}{\\b0}` : colour(GREY, 'brake'),
        `Steer ${steerText}`,
        (tel.left[k] ? colour(AMBER, '←') : '') + (tel.right[k] ? colour(AMBER, '→') : ''),
    ].filter(Boolean).join('    ');
}

/** Every telemetry sample inside the clip range, with its time on the event timeline */
async function samplesInRange(o: OverlayOptions) {
    const samples: { time: number; k: number; tel: Telemetry }[] = [];
    for (let i = o.firstSeg; i <= o.lastSeg; i++) {
        const tel = await o.telemetryFor(o.event.segments[i]);
        if (!tel?.count) continue;
        for (let k = 0; k < tel.count; k++) {
            const time = o.offsets[i] + tel.t[k];
            if (time >= o.start - MAX_SAMPLE_GAP && time <= o.end + MAX_SAMPLE_GAP) samples.push({ time, k, tel });
        }
    }
    return samples.sort((a, b) => a.time - b.time);
}

/** Seconds → ASS time "h:mm:ss.cc" */
function assTime(s: number): string {
    s = Math.max(0, s);
    const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
    return `${Math.floor(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)}.${pad((s % 1) * 100)}`;
}

/** Strip characters that would be read as ASS formatting codes */
const escapeText = (t: string) => t.replace(/[{}\\]/g, '');
