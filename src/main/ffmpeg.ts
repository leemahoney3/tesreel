// ffmpeg, used for clip export and timeline thumbnails.
import { app } from 'electron';
import { execFile } from 'node:child_process';
import path from 'node:path';
import type { ExportCapabilities } from '../shared/types.js';

/**
 * Path to the binary. Packaged apps carry the build for their own platform in resources/ffmpeg
 * (see scripts/fetch-ffmpeg.mjs); during development it's the one ffmpeg-static installed.
 */
export const ffmpegPath = app.isPackaged
    ? path.join(process.resourcesPath, 'ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
    : String((await import('ffmpeg-static')).default ?? '');

/** Run ffmpeg to completion; resolves with its stdout */
export function runFfmpeg(args: string[]): Promise<string> {
    return new Promise((resolve, reject) =>
        execFile(ffmpegPath, args, { maxBuffer: 20e6 }, (err, stdout) => (err ? reject(err) : resolve(stdout))),
    );
}

let capabilities: Promise<ExportCapabilities> | null = null;

/** What this ffmpeg build supports: text overlays (libass) and the best available H.264 encoder */
export function ffmpegCapabilities(): Promise<ExportCapabilities> {
    capabilities ??= (async (): Promise<ExportCapabilities> => {
        try {
            const [filters, encoders] = await Promise.all([
                runFfmpeg(['-hide_banner', '-filters']),
                runFfmpeg(['-hide_banner', '-encoders']),
            ]);
            return {
                available: true,
                overlay: /^\s*\S+\s+ass\s/m.test(filters),
                encoder: encoders.includes('h264_videotoolbox') ? 'h264_videotoolbox' : encoders.includes('libx264') ? 'libx264' : 'mpeg4',
            };
        } catch (err) {
            return { available: false, error: err instanceof Error ? err.message : String(err) };
        }
    })();
    return capabilities;
}
