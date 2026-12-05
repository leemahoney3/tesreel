// The drive journal: distance, driving time, Autopilot share and hard braking, by week or month.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { EventSummary } from '../../shared/analysis';
import { fmtDistance, fmtMinutes, fmtSpeed, plural } from '../../shared/format';
import type { TeslaEvent, Units } from '../../shared/types';
import { journal, uniqueDrives, type Period, type PeriodLength, type Totals } from '../lib/journal';
import { useUnits } from '../lib/units';

const CHART_PERIODS = 12; // most recent weeks / months in the chart
const CHART_HEIGHT = 150;
const BAR_COLOR = '#3e8bff'; // validated against the panel colour (dataviz palette check)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const periodLabel = (p: Period, length: PeriodLength) => {
    const d = new Date(p.start);
    return length === 'month' ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};

const apShare = (t: Totals) => (t.duration ? Math.round((t.apTotal / t.duration) * 100) : 0);
/** Hard braking per 100 km (per 100 mi in mph mode) */
const brakeRate = (t: Totals, units: Units) => {
    const hundreds = t.distance / (units === 'mph' ? 160934.4 : 100000);
    return hundreds > 0 ? (t.brakes / hundreds).toFixed(1) : '–';
};

export default function DriveJournal({ events, summaries }: { events: TeslaEvent[]; summaries: Record<string, EventSummary> }) {
    const units = useUnits();
    const [length, setLength] = useState<PeriodLength>('week');
    const drives = useMemo(() => uniqueDrives(events, summaries), [events, summaries]);
    const { total, periods } = useMemo(() => journal(drives, length), [drives, length]);
    const pending = events.filter((e) => !summaries[e.key]).length;
    const per100 = units === 'mph' ? '100 mi' : '100 km';

    return (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
            <header className="mb-4 flex items-end justify-between gap-4">
                <div>
                    <h1 className="text-lg font-semibold text-white">Drive journal</h1>
                    <p className="text-xs text-ink-500">
                        {plural(total.drives, 'event')} with driving
                        {pending > 0 && ` · still reading ${plural(pending, 'event')}`}
                        {' · '}follows the sidebar's search and filters
                    </p>
                </div>
                <div className="flex gap-0.5 rounded-lg bg-ink-900 p-0.5">
                    {(['week', 'month'] as const).map((l) => (
                        <button
                            key={l}
                            onClick={() => setLength(l)}
                            className={`rounded-md px-3 py-1 text-xs font-medium ${length === l ? 'bg-ink-700 text-white' : 'text-ink-500 hover:text-ink-300'}`}
                        >
                            {l === 'week' ? 'Weekly' : 'Monthly'}
                        </button>
                    ))}
                </div>
            </header>

            {!total.drives ? (
                <p className="py-16 text-center text-sm text-ink-500">
                    No driving here yet. Events appear once TesReel has read their telemetry.
                </p>
            ) : (
                <>
                    {/* Headline totals */}
                    <div className="mb-4 grid grid-cols-5 gap-3">
                        <Tile label="Distance" value={fmtDistance(total.distance, units)} />
                        <Tile label="Driving time" value={fmtMinutes(total.moving)} />
                        <Tile label="Top speed" value={fmtSpeed(total.top, units)} />
                        <Tile label="On Autopilot / FSD" value={`${apShare(total)}%`} />
                        <Tile label={`Hard braking per ${per100}`} value={brakeRate(total, units)} />
                    </div>

                    <DistanceChart periods={periods.slice(-CHART_PERIODS)} length={length} units={units} />

                    {/* Every period, newest first (also the chart's table view) */}
                    <table className="mt-4 w-full text-left text-xs">
                        <thead className="text-[11px] uppercase tracking-wider text-ink-500">
                            <tr className="border-b border-ink-700">
                                {[length === 'week' ? 'Week of' : 'Month', 'Events', 'Distance', 'Driving time', 'Top speed', 'Autopilot', 'Hard braking'].map((h) => (
                                    <th key={h} className="py-2 pr-4 font-medium">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="font-mono text-ink-300">
                            {[...periods].reverse().filter((p) => p.drives).map((p) => (
                                <tr key={p.start} className="border-b border-ink-800">
                                    <td className="py-2 pr-4 font-sans text-white">{periodLabel(p, length)}</td>
                                    <td className="py-2 pr-4">{p.drives}</td>
                                    <td className="py-2 pr-4">{fmtDistance(p.distance, units)}</td>
                                    <td className="py-2 pr-4">{fmtMinutes(p.moving)}</td>
                                    <td className="py-2 pr-4">{fmtSpeed(p.top, units)}</td>
                                    <td className="py-2 pr-4">{apShare(p)}%</td>
                                    <td className="py-2 pr-4">{p.brakes}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <p className="mt-3 text-[11px] text-ink-500">
                        Footage saved twice (a Saved event and the same minutes in RecentClips) is counted once.
                    </p>
                </>
            )}
        </div>
    );
}

function Tile({ label, value }: { label: string; value: string }) {
    return (
        <div className="rounded-lg border border-ink-700 bg-ink-900 px-4 py-3">
            <div className="text-[11px] uppercase tracking-wider text-ink-500">{label}</div>
            <div className="mt-1 font-mono text-xl font-semibold text-white">{value}</div>
        </div>
    );
}

/** Distance per period: one bar each, rounded at the top, with a tooltip on hover */
function DistanceChart({ periods, length, units }: { periods: Period[]; length: PeriodLength; units: Units }) {
    const [hover, setHover] = useState<number | null>(null);
    const svgRef = useRef<SVGSVGElement>(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
        observer.observe(svgRef.current!);
        return () => observer.disconnect();
    }, []);
    const max = Math.max(...periods.map((p) => p.distance), 1);
    const slot = width / periods.length;
    const barWidth = Math.min(48, slot - 8);
    const labelEvery = Math.ceil(periods.length / 8);

    return (
        <div className="relative rounded-lg border border-ink-700 bg-ink-900 px-4 pb-2 pt-3">
            <div className="mb-2 text-[11px] uppercase tracking-wider text-ink-500">
                Distance per {length} <span className="normal-case tracking-normal">(most recent {periods.length})</span>
            </div>
            <svg ref={svgRef} viewBox={`0 0 ${width || 1} ${CHART_HEIGHT + 20}`} className="block w-full" style={{ height: CHART_HEIGHT + 20 }}>
                {width > 0 && periods.map((p, i) => {
                    const h = p.distance ? Math.max(4, (p.distance / max) * CHART_HEIGHT) : 0;
                    const x = i * slot + (slot - barWidth) / 2;
                    const y = CHART_HEIGHT - h;
                    const r = Math.min(4, h / 2, barWidth / 2);
                    return (
                        <g key={p.start} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                            {/* Hit target: the whole column, bigger than the bar */}
                            <rect x={i * slot} y={0} width={slot} height={CHART_HEIGHT} fill="transparent" />
                            {h > 0 && (
                                <path
                                    d={`M${x},${CHART_HEIGHT} V${y + r} Q${x},${y} ${x + r},${y} H${x + barWidth - r} Q${x + barWidth},${y} ${x + barWidth},${y + r} V${CHART_HEIGHT} Z`}
                                    fill={BAR_COLOR}
                                    opacity={hover === null || hover === i ? 1 : 0.55}
                                />
                            )}
                            {i % labelEvery === 0 && (
                                <text x={i * slot + slot / 2} y={CHART_HEIGHT + 15} textAnchor="middle" className="fill-ink-500" style={{ fontSize: 11 }}>
                                    {periodLabel(p, length)}
                                </text>
                            )}
                        </g>
                    );
                })}
                <line x1={0} x2={width} y1={CHART_HEIGHT} y2={CHART_HEIGHT} className="stroke-ink-700" strokeWidth={1} />
            </svg>
            {hover !== null && (
                <div
                    className="pointer-events-none absolute top-8 z-10 -translate-x-1/2 whitespace-nowrap rounded bg-black/85 px-2 py-1 text-[11px] text-white"
                    style={{ left: 16 + (hover + 0.5) * slot }}
                >
                    <b>{periodLabel(periods[hover], length)}</b> · {fmtDistance(periods[hover].distance, units)} · {plural(periods[hover].drives, 'event')}
                </div>
            )}
        </div>
    );
}
