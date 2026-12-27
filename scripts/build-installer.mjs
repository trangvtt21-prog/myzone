// Builds the Windows installer from release/win-unpacked using NSIS.
// Works on Windows, macOS and Linux (no Wine needed): electron-builder's
// cached NSIS is used, or a makensis on PATH.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const src = path.join(root, 'release', 'win-unpacked');
if (!fs.existsSync(path.join(src, 'Myzone.exe'))) {
  console.error('release/win-unpacked is missing. Run "npm run pack:win" first.');
  process.exit(1);
}

function findNsis() {
  const cacheRoots = [
    process.env.ELECTRON_BUILDER_CACHE,
    process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA ?? '', 'electron-builder', 'Cache') : null,
    process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Caches', 'electron-builder') : null,
    path.join(os.homedir(), '.cache', 'electron-builder'),
  ].filter(Boolean);
  for (const base of cacheRoots) {
    if (!fs.existsSync(base)) continue;
    for (const dir of fs.readdirSync(base).filter((d) => d.startsWith('nsis-') && !d.startsWith('nsis-resources'))) {
      const parent = path.join(base, dir);
      for (const sub of fs.readdirSync(parent)) {
        const home = path.join(parent, sub);
        const bin = process.platform === 'win32' ? path.join(home, 'Bin', 'makensis.exe')
          : process.platform === 'darwin' ? path.join(home, 'mac', 'makensis') : path.join(home, 'linux', 'makensis');
        if (fs.existsSync(bin)) return { bin, home };
      }
    }
  }
  return { bin: 'makensis', home: null };
}

const { bin, home } = findNsis();
const out = path.join(root, 'release', `Myzone-Setup-${pkg.version}.exe`);
const env = { ...process.env };
if (home) env.NSISDIR = home;
if (process.platform !== 'win32' && bin !== 'makensis') fs.chmodSync(bin, 0o755);

console.log(`Building installer with ${bin}`);
execFileSync(bin, [
  '-V2',
  `-DVERSION=${pkg.version}`,
  `-DSRC_DIR=${src}`,
  `-DOUT_FILE=${out}`,
  path.join(root, 'installer', 'installer.nsi'),
], { cwd: path.join(root, 'installer'), env, stdio: 'inherit' });
console.log(`\n✔ Installer ready: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
