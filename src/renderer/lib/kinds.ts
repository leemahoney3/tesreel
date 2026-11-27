// How each kind of event is labelled in the UI.
import type { EventKind } from '../../shared/types';

export const KIND_BADGE: Record<EventKind, { label: string; className: string }> = {
    sentry: { label: 'Sentry', className: 'bg-sentry/15 text-sentry' },
    saved: { label: 'Saved', className: 'bg-accent/15 text-accent' },
    recent: { label: 'Recent', className: 'bg-ink-700 text-ink-300' },
    track: { label: 'Track', className: 'bg-go/15 text-go' },
    other: { label: 'Other', className: 'bg-ink-700 text-ink-300' },
};

/** Sentry and Saved events get "new" dots and are offered for import; Recent drives can still be imported by hand */
export const isImportable = (kind: EventKind) => kind === 'sentry' || kind === 'saved';
