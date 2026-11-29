// Watches for removable drives that contain a TeslaCam folder.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Drive } from '../shared/types.js';

const POLL_MS = 4000;      // backup check, in case a filesystem watch event is missed
const DEBOUNCE_MS = 800;   // drives mount in stages: wait for things to settle
const RETRY_MS = 1000;
const MAX_ATTEMPTS = 5;    // a just-mounted drive may not be readable straight away

interface DriveEvents {
    /** `initial` is true for drives already plugged in when watching started */
    added: [drive: Drive, initial: boolean];
    removed: [drive: Drive];
}

export class DriveWatcher extends EventEmitter<DriveEvents> {
    private known = new Map<string, string | null>(); // volume → TeslaCam folder, or null if it has none
    private attempts = new Map<string, number>();     // volume → failed read attempts
    private watchers: fs.FSWatcher[] = [];
    private pollTimer?: NodeJS.Timeout;
    private debounceTimer?: NodeJS.Timeout;

    start(): void {
        this.check(true);
        for (const root of mountRoots()) {
            try { this.watchers.push(fs.watch(root, () => this.scheduleCheck())); } catch { /* root doesn't exist */ }
        }
        this.pollTimer = setInterval(() => this.check(false), POLL_MS);
    }

    stop(): void {
        this.watchers.forEach((w) => w.close());
        this.watchers = [];
        clearInterval(this.pollTimer);
        clearTimeout(this.debounceTimer);
    }

    /** The TeslaCam drive currently plugged in, if any */
    current(): Drive | null {
        for (const [volume, teslacam] of this.known) if (teslacam) return drive(volume, teslacam);
        return null;
    }

    isTeslaCamDrive(volume: string): boolean {
        return !!this.known.get(volume);
    }

    private scheduleCheck(): void {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => this.check(false), DEBOUNCE_MS);
    }

    private check(initial: boolean): void {
        const volumes = new Set(listVolumes());

        for (const volume of volumes) {
            if (this.known.has(volume)) continue;
            const found = findTeslaCam(volume);
            if (found === undefined) {
                // Not readable yet: try again shortly, then give up on it
                const n = (this.attempts.get(volume) ?? 0) + 1;
                this.attempts.set(volume, n);
                if (n < MAX_ATTEMPTS) setTimeout(() => this.check(initial), RETRY_MS);
                else this.known.set(volume, null);
                continue;
            }
            this.attempts.delete(volume);
            this.known.set(volume, found);
            if (found) this.emit('added', drive(volume, found), initial);
        }

        for (const [volume, teslacam] of this.known) {
            if (volumes.has(volume)) continue;
            this.known.delete(volume);
            this.attempts.delete(volume);
            if (teslacam) this.emit('removed', drive(volume, teslacam));
        }
    }
}

const drive = (volume: string, teslacam: string): Drive => ({ volume, name: path.basename(volume) || volume, teslacam });

/** Folders that removable drives are mounted in */
function mountRoots(): string[] {
    if (process.platform === 'darwin') return ['/Volumes'];
    if (process.platform === 'linux') {
        const user = os.userInfo().username;
        return [`/media/${user}`, `/run/media/${user}`];
    }
    return []; // Windows: drive letters are polled instead
}

function listVolumes(): string[] {
    if (process.platform === 'win32') {
        const letters = 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => `${c}:\\`);
        return letters.filter((p) => { try { fs.accessSync(p); return true; } catch { return false; } });
    }
    return mountRoots().flatMap((root) => {
        try {
            // Symlinks are skipped, e.g. "/Volumes/Macintosh HD", which points at the system disk
            return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(root, e.name));
        } catch {
            return [];
        }
    });
}

/** The TeslaCam folder on a volume, null if it has none, or undefined if the volume can't be read yet */
function findTeslaCam(volume: string): string | null | undefined {
    try {
        const hit = fs.readdirSync(volume, { withFileTypes: true }).find((e) => e.isDirectory() && e.name.toLowerCase() === 'teslacam');
        return hit ? path.join(volume, hit.name) : null;
    } catch {
        return undefined;
    }
}
