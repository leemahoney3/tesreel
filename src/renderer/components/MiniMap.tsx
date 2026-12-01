// Floating map: the route driven, the event location, and the car following playback.
// Leaflet handles interaction; MapLibre draws OpenFreeMap's vector tiles underneath (free, no API key).
import '@maplibre/maplibre-gl-leaflet'; // adds L.maplibreGL
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TelemetryByMinute, TelemetryStatus } from '../lib/telemetry';
import { mapWorkerUrl } from '../lib/maplibre-worker';
import { loadPref, savePref } from '../lib/storage';

setWorkerUrl(mapWorkerUrl);

const STYLE = 'https://tiles.openfreemap.org/styles/dark'; // its attribution is shown automatically
const SIZES = { small: { w: 300, h: 200 }, large: { w: 540, h: 380 } };
const DEFAULT_VIEW: L.LatLngExpression = [53.3498, -6.2603]; // until there's a location
const POINT_SPACING = 0.5; // s between route points
const MAX_CAR_GAP = 3;     // s: hide the car's position update if there's no GPS this close to the playhead

type MapSize = keyof typeof SIZES;

interface RoutePoint { t: number; lat: number; lon: number; heading: number }

interface Props {
    telemetry: TelemetryByMinute;
    telemetryStatus: TelemetryStatus;
    offsets: number[];
    time: number;
    eventPoint: [number, number] | null; // from event.json
    onSeek: (t: number) => void;
    onClose: () => void;
}

// The car: a heading arrow, rotated as the car turns
const carIcon = L.divIcon({
    className: 'tesreel-car',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    html:
        '<div class="tesreel-car-arrow"><svg width="24" height="24" viewBox="-12 -12 24 24">' +
        '<circle r="11" fill="rgba(62,139,255,0.25)"/>' +
        '<path d="M0 -8 L6 6 L0 3 L-6 6 Z" fill="#3e8bff" stroke="white" stroke-width="1.3" stroke-linejoin="round"/>' +
        '</svg></div>',
});

export default function MiniMap({ telemetry, telemetryStatus, offsets, time, eventPoint, onSeek, onClose }: Props) {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<L.Map | null>(null);
    const layerRef = useRef<L.LayerGroup | null>(null);
    const carRef = useRef<L.Marker | null>(null);
    const fittedRef = useRef(false);
    const onSeekRef = useRef(onSeek);
    onSeekRef.current = onSeek;

    const [follow, setFollow] = useState(true);
    const [size, setSize] = useState<MapSize>(() => loadPref<MapSize>('mapSize', 'small'));

    const route = useMemo(() => buildRoute(telemetry, offsets), [telemetry, offsets]);
    const points = useMemo(() => route.flat(), [route]);
    const pointsRef = useRef(points);
    pointsRef.current = points;

    // Create the map once
    useEffect(() => {
        const map = L.map(containerRef.current!, {
            zoomControl: false,
            center: eventPoint ?? DEFAULT_VIEW,
            zoom: eventPoint ? 17 : 12,
            maxZoom: 19,
        });
        L.maplibreGL({ style: STYLE }).addTo(map);
        map.attributionControl.setPrefix(false);
        map.on('dragstart', () => setFollow(false)); // the user moved the map: stop following the car
        layerRef.current = L.layerGroup().addTo(map);
        mapRef.current = map;
        return () => {
            map.remove();
            mapRef.current = null;
            carRef.current = null;
        };
    }, []);

    // Route and event marker
    useEffect(() => {
        const map = mapRef.current;
        const layer = layerRef.current;
        if (!map || !layer) return;
        layer.clearLayers();

        for (const seg of route) {
            L.polyline(seg.map((p): L.LatLngTuple => [p.lat, p.lon]), { color: '#3e8bff', weight: 4, opacity: 0.9 })
                .on('click', (e: L.LeafletMouseEvent) => { // click the route to jump the video there
                    const p = nearestByPosition(pointsRef.current, e.latlng);
                    if (p) onSeekRef.current(p.t);
                })
                .addTo(layer);
        }
        if (eventPoint) {
            L.circleMarker(eventPoint, { radius: 7, color: '#fff', weight: 2, fillColor: '#ff4d4f', fillOpacity: 1 })
                .bindTooltip('Event location', { direction: 'top', offset: [0, -6] })
                .addTo(layer);
        }

        // Zoom to fit the route the first time there is one
        if (!fittedRef.current && points.length) {
            const bounds = L.latLngBounds(points.map((p): L.LatLngTuple => [p.lat, p.lon]));
            if (eventPoint) bounds.extend(eventPoint);
            map.fitBounds(bounds, { padding: [24, 24], maxZoom: 17 });
            fittedRef.current = true;
        }
    }, [route, points, eventPoint]);

    // The car follows playback
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !points.length) return;
        const p = nearestByTime(points, time);
        if (Math.abs(p.t - time) > MAX_CAR_GAP) return;
        const ll: L.LatLngTuple = [p.lat, p.lon];

        carRef.current ??= L.marker(ll, { icon: carIcon, interactive: false, zIndexOffset: 1000 }).addTo(map);
        carRef.current.setLatLng(ll);
        const arrow = carRef.current.getElement()?.querySelector<HTMLElement>('.tesreel-car-arrow');
        if (arrow) arrow.style.transform = `rotate(${p.heading}deg)`;

        // Only pan when the car nears the edge, so the map isn't constantly moving
        if (follow && !map.getBounds().pad(-0.25).contains(ll)) map.panTo(ll, { animate: true, duration: 0.5 });
    }, [time, points, follow]);

    // Resize
    useEffect(() => {
        savePref('mapSize', size);
        const id = setTimeout(() => mapRef.current?.invalidateSize(), 50);
        return () => clearTimeout(id);
    }, [size]);

    const recentre = () => {
        setFollow(true);
        const map = mapRef.current;
        if (map && points.length) {
            const p = nearestByTime(points, time);
            map.setView([p.lat, p.lon], Math.max(map.getZoom(), 16));
        } else if (map && eventPoint) {
            map.setView(eventPoint, 17);
        }
    };

    const openInMaps = () => {
        const p = points.length ? nearestByTime(points, time) : null;
        if (p) window.tcam.openMap(p.lat, p.lon);
        else if (eventPoint) window.tcam.openMap(...eventPoint);
    };

    const { w, h } = SIZES[size];
    const showOverlay = !points.length && (!eventPoint || telemetryStatus === 'loading');

    return (
        <div
            className="absolute bottom-3 right-3 z-30 overflow-hidden rounded-lg border border-ink-700 shadow-2xl"
            style={{ width: w, height: h }}
            onClick={(e) => e.stopPropagation()} // don't select the camera tile underneath
        >
            <div ref={containerRef} className="h-full w-full" />

            <div className="absolute left-2 top-2 z-[1000] flex gap-1">
                <MapButton onClick={recentre} active={follow} title="Follow the car">◎</MapButton>
                <MapButton onClick={() => mapRef.current?.zoomIn()} title="Zoom in">+</MapButton>
                <MapButton onClick={() => mapRef.current?.zoomOut()} title="Zoom out">−</MapButton>
                <MapButton onClick={() => setSize((s) => (s === 'small' ? 'large' : 'small'))} title="Resize">⤢</MapButton>
                <MapButton onClick={openInMaps} title="Open in Apple Maps">↗</MapButton>
            </div>
            <div className="absolute right-2 top-2 z-[1000]">
                <MapButton onClick={onClose} title="Hide map (M)">✕</MapButton>
            </div>

            {showOverlay && (
                <div className="pointer-events-none absolute inset-0 z-[999] flex items-center justify-center bg-ink-950/70 text-xs text-ink-300">
                    {telemetryStatus === 'loading' ? 'Waiting for GPS…' : 'No location data for this event'}
                </div>
            )}
        </div>
    );
}

