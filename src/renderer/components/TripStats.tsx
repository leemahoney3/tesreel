// Under the timeline: trip stats for the event, and buttons to step through its marked moments.
import type { EventSummary } from '../../shared/analysis';
import { fmtDistance, fmtMinutes, fmtSpeed } from '../../shared/format';
import { AUTOPILOT } from '../../shared/tesla';
import { useUnits } from '../lib/units';
import MarkerIcon, { type Marker } from './MarkerIcon';

/** Distance · top and average speed · time on Autopilot (totals so far while telemetry is still loading) */
export function TripStats({ summary, loading }: { summary: EventSummary; loading: boolean }) {
    const units = useUnits();
    if (!summary.drove) return null;

    const { stats } = summary;
    const partial = loading && !summary.complete;
    const apPercent = stats.duration ? Math.round((stats.apTotal / stats.duration) * 100) : 0;
    const apBreakdown = [1, 2, 3]
        .filter((mode) => stats.ap[mode] >= 1)
        .map((mode) => `${AUTOPILOT[mode]} ${fmtMinutes(stats.ap[mode])}`)
        .join(' · ');

    return (
        <div
            className={`flex min-w-0 items-center gap-3 truncate text-[11px] text-ink-500 ${partial ? 'opacity-60' : ''}`}
            title={partial ? 'Still reading telemetry: totals so far' : 'Trip stats from telemetry'}
        >
            <Stat label="Distance" value={fmtDistance(stats.distance, units)} />
            <Stat label="Top" value={fmtSpeed(stats.top, units)} />
            <Stat label="Avg" value={fmtSpeed(stats.avg, units)} title="Average while moving" />
            {stats.apTotal >= 1
                ? <Stat label="Autopilot" value={`${fmtMinutes(stats.apTotal)} · ${apPercent}%`} title={apBreakdown} accent />
                : <Stat label="Autopilot" value="—" title="No Autopilot or FSD on this drive" />}
            {partial && <span>…</span>}
        </div>
    );
}

function Stat({ label, value, title, accent }: { label: string; value: string; title?: string; accent?: boolean }) {
    return (
        <span className="shrink-0" title={title}>
            <span className="uppercase tracking-wide">{label}</span>{' '}
            <span className={`font-mono ${accent ? 'text-accent' : 'text-ink-300'}`}>{value}</span>
        </span>
    );
}

/** ‹ 2 / 5 › with the current marker's icon */
export function MarkerNav({ markers, time, lead, onJump }: {
    markers: Marker[];
    time: number;
    lead: number; // s that jumps land before a marker
    onJump: (direction: 1 | -1) => void;
}) {
    // The marker the playhead is on (including its lead-in), or the last one passed
    const index = markers.findLastIndex((m) => m.t <= time + lead + 0.5);
    const current = markers[Math.max(0, index)];
    const count = markers.length;

    return (
        <div className="flex items-center overflow-hidden rounded-md border border-ink-700 bg-ink-800 text-xs">
            <button onClick={() => onJump(-1)} className="px-2 py-1.5 text-ink-300 hover:bg-ink-700 hover:text-white" title="Previous (Shift+N)">‹</button>
            <span className="flex items-center gap-1.5 px-1 text-ink-300" title={current.title}>
                <MarkerIcon shape={current.shape} color={current.color} />
                {index >= 0 ? `${index + 1} / ${count}` : `${count} marked`}
            </span>
            <button onClick={() => onJump(1)} className="px-2 py-1.5 text-ink-300 hover:bg-ink-700 hover:text-white" title="Next (N)">›</button>
        </div>
    );
}
