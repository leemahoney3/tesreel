// Checking for new versions (published as GitHub releases).
//
// The Windows installer and Linux AppImage update themselves with electron-updater: a newer release is
// downloaded in the background and installed on restart. macOS only allows that for code-signed apps,
// so on a Mac (and other Linux installs) the app instead says a new version is available, with a link.
import { app } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateStatus } from '../shared/types.js';
import { readSettings, writeSettings } from './settings.js';
import { send } from './window.js';

const REPO = 'leemahoney3/tesreel';          // matches build.publish in package.json
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;    // while the app stays open

const { autoUpdater } = electronUpdater;
let status: UpdateStatus | null = null;
let timer: NodeJS.Timeout | undefined;

/** The Windows installer and Linux AppImages can replace themselves; anything else gets a notice */
const canSelfUpdate = () => process.platform === 'win32' || (process.platform === 'linux' && !!process.env.APPIMAGE);

export const updateStatus = () => status;
export const updateChecksEnabled = () => readSettings().checkForUpdates ?? true;

/** Start checking, unless turned off in settings. Development builds never check. */
export function startUpdateChecks(): void {
    if (!app.isPackaged || !updateChecksEnabled() || timer) return;
    if (canSelfUpdate() && !autoUpdater.listenerCount('update-downloaded')) {
        autoUpdater.on('update-downloaded', (info) => setStatus({ state: 'ready', version: info.version }));
        autoUpdater.on('error', (err) => console.warn('Update failed:', err.message));
    }
    check();
    timer = setInterval(check, CHECK_EVERY_MS);
}

export function setUpdateChecks(on: boolean): void {
    writeSettings({ checkForUpdates: on });
    if (on) {
        startUpdateChecks();
    } else {
        clearInterval(timer);
        timer = undefined;
    }
}

/** Restart into the downloaded version */
export function installUpdate(): void {
    if (status?.state === 'ready') autoUpdater.quitAndInstall();
}

async function check(): Promise<void> {
    try {
        if (canSelfUpdate()) await autoUpdater.checkForUpdates(); // downloads too; 'update-downloaded' follows
        else await checkLatestRelease();
    } catch (err) {
        console.warn('Update check failed:', err instanceof Error ? err.message : err); // offline, rate-limited…
    }
}

/** Ask GitHub for the latest release, and report it if it's newer than this version */
async function checkLatestRelease(): Promise<void> {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TesReel' },
    });
    if (!res.ok) return;
    const release = (await res.json()) as { tag_name: string; html_url: string };
    const version = release.tag_name.replace(/^v/, '');
    if (isNewer(version, app.getVersion())) setStatus({ state: 'available', version, url: release.html_url });
}

function setStatus(next: UpdateStatus): void {
    status = next;
    send('update-status', next);
}

/** "1.10.0" > "1.9.2" (compares each number in turn) */
function isNewer(candidate: string, current: string): boolean {
    const a = candidate.split('.').map(Number);
    const b = current.split('.').map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
    }
    return false;
}
