import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { themeBoot } from './build/theme-boot.mjs';

// Strict Content-Security-Policy for the packaged app (dev needs Vite's inline HMR scripts).
const csp: Plugin = {
  name: 'inject-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const policy = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; ');
    return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
  },
};

const alias = { '@shared': resolve(__dirname, 'src/shared') };

export default defineConfig({
  main: {
    resolve: { alias },
    // electron-store is ESM-only; bundle it into our CommonJS main file.
    build: { externalizeDeps: { exclude: ['electron-store', 'conf', 'type-fest', 'zod', 'nanoid'] } },
  },
  preload: {
    resolve: { alias },
    build: { externalizeDeps: false },
  },
  renderer: {
    resolve: { alias: { ...alias, '@': resolve(__dirname, 'src/renderer/src') } },
    plugins: [react(), themeBoot(), csp],
  },
});
