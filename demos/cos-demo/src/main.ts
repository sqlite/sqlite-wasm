// SPDX-FileCopyrightText: 2026 Thomas Steiner
// SPDX-License-Identifier: Apache-2.0

import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

// Each origin links to the other one. COS shares a file across origins, so the
// demo needs two of them. Both serve the demo at the same path.
const OTHER_ORIGIN: Record<string, string> = {
  'https://sqlite.github.io': 'https://cos-wpt-alt.github.io',
  'https://cos-wpt-alt.github.io': 'https://sqlite.github.io',
  'http://localhost:5173': 'http://localhost:5174',
  'http://localhost:5174': 'http://localhost:5173',
};

const $ = (id: string): HTMLElement => document.getElementById(id)!;

const show = (id: string, text: string, className = '') => {
  $(id).textContent = text;
  $(id).className = className;
};

// The library fetches `sqlite3.wasm` only when COS does not have it, so a
// resource timing entry for it means the network was used.
const wasmFetch = (): PerformanceResourceTiming | undefined =>
  performance
    .getEntriesByType('resource')
    .find((entry): entry is PerformanceResourceTiming =>
      /\/sqlite3[^/]*\.wasm(\?|$)/.test(entry.name),
    );

const runDemo = async () => {
  const hasCos = 'crossOriginStorage' in navigator;
  show('cos', hasCos ? 'Yes' : 'No');

  const start = performance.now();
  const sqlite3 = await sqlite3InitModule();
  show('time', `${Math.round(performance.now() - start)} ms`);

  const db = new sqlite3.oo1.DB(':memory:');
  show('version', String(db.selectValue('SELECT sqlite_version()')));
  db.close();

  const fetched = wasmFetch();
  if (!fetched) {
    show('source', 'Read from COS, with no network request', 'hit');
  } else {
    const size = fetched.transferSize ? ` (${Math.round(fetched.transferSize / 1024)} KiB)` : '';
    show(
      'source',
      hasCos ? `Downloaded${size} and stored in COS for other origins` : `Downloaded${size}`,
      'miss',
    );
  }

  const otherOrigin = OTHER_ORIGIN[location.origin];
  if (hasCos && otherOrigin) {
    const link = $('other') as HTMLAnchorElement;
    link.href = otherOrigin + location.pathname;
    link.textContent = new URL(otherOrigin).host;
    $('next').hidden = false;
  }
  $('install').hidden = hasCos;
};

runDemo().catch((error: unknown) => {
  show('source', String(error), 'miss');
  console.error(error);
});
