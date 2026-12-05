// The app: the sidebar (sources, search, filters, event list, import) and the player.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { plural } from '../shared/format';
import type { Annotation, Annotations, Drive, ImportProgress as Progress, LibraryInfo, ScanResult, TeslaEvent } from '../shared/types';
import DetailsPanel from './components/DetailsPanel';
import EventRow from './components/EventRow';
import DriveJournal from './components/DriveJournal';
import EventsMap from './components/EventsMap';
import { ImportProgress, LibrarySettings, SourceTabs, type Source } from './components/Library';
import Player from './components/Player';
import UpdateBanner from './components/UpdateBanner';
import { countByFilter, FILTERS, groupByDay, SORTS, tagCounts, visibleEvents, type Filter, type Sort } from './lib/event-list';
import { isImportable } from './lib/kinds';
import { commandKey, isInside, isMac, shortcut } from './lib/platform';
import { loadFlag, loadPref, saveFlag, savePref } from './lib/storage';
import { useEventSummaries } from './lib/summaries';

const TOAST_MS = 4500;

/** What the main area shows */
type View = 'player' | 'map' | 'journal';
const VIEWS: { id: View; label: string }[] = [
    { id: 'player', label: 'Player' },
    { id: 'map', label: 'Map' },
    { id: 'journal', label: 'Journal' },
];

