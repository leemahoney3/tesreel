// TesReel: Electron main process entry point.
//
//   window.ts         the app window          ipc.ts          handlers for window.tcam requests
//   scanner.ts        finds clips & events     library.ts      importing into the library
//   telemetry/        Tesla SEI telemetry      summaries.ts    highlights + trip stats per event
//   drives.ts         USB drive detection      eject.ts        safely ejecting a drive
//   export/           clip export (ffmpeg)     thumbnails.ts   timeline hover previews
//   updates.ts        new version checks
import { app } from 'electron';
import { plural } from '../shared/format.js';
import type { Drive, ScanResult } from '../shared/types.js';
import { DriveWatcher } from './drives.js';
import { handleFileProtocol, registerScheme } from './file-protocol.js';
import { importEvents, registerIpc } from './ipc.js';
import { libraryKeys } from './library.js';
import { scanFolder } from './scanner.js';
import { libraryPath, readSettings } from './settings.js';
import { startUpdateChecks } from './updates.js';
import { createWindow, hasWindow, notify, send } from './window.js';

registerScheme(); // must happen before the app is ready
if (process.platform === 'win32') app.setAppUserModelId('com.local.tesreel'); // for notifications; matches build.appId in package.json

const drives = new DriveWatcher();

app.whenReady().then(() => {
    handleFileProtocol();
    registerIpc(drives);
    createWindow();
    drives.on('added', onDriveAdded);
    drives.on('removed', (drive) => send('drive-removed', drive));
    drives.start();
    startUpdateChecks();
    app.on('activate', () => { if (!hasWindow()) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => drives.stop());

/** A TeslaCam drive was plugged in: show it, tell the user what's new, and auto-import if that's on */
async function onDriveAdded(drive: Drive, initial: boolean): Promise<void> {
    if (initial) return; // already plugged in at launch: the window asks for it itself

    const scan = await scanFolder(drive.teslacam).catch(() => null);
    const settings = readSettings();
    const viewed = new Set(settings.viewed);
    const importable = scan?.events.filter((e) => e.kind === 'sentry' || e.kind === 'saved') ?? [];
    const unseen = importable.filter((e) => !viewed.has(e.key));

    let toImport: typeof importable = [];
    if (settings.autoImport && importable.length) {
        const inLibrary = await libraryKeys(libraryPath());
        toImport = importable.filter((e) => !inLibrary.has(e.key));
    }

    if (hasWindow()) send('drive-added', { drive, scan });
    else createWindow(); // a new window loads the drive on startup

    notify('TeslaCam drive connected', describeDrive(drive, scan, unseen.length) + (toImport.length ? ` · importing ${toImport.length} to your library` : ''));

    if (toImport.length) {
        const result = await importEvents(toImport);
        if ('imported' in result && result.imported.length) {
            notify('Import complete', `${plural(result.imported.length, 'event')} copied to your library`);
        }
    }
}

function describeDrive(drive: Drive, scan: ScanResult | null, unseen: number): string {
    if (!scan) return `Opened ${drive.name}`;
    if (unseen) return `${plural(unseen, 'new event')} on ${drive.name}`;
    return `${plural(scan.events.length, 'event')} on ${drive.name}, nothing new`;
}
