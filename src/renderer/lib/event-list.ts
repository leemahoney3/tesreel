// Searching, filtering, sorting and grouping the sidebar's event list. Pure functions, no React.
import type { EventSummary } from '../../shared/analysis';
import { fmtClock, fmtDay } from '../../shared/format';
import { reasonLabel } from '../../shared/tesla';
import type { Annotations, TeslaEvent } from '../../shared/types';
import { KIND_BADGE } from './kinds';

export const FILTERS = [
    { id: 'all', label: 'All' },
    { id: 'fav', label: '★', title: 'Favourites' },
    { id: 'flag', label: '⚑', title: 'Events with highlights (hard braking, swerves, high G)' },
    { id: 'sentry', label: 'Sentry' },
    { id: 'saved', label: 'Saved' },
    { id: 'recent', label: 'Recent' },
] as const;

export const SORTS = [
    { id: 'newest', label: 'Newest first' },
    { id: 'oldest', label: 'Oldest first' },
    { id: 'longest', label: 'Longest first' },
] as const;

export type Filter = (typeof FILTERS)[number]['id'];
export type Sort = (typeof SORTS)[number]['id'];

interface Context {
    annotations: Annotations;
    summaries: Record<string, EventSummary>;
}

function matchesFilter(ev: TeslaEvent, filter: Filter, { annotations, summaries }: Context): boolean {
    switch (filter) {
        case 'all': return true;
        case 'fav': return !!annotations[ev.key]?.favorite;
        case 'flag': return !!summaries[ev.key]?.highlights.length;
        default: return ev.kind === filter;
    }
}

/** How many events each filter button would show */
export function countByFilter(events: TeslaEvent[], ctx: Context): Record<Filter, number> {
    return Object.fromEntries(FILTERS.map((f) => [f.id, events.filter((e) => matchesFilter(e, f.id, ctx)).length])) as Record<Filter, number>;
}

/** Everything search can match for an event: name, notes, tags, reason, place, date, time, type */
function searchText(ev: TeslaEvent, { annotations }: Context): string {
    const a = annotations[ev.key];
    return [
        a?.name, a?.notes, ...(a?.tags ?? []).map((t) => `#${t}`),
        reasonLabel(ev.meta?.reason), ev.meta?.street, ev.meta?.city,
        fmtDay(ev.start), fmtClock(ev.start), KIND_BADGE[ev.kind].label,
    ].filter(Boolean).join(' ').toLowerCase();
}

export function visibleEvents(
    events: TeslaEvent[],
    { filter, tag, query, sort }: { filter: Filter; tag: string | null; query: string; sort: Sort },
    ctx: Context,
): TeslaEvent[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const list = events.filter((ev) =>
        matchesFilter(ev, filter, ctx) &&
        (!tag || !!ctx.annotations[ev.key]?.tags?.includes(tag)) &&
        (!terms.length || terms.every((t) => searchText(ev, ctx).includes(t))));

    if (sort === 'oldest') return list.sort((a, b) => a.start - b.start);
    if (sort === 'longest') return list.sort((a, b) => b.segments.length - a.segments.length || b.start - a.start);
    return list.sort((a, b) => b.start - a.start);
}

/** Group under day headings (or one heading when sorted by length) */
export function groupByDay(events: TeslaEvent[], sort: Sort): { heading: string; events: TeslaEvent[] }[] {
    if (sort === 'longest') return events.length ? [{ heading: 'Longest first', events }] : [];
    const groups: { heading: string; events: TeslaEvent[] }[] = [];
    for (const ev of events) {
        const day = fmtDay(ev.start);
        if (groups.at(-1)?.heading === day) groups.at(-1)!.events.push(ev);
        else groups.push({ heading: day, events: [ev] });
    }
    return groups;
}

/** Tags used by these events, most used first */
export function tagCounts(events: TeslaEvent[], annotations: Annotations): [string, number][] {
    const counts = new Map<string, number>();
    for (const ev of events) for (const t of annotations[ev.key]?.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
