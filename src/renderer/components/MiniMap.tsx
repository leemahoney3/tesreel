// Floating map: the route driven, the event location, and the car following playback.
import L from 'leaflet';
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { createBaseMap } from '../lib/map';
import { loadPref, savePref } from '../lib/storage';
import type { TelemetryByMinute, TelemetryStatus } from '../lib/telemetry';

const SIZES = { small: { w: 300, h: 200 }, large: { w: 540, h: 380 } };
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
    ref?: Ref<MiniMapHandle>;
}

/** A picture of the map as shown (tiles, route and event pin), for reports and exports */
export interface MapSnapshot {
    image: string;   // PNG data URL
    width: number;   // px
    height: number;
    /** Where each requested time's GPS position falls on the image, as fractions of its size */
    positions: { t: number; x: number; y: number }[];
}

export interface MiniMapHandle {
    snapshot(times?: number[]): Promise<MapSnapshot | null>;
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

export default function MiniMap({ telemetry, telemetryStatus, offsets, time, eventPoint, onSeek, onClose, ref }: Props) {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<L.Map | null>(null);
    const tilesRef = useRef<L.MaplibreGL | null>(null);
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
        const { map, tiles } = createBaseMap(containerRef.current!, eventPoint ? { center: eventPoint, zoom: 17 } : {});
        tilesRef.current = tiles;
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

    useImperativeHandle(ref, () => ({
        snapshot: async (times = []) => {
            const map = mapRef.current;
            const gl = tilesRef.current?.getMaplibreMap();
            if (!map || !gl) return null;
            return drawSnapshot(map, gl, route, eventPoint, times.map((t) => nearestByTime(points, t)).filter(Boolean)
                .map((p, i) => ({ ...p!, t: times[i] })));
        },
    }), [route, points, eventPoint]);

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

/**
 * Render the map as it's shown into an image: MapLibre's tiles (read straight after a repaint, when
 * the WebGL canvas still holds the frame), then the route and event pin drawn on top.
 */
async function drawSnapshot(
    map: L.Map,
    gl: ReturnType<L.MaplibreGL['getMaplibreMap']>,
    route: RoutePoint[][],
    eventPoint: [number, number] | null,
    track: RoutePoint[],
): Promise<MapSnapshot> {
    const size = map.getSize();
    const dpr = window.devicePixelRatio || 1;
    const glCanvas = await new Promise<HTMLCanvasElement>((resolve) => {
        gl.once('render', () => resolve(gl.getCanvas()));
        gl.triggerRepaint();
    });
    // The tile canvas is larger than the visible map (it pads each side); line the two up via one point
    const centre = map.getCenter();
    const inGl = gl.project([centre.lng, centre.lat]);
    const inMap = map.latLngToContainerPoint(centre);

    const canvas = document.createElement('canvas');
    canvas.width = size.x * dpr;
    canvas.height = size.y * dpr;
    const ctx = canvas.getContext('2d')!;
    const scale = glCanvas.width / glCanvas.clientWidth;
    ctx.drawImage(glCanvas, (inGl.x - inMap.x) * scale, (inGl.y - inMap.y) * scale, size.x * scale, size.y * scale, 0, 0, canvas.width, canvas.height);

    ctx.scale(dpr, dpr);
    const px = (lat: number, lon: number) => map.latLngToContainerPoint([lat, lon]);
    ctx.strokeStyle = '#3e8bff';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    for (const line of route) {
        ctx.beginPath();
        line.forEach((p, i) => { const q = px(p.lat, p.lon); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
        ctx.stroke();
    }
    if (eventPoint) {
        const q = px(...eventPoint);
        ctx.beginPath();
        ctx.arc(q.x, q.y, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#ff4d4f';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
    }

    return {
        image: canvas.toDataURL('image/png'),
        width: canvas.width,
        height: canvas.height,
        positions: track.map((p) => { const q = px(p.lat, p.lon); return { t: p.t, x: q.x / size.x, y: q.y / size.y }; }),
    };
}
