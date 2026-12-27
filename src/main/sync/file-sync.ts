// Library files in the private cloud bucket. Only files the user explicitly
// selected (SYNC_PENDING, with consent) are uploaded. Every transfer is checked
// by size and SHA-256. A file on disk is never overwritten: if a different file
// is already where a download should go, the download is kept next to it.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { redact } from '@shared/sync/config';
import type { LibraryDocument } from '@shared/types';
import type { DataService } from '../data-service';
import { resolveInside, uniqueName } from '../library/files';

export const BUCKET = 'user-files';
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export interface FileSyncReport { uploaded: number; downloaded: number; errors: string[]; conflicts: string[] }

/** Object path for a file: <user id>/<document uuid-ish id>/<sha256>.<ext>. A new version never replaces an old one. */
export const objectPath = (userId: string, doc: Pick<LibraryDocument, 'id' | 'sha256' | 'ext'>) =>
  `${userId}/${doc.id.replace(/[^A-Za-z0-9_-]/g, '_')}/${doc.sha256}${doc.ext ? `.${doc.ext.replace(/[^A-Za-z0-9]/g, '')}` : ''}`;

export class FileSync {
  constructor(private client: SupabaseClient, private ds: DataService, private libraryRoot: () => string, private now: () => Date = () => new Date()) {}

  private async remoteSize(p: string): Promise<number | null> {
    const dir = p.slice(0, p.lastIndexOf('/'));
    const name = p.slice(p.lastIndexOf('/') + 1);
    const { data, error } = await this.client.storage.from(BUCKET).list(dir, { search: name, limit: 10 });
    if (error) throw new Error(redact(error.message));
    const f = data?.find((x) => x.name === name);
    const size = (f?.metadata as { size?: number } | undefined)?.size;
    return typeof size === 'number' ? size : null;
  }

  /** Upload every file the user chose to sync that is not in the cloud yet. */
  async uploadPending(userId: string): Promise<FileSyncReport> {
    const report: FileSyncReport = { uploaded: 0, downloaded: 0, errors: [], conflicts: [] };
    const docs = this.ds.current.documents.filter((d) => d.storageStatus === 'SYNC_PENDING' && d.syncConsentAt && !d.deletedAt);
    for (const doc of docs) {
      try {
        const file = resolveInside(this.libraryRoot(), doc.relPath);
        const bytes = fs.readFileSync(file);
        if (bytes.length !== doc.size || sha256(bytes) !== doc.sha256) {
          report.errors.push(`${doc.name}: the file changed since it was added; open it in the Library and check it first.`);
          continue;
        }
        const p = objectPath(userId, doc);
        const up = await this.client.storage.from(BUCKET).upload(p, bytes, { upsert: false, contentType: doc.mimeType || 'application/octet-stream' });
        if (up.error && !/exists|duplicate/i.test(up.error.message)) throw new Error(redact(up.error.message));
        // Same path means same checksum; confirm the stored size before calling it synced.
        const size = await this.remoteSize(p);
        if (size !== bytes.length) throw new Error(`size check failed after upload (${size} vs ${bytes.length})`);
        const r = this.ds.dispatch({ type: 'document/markSynced', id: doc.id, cloudFile: { path: p, sha256: doc.sha256, size: bytes.length }, at: this.now().toISOString() }, 'main');
        if (!r.ok) throw new Error(r.error ?? 'could not update the file record');
        report.uploaded++;
      } catch (err) {
        report.errors.push(`${doc.name}: ${redact((err as Error).message)}`);
      }
    }
    return report;
  }

  /** Files that are in the cloud but not on this computer. */
  missingHere(): LibraryDocument[] {
    const root = this.libraryRoot();
    return this.ds.current.documents.filter((d) => {
      const cf = d.cloudFile as { path?: string } | undefined;
      if (!cf?.path || d.deletedAt) return false;
      try { return !fs.existsSync(resolveInside(root, d.relPath)); } catch { return false; }
    });
  }

  /**
   * Download one file to its place in the library. Checked by size and
   * SHA-256 before it is put in place; never replaces a different file.
   */
  async download(docId: string): Promise<{ ok: true; path: string; keptBoth?: boolean } | { ok: false; error: string }> {
    const doc = this.ds.current.documents.find((d) => d.id === docId);
    const cf = doc?.cloudFile as { path: string; sha256: string; size: number } | undefined;
    if (!doc || !cf?.path) return { ok: false, error: 'This file is not in your cloud storage.' };
    try {
      const root = this.libraryRoot();
      const target = resolveInside(root, doc.relPath);
      const { data, error } = await this.client.storage.from(BUCKET).download(cf.path);
      if (error || !data) throw new Error(redact(error?.message ?? 'download failed'));
      const bytes = Buffer.from(await data.arrayBuffer());
      if (bytes.length !== cf.size || sha256(bytes) !== cf.sha256) throw new Error('The downloaded file did not match its checksum, so it was not saved.');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      let dest = target;
      let keptBoth = false;
      if (fs.existsSync(target)) {
        if (sha256(fs.readFileSync(target)) === cf.sha256) return { ok: true, path: target };
        // A different file is already there: keep both.
        const dir = path.dirname(target);
        const ext = path.extname(doc.name);
        const base = `${path.basename(doc.name, ext)} (cloud copy)${ext}`;
        dest = path.join(dir, uniqueName(dir, base));
        keptBoth = true;
      }
      const tmp = path.join(path.dirname(dest), `.importing-${randomUUID()}`);
      fs.writeFileSync(tmp, bytes, { flag: 'wx' });
      try {
        fs.copyFileSync(tmp, dest, fs.constants.COPYFILE_EXCL);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
      if (sha256(fs.readFileSync(dest)) !== cf.sha256) { fs.rmSync(dest, { force: true }); throw new Error('The saved copy did not match its checksum.'); }
      return { ok: true, path: dest, ...(keptBoth ? { keptBoth } : {}) };
    } catch (err) {
      return { ok: false, error: redact((err as Error).message) };
    }
  }

  /** Remove all of this user's files from the bucket (part of "delete my cloud data"). */
  async deleteAll(userId: string): Promise<number> {
    let removed = 0;
    const walk = async (prefix: string): Promise<string[]> => {
      const { data, error } = await this.client.storage.from(BUCKET).list(prefix, { limit: 1000 });
      if (error) throw new Error(redact(error.message));
      const out: string[] = [];
      for (const e of data ?? []) {
        const full = `${prefix}/${e.name}`;
        if (e.id) out.push(full); else out.push(...await walk(full));
      }
      return out;
    };
    const files = await walk(userId);
    for (let i = 0; i < files.length; i += 100) {
      const { error } = await this.client.storage.from(BUCKET).remove(files.slice(i, i + 100));
      if (error) throw new Error(redact(error.message));
      removed += Math.min(100, files.length - i);
    }
    return removed;
  }

  async listAll(userId: string): Promise<{ path: string; size: number | null }[]> {
    const out: { path: string; size: number | null }[] = [];
    const walk = async (prefix: string) => {
      const { data, error } = await this.client.storage.from(BUCKET).list(prefix, { limit: 1000 });
      if (error) throw new Error(redact(error.message));
      for (const e of data ?? []) {
        const full = `${prefix}/${e.name}`;
        if (e.id) out.push({ path: full, size: (e.metadata as { size?: number } | null)?.size ?? null }); else await walk(full);
      }
    };
    await walk(userId);
    return out;
  }
}
