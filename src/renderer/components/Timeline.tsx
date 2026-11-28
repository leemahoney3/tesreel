// The scrubber: a speed graph (with braking and accelerator shading), highlight markers,
// the export range, the event marker, and a thumbnail preview while hovering.
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { describeHighlight, HIGHLIGHT_TYPES, type Highlight } from '../../shared/analysis';
import { fmtClock, fmtSpeed } from '../../shared/format';
import { pedalFraction } from '../../shared/tesla';
import { THUMB_COLUMNS, THUMB_INTERVAL, THUMB_WIDTH } from '../../shared/thumbnails';
import type { TelemetryByMinute } from '../lib/telemetry';
import { useUnits } from '../lib/units';

// Canvas can't use Tailwind classes, so the theme colours are repeated here
const COLORS = {
    track: '#181c22',
    minute: '#242a33',
    speedLine: '#e6edf6',
    speedFill: 'rgba(62, 139, 255, 0.18)',
    brake: 'rgba(255, 77, 79, 0.40)',
    accel: 'rgba(52, 211, 153, 0.30)',
};

const HEIGHT = 56;
const POINTS_PER_SECOND = 4; // telemetry is ~30/s, far more than the graph needs
const HIGHLIGHT_LEAD = 3;    // s: clicking a highlight lands this long before it

interface GraphPoint { t: number; speed: number; brake: boolean; accel: number; seg: number }

interface Props {
    total: number;
    time: number;
    offsets: number[];
    eventStart: number;
    eventT: number | null;
    telemetry: TelemetryByMinute;
    highlights: Highlight[];
    thumbs: Record<number, string>;
    inT: number | null;
    outT: number | null;
    onSeek: (t: number) => void;
    onScrubStart: () => void;
    onScrubEnd: () => void;
}

