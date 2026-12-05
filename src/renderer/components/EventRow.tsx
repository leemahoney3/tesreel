// One event in the sidebar list.
import { useEffect, useRef } from 'react';
import { HIGHLIGHT_TYPES, type EventSummary, type HighlightType } from '../../shared/analysis';
import { fmtClock, fmtDay, fmtDistance } from '../../shared/format';
import { reasonLabel } from '../../shared/tesla';
import type { Annotation, TeslaEvent } from '../../shared/types';
import { KIND_BADGE } from '../lib/kinds';
import { useUnits } from '../lib/units';
import MarkerIcon, { MARKER_STYLE } from './MarkerIcon';

interface Props {
    event: TeslaEvent;
    annotation: Annotation | undefined;
    summary: EventSummary | undefined;
    active: boolean;
    isNew: boolean;
    inLibrary: boolean;
    showDate: boolean; // when the list isn't grouped by day
    onClick: () => void;
    onToggleFavorite: () => void;
}

export default function EventRow({ event, annotation, summary, active, isNew, inLibrary, showDate, onClick, onToggleFavorite }: Props) {
    const ref = useRef<HTMLDivElement>(null);
    const units = useUnits();
    const badge = KIND_BADGE[event.kind];
    const where = [event.meta?.street, event.meta?.city].filter(Boolean).join(', ');
    const distance = summary?.drove ? fmtDistance(summary.stats.distance, units) : null;
    const subtitle = reasonLabel(event.meta?.reason) ?? `${event.segments.length} min · ${distance ?? `${event.cameras.length} cameras`}`;
    const tags = annotation?.tags ?? [];

    useEffect(() => {
        if (active) ref.current?.scrollIntoView({ block: 'nearest' });
    }, [active]);

    return (
        <div
            ref={ref}
            onClick={onClick}
            className={`group mb-1 flex w-full cursor-pointer gap-3 rounded-lg p-2 text-left transition ${
                active ? 'bg-accent/15 ring-1 ring-inset ring-accent/50' : 'hover:bg-ink-800'
            }`}
        >
            <div className="h-12 w-20 shrink-0 overflow-hidden rounded-md bg-ink-800">
                {event.thumb && <img src={window.tcam.fileUrl(event.thumb)} alt="" className="h-full w-full object-cover" draggable={false} />}
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                    {isNew && <span className="h-2 w-2 shrink-0 rounded-full bg-accent" title="New" />}
                    <span className="font-mono text-sm text-white">{showDate && `${fmtDay(event.start).slice(4)} `}{fmtClock(event.start)}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${badge.className}`}>{badge.label}</span>
                    <span className="ml-auto flex items-center gap-1.5">
                        {summary && summary.highlights.length > 0 && <HighlightFlags counts={summary.counts} />}
                        {annotation?.notes && <span className="text-[11px] text-ink-500" title="Has notes">✎</span>}
                        {inLibrary && <span className="text-xs text-go" title="In library">✓</span>}
                        <button
                            onClick={(e) => { e.stopPropagation(); onToggleFavorite(); }}
                            title={annotation?.favorite ? 'Remove from favourites' : 'Add to favourites'}
                            className={`text-sm leading-none ${annotation?.favorite ? 'text-blink' : 'text-ink-700 opacity-0 hover:text-blink group-hover:opacity-100'}`}
                        >
                            {annotation?.favorite ? '★' : '☆'}
                        </button>
                    </span>
                </div>
                {annotation?.name ? (
                    <>
                        <div className="truncate text-xs font-medium text-white">{annotation.name}</div>
                        <div className="truncate text-[11px] text-ink-500">{subtitle}</div>
                    </>
                ) : (
                    <div className="truncate text-xs text-ink-300">{subtitle}</div>
                )}
                {(tags.length > 0 || where) && (
                    <div className="truncate text-[11px] text-ink-500">
                        {tags.map((t) => <span key={t} className="mr-1.5 text-accent/80">#{t}</span>)}
                        {where}
                    </div>
                )}
            </div>
        </div>
    );
}

/** An icon per highlight type found, with a count if more than one */
function HighlightFlags({ counts }: { counts: EventSummary['counts'] }) {
    const types = (Object.keys(HIGHLIGHT_TYPES) as HighlightType[]).filter((t) => counts[t]);
    return (
        <span
            className="flex items-center gap-1 text-[11px] font-semibold leading-none"
            title={types.map((t) => `${HIGHLIGHT_TYPES[t].label} ×${counts[t]}`).join('\n')}
        >
            {types.map((t) => (
                <span key={t} className="flex items-center gap-0.5 text-ink-300">
                    <MarkerIcon shape={MARKER_STYLE[t].shape} color={MARKER_STYLE[t].color} size={9} />
                    {counts[t]! > 1 ? counts[t] : ''}
                </span>
            ))}
        </span>
    );
}
