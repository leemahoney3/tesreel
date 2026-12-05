// The API the preload script exposes to the renderer as `window.tcam`.
// Each method is a thin wrapper around an IPC call handled in src/main/ipc.ts.
import type { ActivityMark } from './activity.js';
import type { EventSummary } from './analysis.js';
import type {
    Annotation, Annotations, Drive, EjectResult, EventRef, ExportCapabilities, ExportOptions, ExportResult,
    ImportProgress, ImportResult, LibraryInfo, ReportOptions, ReportResult, ScanResult, Telemetry, TeslaEvent, UpdateStatus,
} from './types.js';

/** Unsubscribes an event listener */
export type Unsubscribe = () => void;

export interface TcamApi {
    // Folders & scanning
    pickFolder(): Promise<string | null>;
    lastFolder(): Promise<string | null>;
    scan(folder: string): Promise<ScanResult>;

    // Telemetry, highlights & trip stats
    telemetry(filePath: string): Promise<Telemetry>;
    eventSummary(event: EventRef): Promise<EventSummary | null>;
    cachedSummaries(events: EventRef[]): Promise<Record<string, EventSummary>>;
    /** Movement in Sentry footage (scanned once, then cached) */
    activity(event: EventRef): Promise<ActivityMark[]>;
    /** Background work (summaries, movement scans) holds off while video plays */
    pauseBackgroundWork(paused: boolean): Promise<void>;

    // Finder / Maps
    reveal(path: string): Promise<void>;
    openMap(lat: number, lon: number): Promise<void>;

    // USB drive
    currentDrive(): Promise<Drive | null>;
    eject(volume: string): Promise<EjectResult>;
    onDriveAdded(cb: (data: { drive: Drive; scan: ScanResult | null }) => void): Unsubscribe;
    onDriveRemoved(cb: (drive: Drive) => void): Unsubscribe;

    // "New" dots
    getViewed(): Promise<string[]>;
    markViewed(key: string): Promise<void>;

    // Library & import
    libraryInfo(): Promise<LibraryInfo>;
    chooseLibrary(): Promise<string | null>;
    setAutoImport(on: boolean): Promise<void>;
    /** Keys of events already in the library (also merges notes stored there) */
    libraryKeys(): Promise<string[]>;
    importEvents(events: TeslaEvent[]): Promise<ImportResult>;
    cancelImport(): Promise<void>;
    importStatus(): Promise<ImportProgress | null>;
    /** Scan a folder chosen in a dialog, without switching to it */
    pickImportFolder(): Promise<ScanResult | null>;
    onImportProgress(cb: (progress: ImportProgress | null) => void): Unsubscribe;
    onImportDone(cb: (result: ImportResult) => void): Unsubscribe;

    // Names / notes / tags / favourites
    getAnnotations(): Promise<Annotations>;
    /** Returns the saved record, or null if the edit left it empty */
    setAnnotation(key: string, patch: Annotation): Promise<Annotation | null>;

    // Clip export
    exportCaps(): Promise<ExportCapabilities>;
    exportClip(options: ExportOptions): Promise<ExportResult>;
    cancelExport(): Promise<void>;
    onExportProgress(cb: (fraction: number) => void): Unsubscribe;

    // Incident report (PDF)
    createReport(options: ReportOptions): Promise<ReportResult>;

    // App updates
    updateStatus(): Promise<UpdateStatus | null>;
    onUpdateStatus(cb: (status: UpdateStatus) => void): Unsubscribe;
    /** Restart into a downloaded update */
    installUpdate(): Promise<void>;
    updateChecksEnabled(): Promise<boolean>;
    setUpdateChecks(on: boolean): Promise<void>;

    // Timeline hover thumbnails: path of a strip image for the clip, or null
    thumbnails(filePath: string): Promise<string | null>;

    // Helpers that don't need the main process
    /** 'darwin', 'win32' or 'linux' */
    platform: string;
    pathForFile(file: File): string;
    fileUrl(path: string): string;
}

/**
 * IPC channels for requests: named after the TcamApi method they serve, so the preload and the
 * handlers in src/main/ipc.ts are type-checked against this one interface.
 */
export type InvokeChannel = {
    [K in keyof TcamApi]: TcamApi[K] extends (...args: never[]) => Promise<unknown> ? K : never;
}[keyof TcamApi];

/** Events the main process pushes to the renderer, and their payloads */
export interface RendererEvents {
    'drive-added': { drive: Drive; scan: ScanResult | null };
    'drive-removed': Drive;
    'import-progress': ImportProgress | null;
    'import-done': ImportResult;
    'export-progress': number;
    'update-status': UpdateStatus;
}
