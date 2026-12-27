// Phase 6: the browser / phone app must not reach Electron, Node or the file system.
// Everything under src/renderer and src/shared is bundled into the PWA, so none of
// it may import those modules. Desktop-only features go through window.api
// (the preload bridge), and only src/renderer/src/api.ts may look at it.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const FORBIDDEN = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](electron|electron\/[^'"]*|node:[^'"]+|fs|fs\/promises|path|os|child_process|crypto|worker_threads|net|http|https|stream|buffer|electron-store|@electron\/[^'"]+)['"]/g;

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.(tsx?|mts)$/.test(e.name) ? [p] : [];
  });
}

describe('browser code is isolated from Electron and Node', () => {
  const browserFiles = [...files(path.join(root, 'src/renderer/src')), ...files(path.join(root, 'src/shared'))];

  it('has code to check', () => {
    expect(browserFiles.length).toBeGreaterThan(40);
  });

  it('no Electron, Node or file-system imports in renderer or shared code', () => {
    const hits: string[] = [];
    for (const f of browserFiles) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(FORBIDDEN)) hits.push(`${path.relative(root, f)}: ${m[1]}`);
    }
    expect(hits).toEqual([]);
  });

  it('no Node globals (process, Buffer, __dirname) in renderer or shared code', () => {
    const hits: string[] = [];
    for (const f of browserFiles) {
      const src = fs.readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      if (/\b(process\.(env|versions|platform|getBuiltinModule)|Buffer\.|__dirname|__filename)\b/.test(src)) hits.push(path.relative(root, f));
    }
    expect(hits).toEqual([]);
  });

  it('only api.ts reads the desktop bridge (window.api)', () => {
    const users = browserFiles.filter((f) => /window\.api\b/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f));
    expect(users).toEqual(['src/renderer/src/api.ts']);
  });

  it('the built PWA (if present) contains no Electron or Node bridges', () => {
    const dist = path.join(root, 'dist-pwa/assets');
    if (!fs.existsSync(dist)) return;
    for (const f of fs.readdirSync(dist).filter((x) => x.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(dist, f), 'utf8');
      expect(src, f).not.toMatch(/ipcRenderer|contextBridge|require\(["']electron["']\)|node:fs|node:child_process/);
    }
  });
});
