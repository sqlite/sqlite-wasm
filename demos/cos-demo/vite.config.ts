// SPDX-FileCopyrightText: 2026 Thomas Steiner
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, type UserConfig } from 'vite';

const viteConfig: UserConfig = defineConfig({
  // Relative URLs, so the same build works at any path, such as a GitHub Pages
  // project site on two different origins.
  base: './',
  server: {
    // A second `npm run dev` takes the next free port, which gives the second
    // origin the demo needs.
    port: 5173,
  },
});

export default viteConfig;
