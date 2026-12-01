// URL of MapLibre's tile worker, bundled by Vite as a separate file. Works from the dev server and
// from file:// in the built app.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

export const mapWorkerUrl = new URL(workerUrl, import.meta.url).href;
