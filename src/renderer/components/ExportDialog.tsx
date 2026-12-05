// Export a clip: choose the range, cameras and overlay, then ffmpeg does the rest (src/main/export).
import { useEffect, useState } from 'react';
import { fmtClock, fmtDate, plural } from '../../shared/format';
import { CAMERA_LABELS, GRID_ORDER } from '../../shared/tesla';
import type { BlurAreas, Camera, ExportCapabilities, ExportMap, ExportOptions, ExportResult, TeslaEvent } from '../../shared/types';
import { basename, revealLabel } from '../lib/platform';
import { getUnits } from '../lib/units';
import Modal from './Modal';

const MAX_LENGTH = 10 * 60; // seconds of exported video
const SPEEDS = [1, 4, 8, 16];
const MAP_POINT_EVERY = 0.5;  // s of exported video between the car's positions on the map
const MIN_LENGTH = 0.2;

interface Props {
    event: TeslaEvent;
    title: string;  // burned into the info bar
    name?: string;  // the user's name for the event, if any
    inT: number;
    outT: number;
    total: number;
    time: number;   // playhead
    onRangeChange: (inT: number, outT: number) => void;
    onClose: () => void;
    /** The map as shown, with the car's positions at the given times (only while the map is open) */
    snapshotMap?: (times: number[]) => Promise<ExportMap | null>;
    blur: BlurAreas;            // areas to blur, drawn on the cameras
    onDrawBlur: () => void;     // hide the dialog and draw them
}