export default function App() {
    // ---------- State ----------
    const [root, setRoot] = useState<string | null>(null);            // folder being shown
    const [events, setEvents] = useState<TeslaEvent[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [dragging, setDragging] = useState(false);
    const [drive, setDrive] = useState<Drive | null>(null);
    const [library, setLibrary] = useState<LibraryInfo | null>(null);
    const [importedKeys, setImportedKeys] = useState(() => new Set<string>());
    const [importProgress, setImportProgress] = useState<Progress | null>(null);
    const [viewed, setViewed] = useState(() => new Set<string>());
    const [annotations, setAnnotations] = useState<Annotations>({});
    const [toast, setToast] = useState<string | null>(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [detailsOpen, setDetailsOpen] = useState(() => loadFlag('detailsOpen', false));
    const [playing, setPlaying] = useState(false);
    const [view, setView] = useState<View>('player');
    // List controls
    const [filter, setFilter] = useState<Filter>('all');
    const [tag, setTag] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState<Sort>(() => loadPref<Sort>('sort', 'newest'));

    const source: Source | null = !root ? null
        : isInside(root, drive?.volume) ? 'drive'
            : isInside(root, library?.path) ? 'library'
                : 'folder';
    const selected = events.find((e) => e.id === selectedId) ?? null;
    const summaries = useEventSummaries(events, selected, playing);

    // Latest values for event listeners registered once
    const rootRef = useRef(root);
    rootRef.current = root;
    const sourceRef = useRef(source);
    sourceRef.current = source;
    const ejectingRef = useRef<string | null>(null); // volume being ejected (its removal isn't announced)
    const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const searchRef = useRef<HTMLInputElement>(null);

    const showToast = useCallback((text: string) => {
        setToast(text);
        clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
    }, []);

    // ---------- Loading a folder ----------
    const applyScan = useCallback((res: ScanResult, selectNewest = false) => {
        setRoot(res.root);
        setEvents(res.events);
        setSelectedId((cur) => (!selectNewest && res.events.some((e) => e.id === cur) ? cur : res.events[0]?.id ?? null));
        setError(res.events.length ? null : 'No Tesla clips found in that folder.');
    }, []);

    const load = useCallback(async (folder: string | null, selectNewest = false) => {
        if (!folder) return;
        setLoading(true);
        setError(null);
        try {
            applyScan(await window.tcam.scan(folder), selectNewest);
        } catch (err) {
            setError(String(err instanceof Error ? err.message : err));
        } finally {
            setLoading(false);
        }
    }, [applyScan]);

    const clearList = () => {
        setSelectedId(null);
        setEvents([]);
        setRoot(null);
    };

    const refreshLibraryKeys = useCallback(async () => {
        setImportedKeys(new Set(await window.tcam.libraryKeys()));
    }, []);

    // ---------- Names / notes / tags / favourites ----------
    const annotate = useCallback(async (key: string, patch: Annotation) => {
        setAnnotations((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } })); // instant feedback
        const saved = await window.tcam.setAnnotation(key, patch);
        setAnnotations((prev) => {
            const next = { ...prev };
            if (saved) next[key] = saved;
            else delete next[key];
            return next;
        });
    }, []);

    const toggleFavorite = useCallback((ev: TeslaEvent) => annotate(ev.key, { favorite: !annotations[ev.key]?.favorite }), [annotate, annotations]);

    // ---------- Launch: the USB drive if it's plugged in, else the last folder, else the library ----------
    useEffect(() => {
        let alive = true;
        (async () => {
            const [currentDrive, viewedKeys, lib, progress] = await Promise.all([
                window.tcam.currentDrive(),
                window.tcam.getViewed(),
                window.tcam.libraryInfo(),
                window.tcam.importStatus(),
            ]);
            if (!alive) return;
            setViewed(new Set(viewedKeys));
            setLibrary(lib);
            setImportProgress(progress);
            await refreshLibraryKeys(); // also picks up notes stored in the library, so it comes first
            if (!alive) return;
            setAnnotations(await window.tcam.getAnnotations());
            if (currentDrive) {
                setDrive(currentDrive);
                load(currentDrive.teslacam);
            } else {
                const last = await window.tcam.lastFolder();
                if (alive) load(last ?? lib.path);
            }
        })();
        return () => { alive = false; };
    }, [load, refreshLibraryKeys]);

    // ---------- USB drive plugged in / removed ----------
    useEffect(() => {
        const offAdded = window.tcam.onDriveAdded(({ drive: d, scan }) => {
            setDrive(d);
            if (scan) applyScan(scan, true);
            else load(d.teslacam, true);
            showToast(`${d.name} connected`);
        });
        const offRemoved = window.tcam.onDriveRemoved((d) => {
            setDrive((cur) => (cur?.volume === d.volume ? null : cur));
            if (isInside(rootRef.current, d.volume)) clearList();
            if (ejectingRef.current === d.volume) ejectingRef.current = null;
            else showToast(`${d.name} disconnected`);
        });
        return () => { offAdded(); offRemoved(); };
    }, [applyScan, load, showToast]);

    // ---------- Import progress ----------
    useEffect(() => {
        const offProgress = window.tcam.onImportProgress(setImportProgress);
        const offDone = window.tcam.onImportDone((r) => {
            setImportProgress(null);
            refreshLibraryKeys();
            if ('error' in r) return showToast(`Import failed: ${r.error}`);
            const parts = [];
            if (r.imported.length) parts.push(`Imported ${plural(r.imported.length, 'event')}`);
            if (r.skipped.length) parts.push(`${r.skipped.length} already in library`);
            if (r.failed.length) parts.push(`${r.failed.length} failed`);
            if (r.cancelled) parts.push('cancelled');
            showToast(parts.join(' · ') || 'Nothing to import');
            if (r.failed.length) console.warn('Import failures:', r.failed);
            if (sourceRef.current === 'library') load(rootRef.current);
        });
        return () => { offProgress(); offDone(); };
    }, [refreshLibraryKeys, showToast, load]);

    // ---------- Mark events as seen ----------
    useEffect(() => {
        const key = selected?.key;
        if (!key || viewed.has(key)) return;
        window.tcam.markViewed(key);
        setViewed((prev) => new Set(prev).add(key));
    }, [selected?.key, viewed]);

    // ---------- Actions ----------
    const openFolder = async () => load(await window.tcam.pickFolder());

    const importEvents = (list: TeslaEvent[]) => {
        if (!list.length) return showToast('Nothing new to import');
        setImportProgress({ eventsTotal: list.length, eventsDone: 0, bytesTotal: 0, bytesDone: 0, current: '' });
        window.tcam.importEvents(list);
    };

    const importFromFolder = async () => {
        const res = await window.tcam.pickImportFolder();
        if (!res) return;
        const list = res.events.filter((e) => e.kind !== 'recent' && !importedKeys.has(e.key));
        if (!list.length) return showToast('Nothing new to import from that folder');
        if (window.confirm(`Import ${plural(list.length, 'event')} from\n${res.root}\ninto your library?`)) importEvents(list);
    };

    const eject = async () => {
        if (!drive) return;
        const d = drive;
        ejectingRef.current = d.volume;
        showToast(`Ejecting ${d.name}…`);
        clearList(); // unload the player and list first, so nothing on the drive is in use
        await new Promise((resolve) => setTimeout(resolve, 300));
        const res = await window.tcam.eject(d.volume);
        if (res.ok) {
            showToast(`${d.name} ejected, safe to unplug`);
        } else {
            ejectingRef.current = null;
            await load(d.teslacam);
            showToast(`Couldn't eject ${d.name}: ${res.error}`);
        }
    };

    const changeLibraryLocation = async () => {
        const p = await window.tcam.chooseLibrary();
        if (!p) return;
        setLibrary((l) => l && { ...l, path: p });
        await refreshLibraryKeys();
        setAnnotations(await window.tcam.getAnnotations());
        if (source === 'library') load(p);
    };

    const toggleAutoImport = async (on: boolean) => {
        await window.tcam.setAutoImport(on);
        setLibrary((l) => l && { ...l, autoImport: on });
    };

    const toggleDetails = useCallback(() => {
        setDetailsOpen((open) => { saveFlag('detailsOpen', !open); return !open; });
    }, []);

    const onDrop = (e: DragEvent) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0];
        if (file) load(window.tcam.pathForFile(file));
    };

    // ---------- The list ----------
    const counts = useMemo(() => countByFilter(events, { annotations, summaries }), [events, annotations, summaries]);
    const visible = useMemo(
        () => visibleEvents(events, { filter, tag, query, sort }, { annotations, summaries }),
        [events, annotations, summaries, filter, tag, query, sort],
    );
    const groups = useMemo(() => groupByDay(visible, sort), [visible, sort]);
    const tagsHere = useMemo(() => tagCounts(events, annotations), [events, annotations]);
    const allTags = useMemo(
        () => [...new Set(Object.values(annotations).flatMap((a) => a.tags ?? []))].sort((a, b) => a.localeCompare(b)),
        [annotations],
    );
    const newToImport = useMemo(
        () => (source === 'library' ? [] : events.filter((e) => isImportable(e.kind) && !importedKeys.has(e.key))),
        [events, importedKeys, source],
    );

    // ---------- Keyboard: ↑/↓ events, ⌘F / Ctrl+F search, F favourite, I details ----------
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (commandKey(e) && ['1', '2', '3'].includes(e.key)) {
                e.preventDefault();
                setView(VIEWS[Number(e.key) - 1].id);
                return;
            }
            if (commandKey(e) && e.key.toLowerCase() === 'f') {
                e.preventDefault();
                searchRef.current?.focus();
                searchRef.current?.select();
                return;
            }
            if ((e.target as HTMLElement).closest?.('input, textarea, select') || settingsOpen || e.metaKey || e.ctrlKey) return;
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                const i = visible.findIndex((v) => v.id === selectedId);
                const next = visible[Math.max(0, Math.min(visible.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
                if (next) setSelectedId(next.id);
            } else if (e.key === 'f' && selected) {
                toggleFavorite(selected);
            } else if (e.key === 'i' && selected) {
                toggleDetails();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [visible, selectedId, selected, settingsOpen, toggleFavorite, toggleDetails]);

    // ---------- Render ----------
    const selectedAnnotation = selected ? annotations[selected.key] : undefined;
    const emptyText = source === 'library'
        ? 'Your library is empty. Import events from your USB drive, or use “Import from folder…” below.'
        : error ?? 'Plug in your TeslaCam drive, or choose a folder to get started.';
    const filtering = !!query || !!tag || filter !== 'all';

    const headerButtons = selected && (
        <>
            <button onClick={() => toggleFavorite(selected)} className={`btn ${selectedAnnotation?.favorite ? 'border-blink/50 text-blink' : ''}`} title="Favourite (F)">
                {selectedAnnotation?.favorite ? '★' : '☆'}
            </button>
            <button onClick={toggleDetails} className={`btn ${detailsOpen ? 'bg-ink-700 text-white' : ''}`} title="Details (I)">Details</button>
            {source !== 'library' && (importedKeys.has(selected.key)
                ? <span className="btn cursor-default border-go/40 text-go">✓ In library</span>
                : <button className="btn disabled:opacity-40" disabled={!!importProgress} onClick={() => importEvents([selected])}>Import to Library</button>)}
        </>
    );

    return (
        <div
            className="flex h-full"
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
            onDrop={onDrop}
        >
            {/* ---------- Sidebar ---------- */}
            <aside className="flex w-80 shrink-0 flex-col border-r border-ink-700 bg-ink-900">
                {/* Title bar (on macOS, leaves room for the window buttons at the top left) */}
                <div className={`drag flex h-12 items-center justify-end gap-1 pr-3 ${isMac ? 'pl-20' : 'pl-3'}`}>
                    <button onClick={() => setSettingsOpen(true)} title="Settings" className="no-drag rounded-md px-2 py-1 text-sm text-ink-300 hover:bg-ink-800">⚙</button>
                    <button onClick={() => load(root)} disabled={!root || loading} title="Rescan" className="no-drag rounded-md px-2 py-1 text-sm text-ink-300 hover:bg-ink-800 disabled:opacity-40">↻</button>
                    <button onClick={openFolder} className="no-drag ml-1 rounded-md bg-ink-800 px-3 py-1 text-xs font-medium text-white hover:bg-ink-700">Open Folder…</button>
                </div>

                {library && (
                    <SourceTabs
                        source={source}
                        drive={drive}
                        root={root}
                        onLibrary={() => load(library.path)}
                        onDrive={() => drive && load(drive.teslacam, true)}
                    />
                )}

                {/* Search */}
                <div className="relative mx-3 mb-2">
                    <input
                        ref={searchRef}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur(); } }}
                        placeholder={`Search names, notes, tags, places…  ${shortcut('F')}`}
                        className="w-full rounded-md border border-ink-700 bg-ink-950 py-1.5 pl-8 pr-7 text-xs text-white outline-none placeholder:text-ink-500 focus:border-accent"
                    />
                    <svg width="13" height="13" viewBox="0 0 16 16" className="pointer-events-none absolute left-2.5 top-2 text-ink-500">
                        <path d="M7 1a6 6 0 0 1 4.7 9.7l3 3-1 1-3-3A6 6 0 1 1 7 1zm0 2a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" fill="currentColor" />
                    </svg>
                    {query && <button onClick={() => setQuery('')} className="absolute right-2 top-1 text-sm text-ink-500 hover:text-white">×</button>}
                </div>

                {/* Filters */}
                <div className="flex gap-1 px-3 pb-2">
                    {FILTERS.map((f) => (
                        <button
                            key={f.id}
                            onClick={() => setFilter(f.id)}
                            title={'title' in f ? f.title : undefined}
                            className={`flex-1 rounded-md px-1.5 py-1.5 text-xs font-medium transition ${
                                filter === f.id ? 'bg-ink-700 text-white' : 'text-ink-500 hover:bg-ink-800 hover:text-ink-300'
                            } ${f.id === 'fav' && filter === f.id ? 'text-blink' : ''}`}
                        >
                            {f.label}
                            <span className="ml-1 text-[10px] opacity-60">{counts[f.id]}</span>
                        </button>
                    ))}
                </div>

                {/* Sort + tags */}
                <div className="flex items-center gap-2 px-3 pb-2">
                    <select
                        value={sort}
                        onChange={(e) => { setSort(e.target.value as Sort); savePref('sort', e.target.value); }}
                        className="rounded-md bg-ink-800 px-2 py-1 text-[11px] text-ink-300 outline-none"
                    >
                        {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                    {filtering && <span className="ml-auto text-[11px] text-ink-500">{plural(visible.length, 'result')}</span>}
                </div>
                {tagsHere.length > 0 && (
                    <div className="flex gap-1.5 overflow-x-auto px-3 pb-2">
                        {tagsHere.map(([t, n]) => (
                            <button
                                key={t}
                                onClick={() => setTag((cur) => (cur === t ? null : t))}
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] transition ${
                                    tag === t ? 'bg-accent text-white' : 'bg-ink-800 text-ink-300 hover:bg-ink-700'
                                }`}
                            >
                                #{t} <span className="opacity-60">{n}</span>
                            </button>
                        ))}
                    </div>
                )}

                {/* Events */}
                <div className="flex-1 overflow-y-auto px-2 pb-4">
                    {loading && <p className="px-3 py-6 text-center text-sm text-ink-500">Scanning…</p>}
                    {!loading && !events.length && <p className="px-3 py-6 text-center text-sm text-ink-500">{emptyText}</p>}
                    {!loading && events.length > 0 && !visible.length && <p className="px-3 py-6 text-center text-sm text-ink-500">No events match.</p>}
                    {groups.map((g) => (
                        <section key={g.heading} className="mb-2">
                            <h3 className="sticky top-0 z-10 bg-ink-900 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500">{g.heading}</h3>
                            {g.events.map((ev) => (
                                <EventRow
                                    key={ev.id}
                                    event={ev}
                                    annotation={annotations[ev.key]}
                                    summary={summaries[ev.key]}
                                    active={ev.id === selectedId}
                                    isNew={isImportable(ev.kind) && !viewed.has(ev.key)}
                                    inLibrary={source !== 'library' && importedKeys.has(ev.key)}
                                    showDate={sort === 'longest'}
                                    onClick={() => { setSelectedId(ev.id); setView('player'); }}
                                    onToggleFavorite={() => toggleFavorite(ev)}
                                />
                            ))}
                        </section>
                    ))}
                </div>

                {/* Footer */}
                <UpdateBanner />
                {importProgress && <ImportProgress progress={importProgress} onCancel={() => window.tcam.cancelImport()} />}
                {!importProgress && newToImport.length > 0 && (
                    <button
                        onClick={() => importEvents(newToImport)}
                        className="mx-3 mb-2 rounded-md bg-accent/15 px-3 py-2 text-xs font-medium text-accent hover:bg-accent/25"
                    >
                        Import {plural(newToImport.length, 'new event')} to Library
                    </button>
                )}
                {source === 'drive' && drive && (
                    <div className="flex items-center gap-2 border-t border-ink-700 px-3 py-2">
                        <UsbIcon />
                        <span className="min-w-0 flex-1 truncate text-xs text-white" title={drive.volume}>{drive.name}</span>
                        {isMac && ( // ejecting is macOS-only; elsewhere use the system's "safely remove"
                            <button onClick={eject} disabled={!!importProgress} className="btn py-1 disabled:opacity-40" title="Eject so it's safe to unplug">⏏ Eject</button>
                        )}
                    </div>
                )}
                {source === 'library' && library && (
                    <div className="flex items-center gap-2 border-t border-ink-700 px-3 py-2">
                        <button onClick={() => window.tcam.reveal(library.path)} className="min-w-0 flex-1 truncate text-left text-[11px] text-ink-500 hover:text-ink-300" title={library.path}>
                            {library.path}
                        </button>
                        <button onClick={importFromFolder} disabled={!!importProgress} className="btn py-1 disabled:opacity-40">Import from folder…</button>
                    </div>
                )}
                {source === 'folder' && (
                    <div className="truncate border-t border-ink-700 px-4 py-2 text-[11px] text-ink-500" title={root ?? ''}>{root}</div>
                )}
            </aside>

            {/* ---------- Main area ---------- */}
            <main className="relative flex min-w-0 flex-1 flex-col">
                <div className="drag flex h-12 shrink-0 items-center px-4">
                    <div className="no-drag flex gap-0.5 rounded-lg bg-ink-900 p-0.5">
                        {VIEWS.map((v, i) => (
                            <button
                                key={v.id}
                                onClick={() => setView(v.id)}
                                title={shortcut(String(i + 1))}
                                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                                    view === v.id ? 'bg-ink-700 text-white' : 'text-ink-500 hover:text-ink-300'
                                }`}
                            >
                                {v.label}
                            </button>
                        ))}
                    </div>
                </div>
                <div className="flex min-h-0 flex-1">
                    <div className="flex min-w-0 flex-1 flex-col">
                        {view === 'map' && (
                            <EventsMap
                                events={visible}
                                summaries={summaries}
                                selectedId={selectedId}
                                onOpen={(id) => { setSelectedId(id); setView('player'); }}
                            />
                        )}
                        {view === 'journal' && <DriveJournal events={visible} summaries={summaries} />}
                        {view === 'player' && (selected ? (
                            <Player key={selected.id} event={selected} annotation={selectedAnnotation} headerButtons={headerButtons} onPlayingChange={setPlaying} />
                        ) : (
                            <EmptyState text={emptyText} onOpen={openFolder} />
                        ))}
                    </div>
                    {view === 'player' && selected && detailsOpen && (
                        <DetailsPanel
                            key={selected.key}
                            event={selected}
                            annotation={selectedAnnotation}
                            allTags={allTags}
                            inLibrary={source === 'library' || importedKeys.has(selected.key)}
                            onChange={(patch) => annotate(selected.key, patch)}
                            onClose={toggleDetails}
                        />
                    )}
                </div>

                {toast && (
                    <div className={`pointer-events-none absolute right-4 z-20 rounded-lg ${isMac ? 'top-3' : 'top-14'} border border-ink-700 bg-ink-800 px-3 py-2 text-xs text-white shadow-lg`}>{toast}</div>
                )}
                {dragging && (
                    <div className="pointer-events-none absolute inset-3 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-accent/10 text-lg font-medium text-white">
                        Drop your TeslaCam folder
                    </div>
                )}
            </main>

            {settingsOpen && library && (
                <LibrarySettings
                    library={library}
                    onChangeLocation={changeLibraryLocation}
                    onToggleAutoImport={toggleAutoImport}
                    onClose={() => setSettingsOpen(false)}
                />
            )}
        </div>
    );
}

function EmptyState({ text, onOpen }: { text: string; onOpen: () => void }) {
    return (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <p className="max-w-sm text-sm text-ink-500">{text}</p>
            <button onClick={onOpen} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:brightness-110">
                Open TeslaCam Folder…
            </button>
        </div>
    );
}

function UsbIcon() {
    return (
        <svg width="14" height="14" viewBox="0 0 16 16" className="shrink-0 text-ink-300">
            <path d="M5 1h6v5h1a1 1 0 0 1 1 1v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a1 1 0 0 1 1-1h1V1zm1.5 1.5v1.5h1V2.5h-1zm2 0v1.5h1V2.5h-1z" fill="currentColor" />
        </svg>
    );
}
