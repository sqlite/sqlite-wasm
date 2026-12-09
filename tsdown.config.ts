import { defineConfig, type UserConfig } from 'tsdown';
import { copyFileSync, rmSync } from 'node:fs';

const tsdownConfig: UserConfig[] = [
  defineConfig({
    target: 'es2023',
    entry: {
      index: 'src/browser.ts',
      node: 'src/node.ts',
      'sqlite3-worker1': 'src/bin/sqlite3-worker1-bundler-friendly.mjs',
      'sqlite3-worker1-promiser': 'src/bin/sqlite3-worker1-promiser.mjs',
    },
    format: ['esm'],
    dts: false,
    minify: 'dce-only',
    outputOptions: {
      comments: {
        legal: true,
      },
    },
    onSuccess: () => {
      copyFileSync('./LICENSE.md', './dist/LICENSE.md');
      copyFileSync('./src/bin/sqlite3.wasm', './dist/sqlite3.wasm');
    },
  }),
  defineConfig({
    target: 'es2023',
    entry: {
      'index.d': 'src/index.d.ts',
    },
    format: ['esm'],
    dts: true,
  }),
  defineConfig({
    target: 'es2023',
    entry: ['src/bin/sqlite3-opfs-async-proxy.js'],
    format: ['iife'],
    dts: false,
    minify: 'dce-only',
    outputOptions: {
      comments: {
        legal: true,
      },
    },
    onSuccess: () => {
      copyFileSync('./dist/sqlite3-opfs-async-proxy.iife.js', './dist/sqlite3-opfs-async-proxy.js');
      rmSync('./dist/sqlite3-opfs-async-proxy.iife.js');
    },
  }),
];

export default tsdownConfig;
