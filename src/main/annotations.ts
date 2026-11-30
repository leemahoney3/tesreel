// Names, notes, tags and favourites for events, keyed by event.key, saved in annotations.json.
// Events in the library also keep a copy in their viewer.json, so notes travel with the footage.
import fs from 'node:fs';
import type { Annotation, Annotations } from '../shared/types.js';
import { libraryIndex, writeViewerJson } from './library.js';
import { userDataPath } from './paths.js';
import { libraryPath } from './settings.js';

let libraryDirs = new Map<string, string>(); // event key → its folder in the library

/** Save an edit, mirroring it into the library copy if there is one */
export function saveAnnotation(key: string, patch: Annotation): Annotation | null {
    const record = annotations.set(key, patch);
    const dir = libraryDirs.get(key);
    if (dir) writeViewerJson(dir, { annotations: record ?? undefined }).catch((err) => console.error(err));
    return record;
}

/**
 * Read the library: remembers where each event is, and picks up notes stored there (e.g. a library
 * copied from another Mac). Returns the keys of events in the library.
 */
export async function syncWithLibrary(): Promise<string[]> {
    const index = await libraryIndex(libraryPath());
    libraryDirs = new Map([...index].map(([key, { dir }]) => [key, dir]));
    let changed = false;
    for (const [key, { viewer }] of index) changed = annotations.merge(key, viewer.annotations) || changed;
    if (changed) annotations.save();
    return [...index.keys()];
}

class AnnotationStore {
    private data: Annotations;

    constructor(private readonly file: string) {
        try {
            this.data = JSON.parse(fs.readFileSync(file, 'utf8')) as Annotations;
        } catch {
            this.data = {};
        }
    }

    all(): Annotations {
        return this.data;
    }

    get(key: string): Annotation | null {
        return this.data[key] ?? null;
    }

    /** Apply an edit. Returns the updated record, or null if the edit left it empty (and removed it). */
    set(key: string, patch: Annotation): Annotation | null {
        const next = clean({ ...this.data[key], ...patch, updatedAt: new Date().toISOString() });
        if (isEmpty(next)) delete this.data[key];
        else this.data[key] = next;
        this.save();
        return this.data[key] ?? null;
    }

    /** Merge a record from a library viewer.json; the newer edit wins. Returns true if anything changed. */
    merge(key: string, incoming: Annotation | undefined): boolean {
        if (!incoming?.updatedAt) return false;
        const current = this.data[key];
        if (current?.updatedAt && current.updatedAt >= incoming.updatedAt) return false;
        const next = clean(incoming);
        if (isEmpty(next)) return false;
        this.data[key] = next;
        return true;
    }

    /** Write to a temporary file, then rename: never leaves a half-written file */
    save(): void {
        const tmp = this.file + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
        fs.renameSync(tmp, this.file);
    }
}

/** Trim text, drop blanks and duplicate tags (case-insensitive), and keep only known fields */
function clean(a: Annotation & { favourite?: boolean }): Annotation {
    const seen = new Set<string>();
    const tags = (a.tags ?? [])
        .map((t) => String(t).trim())
        .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));

    const out: Annotation = {};
    if (a.name?.trim()) out.name = a.name.trim();
    if (a.notes?.trim()) out.notes = a.notes;
    if (tags.length) out.tags = tags;
    if (a.favorite ?? a.favourite) out.favorite = true; // "favourite" from older builds
    if (a.updatedAt) out.updatedAt = a.updatedAt;
    return out;
}

const isEmpty = (a: Annotation) => !a.name && !a.notes && !a.tags?.length && !a.favorite;

export const annotations = new AnnotationStore(userDataPath('annotations.json'));
