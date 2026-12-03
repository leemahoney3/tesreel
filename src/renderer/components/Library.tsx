// Sidebar pieces for the library: source tabs, import progress, and the settings dialog.
import { useEffect, useState } from 'react';
import { fmtGB } from '../../shared/format';
import type { Drive, ImportProgress as Progress, LibraryInfo } from '../../shared/types';
import { basename, revealLabel } from '../lib/platform';
import Modal from './Modal';

export type Source = 'library' | 'drive' | 'folder';

/** Library | USB drive | Folder */
export function SourceTabs({ source, drive, root, onLibrary, onDrive }: {
    source: Source | null;
    drive: Drive | null;
    root: string | null;
    onLibrary: () => void;
    onDrive: () => void;
}) {
    const tabs: { id: Source; label: string; onClick?: () => void; title?: string }[] = [
        { id: 'library', label: 'Library', onClick: onLibrary },
    ];
    if (drive) tabs.push({ id: 'drive', label: drive.name, onClick: onDrive });
    if (source === 'folder' && root) tabs.push({ id: 'folder', label: basename(root), title: root });

    return (
        <div className="mx-3 mb-2 flex gap-1 rounded-lg bg-ink-950 p-1">
            {tabs.map((t) => (
                <button
                    key={t.id}
                    onClick={t.onClick}
                    disabled={!t.onClick}
                    title={t.title}
                    className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition ${
                        source === t.id ? 'bg-ink-700 text-white' : 'text-ink-500 hover:text-ink-300'
                    }`}
                >
                    {t.id === 'drive' && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-go" />}
                    <span className="truncate">{t.label}</span>
                </button>
            ))}
        </div>
    );
}

/** Progress bar while an import runs */
export function ImportProgress({ progress, onCancel }: { progress: Progress; onCancel: () => void }) {
    const { eventsTotal, eventsDone, bytesTotal, bytesDone, current } = progress;
    const total = Math.max(eventsTotal, 1);
    const fraction = bytesTotal ? bytesDone / bytesTotal : eventsDone / total;

    return (
        <div className="border-t border-ink-700 px-3 py-2.5">
            <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-white">Importing {Math.min(eventsDone + 1, total)} of {total}</span>
                <button onClick={onCancel} className="text-ink-500 hover:text-sentry">Cancel</button>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-ink-800">
                <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${Math.round(fraction * 100)}%` }} />
            </div>
            <div className="mt-1 flex justify-between gap-2 font-mono text-[10px] text-ink-500">
                <span className="truncate">{current || 'Preparing…'}</span>
                {bytesTotal > 0 && <span className="shrink-0">{fmtGB(bytesDone)} / {fmtGB(bytesTotal)}</span>}
            </div>
        </div>
    );
}

/** Settings: library location, auto-import, and update checks */
export function LibrarySettings({ library, onChangeLocation, onToggleAutoImport, onClose }: {
    library: LibraryInfo;
    onChangeLocation: () => void;
    onToggleAutoImport: (on: boolean) => void;
    onClose: () => void;
}) {
    return (
        <Modal title="Settings" width={460} onClose={onClose}>
            <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-ink-500">Library location</label>
            <div className="mb-5 flex items-center gap-2">
                <div className="min-w-0 flex-1 truncate rounded-md bg-ink-950 px-3 py-2 font-mono text-xs text-ink-300" title={library.path}>
                    {library.path}
                </div>
                <button onClick={onChangeLocation} className="btn">Change…</button>
                <button onClick={() => window.tcam.reveal(library.path)} className="btn" title={revealLabel}>Show</button>
            </div>

            <label className="flex cursor-pointer items-start gap-3">
                <input
                    type="checkbox"
                    checked={library.autoImport}
                    onChange={(e) => onToggleAutoImport(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-accent"
                />
                <span>
                    <span className="block text-sm text-white">Auto-import when the USB drive is plugged in</span>
                    <span className="block text-xs text-ink-500">
                        Copies new Sentry and Saved events to your library automatically. Recent clips are never auto-imported.
                    </span>
                </span>
            </label>

            <p className="mt-4 text-xs text-ink-500">
                Changing the location doesn't move existing footage; move the folder first if you want to keep it.
            </p>

            <UpdateSetting />

            <div className="mt-5 flex justify-end">
                <button onClick={onClose} className="rounded-md bg-accent px-4 py-1.5 text-sm font-medium text-white hover:brightness-110">
                    Done
                </button>
            </div>
        </Modal>
    );
}

/** Turn checking for new versions on or off (src/main/updates.ts) */
function UpdateSetting() {
    const [enabled, setEnabled] = useState<boolean | null>(null);
    useEffect(() => { window.tcam.updateChecksEnabled().then(setEnabled); }, []);
    if (enabled === null) return null;

    const toggle = (on: boolean) => {
        setEnabled(on);
        window.tcam.setUpdateChecks(on);
    };
    return (
        <label className="mt-5 flex cursor-pointer items-start gap-3 border-t border-ink-700 pt-5">
            <input type="checkbox" checked={enabled} onChange={(e) => toggle(e.target.checked)} className="mt-0.5 h-4 w-4 accent-accent" />
            <span>
                <span className="block text-sm text-white">Check for updates</span>
                <span className="block text-xs text-ink-500">
                    Looks for new versions on GitHub when TesReel starts.
                    {window.tcam.platform === 'darwin' ? ' You\'ll be told when one is available.' : ' They download in the background and install when you restart.'}
                </span>
            </span>
        </label>
    );
}
