// Downloads ffmpeg for every platform TesReel is packaged for, into vendor/ffmpeg/<os>-<arch>/.
// electron-builder copies the matching one into each package (see "extraResources" in package.json).
//
// npm only installs ffmpeg-static's binary for the machine running `npm install`, so without this a
// Windows or Intel Mac build made on an Apple Silicon Mac would ship the wrong ffmpeg.
// The binaries are ffmpeg-static's own builds, from the release that package uses.
//
// Usage: node scripts/fetch-ffmpeg.mjs [target …]   e.g. win-x64 (default: all targets)
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

// Folder name (electron-builder's ${os}-${arch}) → ffmpeg-static's name for the same build
const TARGETS = {
    'mac-arm64': 'darwin-arm64',
    'mac-x64': 'darwin-x64',
    'win-x64': 'win32-x64',
    'linux-x64': 'linux-x64',
    'linux-arm64': 'linux-arm64',
};

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/ffmpeg-static/package.json'), 'utf8'));
const release = pkg['ffmpeg-static']['binary-release-tag'];
const baseUrl = `https://github.com/eugeneware/ffmpeg-static/releases/download/${release}`;

async function download(url, dest, gunzip = false) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const tmp = dest + '.download';
    await pipeline(Readable.fromWeb(res.body), ...(gunzip ? [createGunzip()] : []), fs.createWriteStream(tmp));
    fs.renameSync(tmp, dest);
}

const targets = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TARGETS);
for (const target of targets) {
    const build = TARGETS[target];
    if (!build) throw new Error(`Unknown target ${target}; expected one of ${Object.keys(TARGETS).join(', ')}`);
    const dir = path.join(root, 'vendor/ffmpeg', target);
    const binary = path.join(dir, target.startsWith('win') ? 'ffmpeg.exe' : 'ffmpeg');
    if (fs.existsSync(binary)) {
        console.log(`${target}: already downloaded`);
        continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    console.log(`${target}: downloading ffmpeg ${release}…`);
    await download(`${baseUrl}/ffmpeg-${build}.gz`, binary, true);
    fs.chmodSync(binary, 0o755);
    await download(`${baseUrl}/${build}.LICENSE`, path.join(dir, 'LICENSE'));
}
