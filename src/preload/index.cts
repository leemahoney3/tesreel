// Preload script: exposes window.tcam (shared/api.ts) to the renderer.
// It runs sandboxed, so it must be CommonJS (hence .cts) and can only talk to the main process over IPC.
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { InvokeChannel, RendererEvents, TcamApi } from '../shared/api.js';
import type { EventRef } from '../shared/types.js';

/** Call the main-process handler for a TcamApi method (the channel is the method name) */
const invoke = <K extends InvokeChannel>(channel: K) =>
    ((...args: unknown[]) => ipcRenderer.invoke(channel, ...args)) as TcamApi[K];

/** Subscribe to an event pushed by the main process; returns an unsubscribe function */
const listen = <K extends keyof RendererEvents>(channel: K) => (cb: (data: RendererEvents[K]) => void) => {
    const handler = (_event: unknown, data: RendererEvents[K]) => cb(data);
    ipcRenderer.on(channel, handler);
    return () => { ipcRenderer.removeListener(channel, handler); };
};

/** Only what the main process needs to analyse an event, to keep IPC messages small */
const eventRef = ({ key, segments }: EventRef): EventRef => ({ key, segments });

const api: TcamApi = {
    pickFolder: invoke('pickFolder'),
    lastFolder: invoke('lastFolder'),
    scan: invoke('scan'),

    telemetry: invoke('telemetry'),
    eventSummary: (ev) => ipcRenderer.invoke('eventSummary', eventRef(ev)),
    cachedSummaries: (events) => ipcRenderer.invoke('cachedSummaries', events.map(eventRef)),
    activity: (ev) => ipcRenderer.invoke('activity', eventRef(ev)),
    pauseBackgroundWork: invoke('pauseBackgroundWork'),

    reveal: invoke('reveal'),
    openMap: invoke('openMap'),

    currentDrive: invoke('currentDrive'),
    eject: invoke('eject'),
    onDriveAdded: listen('drive-added'),
    onDriveRemoved: listen('drive-removed'),

    getViewed: invoke('getViewed'),
    markViewed: invoke('markViewed'),

    libraryInfo: invoke('libraryInfo'),
    chooseLibrary: invoke('chooseLibrary'),
    setAutoImport: invoke('setAutoImport'),
    libraryKeys: invoke('libraryKeys'),
    importEvents: invoke('importEvents'),
    cancelImport: invoke('cancelImport'),
    importStatus: invoke('importStatus'),
    pickImportFolder: invoke('pickImportFolder'),
    onImportProgress: listen('import-progress'),
    onImportDone: listen('import-done'),

    getAnnotations: invoke('getAnnotations'),
    setAnnotation: invoke('setAnnotation'),

    exportCaps: invoke('exportCaps'),
    exportClip: invoke('exportClip'),
    cancelExport: invoke('cancelExport'),
    onExportProgress: listen('export-progress'),

    createReport: invoke('createReport'),

    updateStatus: invoke('updateStatus'),
    onUpdateStatus: listen('update-status'),
    installUpdate: invoke('installUpdate'),
    updateChecksEnabled: invoke('updateChecksEnabled'),
    setUpdateChecks: invoke('setUpdateChecks'),

    thumbnails: invoke('thumbnails'),

    platform: process.platform,
    pathForFile: (file) => webUtils.getPathForFile(file),
    fileUrl: (p) => 'tcam://local/' + encodeURIComponent(p),
};

contextBridge.exposeInMainWorld('tcam', api);
