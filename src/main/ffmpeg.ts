// The ffmpeg binary bundled by ffmpeg-static, used for clip export and timeline thumbnails.
import ffmpegStatic from 'ffmpeg-static';
import { execFile } from 'node:child_process';
import type { ExportCapabilities } from '../shared/types.js';

/** Path to the binary (inside a packaged app it must live outside any .asar archive) */
export const ffmpegPath = String(ffmpegStatic ?? '').replace('app.asar', 'app.asar.unpacked');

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
