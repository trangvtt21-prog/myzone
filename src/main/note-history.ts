// Version history for notes. Each note's earlier versions live in their own
// file under <userData>/note-history/, outside the main data file, so a long
// history never slows down saving. Plain fs only (unit-testable without Electron).
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Action, AppData, Note } from '@shared/types';
import type { NoteVersion } from '@shared/ipc';

export const HISTORY_DIR = 'note-history';
/** A new version is kept at most this often while someone is typing (autosave runs much more often). */
export const VERSION_INTERVAL_MS = 2 * 60_000;
export const MAX_VERSIONS = 100;

export type { NoteVersion };

interface HistoryFile { noteId: string; versions: NoteVersion[] }

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export class NoteHistoryService {
  readonly dir: string;

  constructor(userDataDir: string, private now: () => Date = () => new Date()) {
    this.dir = path.join(userDataDir, HISTORY_DIR);
  }

  private file(noteId: string): string {
    if (!SAFE_ID.test(noteId)) throw new Error('Invalid note id');
    return path.join(this.dir, `${noteId}.json`);
  }

  list(noteId: string): NoteVersion[] {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file(noteId), 'utf8')) as HistoryFile;
      return Array.isArray(raw.versions) ? raw.versions : [];
    } catch {
      return [];
    }
  }

  get(noteId: string, versionId: string): NoteVersion | null {
    return this.list(noteId).find((v) => v.id === versionId) ?? null;
  }

  /** Keep `note` as it is now. With `force` false, skipped if the last version is very recent. */
  record(note: Note, reason: NoteVersion['reason'], force = false): NoteVersion | null {
    const versions = this.list(note.id);
    const last = versions.at(-1);
    const now = this.now();
    if (last && last.title === note.title && last.content === note.content) return null; // nothing new
    if (!force && last && now.getTime() - Date.parse(last.savedAt) < VERSION_INTERVAL_MS) return null;
    if (!note.title && !note.content) return null; // empty new note
    const v: NoteVersion = {
      id: randomUUID(),
      savedAt: now.toISOString(),
      editedAt: note.updatedAt,
      title: note.title,
      content: note.content,
      format: note.format ?? 'plain',
      reason,
    };
    this.write(note.id, [...versions, v].slice(-MAX_VERSIONS));
    return v;
  }

  /** Merge versions from a knowledge backup (by id; nothing existing is replaced). */
  merge(noteId: string, incoming: NoteVersion[]): number {
    const versions = this.list(noteId);
    const have = new Set(versions.map((v) => v.id));
    const add = incoming.filter((v) => v && typeof v.id === 'string' && !have.has(v.id));
    if (!add.length) return 0;
    const all = [...versions, ...add].sort((a, b) => a.savedAt.localeCompare(b.savedAt)).slice(-MAX_VERSIONS);
    this.write(noteId, all);
    return add.length;
  }

  remove(noteId: string): void {
    try { fs.rmSync(this.file(noteId), { force: true }); } catch { /* ignore */ }
  }

  all(): Record<string, NoteVersion[]> {
    const out: Record<string, NoteVersion[]> = {};
    let names: string[] = [];
    try { names = fs.readdirSync(this.dir); } catch { return out; }
    for (const name of names) {
      const id = name.replace(/\.json$/, '');
      if (name.endsWith('.json') && SAFE_ID.test(id)) out[id] = this.list(id);
    }
    return out;
  }

  private write(noteId: string, versions: NoteVersion[]) {
    fs.mkdirSync(this.dir, { recursive: true });
    const target = this.file(noteId);
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ noteId, versions } satisfies HistoryFile), 'utf8');
    fs.renameSync(tmp, target); // atomic replace of our own history file
  }

  /**
   * Hook for DataService.onBeforeApply: keeps the version that an edit is about
   * to replace, and the last version of a note before it is deleted or purged.
   */
  beforeApply = (action: Action, data: AppData) => {
    if (action.type === 'note/update') {
      const note = data.notes.find((n) => n.id === action.id);
      const p = action.patch;
      const changes = (p.content !== undefined && p.content !== note?.content) || (p.title !== undefined && p.title !== note?.title);
      if (note && changes) this.record(note, 'edit');
    } else if (action.type === 'note/delete') {
      const note = data.notes.find((n) => n.id === action.id);
      if (note) this.record(note, 'delete', true);
    } else if (action.type === 'note/purge') {
      const note = data.notes.find((n) => n.id === action.id && n.deletedAt);
      if (note) this.remove(note.id);
    }
  };
}
