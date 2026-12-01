// Under the timeline: trip stats for the event, and buttons to step through its highlights.
import { describeHighlight, HIGHLIGHT_TYPES, type EventSummary, type Highlight } from '../../shared/analysis';
import { fmtDistance, fmtMinutes, fmtSpeed } from '../../shared/format';
import { AUTOPILOT } from '../../shared/tesla';
import { useUnits } from '../lib/units';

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

/** ‹ 2 / 5 › with a dot coloured by the type of the current highlight */
export function HighlightNav({ highlights, time, lead, onJump }: {
    highlights: Highlight[];
    time: number;
    lead: number; // s that jumps land before a highlight
    onJump: (direction: 1 | -1) => void;
}) {
    const units = useUnits();
    // The highlight the playhead is on (including its lead-in), or the last one passed
    const index = highlights.findLastIndex((h) => h.t <= time + lead + 0.5);
    const current = highlights[Math.max(0, index)];
    const count = highlights.length;

    return (
        <div className="flex items-center overflow-hidden rounded-md border border-ink-700 bg-ink-800 text-xs">
            <button onClick={() => onJump(-1)} className="px-2 py-1.5 text-ink-300 hover:bg-ink-700 hover:text-white" title="Previous highlight (Shift+N)">‹</button>
            <span className="flex items-center gap-1.5 px-1 text-ink-300" title={describeHighlight(current, units)}>
                <span className="h-2 w-2 rounded-full" style={{ background: HIGHLIGHT_TYPES[current.type].color }} />
                {index >= 0 ? `${index + 1} / ${count}` : `${count} highlight${count === 1 ? '' : 's'}`}
            </span>
            <button onClick={() => onJump(1)} className="px-2 py-1.5 text-ink-300 hover:bg-ink-700 hover:text-white" title="Next highlight (N)">›</button>
        </div>
    );
}
