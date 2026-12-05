// Make an incident report (PDF) about the moment at the playhead (built by src/main/report.ts).
import { useState } from 'react';
import { fmtClock, fmtDate } from '../../shared/format';
import type { ReportOptions, ReportResult } from '../../shared/types';
import { basename, revealLabel } from '../lib/platform';
import Modal from './Modal';

interface Props {
    moment: number;             // naive ms of the playhead
    hasMap: boolean;            // the map is open, so it can be included
    hasNotes: boolean;
    /** Gathers everything for the chosen options (map picture, telemetry, notes) */
    build: (include: { map: boolean; notes: boolean }) => Promise<ReportOptions>;
    onClose: () => void;
}

export default function ReportDialog({ moment, hasMap, hasNotes, build, onClose }: Props) {
    const [map, setMap] = useState(hasMap);
    const [notes, setNotes] = useState(hasNotes);
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<ReportResult | null>(null);

    const create = async () => {
        setBusy(true);
        setResult(null);
        const res = await window.tcam.createReport(await build({ map, notes }));
        setBusy(false);
        if (!('cancelled' in res)) setResult(res);
    };

    return (
        <Modal title="Incident report" width={460} locked={busy} onClose={onClose}>
            <p className="mb-4 text-sm text-ink-300">
                A PDF about the moment at <span className="font-mono text-white">{fmtClock(moment)}</span> on{' '}
                {fmtDate(moment)}: every camera's view, what the car was doing, where it was, and the original file names.
                Move the playhead first to choose a different moment.
            </p>

            <Option checked={map} disabled={!hasMap || busy} onChange={setMap} label="Include the map"
                hint={hasMap ? 'As it looks now: zoom or move it first if you like.' : 'Open the map (M) to include it.'} />
            <Option checked={notes} disabled={!hasNotes || busy} onChange={setNotes} label="Include notes and tags"
                hint={hasNotes ? 'From the Details panel.' : 'This event has no notes.'} />

            {result && 'ok' in result && <p className="mb-4 rounded-md bg-go/10 p-3 text-xs text-go">Saved {basename(result.path)}</p>}
            {result && 'error' in result && <p className="mb-4 rounded-md bg-sentry/10 p-3 text-xs text-sentry">{result.error}</p>}

            <div className="flex justify-end gap-2">
                {result && 'ok' in result && <button onClick={() => window.tcam.reveal(result.path)} className="btn">{revealLabel}</button>}
                <button onClick={onClose} disabled={busy} className="btn">Close</button>
                <button onClick={create} disabled={busy} className="rounded-md bg-accent px-4 py-1.5 text-sm font-medium text-white hover:brightness-110 disabled:opacity-40">
                    {busy ? 'Making PDF…' : 'Create PDF…'}
                </button>
            </div>
        </Modal>
    );
}

function Option({ checked, disabled, onChange, label, hint }: {
    checked: boolean; disabled: boolean; onChange: (on: boolean) => void; label: string; hint: string;
}) {
    return (
        <label className={`mb-4 flex items-start gap-3 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={checked && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-accent" />
            <span>
                <span className="block text-sm text-white">{label}</span>
                <span className="block text-xs text-ink-500">{hint}</span>
            </span>
        </label>
    );
}

export const reportFileName = (eventStart: number, moment: number, name?: string) =>
    `TesReel report ${fmtDate(eventStart)} ${fmtClock(moment).replace(/:/g, '-')}${name ? ` - ${name.replace(/[/\\:*?"<>|]/g, '')}` : ''}`;
