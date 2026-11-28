// Worker thread: parses telemetry off the main thread (a clip is ~40 MB to scan).
// Receives { id, filePath }, replies { id, result } or { id, error }.
import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import type { Telemetry } from '../../shared/types.js';
import { emptyTelemetry, extractTelemetry, hasTelemetry, loadSeiType } from './sei.js';

export interface WorkerRequest { id: number; filePath: string }
export type WorkerReply = { id: number; result: Telemetry } | { id: number; error: string };

const SeiMetadata = loadSeiType((workerData as { protoPath: string }).protoPath);
const reply = (msg: WorkerReply) => parentPort!.postMessage(msg);

parentPort!.on('message', async ({ id, filePath }: WorkerRequest) => {
    try {
        // Parked clips usually have no telemetry: check cheaply before reading the whole file
        if (!(await hasTelemetry(filePath))) return reply({ id, result: emptyTelemetry() });
        reply({ id, result: extractTelemetry(await fs.promises.readFile(filePath), SeiMetadata) });
    } catch (err) {
        reply({ id, error: err instanceof Error ? err.message : String(err) });
    }
});