export default function ExportDialog({ event, title, name, inT, outT, total, time, onRangeChange, onClose, snapshotMap, blur, onDrawBlur }: Props) {
    const [layout, setLayout] = useState<ExportOptions['layout']>('grid');
    const [overlay, setOverlay] = useState(true);
    const [speed, setSpeed] = useState(1);
    const [withMap, setWithMap] = useState(!!snapshotMap);
    const [caps, setCaps] = useState<ExportCapabilities | null>(null);
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState(0);
    const [result, setResult] = useState<ExportResult | null>(null);

    useEffect(() => { window.tcam.exportCaps().then(setCaps); }, []);
    useEffect(() => window.tcam.onExportProgress(setProgress), []);

    const length = outT - inT;
    const outLength = length / speed;
    const blurCount = Object.values(blur).reduce((n, boxes) => n + (boxes?.length ?? 0), 0);
    const valid = length > MIN_LENGTH && outLength <= MAX_LENGTH;
    const canOverlay = caps?.available ? caps.overlay : true;

    const start = async () => {
        setRunning(true);
        setProgress(0);
        setResult(null);
        const stamp = fmtClock(event.start + inT * 1000).replace(/:/g, '-');
        const safeName = name ? ` - ${name.replace(/[/\\:*?"<>|]/g, '')}` : '';
        const res = await window.tcam.exportClip({
            event,
            start: inT,
            end: outT,
            layout,
            overlay,
            speed,
            blur,
            map: withMap && snapshotMap ? (await snapshotMap(mapTimes(inT, outT, speed))) ?? undefined : undefined,
            units: getUnits(),
            title: name || title,
            suggestedName: `TesReel ${fmtDate(event.start)} ${stamp}${safeName}`,
        });
        setRunning(false);
        if (!('cancelled' in res)) setResult(res);
    };

    return (
        <Modal title="Export clip" width={480} locked={running} onClose={onClose}>
            {caps && !caps.available && (
                <p className="mb-4 rounded-md bg-sentry/10 p-3 text-xs text-sentry">ffmpeg couldn't be started: {caps.error}</p>
            )}

            {/* Range */}
            <div className="mb-4 grid grid-cols-2 gap-3">
                <RangeField
                    label="In" value={inT} total={total} eventStart={event.start} disabled={running}
                    onChange={(t) => onRangeChange(t, outT)}
                    onPlayhead={() => onRangeChange(time, Math.max(outT, time + 1))}
                />
                <RangeField
                    label="Out" value={outT} total={total} eventStart={event.start} disabled={running}
                    onChange={(t) => onRangeChange(inT, t)}
                    onPlayhead={() => onRangeChange(Math.min(inT, time - 1), time)}
                />
            </div>
            <p className={`mb-4 text-xs ${valid ? 'text-ink-500' : 'text-sentry'}`}>
                Length {fmtTime(Math.max(0, length))}
                {speed > 1 && length > 0 && `, ${fmtTime(outLength)} at ${speed}×`}
                {outLength > MAX_LENGTH && ' (the video can be 10 minutes at most: speed it up, or shorten the range)'}
                {length <= MIN_LENGTH && ' (Out must be after In)'}
                {' · '}tip: press <kbd className="text-ink-300">[</kbd> and <kbd className="text-ink-300">]</kbd> while playing to set In and Out
            </p>

            {/* Cameras */}
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-500">Cameras</div>
            <select
                value={layout}
                disabled={running}
                onChange={(e) => setLayout(e.target.value as ExportOptions['layout'])}
                className="mb-4 w-full rounded-md border border-ink-700 bg-ink-950 px-2 py-2 text-sm text-white outline-none"
            >
                <option value="grid">All cameras (grid, 1920×960)</option>
                {GRID_ORDER.filter((c: Camera) => event.cameras.includes(c)).map((c) => (
                    <option key={c} value={c}>{CAMERA_LABELS[c]} only</option>
                ))}
            </select>

            {/* Speed */}
            <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">Speed</span>
                <button disabled={running} onClick={() => onRangeChange(0, total)} className="text-[11px] text-accent hover:underline disabled:opacity-40">
                    Use the whole event
                </button>
            </div>
            <div className="mb-4 flex gap-1 rounded-lg bg-ink-950 p-1">
                {SPEEDS.map((s) => (
                    <button
                        key={s}
                        disabled={running}
                        onClick={() => setSpeed(s)}
                        className={`flex-1 rounded-md py-1.5 text-xs font-medium ${speed === s ? 'bg-ink-700 text-white' : 'text-ink-500 hover:text-ink-300'}`}
                    >
                        {s === 1 ? 'Normal' : `${s}× timelapse`}
                    </button>
                ))}
            </div>

            {/* Map */}
            <label className={`mb-4 flex items-start gap-3 ${snapshotMap ? 'cursor-pointer' : 'opacity-50'}`}>
                <input
                    type="checkbox"
                    checked={withMap && !!snapshotMap}
                    disabled={running || !snapshotMap}
                    onChange={(e) => setWithMap(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-accent"
                />
                <span>
                    <span className="block text-sm text-white">Add the map in the corner</span>
                    <span className="block text-xs text-ink-500">
                        {snapshotMap ? 'As it looks now, with a dot following the car.' : 'Open the map (M) to add it.'}
                    </span>
                </span>
            </label>

            {/* Blur */}
            <div className="mb-4 flex items-center gap-3">
                <span className="flex-1">
                    <span className="block text-sm text-white">Blur areas</span>
                    <span className="block text-xs text-ink-500">
                        {blurCount ? `${plural(blurCount, 'area')} on ${plural(Object.values(blur).filter((b) => b?.length).length, 'camera')}` : 'Hide number plates, faces or houses before sharing.'}
                    </span>
                </span>
                <button disabled={running} onClick={onDrawBlur} className="btn shrink-0">{blurCount ? 'Edit…' : 'Draw…'}</button>
            </div>

            {/* Overlay */}
            <label className={`mb-5 flex items-start gap-3 ${canOverlay ? 'cursor-pointer' : 'opacity-50'}`}>
                <input
                    type="checkbox"
                    checked={overlay && canOverlay}
                    disabled={running || !canOverlay}
                    onChange={(e) => setOverlay(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-accent"
                />
                <span>
                    <span className="block text-sm text-white">Add info bar and camera labels</span>
                    <span className="block text-xs text-ink-500">
                        {canOverlay
                            ? 'Date and time, speed, gear, Autopilot, pedals, steering and blinkers burned into the video.'
                            : "This ffmpeg build can't draw text, so the clip will be exported without it."}
                    </span>
                </span>
            </label>

            {/* Status */}
            {running && (
                <div className="mb-4">
                    <div className="mb-1 flex justify-between text-xs">
                        <span className="text-white">Exporting…</span>
                        <span className="font-mono text-ink-500">{Math.round(progress * 100)}%</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-ink-800">
                        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${progress * 100}%` }} />
                    </div>
                </div>
            )}
            {result && 'ok' in result && (
                <p className="mb-4 rounded-md bg-go/10 p-3 text-xs text-go">Saved {basename(result.path)}</p>
            )}
            {result && 'error' in result && (
                <pre className="mb-4 max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-sentry/10 p-3 text-[11px] text-sentry">
                    {result.error}
                </pre>
            )}

            {/* Buttons */}
            <div className="flex justify-end gap-2">
                {running ? (
                    <button onClick={() => window.tcam.cancelExport()} className="btn">Cancel</button>
                ) : (
                    <>
                        {result && 'ok' in result && (
                            <button onClick={() => window.tcam.reveal(result.path)} className="btn">{revealLabel}</button>
                        )}
                        <button onClick={onClose} className="btn">Close</button>
                        <button
                            onClick={start}
                            disabled={!valid || !caps?.available}
                            className="rounded-md bg-accent px-4 py-1.5 text-sm font-medium text-white hover:brightness-110 disabled:opacity-40"
                        >
                            {result && 'ok' in result ? 'Export again' : 'Export…'}
                        </button>
                    </>
                )}
            </div>
        </Modal>
    );
}

/** An editable "m:ss.s" time with a button to use the playhead */
function RangeField({ label, value, total, eventStart, disabled, onChange, onPlayhead }: {
    label: string;
    value: number;
    total: number;
    eventStart: number;
    disabled: boolean;
    onChange: (t: number) => void;
    onPlayhead: () => void;
}) {
    const [text, setText] = useState(fmtTime(value));
    useEffect(() => setText(fmtTime(value)), [value]);

    const commit = () => {
        const t = parseTime(text);
        if (t == null) setText(fmtTime(value)); // not a time: put it back
        else onChange(Math.max(0, Math.min(total, t)));
    };

    return (
        <div>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-500">{label}</div>
            <div className="flex gap-1.5">
                <input
                    value={text}
                    disabled={disabled}
                    onChange={(e) => setText(e.target.value)}
                    onBlur={commit}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    className="w-full rounded-md border border-ink-700 bg-ink-950 px-2 py-1.5 font-mono text-sm text-white outline-none focus:border-accent"
                />
                <button disabled={disabled} onClick={onPlayhead} className="btn shrink-0 px-2" title="Set to the current playhead position">
                    Playhead
                </button>
            </div>
            <div className="mt-1 font-mono text-[10px] text-ink-500">{fmtClock(eventStart + value * 1000)}</div>
        </div>
    );
}

/** 83.4 → "1:23.4" */
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

/** "1:23.4" or "83.4" → 83.4 */
function parseTime(text: string): number | null {
    const m = /^\s*(?:(\d+):)?(\d+(?:\.\d+)?)\s*$/.exec(text);
    return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : null;
}

/** Event times at which to place the car on the map: one every MAP_POINT_EVERY seconds of exported video */
function mapTimes(inT: number, outT: number, speed: number): number[] {
    const times: number[] = [];
    for (let t = inT; t <= outT; t += MAP_POINT_EVERY * speed) times.push(t);
    return times;
}
