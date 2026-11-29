// The library: a folder on the Mac (~/Movies/TesReel Library by default) that events are copied into,
// laid out like a TeslaCam drive. Each fully imported event gets a viewer.json, which also stores its
// annotations so notes stay with the footage.
import fs from 'node:fs';
import path from 'node:path';
import { fmtGB } from '../shared/format.js';
import type { Annotation, EventKind, ImportProgress, ImportResult, NaiveMs, TeslaEvent } from '../shared/types.js';
import { scanFolder } from './scanner.js';

const VIEWER_FILE = 'viewer.json';
const SPARE_SPACE = 512e6; // bytes always left free on the library disk

const SUBFOLDER: Record<EventKind, string> = {
    sentry: 'SentryClips',
    saved: 'SavedClips',
    recent: 'RecentClips',
    track: 'TeslaTrackMode',
    other: 'OtherClips',
};

interface ViewerJson {
    key?: string;
    importedAt?: string;
    source?: string;
    annotations?: Annotation;
}

/** Fully imported events in the library (those with a viewer.json): key → folder and viewer.json */
export async function libraryIndex(lib: string): Promise<Map<string, { dir: string; viewer: ViewerJson }>> {
    const index = new Map<string, { dir: string; viewer: ViewerJson }>();
    const { events } = await scanFolder(lib);
    for (const ev of events) {
        try {
            const viewer = JSON.parse(await fs.promises.readFile(path.join(ev.dir, VIEWER_FILE), 'utf8')) as ViewerJson;
            index.set(ev.key, { dir: ev.dir, viewer });
        } catch {
            // no viewer.json: not (fully) imported
        }
    }
    return index;
}

export async function libraryKeys(lib: string): Promise<Set<string>> {
    return new Set((await libraryIndex(lib)).keys());
}

/** Merge data into an event's viewer.json, keeping what's already there */
export async function writeViewerJson(dir: string, patch: ViewerJson): Promise<void> {
    const file = path.join(dir, VIEWER_FILE);
    let current: ViewerJson = {};
    try { current = JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { /* new file */ }
    await fs.promises.writeFile(file, JSON.stringify({ ...current, ...patch }, null, 2));
}

interface CopyJob {
    ev: TeslaEvent;
    destDir: string;
    files: { src: string; size: number }[];
    bytes: number;
}

/** Copies events into the library, one at a time. Safe to cancel and re-run: finished files are skipped. */
export class Importer {
    running = false;
    progress: ImportProgress | null = null;
    private cancelled = false;

    cancel(): void {
        this.cancelled = true;
    }

    async run(
        events: TeslaEvent[],
        lib: string,
        onProgress: (p: ImportProgress) => void,
        getAnnotation: (key: string) => Annotation | null,
    ): Promise<ImportResult> {
        if (this.running) return { error: 'An import is already running' };
        this.running = true;
        this.cancelled = false;
        const report = () => this.progress && onProgress({ ...this.progress });

        try {
            await fs.promises.mkdir(lib, { recursive: true });
            const { jobs, skipped } = await this.plan(events, lib);

            const bytesTotal = jobs.reduce((sum, j) => sum + j.bytes, 0);
            const { bavail, bsize } = await fs.promises.statfs(lib);
            const free = bavail * bsize;
            if (bytesTotal > free - SPARE_SPACE) {
                return { error: `Not enough space: needs ${fmtGB(bytesTotal)}, ${fmtGB(free)} free` };
            }

            this.progress = { eventsTotal: jobs.length, eventsDone: 0, bytesTotal, bytesDone: 0, current: '' };
            report();

            const imported: string[] = [];
            const failed: { key: string; name: string; error: string }[] = [];
            for (const job of jobs) {
                if (this.cancelled) break;
                this.progress.current = job.ev.name;
                report();
                try {
                    await fs.promises.mkdir(job.destDir, { recursive: true });
                    for (const f of job.files) {
                        if (this.cancelled) break;
                        await copyFile(f.src, path.join(job.destDir, path.basename(f.src)), f.size);
                        this.progress.bytesDone += f.size;
                        report();
                    }
                    if (this.cancelled) break;

                    // Writing viewer.json last marks the event as completely imported
                    await writeViewerJson(job.destDir, {
                        key: job.ev.key,
                        importedAt: new Date().toISOString(),
                        source: job.ev.dir,
                        annotations: getAnnotation(job.ev.key) ?? undefined,
                    });
                    imported.push(job.ev.key);
                } catch (err) {
                    failed.push({ key: job.ev.key, name: job.ev.name, error: err instanceof Error ? err.message : String(err) });
                }
                this.progress.eventsDone++;
                report();
            }
            return { imported, skipped, failed, cancelled: this.cancelled };
        } finally {
            this.running = false;
            this.progress = null;
        }
    }

    /** Work out what needs copying: skips duplicates, events already in the library, and the library itself */
    private async plan(events: TeslaEvent[], lib: string) {
        const existing = await libraryKeys(lib);
        const seen = new Set<string>();
        const jobs: CopyJob[] = [];
        const skipped: string[] = [];

        for (const ev of events) {
            if (seen.has(ev.key)) continue;
            seen.add(ev.key);
            if (isInside(ev.dir, lib) || existing.has(ev.key)) {
                skipped.push(ev.key);
                continue;
            }
            const files: CopyJob['files'] = [];
            for (const src of filesToCopy(ev)) {
                try { files.push({ src, size: (await fs.promises.stat(src)).size }); } catch { /* vanished */ }
            }
            jobs.push({ ev, destDir: destination(ev, lib), files, bytes: files.reduce((sum, f) => sum + f.size, 0) });
        }
        return { jobs, skipped };
    }
}

export const importer = new Importer();

/** Event folders keep their name; loose clips (a drive from RecentClips) get a folder named after the start time */
function destination(ev: TeslaEvent, lib: string): string {
    return path.join(lib, SUBFOLDER[ev.kind], isEventFolder(ev) ? path.basename(ev.dir) : folderStamp(ev.start));
}

function filesToCopy(ev: TeslaEvent): string[] {
    const files = ev.segments.flatMap((s) => Object.values(s.files));
    if (isEventFolder(ev)) {
        for (const extra of ['event.json', 'thumb.png']) {
            const p = path.join(ev.dir, extra);
            if (fs.existsSync(p)) files.push(p);
        }
    }
    return files;
}

/** Copy to a .part file, check the size, then rename. Skips files already copied by an earlier run. */
async function copyFile(src: string, dest: string, size: number): Promise<void> {
    try {
        if ((await fs.promises.stat(dest)).size === size) return;
    } catch {
        // not copied yet
    }
    const tmp = dest + '.part';
    await fs.promises.copyFile(src, tmp);
    if ((await fs.promises.stat(tmp)).size !== size) {
        await fs.promises.rm(tmp, { force: true });
        throw new Error(`Copy of ${path.basename(src)} was incomplete`);
    }
    await fs.promises.rename(tmp, dest);
}

const isEventFolder = (ev: TeslaEvent) => !!ev.meta || ev.kind === 'sentry' || ev.kind === 'saved';

const isInside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** "2026-12-01_19-08-44", Tesla's folder naming */
function folderStamp(ms: NaiveMs): string {
    return new Date(ms).toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
}
