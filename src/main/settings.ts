// App settings, stored as JSON in the user data folder.
import fs from 'node:fs';
import { defaultLibraryPath, userDataPath } from './paths.js';

interface Settings {
    lastFolder?: string;   // folder shown last time
    libraryPath?: string;  // custom library location
    autoImport?: boolean;  // import new events when the USB drive is plugged in
    viewed?: string[];     // event keys already opened (for the "new" dots)
    checkForUpdates?: boolean; // look for new versions (on unless turned off)
}

const MAX_VIEWED = 5000;
const file = () => userDataPath('settings.json');

let cache: Settings | null = null;

export function readSettings(): Settings {
    if (!cache) {
        try { cache = JSON.parse(fs.readFileSync(file(), 'utf8')) as Settings; } catch { cache = {}; }
    }
    return cache;
}

export function writeSettings(patch: Partial<Settings>): void {
    cache = { ...readSettings(), ...patch };
    try {
        fs.writeFileSync(file(), JSON.stringify(cache, null, 2));
    } catch (err) {
        console.error('Could not save settings:', err);
    }
}

export const libraryPath = () => readSettings().libraryPath || defaultLibraryPath();

export function markViewed(key: string): void {
    const viewed = readSettings().viewed ?? [];
    if (!viewed.includes(key)) writeSettings({ viewed: [...viewed, key].slice(-MAX_VIEWED) });
}