/** GPS points from every loaded minute (one line per minute, so gaps aren't bridged), every POINT_SPACING s */
function buildRoute(telemetry: TelemetryByMinute, offsets: number[]): RoutePoint[][] {
    const route: RoutePoint[][] = [];
    offsets.forEach((offset, i) => {
        const tel = telemetry[i];
        if (!tel?.count) return;
        const line: RoutePoint[] = [];
        let lastT = -Infinity;
        for (let k = 0; k < tel.count; k++) {
            if (tel.t[k] - lastT < POINT_SPACING) continue;
            if (!tel.lat[k] && !tel.lon[k]) continue; // no GPS fix
            line.push({ t: offset + tel.t[k], lat: tel.lat[k], lon: tel.lon[k], heading: tel.heading[k] });
            lastT = tel.t[k];
        }
        if (line.length) route.push(line);
    });
    return route;
}

/** The point closest in time (binary search over points sorted by time) */
function nearestByTime(points: RoutePoint[], t: number): RoutePoint {
    let lo = 0;
    let hi = points.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (points[mid].t <= t) lo = mid;
        else hi = mid - 1;
    }
    const a = points[lo];
    const b = points[lo + 1];
    return b && Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a;
}

function nearestByPosition(points: RoutePoint[], ll: L.LatLng): RoutePoint | null {
    let best: RoutePoint | null = null;
    let bestDistance = Infinity;
    for (const p of points) {
        const d = (p.lat - ll.lat) ** 2 + (p.lon - ll.lng) ** 2;
        if (d < bestDistance) { bestDistance = d; best = p; }
    }
    return best;
}

function MapButton({ onClick, active, title, children }: { onClick: () => void; active?: boolean; title: string; children: ReactNode }) {
    return (
        <button
            onClick={onClick}
            title={title}
            className={`flex h-6 min-w-6 items-center justify-center rounded px-1.5 text-xs font-semibold shadow ${
                active ? 'bg-accent text-white' : 'bg-black/70 text-ink-300 hover:text-white'
            }`}
        >
            {children}
        </button>
    );
}
