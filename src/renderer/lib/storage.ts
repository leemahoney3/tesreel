// Small UI preferences kept in localStorage (map size, sort order…). Never throws.

export function loadPref<T extends string>(key: string, fallback: T): T {
    try {
        return (localStorage.getItem(key) as T | null) ?? fallback;
    } catch {
        return fallback;
    }
}

export function savePref(key: string, value: string): void {
    try {
        localStorage.setItem(key, value);
    } catch {
        // storage unavailable: the preference just isn't remembered
    }
}

export const loadFlag = (key: string, fallback: boolean) => loadPref(key, fallback ? '1' : '0') === '1';
export const saveFlag = (key: string, on: boolean) => savePref(key, on ? '1' : '0');