export default function Timeline({
    total, time, offsets, eventStart, eventT, telemetry, highlights, thumbs, inT, outT, onSeek, onScrubStart, onScrubEnd,
}: Props) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const draggingRef = useRef(false);
    const [width, setWidth] = useState(0);
    const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
    const units = useUnits();

    // All loaded minutes as one series on the event timeline
    const graph = useMemo(() => {
        const points: GraphPoint[] = [];
        let maxSpeed = 1;
        offsets.forEach((offset, seg) => {
            const tel = telemetry[seg];
            if (!tel?.count) return;
            const step = Math.max(1, Math.round(tel.count / Math.max(1, tel.duration * POINTS_PER_SECOND)));
            for (let k = 0; k < tel.count; k += step) {
                points.push({ t: offset + tel.t[k], speed: tel.speed[k], brake: !!tel.brake[k], accel: pedalFraction(tel.accel[k]), seg });
                maxSpeed = Math.max(maxSpeed, tel.speed[k]);
            }
        });
        return { points, maxSpeed };
    }, [telemetry, offsets]);

    // Track the width so the canvas stays sharp when the window resizes
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
        observer.observe(wrapRef.current!);
        return () => observer.disconnect();
    }, []);

    // Draw the graph (only when the data or size changes, not every frame)
    useEffect(() => {
        const canvas = canvasRef.current;
        if (canvas && width && total) drawGraph(canvas, width, total, graph.points, graph.maxSpeed, offsets);
    }, [graph, width, total, offsets]);

    // ---- Pointer ----
    const timeAt = (e: PointerEvent) => {
        const rect = wrapRef.current!.getBoundingClientRect();
        const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        return { x, t: (x / rect.width) * total };
    };
    const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        draggingRef.current = true;
        onScrubStart();
        onSeek(timeAt(e).t);
    };
    const onPointerMove = (e: PointerEvent) => {
        const h = timeAt(e);
        setHover(h);
        if (draggingRef.current) onSeek(h.t);
    };
    const onPointerUp = () => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        onScrubEnd();
    };

    // ---- Hover details ----
    const hoverSpeed = hover ? speedNear(graph.points, hover.t) : null;
    const hoverLabel = hover && `${fmtClock(eventStart + hover.t * 1000)}${hoverSpeed != null ? ` · ${fmtSpeed(hoverSpeed, units)}` : ''}`;
    const preview = useMemo(() => {
        if (!hover) return null;
        const seg = minuteAt(offsets, hover.t);
        if (!thumbs[seg]) return null;
        const column = Math.max(0, Math.min(THUMB_COLUMNS - 1, Math.floor((hover.t - offsets[seg]) / THUMB_INTERVAL)));
        return { src: window.tcam.fileUrl(thumbs[seg]), column };
    }, [hover, thumbs, offsets]);

    const pct = (t: number) => `${(Math.max(0, Math.min(t, total)) / total) * 100}%`;
    // Skip some minute labels if they'd overlap
    const labelEvery = width ? Math.max(1, Math.ceil(70 / (width / Math.max(1, offsets.length)))) : 1;

    return (
        <div className="relative mt-3 select-none">
            {hover && preview && (
                <div
                    className="pointer-events-none absolute bottom-full z-30 mb-2 -translate-x-1/2 overflow-hidden rounded-md border border-ink-700 bg-black shadow-2xl"
                    style={{ left: Math.max(THUMB_WIDTH / 2, Math.min(width - THUMB_WIDTH / 2, hover.x)), width: THUMB_WIDTH }}
                >
                    <img
                        src={preview.src}
                        alt=""
                        draggable={false}
                        style={{ display: 'block', maxWidth: 'none', width: THUMB_WIDTH * THUMB_COLUMNS, marginLeft: -preview.column * THUMB_WIDTH }}
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-black/70 py-0.5 text-center font-mono text-[10px] text-white">{hoverLabel}</div>
                </div>
            )}

            <div
                ref={wrapRef}
                className="relative cursor-pointer overflow-hidden rounded-md"
                style={{ height: HEIGHT }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onPointerLeave={() => !draggingRef.current && setHover(null)}
            >
                <canvas ref={canvasRef} style={{ width: '100%', height: HEIGHT, display: 'block' }} />

                {/* Export range */}
                {inT != null && outT != null && outT > inT && (
                    <div
                        className="pointer-events-none absolute inset-y-0 border-x-2 border-accent bg-accent/15"
                        style={{ left: pct(inT), width: `${((Math.min(outT, total) - inT) / total) * 100}%` }}
                    />
                )}
                {inT != null && (outT == null || outT <= inT) && (
                    <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-accent" style={{ left: pct(inT) }} />
                )}

                {/* The moment that triggered the event */}
                {eventT != null && (
                    <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-sentry" style={{ left: pct(eventT) }}>
                        <span className="absolute left-1 top-1 rounded bg-sentry px-1 text-[10px] font-bold uppercase text-white">Event</span>
                    </div>
                )}

                {/* Automatic highlights: click to jump to just before the moment */}
                {highlights.map((h) => (
                    <div
                        key={`${h.type}-${h.t}`}
                        className="group absolute inset-y-0 z-10 -translate-x-1/2 cursor-pointer px-1"
                        style={{ left: pct(h.t) }}
                        title={`${fmtClock(eventStart + h.t * 1000)} · ${describeHighlight(h, units)}`}
                        onPointerDown={(e) => { e.stopPropagation(); onSeek(Math.max(0, h.t - HIGHLIGHT_LEAD)); }}
                    >
                        <div className="h-full w-px opacity-50 group-hover:opacity-100" style={{ background: HIGHLIGHT_TYPES[h.type].color }} />
                        <svg width="10" height="8" viewBox="0 0 10 8" className="absolute left-1/2 top-0 -translate-x-1/2">
                            <path d="M0 0h10L5 8z" fill={HIGHLIGHT_TYPES[h.type].color} />
                        </svg>
                    </div>
                ))}

                {/* Hover line + time */}
                {hover && (
                    <>
                        <div className="pointer-events-none absolute inset-y-0 w-px bg-white/40" style={{ left: hover.x }} />
                        <div
                            className="pointer-events-none absolute bottom-1 z-10 -translate-x-1/2 whitespace-nowrap rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white"
                            style={{ left: Math.max(48, Math.min(width - 48, hover.x)) }}
                        >
                            {hoverLabel}
                        </div>
                    </>
                )}

                {/* Playhead */}
                <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_rgba(0,0,0,0.8)]" style={{ left: pct(time) }} />
            </div>

            {/* Minute labels */}
            <div className="relative mt-1 h-3.5 font-mono text-[10px] text-ink-500">
                {offsets.map((o, i) => i % labelEvery === 0 && (
                    <span key={i} className="absolute" style={{ left: pct(o), transform: i === 0 ? 'none' : 'translateX(-50%)' }}>
                        {fmtClock(eventStart + o * 1000).slice(0, 5)}
                    </span>
                ))}
            </div>
        </div>
    );
}

