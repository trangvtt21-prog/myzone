import fs from 'node:fs';
import path from 'node:path';
import Store from 'electron-store';

/**
 * Opens an electron-store file. If the file is corrupt (e.g. after a power
 * cut), it is moved aside and the last good backup is restored instead of
 * crashing or silently wiping data.
 */
export function openStore<T extends Record<string, unknown>>(name: string, dir: string, defaults: T): Store<T> {
  const file = path.join(dir, `${name}.json`);
  const backup = path.join(dir, `${name}.backup.json`);
  try {
    return new Store<T>({ name, cwd: dir, defaults: defaults as never, clearInvalidConfig: false });
  } catch (err) {
    console.error(`[store] ${name}.json unreadable, restoring backup:`, (err as Error).message);
    try {
      if (fs.existsSync(file)) fs.renameSync(file, path.join(dir, `${name}.corrupt-${Date.now()}.json`));
      if (fs.existsSync(backup)) fs.copyFileSync(backup, file);
    } catch (e) {
      console.error('[store] restore failed:', (e as Error).message);
    }
    try {
      return new Store<T>({ name, cwd: dir, defaults: defaults as never, clearInvalidConfig: false });
    } catch {
      return new Store<T>({ name, cwd: dir, defaults: defaults as never, clearInvalidConfig: true });
    }
  }
}

/** Copy the current file to a rolling backup (only if it is valid JSON). */
export function writeBackup(name: string, dir: string): void {
  const file = path.join(dir, `${name}.json`);
  try {
    if (!fs.existsSync(file)) return;
    const text = fs.readFileSync(file, 'utf8');
    JSON.parse(text);
    fs.writeFileSync(path.join(dir, `${name}.backup.json`), text, 'utf8');
  } catch (err) {
    console.error('[store] backup skipped:', (err as Error).message);
  }
}
