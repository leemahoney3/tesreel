// Six-camera player.
//
// How playback works:
//  • Each event is a series of one-minute clips per camera. The timeline runs across all of them.
//  • There are two "decks" of six <video> elements. One deck is visible and playing; near the end of a
//    minute the hidden deck loads the next one, so the switch at the minute boundary is seamless.
//  • One camera per deck is the "master". A requestAnimationFrame loop keeps the other cameras in step
//    with it (small speed nudges, or a jump if they drift too far) and drives the displayed time.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fmtClock, fmtDay, fmtDuration, fmtSpeed } from '../../shared/format';
import type { ActivityMark } from '../../shared/activity';
import { describeHighlight } from '../../shared/analysis';
import { CAMERA_LABELS, CAMERAS, EVENT_CAMERA_INDEX, GRID_ORDER, reasonLabel } from '../../shared/tesla';
import type { Annotation, BlurAreas, Camera, ReportOptions, TeslaEvent } from '../../shared/types';
import { revealLabel } from '../lib/platform';
import { loadFlag, saveFlag } from '../lib/storage';
import { useUnits } from '../lib/units';
import { sampleAt, useAnalysis, useTelemetry } from '../lib/telemetry';
import { useThumbnails } from '../lib/thumbnails';
import BlurEditor from './BlurEditor';
import ExportDialog from './ExportDialog';
import MiniMap, { type MiniMapHandle } from './MiniMap';
import ReportDialog, { reportFileName } from './ReportDialog';
import TelemetryPanel from './TelemetryPanel';
import Timeline, { minuteAt } from './Timeline';
import { type Marker, MARKER_STYLE } from './MarkerIcon';
import { MarkerNav, TripStats } from './TripStats';

const HARD_SYNC = 0.5;      // s of drift beyond which a camera is jumped back into place
const SOFT_SYNC = 0.04;     // s of drift beyond which a camera is nudged faster or slower
const NUDGE = 0.08;         // ±8% playback speed while nudging
const PRELOAD_AHEAD = 12;   // s before the end of a minute to start loading the next one
const SKIP = 5;             // s for ← / →
const FRAME = 1 / 30;       // s for , / .
const MARKER_LEAD = 3;      // s: jumps to a marked moment land this long before it, to see it build up
const RATES = [0.25, 0.5, 1, 2, 4];

type Deck = 0 | 1;
type Videos = Partial<Record<Camera, HTMLVideoElement | null>>;

// Rapid seeks are merged: while a video is busy seeking, only the latest target is kept (applied in onSeeked)
const pendingSeek = new WeakMap<HTMLVideoElement, number>();

function seekVideo(v: HTMLVideoElement | null | undefined, t: number): void {
    if (!v || v.readyState < HTMLMediaElement.HAVE_METADATA) return;
    if (v.seeking) pendingSeek.set(v, t);
    else { pendingSeek.delete(v); v.currentTime = t; }
}

const isReady = (v: HTMLVideoElement) => v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !v.seeking && !pendingSeek.has(v);

interface Props {
    event: TeslaEvent;
    annotation?: Annotation;    // the user's name, notes and tags for the event
    headerButtons?: ReactNode;  // favourite / details / import, provided by App
    onPlayingChange: (playing: boolean) => void;
}

