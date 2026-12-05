// A full-window map of every event in the list: a pin where each one happened (coloured by type)
// and the route of each drive. Follows the sidebar's search and filters; click a pin to open it.
import L from 'leaflet';
import { useEffect, useMemo, useRef } from 'react';
import type { EventSummary } from '../../shared/analysis';
import { fmtClock, fmtDay } from '../../shared/format';
import { reasonLabel } from '../../shared/tesla';
import type { TeslaEvent } from '../../shared/types';
import { KIND_BADGE, KIND_COLOR } from '../lib/kinds';
import { createBaseMap } from '../lib/map';

interface Props {
    events: TeslaEvent[];
    summaries: Record<string, EventSummary>;
    selectedId: string | null;
    onOpen: (id: string) => void;
}

interface Pin { event: TeslaEvent; at: L.LatLngTuple; route: L.LatLngTuple[] }

export default function EventsMap({ events, summaries, selectedId, onOpen }: Props) {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<L.Map | null>(null);
    const layerRef = useRef<L.LayerGroup | null>(null);
    const onOpenRef = useRef(onOpen);
    onOpenRef.current = onOpen;

    // Where each event happened: event.json's location, or else where its drive started
    const pins = useMemo(() => events.flatMap((event): Pin[] => {
        const route = (summaries[event.key]?.route ?? []) as L.LatLngTuple[];
        const at: L.LatLngTuple | undefined =
            event.meta?.lat != null && event.meta.lon != null ? [event.meta.lat, event.meta.lon] : route[0];
        return at ? [{ event, at, route }] : [];
    }), [events, summaries]);

    useEffect(() => {
        const { map } = createBaseMap(containerRef.current!);
        layerRef.current = L.layerGroup().addTo(map);
        mapRef.current = map;
        return () => { map.remove(); };
    }, []);

    // Draw the routes, then the pins on top
    useEffect(() => {
        const layer = layerRef.current!;
        layer.clearLayers();
        for (const pin of pins) {
            if (pin.route.length > 1) {
                L.polyline(pin.route, { color: '#3e8bff', weight: 2, opacity: 0.35, interactive: false }).addTo(layer);
            }
        }
        for (const { event, at } of pins) {
            const selected = event.id === selectedId;
            const badge = KIND_BADGE[event.kind];
            L.circleMarker(at, {
                radius: selected ? 9 : 6,
                color: '#fff',
                weight: selected ? 3 : 1.5,
                fillColor: KIND_COLOR[event.kind],
                fillOpacity: 1,
            })
                .bindTooltip(
                    `<b>${fmtDay(event.start)} · ${fmtClock(event.start)}</b><br>${badge.label}` +
                    `${reasonLabel(event.meta?.reason) ? ` · ${reasonLabel(event.meta?.reason)}` : ''}` +
                    `${event.meta?.street ? `<br>${event.meta.street}` : ''}`,
                    { direction: 'top', offset: [0, -6] },
                )
                .on('click', () => onOpenRef.current(event.id))
                .addTo(layer);
        }
    }, [pins, selectedId]);

    // Zoom to fit whenever the set of events changes (e.g. a new search)
    const pinKey = pins.map((p) => p.event.id).join('|');
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !pins.length) return;
        map.fitBounds(L.latLngBounds(pins.map((p) => p.at)), { padding: [48, 48], maxZoom: 15 });
    }, [pinKey]);

    const missing = events.length - pins.length;

    return (
        <div className="relative min-h-0 flex-1 px-4 pb-4">
            <div ref={containerRef} className="h-full w-full overflow-hidden rounded-lg border border-ink-700" />

            <div className="pointer-events-none absolute bottom-7 left-7 z-[1000] rounded-md bg-black/75 px-3 py-2 text-[11px] text-ink-300">
                {(['sentry', 'saved', 'recent'] as const).map((kind) => (
                    <span key={kind} className="mr-3 inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: KIND_COLOR[kind] }} />
                        {KIND_BADGE[kind].label}
                    </span>
                ))}
                {missing > 0 && <span className="text-ink-500">{missing} without a location</span>}
            </div>

            {!pins.length && (
                <div className="pointer-events-none absolute inset-0 z-[999] flex items-center justify-center text-sm text-ink-500">
                    {events.length ? 'No locations yet. Drives appear once their telemetry has been read.' : 'No events to show.'}
                </div>
            )}
        </div>
    );
}
