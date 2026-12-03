// tcam://local/<encoded path> serves local files to the renderer, with HTTP range support so
// <video> can seek. Open file streams are tracked so they can be closed before a drive is ejected.
import { protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

export const SCHEME = 'tcam';

const MIME: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.json': 'application/json',
};

const openStreams = new Set<fs.ReadStream>();

/** Must run before the app is ready */
export function registerScheme(): void {
    protocol.registerSchemesAsPrivileged([
        { scheme: SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, bypassCSP: true } },
    ]);
}

/** Must run after the app is ready */
export function handleFileProtocol(): void {
    protocol.handle(SCHEME, serveFile);
}

/** Close every stream reading from a volume (before ejecting it) */
export function closeStreamsOn(volume: string): void {
    const prefix = volume.endsWith(path.sep) ? volume : volume + path.sep;
    for (const s of openStreams) if (String(s.path).startsWith(prefix)) s.destroy();
}

async function serveFile(request: Request): Promise<Response> {
    const filePath = decodeURIComponent(new URL(request.url).pathname.slice(1));
    let size: number;
    try {
        size = (await fs.promises.stat(filePath)).size;
    } catch {
        return new Response('Not found', { status: 404 });
    }
    const type = MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';

    const range = request.headers.get('range');
    if (!range) {
        return new Response(stream(filePath), {
            status: 200,
            headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' },
        });
    }

    // "bytes=START-END" (either end may be missing)
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m?.[1] ? Number(m[1]) : 0;
    const end = Math.min(m?.[2] ? Number(m[2]) : size - 1, size - 1);
    if (!m || start >= size) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    return new Response(stream(filePath, start, end), {
        status: 206,
        headers: {
            'Content-Type': type,
            'Content-Length': String(end - start + 1),
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Accept-Ranges': 'bytes',
        },
    });
}

function stream(filePath: string, start?: number, end?: number): ReadableStream {
    const s = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024, start, end });
    openStreams.add(s);
    s.on('close', () => openStreams.delete(s));
    return Readable.toWeb(s) as ReadableStream;
}
