#!/usr/bin/env node
/**
 * Package the desktop app for Linux, with the encoder inside it.
 *
 * The package must be self-sufficient: the app resolves its encoder at
 * `<resources>/ffmpeg/ffmpeg`, so the encoder directory — binary, LGPL text,
 * source offer and notice — is staged and passed as an extra resource. A
 * package built without this step silently falls back to whatever `ffmpeg` is
 * on PATH, which is the failure the bundled encoder exists to prevent.
 *
 *   npm run build:static          # dist-static/ must exist first
 *   node apps/desktop/scripts/package-linux.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(HERE, '..');
const ROOT = path.join(APP, '..', '..');
const DIST = path.join(ROOT, 'dist-static');
const VENDOR = path.join(APP, 'vendor', 'ffmpeg');
const PLATFORM = `${process.platform}-${process.arch}`;
const OUT = process.env.QVG_PKG_OUT || path.join('/tmp', 'qvg-package');
const STAGE = path.join('/tmp', 'qvg-package-stage');

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error(`no built studio at ${DIST}; run "npm run build:static" first`);
  process.exit(2);
}

const encoder = path.join(VENDOR, PLATFORM, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
if (!fs.existsSync(encoder)) {
  console.error(`no encoder at ${encoder}; run "node apps/desktop/scripts/fetch-ffmpeg.mjs" first`);
  process.exit(3);
}

// Stage 1: the app directory electron-packager packages.
fs.rmSync(path.join(STAGE, 'app'), { recursive: true, force: true });
fs.mkdirSync(path.join(STAGE, 'app'), { recursive: true });
for (const file of ['main.cjs', 'package.json']) {
  fs.copyFileSync(path.join(APP, file), path.join(STAGE, 'app', file));
}
fs.cpSync(DIST, path.join(STAGE, 'app', 'dist-static'), { recursive: true });

// Stage 2: the encoder directory, named "ffmpeg" so it lands at
// <resources>/ffmpeg and `ffmpegPath()` finds it there.
const encoderDir = path.join(STAGE, 'ffmpeg');
fs.rmSync(encoderDir, { recursive: true, force: true });
fs.mkdirSync(encoderDir, { recursive: true });
fs.copyFileSync(encoder, path.join(encoderDir, path.basename(encoder)));
// The licence text arrives with the archive (next to the binary); the offer and
// the notice are ours and live at the vendor root.
fs.copyFileSync(path.join(VENDOR, PLATFORM, 'LICENSE.txt'), path.join(encoderDir, 'LICENSE.txt'));
for (const file of ['SOURCE-OFFER.txt', 'README.md']) {
  fs.copyFileSync(path.join(VENDOR, file), path.join(encoderDir, file));
}

const electronVersion = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8'),
).version;

fs.mkdirSync(OUT, { recursive: true });
const args = [
  path.join(STAGE, 'app'),
  'Quran Video Generator',
  '--platform=linux',
  '--arch=x64',
  `--out=${OUT}`,
  `--electron-version=${electronVersion}`,
  '--overwrite',
  '--prune=false',
  `--extra-resource=${encoderDir}`,
];
execFileSync(path.join(ROOT, 'node_modules', '.bin', 'electron-packager'), args, {
  stdio: 'inherit',
});

const built = path.join(OUT, 'Quran Video Generator-linux-x64');
const du = execFileSync('du', ['-sh', built], { encoding: 'utf8' }).trim();
console.log(`packaged: ${built}`);
console.log(`size: ${du}`);

// The package is only self-sufficient if the encoder and its paperwork really
// landed inside it. Printing the expected path is not evidence: electron-packager
// would have to ignore --extra-resource for this to fail, and that is exactly the
// case a silent fall back to PATH would hide.
const required = ['ffmpeg', 'LICENSE.txt', 'SOURCE-OFFER.txt', 'README.md'];
const encoderInPackage = path.join(built, 'resources', 'ffmpeg');
const missing = required.filter((file) => !fs.existsSync(path.join(encoderInPackage, file)));
if (missing.length) {
  console.error(
    `the package is not self-sufficient: missing ${missing.join(', ')} in ${encoderInPackage}`,
  );
  console.error('the app would fall back to ffmpeg on PATH; do not ship this artifact');
  process.exit(4);
}
console.log(
  `encoder in package: ${path.join(encoderInPackage, 'ffmpeg')} (with its licence files)`,
);
