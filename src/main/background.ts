// Background work (event summaries, Sentry movement scans) holds off while video plays, so it doesn't
// compete with playback for the disk. That matters most when reading from the USB drive.

let paused = false;
let waiting: (() => void)[] = [];

export function pauseBackgroundWork(pause: boolean): void {
    paused = pause;
    if (!paused) {
        waiting.forEach((resume) => resume());
        waiting = [];
    }
}

/** Resolves straight away, or when playback stops */
export const untilResumed = () => (paused ? new Promise<void>((resume) => waiting.push(resume)) : Promise.resolve());
