// Telemetry for a clip: parsed once in a worker thread, then cached on disk (gzipped JSON).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import zlib from 'node:zlib';
import type { Segment, Telemetry } from '../../shared/types.js';
import { resourcePath, userDataPath } from '../paths.js';
import type { WorkerReply, WorkerRequest } from './worker.js';

const MEMORY_CACHE_SIZE = 400; // clips kept in memory
const CACHE_VERSION = 2;       // bump when the parser's output changes, so clips are parsed again

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (t: Telemetry) => void; reject: (e: Error) => void }>();
const memory = new Map<string, Promise<Telemetry>>(); // filePath → result (also de-duplicates requests)

/** Telemetry for one clip file */
export function getTelemetry(filePath: string): Promise<Telemetry> {
    let result = memory.get(filePath);
    if (!result) {
        result = fromDiskOrParse(filePath);
        memory.set(filePath, result);
        result.catch(() => memory.delete(filePath)); // allow a retry
        if (memory.size > MEMORY_CACHE_SIZE) memory.delete(memory.keys().next().value!);
    }
    return result;
}

/** Telemetry for a minute of footage: from the front camera, or the rear if the front has none */
export async function telemetryForSegment(seg: Segment): Promise<Telemetry | null> {
    for (const file of [seg.files.front, seg.files.back]) {
        if (!file) continue;
        try {
            const tel = await getTelemetry(file);
            if (tel.count) return tel;
        } catch {
            // try the next camera
        }
    }
    return null;
}

/** Stop parsing straight away (e.g. before ejecting a drive). The worker restarts when next needed. */
export function stopTelemetryWorker(): void {
    if (!worker) return;
    worker.terminate();
    worker = null;
    rejectAll(new Error('Cancelled'));
}

/**
 * The disk cache is keyed by file name + size rather than full path, so telemetry read from the
 * USB drive is reused after the event is imported into the library.
 */
async function fromDiskOrParse(filePath: string): Promise<Telemetry> {
    const { size } = await fs.promises.stat(filePath);
    const id = crypto.createHash('sha1').update(`${path.basename(filePath)}|${size}|v${CACHE_VERSION}`).digest('hex');
    const cacheFile = userDataPath('telemetry-cache', `${id}.json.gz`);

    try {
        return JSON.parse(zlib.gunzipSync(await fs.promises.readFile(cacheFile)).toString()) as Telemetry;
    } catch {
        // not cached yet
    }

    const result = await parseInWorker(filePath);
    try {
        await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true });
        await fs.promises.writeFile(cacheFile, zlib.gzipSync(JSON.stringify(result)));
    } catch (err) {
        console.error('Could not cache telemetry:', err);
    }
    return result;
}

function parseInWorker(filePath: string): Promise<Telemetry> {
    return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        getWorker().postMessage({ id, filePath } satisfies WorkerRequest);
    });
}

function getWorker(): Worker {
    if (worker) return worker;
    worker = new Worker(new URL('./worker.js', import.meta.url), {
        workerData: { protoPath: resourcePath('dashcam.proto') },
    });
    worker.on('message', (msg: WorkerReply) => {
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        if ('error' in msg) p.reject(new Error(msg.error));
        else p.resolve(msg.result);
    });
    worker.on('error', (err: Error) => {
        worker = null;
        rejectAll(err);
    });
    return worker;
}

function rejectAll(err: Error): void {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
}