export default function Player({ event, annotation, headerButtons, onPlayingChange }: Props) {
    const name = annotation?.name;
    const segments = event.segments;

    // ---------- Timeline maths ----------
    const offsets = useMemo(() => segments.map((s) => (s.start - segments[0].start) / 1000), [segments]);
    // Each minute's length is the gap to the next; the last one is updated once its video has loaded
    const [lastDuration, setLastDuration] = useState(60);
    const total = offsets[offsets.length - 1] + lastDuration;

    const eventT = event.meta?.timestamp != null ? (event.meta.timestamp - event.start) / 1000 : null;
    const triggerCam = event.meta?.camera != null ? EVENT_CAMERA_INDEX[event.meta.camera] : null;

    /** The camera whose clock drives a minute: the first camera present */
    const masterOf = useCallback((seg: number | null) => (seg == null ? null : CAMERAS.find((c) => segments[seg]?.files[c]) ?? null), [segments]);

    // Sentry events open 5 s before the trigger; everything else at the start
    const initialT = event.kind === 'sentry' && eventT != null ? Math.max(0, eventT - 5) : 0;
    const initialSeg = minuteAt(offsets, initialT);

    // ---------- State ----------
    const [segIndex, setSegIndex] = useState(initialSeg);                         // minute playing
    const [deck, setDeck] = useState<Deck>(0);                                    // visible deck
    const [deckSegs, setDeckSegs] = useState<[number | null, number | null]>([initialSeg, null]); // minute in each deck
    const [time, setTime] = useState(initialT);
    const [playing, setPlaying] = useState(false);
    const [rate, setRate] = useState(1);
    const [focus, setFocus] = useState<Camera | null>(null);                      // enlarged camera
    const [inT, setInT] = useState<number | null>(null);                          // export range
    const [outT, setOutT] = useState<number | null>(null);
    const [exportOpen, setExportOpen] = useState(false);
    const [reportOpen, setReportOpen] = useState(false);
    const [blur, setBlur] = useState<BlurAreas>({});      // areas to blur in exports
    const [drawingBlur, setDrawingBlur] = useState(false); // drawing them (the export dialog steps aside)
    const mapHandle = useRef<MiniMapHandle>(null);
    const [mapOpen, setMapOpen] = useState(() => loadFlag('mapOpen', true));

    // Refs mirror state for event handlers and the animation loop, and are updated first on changes
    const videos = useRef<[Videos, Videos]>([{}, {}]);
    const segIndexRef = useRef(initialSeg);
    const deckRef = useRef<Deck>(0);
    const deckSegsRef = useRef<[number | null, number | null]>([initialSeg, null]);
    const playingRef = useRef(false);
    const rateRef = useRef(1);
    const startAt = useRef(initialT - offsets[initialSeg]); // where in the minute to start once its videos load
    const settling = useRef(true);   // after a seek: waiting for every camera to have a frame
    const scrubbing = useRef(false);
    playingRef.current = playing;
    rateRef.current = rate;

    // These helpers only read and write refs, so the effects below don't list them as dependencies
    const videosIn = (d: Deck) => Object.entries(videos.current[d]).filter((e): e is [Camera, HTMLVideoElement] => !!e[1]);
    const pauseAll = () => { for (const d of [0, 1] as const) for (const [, v] of videosIn(d)) v.pause(); };

    /** Make a deck the visible one (refs first, so the loop sees it immediately) */
    const showDeck = (d: Deck, seg: number) => {
        deckRef.current = d;
        segIndexRef.current = seg;
        setDeck(d);
        setSegIndex(seg);
    };
    /** Load a minute into a deck */
    const loadDeck = (d: Deck, seg: number) => {
        const next: [number | null, number | null] = [...deckSegsRef.current];
        next[d] = seg;
        deckSegsRef.current = next;
        setDeckSegs(next);
    };

    // ---------- Telemetry, highlights, thumbnails ----------
    const telemetry = useTelemetry(segments, segIndex, playing);
    const sample = sampleAt(telemetry.data[segIndex], time - offsets[segIndex]);
    const summary = useAnalysis(telemetry.data, offsets);
    const units = useUnits();
    const activity = useActivity(event);

    // Everything marked on the timeline: driving highlights, plus movement in Sentry footage
    const markers = useMemo<Marker[]>(() => [
        ...summary.highlights.map((h) => ({
            key: `${h.type}-${h.t}`, t: h.t, ...MARKER_STYLE[h.type], title: describeHighlight(h, units),
        })),
        ...(activity.marks ?? []).map((m) => ({
            key: `activity-${m.t}`, t: m.t, ...MARKER_STYLE.activity, camera: m.cameras[0],
            title: `Movement · ${m.cameras.map((c) => CAMERA_LABELS[c]).join(', ')}`,
        })),
    ].sort((a, b) => a.t - b.t), [summary.highlights, activity.marks, units]);
    const thumbs = useThumbnails(segments, segIndex, playing);

    useEffect(() => onPlayingChange(playing), [playing, onPlayingChange]);
    useEffect(() => () => onPlayingChange(false), [onPlayingChange]);

    // ---------- Seeking ----------
    const seek = useCallback((target: number) => {
        const t = Math.max(0, Math.min(target, total - 0.05));
        const seg = minuteAt(offsets, t);
        const local = t - offsets[seg];
        startAt.current = local;
        setTime(t);
        settling.current = true;
        pauseAll();

        const d = deckRef.current;
        const other: Deck = d === 0 ? 1 : 0;
        if (seg === segIndexRef.current) {
            for (const [, v] of videosIn(d)) seekVideo(v, local);
        } else if (deckSegsRef.current[other] === seg) {
            // Already loaded in the hidden deck: swap instantly
            showDeck(other, seg);
            for (const [, v] of videosIn(other)) seekVideo(v, local);
        } else {
            loadDeck(d, seg);
            segIndexRef.current = seg;
            setSegIndex(seg);
        }
    }, [offsets, total]);

    // ---------- Play / pause / speed ----------
    useEffect(() => {
        if (!playing) pauseAll();
        else if (!settling.current) for (const [, v] of videosIn(deckRef.current)) v.play().catch(() => {});
    }, [playing]);

    useEffect(() => {
        for (const d of [0, 1] as const) for (const [, v] of videosIn(d)) v.playbackRate = rate;
    }, [rate]);

    // ---------- Sync loop ----------
    useEffect(() => {
        let frame: number;
        let lastShown = -1;
        const tick = () => {
            frame = requestAnimationFrame(tick);
            const d = deckRef.current;
            const seg = segIndexRef.current;
            const masterCam = masterOf(seg);
            const master = masterCam ? videos.current[d][masterCam] : null;
            if (!master || master.readyState < HTMLMediaElement.HAVE_METADATA) return;
            const vids = videosIn(d);

            // 1) After a seek: start every camera together once they all have a frame
            if (settling.current) {
                if (!scrubbing.current && vids.every(([, v]) => isReady(v))) {
                    settling.current = false;
                    if (playingRef.current) {
                        for (const [, v] of vids) { v.playbackRate = rateRef.current; v.play().catch(() => {}); }
                    }
                }
                return;
            }

            // 2) Keep the other cameras locked to the master
            const local = master.currentTime;
            if (playingRef.current && !master.seeking) {
                for (const [cam, v] of vids) {
                    if (cam === masterCam || v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || v.seeking || v.ended) continue;
                    const drift = v.currentTime - local;
                    if (Math.abs(drift) > HARD_SYNC) seekVideo(v, local);
                    else if (Math.abs(drift) > SOFT_SYNC) v.playbackRate = rateRef.current * (drift > 0 ? 1 - NUDGE : 1 + NUDGE);
                    else if (v.playbackRate !== rateRef.current) v.playbackRate = rateRef.current;
                }
            }

            // 3) Near the end of the minute: load the next one into the hidden deck
            const hidden: Deck = d === 0 ? 1 : 0;
            if (seg < segments.length - 1 && master.duration - local < PRELOAD_AHEAD && deckSegsRef.current[hidden] !== seg + 1) {
                loadDeck(hidden, seg + 1);
            }

            // 4) The displayed time (re-rendering only when it changes noticeably)
            const t = offsets[seg] + local;
            if (Math.abs(t - lastShown) > 0.03) {
                lastShown = t;
                setTime(t);
            }
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [offsets, masterOf, segments.length]);

    // ---------- Video element events ----------
    const onLoadedMetadata = (d: Deck, cam: Camera, v: HTMLVideoElement) => {
        v.playbackRate = rateRef.current;
        pendingSeek.delete(v);
        if (d !== deckRef.current) {
            // Preloading in the hidden deck: wait on the first frame, paused
            v.pause();
            if (v.currentTime > 0.01) v.currentTime = 0;
            return;
        }
        const target = Math.max(0, Math.min(startAt.current, (v.duration || Infinity) - 0.05));
        if (Math.abs(v.currentTime - target) > 0.01) v.currentTime = target;
        const seg = segIndexRef.current;
        if (cam === masterOf(seg) && seg === segments.length - 1 && Number.isFinite(v.duration)) setLastDuration(v.duration);
    };

    const onSeeked = (v: HTMLVideoElement) => {
        const next = pendingSeek.get(v);
        if (next == null) return;
        pendingSeek.delete(v);
        v.currentTime = next;
    };

    /** The master camera reached the end of its minute: move on to the next */
    const onEnded = (d: Deck, cam: Camera) => {
        const seg = segIndexRef.current;
        if (d !== deckRef.current || cam !== masterOf(seg)) return;
        if (seg >= segments.length - 1) { setPlaying(false); return; }

        const next = seg + 1;
        const other: Deck = d === 0 ? 1 : 0;
        startAt.current = 0;
        setTime(offsets[next]);

        if (deckSegsRef.current[other] === next) {
            const ready = videosIn(other).every(([, v]) => v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
            showDeck(other, next);
            for (const [, v] of videosIn(d)) v.pause();
            if (ready) {
                // Seamless: the next minute is already sitting on its first frame
                settling.current = false;
                for (const [, v] of videosIn(other)) {
                    v.playbackRate = rateRef.current;
                    if (playingRef.current) v.play().catch(() => {});
                }
            } else {
                settling.current = true; // nearly ready: the loop starts it as soon as it is
            }
        } else {
            // Wasn't preloaded (e.g. a very short minute): load it now
            settling.current = true;
            loadDeck(d, next);
            segIndexRef.current = next;
            setSegIndex(next);
        }
    };

    // ---------- Scrubbing ----------
    const onScrubStart = () => {
        scrubbing.current = true;
        settling.current = true;
        pauseAll();
    };
    const onScrubEnd = () => { scrubbing.current = false; };

    // ---------- Marked moments ----------
    /** Jump to the next / previous marker; for movement, also enlarge the camera that saw the most */
    const jumpMarker = useCallback((direction: 1 | -1) => {
        const inView = time + MARKER_LEAD; // the moment currently being watched
        const target = direction > 0
            ? markers.find((m) => m.t > inView + 0.5)
            : markers.findLast((m) => m.t < inView - 0.5);
        if (!target) return;
        seek(Math.max(0, target.t - MARKER_LEAD));
        if (target.camera) setFocus(target.camera);
    }, [markers, time, seek]);

    const toggleMap = useCallback(() => {
        setMapOpen((open) => { saveFlag('mapOpen', !open); return !open; });
    }, []);

    // ---------- Keyboard ----------
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((exportOpen && !drawingBlur) || reportOpen || e.metaKey || e.ctrlKey) return;
            if ((e.target as HTMLElement).closest?.('textarea, select, input:not([type=range])')) return;
            const k = e.key;
            if (k === ' ') { e.preventDefault(); setPlaying((p) => !p); }
            else if (k === 'ArrowLeft') { e.preventDefault(); seek(time - (e.shiftKey ? 1 : SKIP)); }
            else if (k === 'ArrowRight') { e.preventDefault(); seek(time + (e.shiftKey ? 1 : SKIP)); }
            else if (k === ',') { setPlaying(false); seek(time - FRAME); }
            else if (k === '.') { setPlaying(false); seek(time + FRAME); }
            else if (k === '[') { setInT(time); if (outT != null && outT <= time) setOutT(null); }
            else if (k === ']') { setOutT(time); if (inT != null && inT >= time) setInT(null); }
            else if (k >= '1' && k <= '6') { const cam = GRID_ORDER[Number(k) - 1]; setFocus((f) => (f === cam ? null : cam)); }
            else if (k === 'Escape') setFocus(null);
            else if (k.toLowerCase() === 'e' && eventT != null) seek(eventT - 5);
            else if (k.toLowerCase() === 'm') toggleMap();
            else if (k.toLowerCase() === 'n') jumpMarker(e.shiftKey ? -1 : 1);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [seek, time, eventT, exportOpen, drawingBlur, reportOpen, inT, outT, toggleMap, jumpMarker]);

    // ---------- Export ----------
    /** Opens the dialog with the In/Out range, or ±15 s around the event, or 30 s from the playhead */
    const openExport = () => {
        setPlaying(false);
        let a = inT;
        let b = outT;
        if (a == null && b == null) [a, b] = eventT != null ? [eventT - 15, eventT + 15] : [time, time + 30];
        else if (a == null) a = b! - 30;
        else if (b == null) b = a + 30;
        setInT(Math.max(0, a!));
        setOutT(Math.min(total, b!));
        setExportOpen(true);
    };

    // ---------- Incident report ----------
    const buildReport = async (include: { map: boolean; notes: boolean }): Promise<ReportOptions> => {
        const s = sample;
        const mapImage = include.map ? (await mapHandle.current?.snapshot())?.image : undefined;
        return {
            event,
            time,
            name,
            notes: include.notes ? annotation?.notes : undefined,
            tags: include.notes ? annotation?.tags : undefined,
            mapImage,
            telemetry: s ? {
                speed: fmtSpeed(s.speed, units),
                gear: s.gear,
                accel: `${Math.round(s.accel * 100)}%`,
                brake: s.brake ? 'Pressed' : 'Not pressed',
                steer: Math.abs(s.steer) < 1 ? 'Straight' : `${Math.abs(s.steer).toFixed(0)}° ${s.steer > 0 ? 'left' : 'right'}`,
                autopilot: s.autopilot,
                heading: `${Math.round(s.heading)}°`,
                lat: s.lat,
                lon: s.lon,
            } : undefined,
            suggestedName: reportFileName(event.start, event.start + time * 1000, name),
        };
    };

    // ---------- Layout ----------
    const gridStyle = focus
        ? { gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gridTemplateRows: 'minmax(0, 1fr) 120px' }
        : { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gridTemplateRows: 'repeat(2, minmax(0, 1fr))' };
    const where = [event.meta?.street, event.meta?.city].filter(Boolean).join(', ');
    const anyFile = Object.values(segments[0].files)[0];
    const title = name || reasonLabel(event.meta?.reason) || (event.kind === 'recent' ? 'Recent drive' : 'Clips');

    return (
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
            {/* ---------- Header ---------- */}
            <header className="mb-3 flex items-end justify-between gap-4">
                <div className="min-w-0">
                    <h1 className="truncate text-lg font-semibold text-white">{title}</h1>
                    <p className="truncate text-xs text-ink-500">
                        {fmtDay(event.start)} · {fmtClock(event.start)}
                        {where && ` · ${where}`}
                        {triggerCam && <> · triggered by <span className="text-sentry">{CAMERA_LABELS[triggerCam]}</span></>}
                    </p>
                </div>
                <div className="flex shrink-0 gap-2">
                    {headerButtons}
                    <button onClick={toggleMap} className={`btn ${mapOpen ? 'bg-ink-700 text-white' : ''}`} title="Show / hide map (M)">Map</button>
                    {anyFile && <button onClick={() => window.tcam.reveal(anyFile)} className="btn">{revealLabel}</button>}
                </div>
            </header>

            {/* ---------- Cameras: each tile holds one video per deck, stacked ---------- */}
            {drawingBlur && (
                <div className="mb-1 flex items-center gap-3 rounded-md bg-accent px-3 py-1.5 text-xs text-white">
                    <span className="flex-1">Drag over a camera to blur that area in the exported clip. Press 1–6 to enlarge a camera first.</span>
                    <button onClick={() => setBlur({})} className="rounded bg-white/15 px-2 py-0.5 hover:bg-white/25">Clear all</button>
                    <button onClick={() => setDrawingBlur(false)} className="rounded bg-white px-2 py-0.5 font-medium text-accent">Done</button>
                </div>
            )}
            <div className="relative min-h-0 flex-1">
                <div className="grid h-full gap-1" style={gridStyle}>
                    {GRID_ORDER.map((cam) => (
                        <div
                            key={cam}
                            onClick={() => !drawingBlur && setFocus((f) => (f === cam ? null : cam))}
                            style={focus === cam ? { gridColumn: '1 / -1', gridRow: '1' } : undefined}
                            className={`relative min-h-0 cursor-pointer overflow-hidden rounded-md bg-black ${cam === triggerCam ? 'ring-2 ring-sentry' : ''}`}
                        >
                            {([0, 1] as const).map((d) => {
                                const seg = deckSegs[d];
                                const file = seg != null ? segments[seg]?.files[cam] : null;
                                if (!file) return null;
                                return (
                                    <video
                                        key={d}
                                        ref={(el) => { videos.current[d][cam] = el; }}
                                        src={window.tcam.fileUrl(file)}
                                        muted
                                        playsInline
                                        preload="auto"
                                        onLoadedMetadata={(e) => onLoadedMetadata(d, cam, e.currentTarget)}
                                        onSeeked={(e) => onSeeked(e.currentTarget)}
                                        onEnded={() => onEnded(d, cam)}
                                        className={`absolute inset-0 h-full w-full object-contain ${d === deck ? 'z-10 opacity-100' : 'pointer-events-none opacity-0'}`}
                                    />
                                );
                            })}
                            {drawingBlur && segments[segIndex].files[cam] && (
                                <BlurEditor
                                    aspect={videoAspect(videos.current[deck][cam])}
                                    boxes={blur[cam] ?? []}
                                    onChange={(boxes) => setBlur((b) => ({ ...b, [cam]: boxes }))}
                                />
                            )}
                            {!segments[segIndex].files[cam] && (
                                <div className="absolute inset-0 z-10 flex items-center justify-center text-xs text-ink-500">No video</div>
                            )}
                            <div className="pointer-events-none absolute left-2 top-2 z-20 flex items-center gap-1.5">
                                <span className="rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">{CAMERA_LABELS[cam]}</span>
                                {cam === triggerCam && (
                                    <span className="rounded bg-sentry px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">Trigger</span>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {mapOpen && (
                <MiniMap
                    ref={mapHandle}
                    telemetry={telemetry.data}
                    telemetryStatus={telemetry.status}
                    offsets={offsets}
                    time={time}
                    eventPoint={event.meta?.lat != null && event.meta.lon != null ? [event.meta.lat, event.meta.lon] : null}
                    onSeek={seek}
                    onClose={toggleMap}
                />
            )}

            <TelemetryPanel sample={sample} status={telemetry.status} />

            <Timeline
                total={total}
                time={time}
                offsets={offsets}
                eventStart={event.start}
                eventT={eventT}
                telemetry={telemetry.data}
                markers={markers}
                thumbs={thumbs}
                inT={inT}
                outT={outT}
                onSeek={seek}
                onScrubStart={onScrubStart}
                onScrubEnd={onScrubEnd}
            />

            {/* ---------- Controls ---------- */}
            <div className="mt-3 flex items-center gap-3">
                <button
                    onClick={() => setPlaying((p) => !p)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-ink-950 hover:brightness-90"
                    title="Play / pause (Space)"
                >
                    {playing ? (
                        <svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="1" width="3.5" height="12" fill="currentColor" /><rect x="8.5" y="1" width="3.5" height="12" fill="currentColor" /></svg>
                    ) : (
                        <svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 1.5v11l9.5-5.5z" fill="currentColor" /></svg>
                    )}
                </button>

                <div className="w-36 shrink-0 font-mono text-xs leading-tight">
                    <div className="text-white">{fmtClock(event.start + time * 1000)}</div>
                    <div className="text-ink-500">{fmtDuration(time)} / {fmtDuration(total)}</div>
                </div>

                {markers.length > 0 && <MarkerNav markers={markers} time={time} lead={MARKER_LEAD} onJump={jumpMarker} />}
                {activity.scanning && <span className="shrink-0 text-[11px] text-ink-500">Finding movement…</span>}
                <TripStats summary={summary} loading={telemetry.status === 'loading'} />

                <div className="flex-1" />

                {eventT != null && (
                    <button onClick={() => seek(eventT - 5)} className="btn border-sentry/40 text-sentry" title="Jump to event (E)">Jump to event</button>
                )}
                <button onClick={() => { setPlaying(false); setReportOpen(true); }} className="btn" title="Incident report (PDF) about the moment at the playhead">Report…</button>
                <button onClick={openExport} className="btn" title="Export a clip ([ and ] set In / Out)">Export…</button>
                <select
                    value={rate}
                    onChange={(e) => setRate(Number(e.target.value))}
                    className="rounded-md bg-ink-800 px-2 py-1.5 text-xs text-white outline-none"
                    title="Playback speed"
                >
                    {RATES.map((r) => <option key={r} value={r}>{r}×</option>)}
                </select>
            </div>

            {reportOpen && (
                <ReportDialog
                    moment={event.start + time * 1000}
                    hasMap={mapOpen}
                    hasNotes={!!(annotation?.notes || annotation?.tags?.length)}
                    build={buildReport}
                    onClose={() => setReportOpen(false)}
                />
            )}

            {exportOpen && !drawingBlur && inT != null && outT != null && (
                <ExportDialog
                    event={event}
                    name={name}
                    title={reasonLabel(event.meta?.reason) ?? 'TesReel'}
                    inT={inT}
                    outT={outT}
                    total={total}
                    time={time}
                    onRangeChange={(a, b) => { setInT(a); setOutT(b); }}
                    onClose={() => setExportOpen(false)}
                    snapshotMap={mapOpen ? (times) => mapHandle.current?.snapshot(times) ?? Promise.resolve(null) : undefined}
                    blur={blur}
                    onDrawBlur={() => setDrawingBlur(true)}
                />
            )}
        </div>
    );
}

/** Movement in a Sentry event's footage (src/main/activity.ts). Other events are driving, where everything moves. */
function useActivity(event: TeslaEvent): { scanning: boolean; marks: ActivityMark[] | null } {
    const [marks, setMarks] = useState<ActivityMark[] | null>(null);
    const sentry = event.kind === 'sentry';
    useEffect(() => {
        if (!sentry) return;
        let alive = true;
        window.tcam.activity(event).then((m) => alive && setMarks(m)).catch(() => alive && setMarks([]));
        return () => { alive = false; };
    }, [event, sentry]);
    return { scanning: sentry && marks === null, marks };
}

/** Width ÷ height of a camera's video (Tesla clips are about 1.54 until the video has loaded) */
const videoAspect = (v: HTMLVideoElement | null | undefined) => (v?.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 1448 / 938);
