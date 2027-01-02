#!/usr/bin/env node
/**
 * Fetch the bundled encoder for the current platform.
 *
 * Pinned by URL and by the sha256 measured when it was first fetched; the URL
 * is a rolling "latest" asset, so a changed hash means the build moved and the
 * pin must be re-measured rather than silently accepted.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VENDOR = path.join(HERE, '..', 'vendor', 'ffmpeg');

const BUILDS = {
  'linux-x64': {
    url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n9.1-latest-linux64-lgpl-9.1.tar.xz',
    sha256: '36d1d5d9ae4e03b602266619052f858d642e603da2eb24f46c1a5e9f10d35a99',
    bytes: 59125940,
  },
};

const key = `${process.platform}-${process.arch}`;
const build = BUILDS[key];
if (!build) {
  console.error(`no pinned encoder for ${key}; add one to BUILDS`);
  process.exit(2);
}

const dest = path.join(VENDOR, key);
const binary = path.join(dest, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
if (fs.existsSync(binary)) {
  console.log(`already present: ${binary}`);
  process.exit(0);
}

const archive = path.join('/tmp', path.basename(build.url));
console.log(`fetching ${build.url}`);
execFileSync('curl', ['-sL', '-o', archive, build.url], { stdio: 'inherit' });

const hash = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
if (hash !== build.sha256) {
  console.error(`sha256 mismatch: got ${hash}, pinned ${build.sha256}`);
  console.error('the rolling asset moved; re-measure and update the pin deliberately');
  process.exit(3);
}

fs.mkdirSync(dest, { recursive: true });
execFileSync(
  'tar',
  [
    '-xJf',
    archive,
    '-C',
    dest,
    '--strip-components=1',
    '--wildcards',
    '*/bin/ffmpeg',
    '*/LICENSE.txt',
  ],
  { stdio: 'inherit' },
);
fs.renameSync(path.join(dest, 'bin', 'ffmpeg'), binary);
fs.rmSync(path.join(dest, 'bin'), { recursive: true, force: true });
fs.chmodSync(binary, 0o755);
console.log(`installed ${binary} (${fs.statSync(binary).size} bytes)`);
