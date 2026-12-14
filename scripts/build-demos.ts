// SPDX-FileCopyrightText: 2026 Thomas Steiner
// SPDX-License-Identifier: Apache-2.0

// Builds the demo site that GitHub Pages serves: every demo whose
// `package.json` has a `demo` entry, each in its own folder, plus an
// `index.html` that lists them. To add a demo to the site, give its
// `package.json` an entry like this one:
//
//   "demo": {
//     "title": "OPFS",
//     "description": "Stores the database in the origin private file system.",
//     "crossOriginIsolated": true
//   }
//
// The demo must build with Vite. `crossOriginIsolated` adds coi-serviceworker,
// which supplies the COOP and COEP headers that GitHub Pages cannot send.

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

interface DemoEntry {
  title: string;
  description: string;
  crossOriginIsolated?: boolean;
}

interface Demo extends DemoEntry {
  name: string;
}

const root = resolve(import.meta.dirname, '..');
const site = join(root, 'site');
const repoUrl = 'https://github.com/sqlite/sqlite-wasm';

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

const escapeHtml = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );

const findDemos = (): Demo[] =>
  readdirSync(join(root, 'demos'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const manifest = join(root, 'demos', entry.name, 'package.json');
      const demo: DemoEntry | undefined = existsSync(manifest)
        ? readJson(manifest).demo
        : undefined;
      return demo && { ...demo, name: entry.name };
    })
    .filter((demo): demo is Demo => Boolean(demo))
    .sort((a, b) => a.title.localeCompare(b.title));

const buildDemo = (demo: Demo) => {
  const outDir = join(site, demo.name);
  execFileSync(
    'npm',
    [
      'run',
      'build',
      '-w',
      `demos/${demo.name}`,
      '--',
      '--base',
      './',
      '--outDir',
      outDir,
      '--emptyOutDir',
    ],
    { cwd: root, stdio: 'inherit' },
  );

  if (demo.crossOriginIsolated) {
    // The service worker's scope is the folder it is served from, so each demo
    // that needs it gets its own copy, and the other demos stay unaffected.
    const require = createRequire(import.meta.url);
    copyFileSync(
      require.resolve('coi-serviceworker/coi-serviceworker.min.js'),
      join(outDir, 'coi-serviceworker.js'),
    );
    const indexPath = join(outDir, 'index.html');
    const html = readFileSync(indexPath, 'utf8');
    // It must run before the demo's own scripts, so it goes first in `<head>`.
    writeFileSync(
      indexPath,
      html.replace(/<head>/i, '$&\n    <script src="coi-serviceworker.js"></script>'),
    );
  }
};

const renderIndex = (demos: Demo[], version: string): string => {
  const items = demos
    .map(
      (demo) => `
      <li>
        <h2><a href="${demo.name}/">${escapeHtml(demo.title)}</a></h2>
        <p>${escapeHtml(demo.description)}</p>
        <p class="meta">
          ${demo.crossOriginIsolated ? 'Reloads once on the first visit to enable cross-origin isolation. · ' : ''}<a href="${repoUrl}/tree/main/demos/${demo.name}">Source</a>
        </p>
      </li>`,
    )
    .join('');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SQLite Wasm demos</title>
    <style>
      :root {
        color-scheme: light dark;
        font-family: system-ui, sans-serif;
        line-height: 1.5;
      }
      body {
        max-width: 42rem;
        margin: 2rem auto;
        padding: 0 1rem;
      }
      ul {
        list-style: none;
        padding: 0;
      }
      li {
        border-top: 1px solid light-dark(#d0d7de, #30363d);
        padding: 0.5rem 0;
      }
      h2 {
        font-size: 1.15rem;
        margin: 0.5rem 0 0;
      }
      p {
        margin: 0.25rem 0;
      }
      .meta {
        font-size: 0.875rem;
        opacity: 0.8;
      }
    </style>
  </head>
  <body>
    <h1>SQLite Wasm demos</h1>
    <p>
      Live demos of <a href="${repoUrl}">@sqlite.org/sqlite-wasm</a> ${escapeHtml(version)}. Each
      one writes its results to the page, and errors to the console.
    </p>
    <ul>${items}
    </ul>
  </body>
</html>
`;
};

const demos = findDemos();
rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });
for (const demo of demos) buildDemo(demo);
writeFileSync(
  join(site, 'index.html'),
  renderIndex(demos, readJson(join(root, 'package.json')).version),
);
console.log(`Built ${demos.length} demos into ${site}`);
