// Timeline hover previews: one JPEG strip per clip (a frame every 2 s, side by side), cached on disk.
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { THUMB_COLUMNS, THUMB_INTERVAL, THUMB_WIDTH } from '../shared/thumbnails.js';
import { ffmpegPath } from './ffmpeg.js';
import { userDataPath } from './paths.js';

export class Thumbnailer {
    private memo = new Map<string, Promise<string | null>>(); // clip → strip path (de-duplicates requests)
    private queue: Promise<unknown> = Promise.resolve();       // one ffmpeg at a time
    private proc: ChildProcess | null = null;

    constructor(private readonly dir: string) {}

    /** Path of the strip for a clip, generating it if needed. Null if it couldn't be made. */
    get(filePath: string): Promise<string | null> {
        let result = this.memo.get(filePath);
        if (!result) {
            result = this.find(filePath);
            this.memo.set(filePath, result);
            result.then((r) => { if (!r) this.memo.delete(filePath); }); // allow a retry later
        }
        return result;
    }

    /** Stop the clip being processed (e.g. before ejecting a drive) */
    stop(): void {
        this.proc?.kill('SIGKILL');
    }

    private async find(filePath: string): Promise<string | null> {
        let size: number;
        try { size = (await fs.promises.stat(filePath)).size; } catch { return null; }
        // Keyed by file name + size, so strips made from the USB drive are reused after import
        const id = crypto.createHash('sha1').update(`${path.basename(filePath)}|${size}|v1`).digest('hex');
        const out = path.join(this.dir, `${id}.jpg`);
        if (fs.existsSync(out)) return out;

        const job = this.queue.then(() => this.generate(filePath, out));
        this.queue = job;
        return job;
    }

    private generate(filePath: string, out: string): Promise<string | null> {
        if (fs.existsSync(out)) return Promise.resolve(out);
        fs.mkdirSync(this.dir, { recursive: true });
        const tmp = out.replace(/\.jpg$/, '.tmp.jpg');

        return new Promise((resolve) => {
            const proc = spawn(ffmpegPath, [
                '-hide_banner', '-loglevel', 'error',
                '-skip_frame', 'nokey', // decode keyframes only: much faster
                '-i', filePath,
                '-vf', `fps=1/${THUMB_INTERVAL},scale=${THUMB_WIDTH}:-2,tile=${THUMB_COLUMNS}x1`,
                '-frames:v', '1', '-q:v', '6', '-y', tmp,
            ]);
            this.proc = proc;
            proc.on('close', (code) => {
                this.proc = null;
                if (code === 0 && fs.existsSync(tmp)) {
                    fs.renameSync(tmp, out);
                    resolve(out);
                } else {
                    fs.rmSync(tmp, { force: true });
                    resolve(null);
                }
            });
            proc.on('error', () => {
                this.proc = null;
                resolve(null);
            });
        });
    }
}

export const thumbnails = new Thumbnailer(userDataPath('thumb-cache'));
