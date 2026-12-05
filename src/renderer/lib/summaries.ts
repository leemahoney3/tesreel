// Highlights + trip stats for every event in the list (computed and cached by the main process).
import { useEffect, useRef, useState } from 'react';
import type { EventSummary } from '../../shared/analysis';
import type { TeslaEvent } from '../../shared/types';

const BACKGROUND_DELAY = 1500; // ms: let the cached pass and the player settle first

/**
 * 1. Whatever is already cached on disk, straight away.
 * 2. The selected event next.
 * 3. Everything else, one at a time, in the background. The main process holds off while video plays.
 */
export function useEventSummaries(events: TeslaEvent[], selected: TeslaEvent | null, playing: boolean) {
    const [summaries, setSummaries] = useState<Record<string, EventSummary>>({});
    const summariesRef = useRef(summaries);
    summariesRef.current = summaries;
    const add = (key: string, summary: EventSummary | null) => {
        if (summary) setSummaries((prev) => ({ ...prev, [key]: summary }));
    };

    useEffect(() => {
        if (!events.length) return;
        let alive = true;
        window.tcam.cachedSummaries(events).then((found) => { if (alive) setSummaries((prev) => ({ ...prev, ...found })); });
        return () => { alive = false; };
    }, [events]);

    useEffect(() => {
        if (!selected || summariesRef.current[selected.key]) return;
        let alive = true;
        window.tcam.eventSummary(selected).then((s) => { if (alive) add(selected.key, s); });
        return () => { alive = false; };
    }, [selected]);

    useEffect(() => {
        if (!events.length) return;
        let cancelled = false;
        (async () => {
            await new Promise((resolve) => setTimeout(resolve, BACKGROUND_DELAY));
            for (const ev of events) {
                if (cancelled) return;
                if (summariesRef.current[ev.key]) continue;
                const summary = await window.tcam.eventSummary(ev).catch(() => null);
                if (!cancelled) add(ev.key, summary);
            }
        })();
        return () => { cancelled = true; };
    }, [events]);

    useEffect(() => { window.tcam.pauseBackgroundWork(playing); }, [playing]);

    return summaries;
}
