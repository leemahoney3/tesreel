// Timeline hover thumbnails for each minute of an event.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Segment } from '../../shared/types';

/** Strip image path per minute. Generated only while paused (current minute first), so playback keeps the disk. */
export function useThumbnails(segments: Segment[], currentSeg: number, playing: boolean): Record<number, string> {
    const [strips, setStrips] = useState<Record<number, string>>({});
    const requested = useRef(new Set<number>());
    const playingRef = useRef(playing);
    playingRef.current = playing;

    const load = useCallback(async (i: number) => {
        if (i < 0 || i >= segments.length || requested.current.has(i)) return;
        const file = segments[i].files.front ?? Object.values(segments[i].files)[0];
        if (!file) return;
        requested.current.add(i);
        const strip = await window.tcam.thumbnails(file).catch(() => null);
        if (strip) setStrips((s) => ({ ...s, [i]: strip }));
        else requested.current.delete(i); // couldn't make it now: try again later
    }, [segments]);

    useEffect(() => {
        if (playing) return;
        let cancelled = false;
        (async () => {
            await load(currentSeg);
            for (let i = 0; i < segments.length && !cancelled && !playingRef.current; i++) await load(i);
        })();
        return () => { cancelled = true; };
    }, [segments, load, playing, currentSeg]);

    return strips;
}
