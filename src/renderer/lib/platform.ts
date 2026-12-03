// Small differences between macOS, Windows and Linux in the UI.

export const isMac = window.tcam.platform === 'darwin';
export const isWindows = window.tcam.platform === 'win32';

/** Label for revealing a file in the system file manager */
export const revealLabel = isMac ? 'Show in Finder' : 'Show in folder';

/** How to write a Cmd (macOS) / Ctrl (Windows, Linux) shortcut, e.g. shortcut('F') */
export const shortcut = (key: string) => (isMac ? `⌘${key}` : `Ctrl+${key}`);

/** Is the platform's command key (Cmd on macOS, Ctrl elsewhere) held for this event? */
export const commandKey = (e: KeyboardEvent) => (isMac ? e.metaKey : e.ctrlKey);

const SEP = isWindows ? '\\' : '/';

/** Last part of a path: "/a/b/c.mp4" → "c.mp4" (both separators, so Windows paths work too) */
export const basename = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** Is path p the folder dir, or inside it? */
export function isInside(p: string | null | undefined, dir: string | null | undefined): boolean {
    if (!p || !dir) return false;
    return p === dir || p.startsWith(dir.endsWith(SEP) ? dir : dir + SEP);
}
