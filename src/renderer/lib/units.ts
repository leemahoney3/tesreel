// km/h or mph, shared by every component that shows a speed or distance, and remembered between launches.
import { useSyncExternalStore } from 'react';
import type { Units } from '../../shared/types';
import { loadPref, savePref } from './storage';

let units: Units = loadPref<Units>('units', 'kmh');
const listeners = new Set<() => void>();

export function setUnits(next: Units): void {
    units = next;
    savePref('units', next);
    listeners.forEach((notify) => notify());
}

export function getUnits(): Units {
    return units;
}

export function useUnits(): Units {
    return useSyncExternalStore(
        (notify) => { listeners.add(notify); return () => listeners.delete(notify); },
        getUnits,
    );
}
