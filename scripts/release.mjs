// Builds every package and publishes them as a GitHub release for the version in package.json.
//
//   1. Bump "version" in package.json, commit, and push.
//   2. npm run release -- notes.md      (release notes, in Markdown)
//
// Besides the installers, it uploads electron-builder's latest*.yml files and the Windows blockmap:
// the Windows and Linux apps read these to find and download updates (see src/main/updates.ts).
// Needs the GitHub CLI (gh), signed in.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const tag = `v${version}`;
const notes = process.argv[2];

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts });
const fail = (msg) => { console.error(msg); process.exit(1); };

if (!notes || !fs.existsSync(notes)) fail('Usage: npm run release -- <release-notes.md>');
if (run('git', ['status', '--porcelain']).trim()) fail('Commit your changes first.');
run('git', ['fetch', '--quiet', 'origin']);
if (run('git', ['rev-list', '--count', 'origin/main..HEAD']).trim() !== '0') fail('Push main first.');
try {
    run('gh', ['release', 'view', tag], { stdio: 'pipe' });
    fail(`${tag} is already released. Bump the version in package.json first.`);
} catch {
    // no release with this tag yet: good
}

run('npm', ['run', 'dist:all'], { stdio: 'inherit' });

const assets = [
    `TesReel-${version}-arm64.dmg`,
    `TesReel-${version}.dmg`,
    `TesReel-Setup-${version}.exe`,
    `TesReel-Setup-${version}.exe.blockmap`,
    `TesReel-${version}.AppImage`,
    `TesReel-${version}-arm64.AppImage`,
    'latest.yml',             // Windows
    'latest-linux.yml',       // Linux x64
    'latest-linux-arm64.yml', // Linux arm64
].map((f) => path.join(root, 'release', f));
const missing = assets.filter((f) => !fs.existsSync(f));
if (missing.length) fail(`Missing build output:\n${missing.join('\n')}`);

run('gh', ['release', 'create', tag, '--target', 'main', '--title', `TesReel ${version}`, '--notes-file', notes, ...assets], { stdio: 'inherit' });
