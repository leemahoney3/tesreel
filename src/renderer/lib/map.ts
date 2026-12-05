// The base map behind the mini map and the map of every event: Leaflet handles interaction, and
// MapLibre draws OpenFreeMap's vector tiles underneath (free, no API key).
import '@maplibre/maplibre-gl-leaflet'; // adds L.maplibreGL
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

// MapLibre's tile worker, bundled by Vite as its own file (works from the dev server and from file://)
setWorkerUrl(new URL(workerUrl, import.meta.url).href);

const STYLE = 'https://tiles.openfreemap.org/styles/dark'; // its attribution is shown automatically

/** Where a map starts before there's anything to show */
export const DEFAULT_VIEW: L.LatLngTuple = [53.3498, -6.2603];

export function createBaseMap(container: HTMLElement, options: L.MapOptions = {}) {
    const map = L.map(container, { zoomControl: false, maxZoom: 19, center: DEFAULT_VIEW, zoom: 12, ...options });
    const tiles = L.maplibreGL({ style: STYLE }).addTo(map);
    map.attributionControl.setPrefix(false);
    return { map, tiles };
}
