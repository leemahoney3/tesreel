// Safely ejecting a TeslaCam drive (macOS).
import { execFile } from 'node:child_process';
import path from 'node:path';
import type { EjectResult } from '../shared/types.js';
import { exporter } from './export/index.js';
import { closeStreamsOn } from './file-protocol.js';
import { stopTelemetryWorker } from './telemetry/index.js';
import { thumbnails } from './thumbnails.js';

const ATTEMPTS = 4;

export async function ejectVolume(volume: string): Promise<EjectResult> {
    if (process.platform !== 'darwin') return { ok: false, error: 'Eject is only supported on macOS' };

    // Let go of everything the app has open on the drive
    closeStreamsOn(volume);
    stopTelemetryWorker();
    if (exporter.running) exporter.cancel();
    thumbnails.stop();

    // Background processes (Spotlight, QuickLook…) often need a moment to let go too, so retry a few times
    let last: ExecResult | null = null;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        await wait(attempt === 0 ? 300 : 900);
        last = await exec('diskutil', ['eject', volume]);
        if (!last.error) return { ok: true };
    }

    // Still failing: try to say which app is holding on to it
    const message = (last?.stderr || last?.error?.message || 'Eject failed').trim();
    const pid = /dissented by PID (\d+)/i.exec(message)?.[1];
    if (pid) {
        const ps = await exec('ps', ['-p', pid, '-o', 'comm=']);
        const name = path.basename(ps.stdout.trim()) || `Process ${pid}`;
        return { ok: false, error: `${name} is using the drive. Close it (e.g. a Finder window on the drive) and try again.` };
    }
    return { ok: false, error: message };
}

interface ExecResult { error: Error | null; stdout: string; stderr: string }

const exec = (cmd: string, args: string[]) =>
    new Promise<ExecResult>((resolve) => execFile(cmd, args, (error, stdout, stderr) => resolve({ error, stdout, stderr })));

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
