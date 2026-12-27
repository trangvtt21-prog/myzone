// Production build of the installable phone / tablet app (PWA).
// It is the SAME React app as the Windows dashboard (src/renderer), built for a
// plain browser: there is no window.api, so src/renderer/src/api.ts uses
// IndexedDB and browser file pickers (no Electron, Node or file-system APIs).
//
//   npm run build:pwa            -> dist-pwa/ (static files: host on any HTTPS static host)
//   PWA_CONNECT_EXTRA="http://127.0.0.1:54321 ws://127.0.0.1:54321" npm run build:pwa
//                                -> also allows a local Supabase (tests only)
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { themeBoot } from './build/theme-boot.mjs';

const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };
const extraConnect = (process.env.PWA_CONNECT_EXTRA ?? '').trim();

// Strict CSP: scripts only from this site; network only to Supabase (and the
// local test server when PWA_CONNECT_EXTRA is set).
const policy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' https://*.supabase.co wss://*.supabase.co${extraConnect ? ` ${extraConnect}` : ''}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const THEME = '#0b1020';
const BACKGROUND = '#0b1020';

const mobileHead: Plugin = {
  name: 'pwa-head',
  transformIndexHtml(html) {
    return html
      .replace('<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
        '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />')
      .replace('<head>', `<head>
    <meta http-equiv="Content-Security-Policy" content="${policy}" />
    <meta name="theme-color" content="${THEME}" />
    <meta name="description" content="Your universe. Your goals. Your progress. Goals, tasks, habits, notes and calendar, offline-first." />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="Myzone" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <link rel="apple-touch-icon" href="icons/apple-touch-icon.png" />
    <link rel="icon" type="image/png" sizes="32x32" href="icons/favicon-32.png" />`)
      .replace('<html lang="en">', '<html lang="en" data-platform="pwa">');
  },
};

export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  base: './',
  publicDir: resolve(import.meta.dirname, 'src/renderer/pwa-public'),
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared'), '@': resolve(import.meta.dirname, 'src/renderer/src') } },
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { outDir: resolve(import.meta.dirname, 'dist-pwa'), emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 2000 },
  plugins: [
    react(),
    themeBoot(),
    mobileHead,
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script',
      includeAssets: ['icons/*.png'],
      manifest: {
        id: './',
        name: 'Myzone',
        short_name: 'Myzone',
        description: 'Your universe. Your goals. Your progress. Goals, tasks, habits, notes and calendar, offline-first.',
        start_url: './#/',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: BACKGROUND,
        theme_color: THEME,
        categories: ['productivity', 'lifestyle'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'To-do', url: './#/tasks', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Calendar', url: './#/calendar', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Notes', url: './#/notes', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] },
        ],
      },
      workbox: {
        // The whole app shell is cached, so the app opens with no network.
        globPatterns: ['**/*.{js,css,html,png,svg,webp,woff2,webmanifest}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        // Never cache Supabase (account data and private files stay out of the cache).
        runtimeCaching: [],
      },
    }),
  ],
});
