// Dated, never-overwritten backups of the data file. Plain fs only, so it can
// be unit-tested without Electron.
import fs from 'node:fs';
import path from 'node:path';

export const BACKUP_DIR = 'backups';
const MAX_AUTOMATIC = 20; // pre-import / pre-restore snapshots; pre-migration ones are never pruned

export type SnapshotReason = 'pre-migration' | 'pre-import' | 'pre-restore' | 'pre-database' | 'manual';

export interface BackupInfo {
  file: string;
  reason: string;
  size: number;
  createdAt: string;
  schemaVersion: number | null;
  counts: { goals: number; tasks: number; habits: number; notes: number } | null;
}

const stamp = (d = new Date()) => d.toISOString().replace(/[:.]/g, '-');

/**
 * Copy the current text of `dataFile` into `<dir>/backups/` under a new name.
 * Verifies the copy byte-for-byte. Returns the new file name, or throws.
 */
export function snapshotFile(dataFile: string, dir: string, reason: SnapshotReason, label = ''): string {
  const text = fs.readFileSync(dataFile, 'utf8');
  return snapshotText(text, dir, reason, label);
}

export function snapshotText(text: string, dir: string, reason: SnapshotReason, label = ''): string {
  JSON.parse(text); // never store something we could not restore
  const backups = path.join(dir, BACKUP_DIR);
  fs.mkdirSync(backups, { recursive: true });
  const base = `myzone-data.${reason}${label ? `.${label}` : ''}.${stamp()}`;
  let name = `${base}.json`;
  for (let i = 1; fs.existsSync(path.join(backups, name)); i++) name = `${base}-${i}.json`;
  const target = path.join(backups, name);
  fs.writeFileSync(target, text, { encoding: 'utf8', flag: 'wx' }); // wx: fail rather than overwrite
  if (fs.readFileSync(target, 'utf8') !== text) throw new Error(`Backup verification failed for ${name}`);
  pruneAutomatic(backups);
  return name;
}

function pruneAutomatic(backups: string) {
  const auto = fs.readdirSync(backups)
    .filter((f) => /^myzone-data\.(pre-import|pre-restore)\./.test(f))
    .sort();
  for (const f of auto.slice(0, Math.max(0, auto.length - MAX_AUTOMATIC))) {
    try { fs.unlinkSync(path.join(backups, f)); } catch { /* ignore */ }
  }
}

export function listBackups(dir: string): BackupInfo[] {
  const backups = path.join(dir, BACKUP_DIR);
  if (!fs.existsSync(backups)) return [];
  return fs.readdirSync(backups)
    .filter((f) => /^myzone-data\..+\.json$/.test(f))
    .map((file) => {
      const full = path.join(backups, file);
      const st = fs.statSync(full);
      let schemaVersion: number | null = null;
      let counts: BackupInfo['counts'] = null;
      try {
        const doc = JSON.parse(fs.readFileSync(full, 'utf8'));
        schemaVersion = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 0;
        const n = (k: string) => (Array.isArray(doc[k]) ? doc[k].length : 0);
        counts = { goals: n('goals'), tasks: n('tasks'), habits: n('habits'), notes: n('notes') };
      } catch { /* unreadable: still listed */ }
      return { file, reason: file.split('.')[1] ?? 'backup', size: st.size, createdAt: st.mtime.toISOString(), schemaVersion, counts };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Resolve a backup name from the renderer safely (no path traversal). */
export function backupPath(dir: string, file: string): string {
  if (!/^myzone-data\.[\w.-]+\.json$/.test(file) || file.includes('..')) throw new Error('Invalid backup name');
  const full = path.join(dir, BACKUP_DIR, file);
  if (!fs.existsSync(full)) throw new Error('Backup not found');
  return full;
}

/** Items that failed validation are written here instead of being lost. */
export function writeQuarantine(dir: string, items: unknown[]): string | null {
  if (!items.length) return null;
  const name = `myzone-data.quarantine-${stamp()}.json`;
  fs.writeFileSync(path.join(dir, name), JSON.stringify({ note: 'Items that could not be loaded. Nothing here was deleted from your backups.', items }, null, 2), { encoding: 'utf8', flag: 'wx' });
  return name;
}
