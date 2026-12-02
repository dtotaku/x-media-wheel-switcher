import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK_ONLY = process.argv.includes('--check');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
const coreSource = fs.readFileSync(path.join(ROOT, 'src/switcher.js'), 'utf8').replace(/\r\n/g, '\n');

if (coreSource.includes('\uFFFD') || !coreSource.includes('上一') || !coreSource.includes('下一')) {
  console.error('[build] UTF-8 integrity check failed on src/switcher.js');
  process.exit(1);
}

const USERSCRIPT_HEADER = `// ==UserScript==
// @name         X Media Wheel Switcher
// @namespace    https://github.com/dtotaku/x-media-wheel-switcher
// @version      ${version}
// @description  Switch multi-image posts and photo lightboxes on X (Twitter) with the mouse wheel — featuring feed momentum lock, amplitude-based stepping, double-scroll edge release, and zero-obstruction border feedback.
// @author       dtotaku
// @homepageURL  https://github.com/dtotaku/x-media-wheel-switcher
// @supportURL   https://github.com/dtotaku/x-media-wheel-switcher/issues
// @updateURL    https://raw.githubusercontent.com/dtotaku/x-media-wheel-switcher/main/x-media-wheel-switcher.user.js
// @downloadURL  https://raw.githubusercontent.com/dtotaku/x-media-wheel-switcher/main/x-media-wheel-switcher.user.js
// @license      MIT
// @match        https://x.com/*
// @match        https://*.x.com/*
// @match        https://twitter.com/*
// @match        https://*.twitter.com/*
// @grant        none
// ==/UserScript==

// Generated from src/switcher.js via \`npm run build\` — do not edit directly.
`;

const EXTENSION_HEADER = `// Generated from src/switcher.js via \`npm run build\` — do not edit directly.\n`;

function syncFile(relPath, nextContent) {
  const fullPath = path.join(ROOT, relPath);
  const normalizedNext = nextContent.replace(/\r\n/g, '\n');
  const current = fs.existsSync(fullPath)
    ? fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n')
    : null;

  if (current === normalizedNext) return false;
  if (CHECK_ONLY) {
    console.error(`[build --check] Out of sync: ${relPath}`);
    return true;
  }
  fs.writeFileSync(fullPath, normalizedNext, 'utf8');
  console.log(`Updated ${relPath}`);
  return true;
}

const manifestPath = path.join(ROOT, 'extension/manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
manifest.version = version;

const popupHtml = fs
  .readFileSync(path.join(ROOT, 'extension/popup.html'), 'utf8')
  .replace(/<span class="badge">v[^<]+<\/span>/, `<span class="badge">v${version}</span>`);

const badgeRegex = /(https:\/\/img\.shields\.io\/badge\/version-)([0-9]+\.[0-9]+\.[0-9]+)(-1d9bf0)/;
const readmeEn = fs
  .readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  .replace(badgeRegex, `$1${version}$3`);
const readmeZh = fs
  .readFileSync(path.join(ROOT, 'README.zh-CN.md'), 'utf8')
  .replace(badgeRegex, `$1${version}$3`);

const dirty = [
  syncFile('x-media-wheel-switcher.user.js', `${USERSCRIPT_HEADER}${coreSource}`),
  syncFile('extension/content.js', `${EXTENSION_HEADER}${coreSource}`),
  syncFile('extension/manifest.json', `${JSON.stringify(manifest, null, 2)}\n`),
  syncFile('extension/popup.html', popupHtml),
  syncFile('README.md', readmeEn),
  syncFile('README.zh-CN.md', readmeZh),
].some(Boolean);

if (CHECK_ONLY && dirty) {
  console.error('\nRun `npm run build` to synchronize generated artifacts and versions.');
  process.exit(1);
}

// Syntax check all JS sources and build outputs
const jsFiles = [
  'src/switcher.js',
  'scripts/build.mjs',
  'x-media-wheel-switcher.user.js',
  'extension/content.js',
  'extension/popup.js',
];
for (const rel of jsFiles) {
  execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'inherit' });
}

console.log(CHECK_ONLY ? `All artifacts in sync and valid (v${version}).` : `Build complete (v${version}).`);