function drawGraph(canvas: HTMLCanvasElement, width: number, total: number, points: GraphPoint[], maxSpeed: number, offsets: number[]) {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = HEIGHT * dpr;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const x = (t: number) => (t / total) * width;
    const y = (speed: number) => HEIGHT - 4 - (speed / maxSpeed) * (HEIGHT - 12);

    ctx.fillStyle = COLORS.track;
    ctx.fillRect(0, 0, width, HEIGHT);

    // Shade the stretch between each point and the next (within the same minute)
    const shade = (color: string, height: (p: GraphPoint) => number) => {
        ctx.fillStyle = color;
        for (let i = 0; i < points.length - 1; i++) {
            const p = points[i];
            const next = points[i + 1];
            const h = height(p);
            if (h > 0 && next.seg === p.seg) ctx.fillRect(x(p.t), HEIGHT - h, Math.max(1, x(next.t) - x(p.t)), h);
        }
    };
    shade(COLORS.accel, (p) => (p.accel > 0.01 ? p.accel * HEIGHT * 0.35 : 0)); // accelerator: low band
    shade(COLORS.brake, (p) => (p.brake ? HEIGHT : 0));                          // braking: full height

    // Speed: filled area, then the line on top. Each minute is drawn separately so gaps aren't bridged.
    const minutes: GraphPoint[][] = [];
    for (const p of points) {
        if (minutes.at(-1)?.[0].seg === p.seg) minutes.at(-1)!.push(p);
        else minutes.push([p]);
    }
    for (const run of minutes) {
        ctx.beginPath();
        run.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.speed)) : ctx.moveTo(x(p.t), y(p.speed))));
        ctx.strokeStyle = COLORS.speedLine;
        ctx.lineWidth = 1.5;
        ctx.lineJoin = 'round';
        ctx.lineTo(x(run.at(-1)!.t), HEIGHT);
        ctx.lineTo(x(run[0].t), HEIGHT);
        ctx.closePath();
        ctx.fillStyle = COLORS.speedFill;
        ctx.fill();

        ctx.beginPath();
        run.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.speed)) : ctx.moveTo(x(p.t), y(p.speed))));
        ctx.stroke();
    }

    // Minute boundaries
    ctx.fillStyle = COLORS.minute;
    for (const o of offsets.slice(1)) ctx.fillRect(Math.round(x(o)), 0, 1, HEIGHT);
}

/** Speed at the graph point nearest t, if one is within a second */
function speedNear(points: GraphPoint[], t: number): number | null {
    if (!points.length) return null;
    let lo = 0;
    let hi = points.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (points[mid].t <= t) lo = mid;
        else hi = mid - 1;
    }
    const best = [points[lo], points[lo + 1]].filter(Boolean).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    return Math.abs(best.t - t) < 1 ? best.speed : null;
}

/** Index of the minute containing t */
export function minuteAt(offsets: number[], t: number): number {
    let i = 0;
    while (i < offsets.length - 1 && t >= offsets[i + 1]) i++;
    return i;
}
