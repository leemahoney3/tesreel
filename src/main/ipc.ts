// Handlers for every request the renderer makes through window.tcam (see shared/api.ts).
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { EventSummary } from '../shared/analysis.js';
import type { InvokeChannel, TcamApi } from '../shared/api.js';
import type { ExportResult, ImportResult, ReportResult, TeslaEvent } from '../shared/types.js';
import { annotations, saveAnnotation, syncWithLibrary } from './annotations.js';
import { getActivity } from './activity.js';
import { pauseBackgroundWork } from './background.js';
import type { DriveWatcher } from './drives.js';
import { ejectVolume } from './eject.js';
import { exporter } from './export/index.js';
import { ffmpegCapabilities } from './ffmpeg.js';
import { importer } from './library.js';
import { createReport } from './report.js';
import { scanFolder } from './scanner.js';
import { libraryPath, markViewed, readSettings, writeSettings } from './settings.js';
import { cachedSummary, getSummary } from './summaries.js';
import { getTelemetry, telemetryForSegment } from './telemetry/index.js';
import { thumbnails } from './thumbnails.js';
import { installUpdate, setUpdateChecks, updateChecksEnabled, updateStatus } from './updates.js';
import { send } from './window.js';

type Method<K extends InvokeChannel> = TcamApi[K];

/** Register a handler for one TcamApi method; the channel name is the method name */
function handle<K extends InvokeChannel>(
    channel: K,
    handler: (...args: Parameters<Method<K>>) => ReturnType<Method<K>> | Awaited<ReturnType<Method<K>>>,
): void {
    ipcMain.handle(channel, (_event, ...args) => handler(...(args as Parameters<Method<K>>)));
}

/** Like handle(), for handlers that open a dialog attached to the calling window */
function handleWithWindow<K extends InvokeChannel>(
    channel: K,
    handler: (win: BrowserWindow, ...args: Parameters<Method<K>>) => ReturnType<Method<K>>,
): void {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args) =>
        handler(BrowserWindow.fromWebContents(event.sender)!, ...(args as Parameters<Method<K>>)));
}

async function pickFolder(win: BrowserWindow, title: string, defaultPath?: string, create = false): Promise<string | null> {
    const res = await dialog.showOpenDialog(win, {
        title,
        defaultPath,
        properties: create ? ['openDirectory', 'createDirectory'] : ['openDirectory'],
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
}

/** Copy events into the library, reporting progress to the renderer */
export async function importEvents(events: TeslaEvent[]): Promise<ImportResult> {
    const result = await importer
        .run(events, libraryPath(), (p) => send('import-progress', p), (key) => annotations.get(key))
        .catch((err: unknown): ImportResult => ({ error: err instanceof Error ? err.message : String(err) }));
    send('import-progress', null);
    send('import-done', result);
    return result;
}

export function registerIpc(drives: DriveWatcher): void {
    // ---- Folders & scanning ----
    handleWithWindow('pickFolder', async (win) => {
        const folder = await pickFolder(win, 'Choose your TeslaCam folder (or the USB drive, or a single event folder)', readSettings().lastFolder);
        if (folder) writeSettings({ lastFolder: folder });
        return folder;
    });
    handle('lastFolder', () => {
        const folder = readSettings().lastFolder;
        return folder && fs.existsSync(folder) ? folder : null;
    });
    handle('scan', (folder) => {
        writeSettings({ lastFolder: folder });
        return scanFolder(folder);
    });

    // ---- Telemetry, highlights & trip stats ----
    handle('telemetry', getTelemetry);
    handle('eventSummary', (ev) => (ev.segments.length ? getSummary(ev) : null));
    handle('cachedSummaries', async (events) => {
        const out: Record<string, EventSummary> = {};
        await Promise.all(events.map(async (ev) => {
            const summary = await cachedSummary(ev);
            if (summary) out[ev.key] = summary;
        }));
        return out;
    });
    handle('activity', getActivity);
    handle('pauseBackgroundWork', pauseBackgroundWork);

    // ---- Finder / Maps ----
    handle('reveal', (p) => shell.showItemInFolder(p));
    handle('openMap', async (lat, lon) => {
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
            await shell.openExternal(`https://maps.apple.com/?ll=${lat},${lon}&q=Dashcam%20location`);
        }
    });

    // ---- USB drive ----
    handle('currentDrive', () => drives.current());
    handle('eject', (volume) => {
        if (!drives.isTeslaCamDrive(volume)) return { ok: false, error: 'Not a TeslaCam drive' };
        if (importer.running) return { ok: false, error: 'An import is still running' };
        return ejectVolume(volume);
    });

    // ---- "New" dots ----
    handle('getViewed', () => readSettings().viewed ?? []);
    handle('markViewed', markViewed);

    // ---- Library & import ----
    handle('libraryInfo', () => ({ path: libraryPath(), autoImport: !!readSettings().autoImport }));
    handleWithWindow('chooseLibrary', async (win) => {
        const folder = await pickFolder(win, 'Choose where to keep your TeslaCam library', libraryPath(), true);
        if (folder) writeSettings({ libraryPath: folder });
        return folder;
    });
    handle('setAutoImport', (on) => writeSettings({ autoImport: on }));
    handle('libraryKeys', syncWithLibrary);
    handle('importEvents', importEvents);
    handle('cancelImport', () => importer.cancel());
    handle('importStatus', () => importer.progress);
    handleWithWindow('pickImportFolder', async (win) => {
        const folder = await pickFolder(win, 'Choose a folder of Tesla clips to import');
        return folder ? scanFolder(folder) : null; // doesn't change the folder being viewed
    });

    // ---- Names / notes / tags / favourites ----
    handle('getAnnotations', () => annotations.all());
    handle('setAnnotation', saveAnnotation);

    // ---- Clip export ----
    handle('exportCaps', ffmpegCapabilities);
    handleWithWindow('exportClip', async (win, opts): Promise<ExportResult> => {
        if (exporter.running) return { error: 'An export is already running' };
        const save = await dialog.showSaveDialog(win, {
            title: 'Export clip',
            defaultPath: path.join(app.getPath('videos'), `${opts.suggestedName || 'TeslaCam clip'}.mp4`),
            filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
        });
        if (save.canceled || !save.filePath) return { cancelled: true };
        return exporter.run(opts, save.filePath, {
            telemetryFor: telemetryForSegment,
            onProgress: (fraction) => send('export-progress', fraction),
        });
    });
    handle('cancelExport', () => exporter.cancel());

    // ---- Incident report ----
    handleWithWindow('createReport', async (win, opts): Promise<ReportResult> => {
        const save = await dialog.showSaveDialog(win, {
            title: 'Save incident report',
            defaultPath: path.join(app.getPath('documents'), `${opts.suggestedName}.pdf`),
            filters: [{ name: 'PDF', extensions: ['pdf'] }],
        });
        if (save.canceled || !save.filePath) return { cancelled: true };
        try {
            await createReport(opts, save.filePath);
            return { ok: true, path: save.filePath };
        } catch (err) {
            return { error: err instanceof Error ? err.message : String(err) };
        }
    });

    // ---- App updates ----
    handle('updateStatus', updateStatus);
    handle('installUpdate', installUpdate);
    handle('updateChecksEnabled', updateChecksEnabled);
    handle('setUpdateChecks', setUpdateChecks);

    // ---- Timeline thumbnails ----
    handle('thumbnails', (file) => thumbnails.get(file));
}
