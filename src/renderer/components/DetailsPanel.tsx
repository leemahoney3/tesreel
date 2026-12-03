// Right-hand panel: favourite, name, tags and notes for an event, plus its details.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fmtClock, fmtDay } from '../../shared/format';
import { CAMERA_LABELS, reasonLabel } from '../../shared/tesla';
import type { Annotation, TeslaEvent } from '../../shared/types';
import { KIND_BADGE } from '../lib/kinds';
import { revealLabel } from '../lib/platform';

const SAVE_DELAY = 500; // ms after typing stops

interface Props {
    event: TeslaEvent;
    annotation: Annotation | undefined;
    allTags: string[];    // every tag used so far, for suggestions
    inLibrary: boolean;
    onChange: (patch: Annotation) => void;
    onClose: () => void;
}

export default function DetailsPanel({ event, annotation = {}, allTags, inLibrary, onChange, onClose }: Props) {
    const tags = annotation.tags ?? [];
    const [name, setName] = useState(annotation.name ?? '');
    const [notes, setNotes] = useState(annotation.notes ?? '');
    const [tagInput, setTagInput] = useState('');
    const save = useDebouncedSave(onChange);

    const addTag = (raw: string) => {
        const tag = raw.trim().replace(/^#/, '');
        setTagInput('');
        if (tag && !tags.some((t) => t.toLowerCase() === tag.toLowerCase())) onChange({ tags: [...tags, tag] });
    };
    const removeTag = (tag: string) => onChange({ tags: tags.filter((t) => t !== tag) });

    const suggestions = allTags.filter((t) => !tags.some((x) => x.toLowerCase() === t.toLowerCase()));
    const badge = KIND_BADGE[event.kind];
    const where = [event.meta?.street, event.meta?.city].filter(Boolean).join(', ');
    const anyFile = Object.values(event.segments[0].files)[0];

    return (
        <aside className="flex w-80 shrink-0 flex-col border-l border-ink-700 bg-ink-900">
            <div className="flex items-center justify-between px-4 pb-3">
                <h2 className="text-sm font-semibold text-white">Details</h2>
                <button onClick={onClose} className="rounded px-1.5 text-ink-500 hover:bg-ink-800 hover:text-white" title="Close (I)">✕</button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-6">
                <button
                    onClick={() => onChange({ favorite: !annotation.favorite })}
                    className={`flex w-full items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition ${
                        annotation.favorite ? 'border-blink/50 bg-blink/10 text-blink' : 'border-ink-700 text-ink-300 hover:bg-ink-800'
                    }`}
                >
                    {annotation.favorite ? '★ Favourite' : '☆ Add to favourites'}
                </button>

                <Field label="Name">
                    <input
                        value={name}
                        onChange={(e) => { setName(e.target.value); save.queue({ name: e.target.value }); }}
                        onBlur={save.flush}
                        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                        placeholder={reasonLabel(event.meta?.reason) ?? 'Name this event'}
                        className="w-full rounded-md border border-ink-700 bg-ink-950 px-3 py-2 text-sm text-white outline-none placeholder:text-ink-500 focus:border-accent"
                    />
                </Field>

                <Field label="Tags">
                    <div className="flex flex-wrap gap-1.5 rounded-md border border-ink-700 bg-ink-950 p-2 focus-within:border-accent">
                        {tags.map((t) => (
                            <span key={t} className="flex items-center gap-1 rounded bg-accent/15 px-2 py-0.5 text-xs text-accent">
                                #{t}
                                <button onClick={() => removeTag(t)} className="text-accent/60 hover:text-white" title="Remove tag">×</button>
                            </span>
                        ))}
                        <input
                            value={tagInput}
                            list="tag-suggestions"
                            onChange={(e) => {
                                const v = e.target.value;
                                if (v.endsWith(',')) addTag(v.slice(0, -1));
                                else setTagInput(v);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') { e.preventDefault(); addTag(tagInput); }
                                else if (e.key === 'Backspace' && !tagInput && tags.length) removeTag(tags[tags.length - 1]);
                            }}
                            onBlur={() => tagInput && addTag(tagInput)}
                            placeholder={tags.length ? '' : 'e.g. insurance, keyed'}
                            className="min-w-[80px] flex-1 bg-transparent text-sm text-white outline-none placeholder:text-ink-500"
                        />
                        <datalist id="tag-suggestions">
                            {suggestions.map((t) => <option key={t} value={t} />)}
                        </datalist>
                    </div>
                </Field>

                <Field label="Notes">
                    <textarea
                        value={notes}
                        onChange={(e) => { setNotes(e.target.value); save.queue({ notes: e.target.value }); }}
                        onBlur={save.flush}
                        rows={7}
                        placeholder="What happened, reference numbers, who you sent it to…"
                        className="w-full resize-y rounded-md border border-ink-700 bg-ink-950 px-3 py-2 text-sm leading-relaxed text-white outline-none placeholder:text-ink-500 focus:border-accent"
                    />
                </Field>

                <Field label="Event">
                    <dl className="space-y-1.5 text-xs">
                        <Info label="Date">{fmtDay(event.start)}</Info>
                        <Info label="Time">{fmtClock(event.start)}</Info>
                        <Info label="Type">
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${badge.className}`}>{badge.label}</span>
                        </Info>
                        {event.meta?.reason && <Info label="Reason">{reasonLabel(event.meta.reason)}</Info>}
                        {where && <Info label="Location">{where}</Info>}
                        <Info label="Length">{event.segments.length} min</Info>
                        <Info label="Cameras">{event.cameras.map((c) => CAMERA_LABELS[c]).join(', ')}</Info>
                        <Info label="Library">{inLibrary ? <span className="text-go">✓ Imported</span> : 'Not imported'}</Info>
                    </dl>
                    {anyFile && <button onClick={() => window.tcam.reveal(anyFile)} className="btn mt-3 w-full">{revealLabel}</button>}
                </Field>
            </div>
        </aside>
    );
}

/** Batches typing into one save shortly after it stops; anything pending is saved on blur and on unmount */
function useDebouncedSave(onChange: (patch: Annotation) => void) {
    const pending = useRef<Annotation | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const flush = () => {
        clearTimeout(timer.current);
        if (pending.current) onChangeRef.current(pending.current);
        pending.current = null;
    };
    const queue = (patch: Annotation) => {
        pending.current = { ...pending.current, ...patch };
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, SAVE_DELAY);
    };

    useEffect(() => flush, []);
    return { queue, flush };
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500">{label}</div>
            {children}
        </div>
    );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex gap-3">
            <dt className="w-16 shrink-0 text-ink-500">{label}</dt>
            <dd className="min-w-0 flex-1 text-ink-300">{children}</dd>
        </div>
    );
}
