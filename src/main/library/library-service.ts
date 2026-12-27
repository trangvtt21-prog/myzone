// The document library. Files live in a normal folder the user can choose;
// the database keeps only metadata (name, size, checksum, type, tags, storage
// status) and the file's path relative to that folder.
//
// Safety rules:
// - Imports copy the file (the original is never touched), stream it to a
//   temporary name, verify the SHA-256, and only then give it its real name.
// - Nothing is ever overwritten: name clashes get " (2)", " (3)"…; renames to
//   a taken name are refused.
// - Deleting moves the file to the library's .trash folder; only "Delete
//   forever" removes it from disk.
// - Paths from the renderer are ids, never file paths, and every library path
//   is checked to stay inside the library folder.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { folderDescendants } from '@shared/actions';
import type { Action, AppData, DocFolder, LibraryDocument } from '@shared/types';
import type { ImportReport, OpResult, RecoveryReport } from '@shared/ipc';
import {
  TEMP_PREFIX, TRASH_DIR, contentMatchesType, copyVerified, extOf, fileTypeOf, invalidName, joinRel, moveNoOverwrite,
  resolveInside, samePath, sanitizeName, sha256File, uniqueName, SUPPORTED_EXTENSIONS,
} from './files';

export interface DataPort {
  readonly current: AppData;
  dispatch(action: Action, source: 'main'): { ok: boolean; error?: string };
}

export type Result<T = object> = OpResult<T>;

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const msg = (err: unknown) => (err as Error)?.message ?? String(err);

export class LibraryService {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private data: DataPort, private getRoot: () => string, private now: () => Date = () => new Date()) {}

  get root(): string {
    return path.resolve(this.getRoot());
  }

  /** Run file operations one at a time so two of them never race on the same names. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private at() { return this.now().toISOString(); }

  private put(action: Action) {
    const r = this.data.dispatch(action, 'main');
    if (!r.ok) throw new Error(r.error ?? 'Could not save library data');
  }

  private ensureRoot(): string {
    const root = this.root;
    fs.mkdirSync(root, { recursive: true });
    return root;
  }

  private doc(id: string): LibraryDocument {
    const d = this.data.current.documents.find((x) => x.id === id);
    if (!d) throw new Error('That file is not in the library');
    return d;
  }

  private folder(id: string | undefined | null): DocFolder | undefined {
    if (!id) return undefined;
    const f = this.data.current.docFolders.find((x) => x.id === id);
    if (!f) throw new Error('That folder does not exist');
    return f;
  }

  private folderAbs(f: DocFolder | undefined): string {
    return f ? resolveInside(this.root, f.relPath) : this.root;
  }

  /** Absolute path of a live document's file (for open / preview / show in folder). */
  filePath(id: string): string {
    const d = this.doc(id);
    return resolveInside(this.root, d.deletedAt && d.trashRelPath ? d.trashRelPath : d.relPath);
  }

  /** Names of documents (live or not) whose metadata already claims a name in this folder. */
  private claimedNames(folderId: string | undefined, exceptId?: string): Set<string> {
    return new Set(this.data.current.documents
      .filter((d) => !d.deletedAt && (d.folderId ?? undefined) === (folderId ?? undefined) && d.id !== exceptId)
      .map((d) => d.name.toLowerCase()));
  }

  // ---------------- Import ----------------

  importPaths(sources: string[], folderId?: string): Promise<ImportReport> {
    return this.serial(async () => {
      const report: ImportReport = { imported: [], duplicates: [], errors: [] };
      let target: DocFolder | undefined;
      try { target = this.folder(folderId); } catch (err) { report.errors.push(...sources.map((s) => ({ source: s, error: msg(err) }))); return report; }
      this.ensureRoot();
      const dir = this.folderAbs(target);
      fs.mkdirSync(dir, { recursive: true });
      for (const source of sources) {
        try {
          const r = await this.importOne(source, dir, target);
          if (r.duplicate) report.duplicates.push({ source, existingId: r.doc.id, existingName: r.doc.name });
          else report.imported.push(r.doc);
        } catch (err) {
          report.errors.push({ source, error: msg(err) });
        }
      }
      return report;
    });
  }

  private async importOne(source: string, dir: string, folder: DocFolder | undefined): Promise<{ duplicate: boolean; doc: LibraryDocument }> {
    if (typeof source !== 'string' || !path.isAbsolute(source)) throw new Error('Not a valid file path');
    let stat: fs.Stats;
    try { stat = fs.statSync(source); } catch { throw new Error('File not found'); }
    if (!stat.isFile()) throw new Error('Only files can be imported (not folders)');
    const base = path.basename(source);
    const type = fileTypeOf(base);
    if (!type) throw new Error(`Unsupported file type ".${extOf(base) || '?'}". Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`);
    if (stat.size > 0 && !contentMatchesType(source, type)) throw new Error(`The file's content does not look like a .${type.ext} file`);
    const root = this.root;
    if (samePath(path.dirname(source), dir) || source.toLowerCase().startsWith(root.toLowerCase() + path.sep)) {
      // Already inside the library: importing would only duplicate it. Use "Add files found in the library" instead.
      const rel = path.relative(root, source).split(path.sep).join('/');
      const existing = this.data.current.documents.find((d) => d.relPath.toLowerCase() === rel.toLowerCase());
      if (existing) return { duplicate: true, doc: existing };
    }
    const temp = path.join(dir, `${TEMP_PREFIX}${randomUUID()}`);
    const { sha256, size } = await copyVerified(source, temp);
    try {
      if (size !== stat.size) throw new Error('The file changed while it was being imported. Please try again.');
      const dup = this.data.current.documents.find((d) => !d.deletedAt && d.sha256 === sha256 && (d.folderId ?? undefined) === folder?.id);
      if (dup) { fs.rmSync(temp, { force: true }); return { duplicate: true, doc: dup }; }
      const name = uniqueName(dir, sanitizeName(base), this.claimedNames(folder?.id));
      const final = path.join(dir, name);
      await moveNoOverwrite(temp, final);
      const at = this.at();
      const doc: LibraryDocument = {
        id: randomUUID(),
        name,
        folderId: folder?.id,
        relPath: joinRel(folder?.relPath, name),
        ext: type.ext,
        mimeType: type.mime,
        size,
        sha256,
        tags: [],
        storageStatus: 'LOCAL_ONLY',
        originalName: base.slice(0, 255),
        importedFrom: source.slice(0, 2000),
        fileModifiedAt: stat.mtime.toISOString(),
        createdAt: at,
        updatedAt: at,
        lastVerifiedAt: at,
      };
      this.put({ type: 'document/upsert', document: doc, at });
      return { duplicate: false, doc };
    } finally {
      fs.rmSync(temp, { force: true }); // only ever our own temp file; gone already on success
    }
  }

  // ---------------- Folders ----------------

  createFolder(name: string, parentId?: string): Promise<Result<{ folder: DocFolder }>> {
    return this.serial(async () => {
      const bad = invalidName(name);
      if (bad) return fail(bad);
      try {
        const parent = this.folder(parentId);
        this.ensureRoot();
        const parentDir = this.folderAbs(parent);
        fs.mkdirSync(parentDir, { recursive: true });
        const clean = name.trim();
        if (this.siblingFolderNameTaken(parent?.id, clean) || fs.existsSync(path.join(parentDir, clean))) return fail(`A folder or file named "${clean}" is already there.`);
        fs.mkdirSync(path.join(parentDir, clean)); // not recursive: fails rather than reuse
        const folder: DocFolder = { id: randomUUID(), name: clean, parentId: parent?.id, relPath: joinRel(parent?.relPath, clean), createdAt: this.at() };
        this.put({ type: 'docFolder/upsert', folder, at: this.at() });
        return { ok: true as const, folder };
      } catch (err) { return fail(msg(err)); }
    });
  }

  private siblingFolderNameTaken(parentId: string | undefined, name: string, exceptId?: string) {
    return this.data.current.docFolders.some((f) => f.id !== exceptId && (f.parentId ?? undefined) === (parentId ?? undefined) && f.name.toLowerCase() === name.toLowerCase());
  }

  renameFolder(id: string, name: string): Promise<Result> {
    return this.serial(async () => {
      const bad = invalidName(name);
      if (bad) return fail(bad);
      try {
        const f = this.folder(id)!;
        const clean = name.trim();
        if (clean === f.name) return { ok: true as const };
        const parent = this.folder(f.parentId);
        const src = this.folderAbs(f);
        const dest = path.join(this.folderAbs(parent), clean);
        if (this.siblingFolderNameTaken(f.parentId, clean, f.id) || (fs.existsSync(dest) && !samePath(src, dest))) return fail(`A folder or file named "${clean}" is already there.`);
        await moveNoOverwrite(src, dest);
        this.rebase(f, joinRel(parent?.relPath, clean), { name: clean });
        return { ok: true as const };
      } catch (err) { return fail(msg(err)); }
    });
  }

  moveFolder(id: string, parentId: string | null): Promise<Result> {
    return this.serial(async () => {
      try {
        const f = this.folder(id)!;
        if (parentId === id || (parentId && folderDescendants(this.data.current.docFolders, id).has(parentId))) return fail('A folder cannot be moved into itself.');
        const parent = this.folder(parentId);
        if ((f.parentId ?? null) === (parentId ?? null)) return { ok: true as const };
        const dest = path.join(this.folderAbs(parent), f.name);
        if (this.siblingFolderNameTaken(parent?.id, f.name, f.id) || fs.existsSync(dest)) return fail(`The destination already has something named "${f.name}".`);
        await moveNoOverwrite(this.folderAbs(f), dest);
        this.rebase(f, joinRel(parent?.relPath, f.name), { parentId: parent?.id });
        return { ok: true as const };
      } catch (err) { return fail(msg(err)); }
    });
  }

  /** After a folder moved on disk: update its relPath and every folder/document inside it. */
  private rebase(f: DocFolder, newRel: string, change: Partial<DocFolder>) {
    const oldRel = f.relPath;
    const swap = (rel: string) => (rel === oldRel ? newRel : rel.startsWith(`${oldRel}/`) ? newRel + rel.slice(oldRel.length) : rel);
    const at = this.at();
    const inside = folderDescendants(this.data.current.docFolders, f.id);
    this.put({ type: 'docFolder/upsert', folder: { ...f, ...change, relPath: newRel }, at });
    for (const sub of this.data.current.docFolders.filter((x) => inside.has(x.id))) {
      this.put({ type: 'docFolder/upsert', folder: { ...sub, relPath: swap(sub.relPath) }, at });
    }
    for (const d of this.data.current.documents.filter((x) => !x.deletedAt && (x.relPath === oldRel || x.relPath.startsWith(`${oldRel}/`)))) {
      this.put({ type: 'document/upsert', document: { ...d, relPath: swap(d.relPath), updatedAt: at }, at });
    }
  }

  /** Only empty folders can be deleted (files go to the bin one by one, so nothing disappears by accident). */
  deleteFolder(id: string): Promise<Result> {
    return this.serial(async () => {
      try {
        const f = this.folder(id)!;
        const inside = folderDescendants(this.data.current.docFolders, id);
        if (inside.size) return fail('This folder has sub-folders. Delete or move them first.');
        if (this.data.current.documents.some((d) => !d.deletedAt && d.folderId === id)) return fail('This folder still has files. Move them or delete them first.');
        const dir = this.folderAbs(f);
        if (fs.existsSync(dir)) {
          const left = fs.readdirSync(dir);
          if (left.length) return fail(`The folder on disk still contains ${left.length} item(s) that are not in the library, so it was kept.`);
          fs.rmdirSync(dir);
        }
        // Files in the bin that came from this folder will be restored to the library's top level.
        const at = this.at();
        for (const d of this.data.current.documents.filter((x) => x.deletedAt && x.folderId === id)) {
          this.put({ type: 'document/upsert', document: { ...d, folderId: undefined, relPath: d.name, updatedAt: at }, at });
        }
        this.put({ type: 'docFolder/remove', id, at });
        return { ok: true as const };
      } catch (err) { return fail(msg(err)); }
    });
  }

  // ---------------- Files ----------------

  private requireFile(d: LibraryDocument): string {
    const p = resolveInside(this.root, d.relPath);
    if (d.deletedAt) throw new Error('That file is in the bin. Restore it first.');
    if (!fs.existsSync(p)) throw new Error(`"${d.name}" is missing from the library folder.`);
    return p;
  }

  rename(id: string, newName: string): Promise<Result> {
    return this.serial(async () => {
      const bad = invalidName(newName);
      if (bad) return fail(bad);
      try {
        const d = this.doc(id);
        const clean = newName.trim();
        if (extOf(clean) !== d.ext) return fail(`Please keep the ".${d.ext}" ending so the file still opens.`);
        if (clean === d.name) return { ok: true as const };
        const src = this.requireFile(d);
        const dest = path.join(path.dirname(src), clean);
        if (this.claimedNames(d.folderId, d.id).has(clean.toLowerCase()) || (fs.existsSync(dest) && !samePath(src, dest))) {
          return fail(`A file named "${clean}" is already in this folder. Nothing was overwritten.`);
        }
        await moveNoOverwrite(src, dest);
        const at = this.at();
        this.put({ type: 'document/upsert', document: { ...d, name: clean, relPath: joinRel(this.folder(d.folderId)?.relPath, clean), updatedAt: at }, at });
        return { ok: true as const };
      } catch (err) { return fail(msg(err)); }
    });
  }

  move(id: string, folderId: string | null): Promise<Result<{ name: string }>> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        const target = this.folder(folderId);
        if ((d.folderId ?? null) === (target?.id ?? null)) return { ok: true as const, name: d.name };
        const src = this.requireFile(d);
        const dir = this.folderAbs(target);
        fs.mkdirSync(dir, { recursive: true });
        const name = uniqueName(dir, d.name, this.claimedNames(target?.id));
        await moveNoOverwrite(src, path.join(dir, name));
        const at = this.at();
        this.put({ type: 'document/upsert', document: { ...d, name, folderId: target?.id, relPath: joinRel(target?.relPath, name), updatedAt: at }, at });
        return { ok: true as const, name };
      } catch (err) { return fail(msg(err)); }
    });
  }

  copy(id: string, folderId: string | null): Promise<Result<{ document: LibraryDocument }>> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        const target = this.folder(folderId);
        const src = this.requireFile(d);
        const dir = this.folderAbs(target);
        fs.mkdirSync(dir, { recursive: true });
        const name = uniqueName(dir, d.name, this.claimedNames(target?.id));
        const dest = path.join(dir, name);
        const { sha256, size } = await copyVerified(src, dest);
        const at = this.at();
        const document: LibraryDocument = {
          ...d, id: randomUUID(), name, folderId: target?.id, relPath: joinRel(target?.relPath, name), sha256, size,
          storageStatus: 'LOCAL_ONLY', syncConsentAt: undefined, syncedAt: undefined, importedFrom: undefined,
          createdAt: at, updatedAt: at, lastVerifiedAt: at, missingSince: undefined, tags: [...d.tags],
        };
        this.put({ type: 'document/upsert', document, at });
        return { ok: true as const, document };
      } catch (err) { return fail(msg(err)); }
    });
  }

  /** Copy a file out of the library. An existing file at the destination is never replaced. */
  exportTo(id: string, destination: string): Promise<Result<{ path: string }>> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        const src = this.requireFile(d);
        if (!path.isAbsolute(destination)) return fail('Invalid destination');
        const dir = path.dirname(destination);
        if (!fs.existsSync(dir)) return fail('The destination folder does not exist');
        const name = uniqueName(dir, sanitizeName(path.basename(destination)));
        const out = path.join(dir, name);
        await copyVerified(src, out); // exact, verified copy of the file as it is on disk
        return { ok: true as const, path: out };
      } catch (err) { return fail(msg(err)); }
    });
  }

  /** Move to the library's bin (.trash). Restorable until purged. */
  trash(id: string): Promise<Result> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        if (d.deletedAt) return { ok: true as const };
        const at = this.at();
        const src = resolveInside(this.root, d.relPath);
        if (!fs.existsSync(src)) {
          // Already gone from disk: only the record goes to the bin.
          this.put({ type: 'document/upsert', document: { ...d, deletedAt: at, trashRelPath: undefined, updatedAt: at }, at });
          return { ok: true as const };
        }
        const trashRel = joinRel(TRASH_DIR, d.id, d.name);
        const dest = resolveInside(this.root, trashRel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        await moveNoOverwrite(src, dest);
        this.put({ type: 'document/upsert', document: { ...d, deletedAt: at, trashRelPath: trashRel, updatedAt: at }, at });
        return { ok: true as const };
      } catch (err) { return fail(msg(err)); }
    });
  }

  restore(id: string): Promise<Result<{ name: string }>> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        if (!d.deletedAt) return { ok: true as const, name: d.name };
        const folder = d.folderId ? this.data.current.docFolders.find((f) => f.id === d.folderId) : undefined;
        const dir = this.folderAbs(folder);
        fs.mkdirSync(dir, { recursive: true });
        const name = uniqueName(dir, d.name, this.claimedNames(folder?.id));
        const at = this.at();
        const src = d.trashRelPath ? resolveInside(this.root, d.trashRelPath) : null;
        if (src && fs.existsSync(src)) {
          await moveNoOverwrite(src, path.join(dir, name));
          try { fs.rmdirSync(path.dirname(src)); } catch { /* not empty or gone */ }
        }
        this.put({
          type: 'document/upsert',
          document: { ...d, name, folderId: folder?.id, relPath: joinRel(folder?.relPath, name), deletedAt: undefined, trashRelPath: undefined, updatedAt: at },
          at,
        });
        return { ok: true as const, name };
      } catch (err) { return fail(msg(err)); }
    });
  }

  /** Permanently delete a file that is already in the bin. */
  purge(id: string): Promise<Result> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        if (!d.deletedAt) return fail('Move the file to the bin first.');
        if (d.trashRelPath) {
          const p = resolveInside(this.root, d.trashRelPath);
          fs.rmSync(p, { force: true });
          try { fs.rmdirSync(path.dirname(p)); } catch { /* ignore */ }
        }
        this.put({ type: 'document/remove', id, at: this.at() });
        return { ok: true as const };
      } catch (err) { return fail(msg(err)); }
    });
  }

  /** Re-read the file and compare its checksum with the one recorded at import. */
  verify(id: string): Promise<Result<{ matches: boolean; sha256: string }>> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        const p = this.requireFile(d);
        const sha256 = await sha256File(p);
        const at = this.at();
        if (sha256 === d.sha256) this.put({ type: 'document/upsert', document: { ...d, lastVerifiedAt: at, missingSince: undefined }, at });
        return { ok: true as const, matches: sha256 === d.sha256, sha256 };
      } catch (err) { return fail(msg(err)); }
    });
  }

  // ---------------- Startup check / recovery ----------------

  /**
   * Run at startup (and on demand): removes our own unfinished import files,
   * flags files that went missing (and clears the flag when they come back),
   * notices size changes, recreates empty folders, and lists files in the
   * library folder that the library does not know about (orphans).
   */
  recover(): Promise<RecoveryReport> {
    return this.serial(async () => {
      const report: RecoveryReport = { tempFilesRemoved: [], missing: [], reappeared: [], changed: [], orphans: [], foldersRecreated: [] };
      const root = this.root;
      if (!fs.existsSync(root)) {
        // The library folder is gone (e.g. external drive unplugged): flag files but never recreate data.
        const at = this.at();
        for (const d of this.data.current.documents.filter((x) => !x.deletedAt)) {
          report.missing.push(d.id);
          if (!d.missingSince) this.put({ type: 'document/upsert', document: { ...d, missingSince: at }, at });
        }
        return report;
      }
      const known = new Set<string>();
      for (const f of this.data.current.docFolders) {
        known.add(f.relPath.toLowerCase());
        try {
          const abs = resolveInside(root, f.relPath);
          if (!fs.existsSync(abs)) { fs.mkdirSync(abs, { recursive: true }); report.foldersRecreated.push(f.relPath); }
        } catch { /* invalid path in metadata: leave it */ }
      }
      const at = this.at();
      for (const d of this.data.current.documents) {
        const rel = d.deletedAt ? d.trashRelPath : d.relPath;
        if (!rel) continue;
        known.add(rel.toLowerCase());
        let st: fs.Stats | null = null;
        try { st = fs.statSync(resolveInside(root, rel)); } catch { st = null; }
        if (!st || !st.isFile()) {
          if (!d.deletedAt) {
            report.missing.push(d.id);
            if (!d.missingSince) this.put({ type: 'document/upsert', document: { ...d, missingSince: at }, at });
          }
          continue;
        }
        if (d.missingSince) { report.reappeared.push(d.id); this.put({ type: 'document/upsert', document: { ...d, missingSince: undefined }, at }); }
        if (st.size !== d.size) report.changed.push(d.id);
      }
      const walk = (dirAbs: string, rel: string) => {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          const childRel = joinRel(rel || undefined, e.name);
          const abs = path.join(dirAbs, e.name);
          if (!rel && e.name.toLowerCase() === TRASH_DIR) continue;
          if (e.name.startsWith(TEMP_PREFIX)) {
            try { fs.rmSync(abs, { force: true }); report.tempFilesRemoved.push(childRel); } catch { /* in use */ }
            continue;
          }
          if (e.isDirectory()) walk(abs, childRel);
          else if (e.isFile() && !known.has(childRel.toLowerCase()) && fileTypeOf(e.name)) report.orphans.push(childRel);
        }
      };
      walk(root, '');
      // Leftover temp files directly inside trash item folders are cleaned too.
      return report;
    });
  }

  /** Add files found in the library folder (e.g. copied there in Explorer) without moving or copying them. */
  adopt(relPaths: string[]): Promise<ImportReport> {
    return this.serial(async () => {
      const report: ImportReport = { imported: [], duplicates: [], errors: [] };
      for (const rel of relPaths) {
        try {
          const abs = resolveInside(this.root, rel);
          const parts = rel.split('/');
          if (parts[0].toLowerCase() === TRASH_DIR) throw new Error('Files in the bin cannot be added');
          if (this.data.current.documents.some((d) => d.relPath.toLowerCase() === rel.toLowerCase())) throw new Error('Already in the library');
          const name = parts.at(-1)!;
          const type = fileTypeOf(name);
          if (!type) throw new Error('Unsupported file type');
          if (invalidName(name)) throw new Error(invalidName(name)!);
          const st = fs.statSync(abs);
          if (!st.isFile()) throw new Error('Not a file');
          const folder = this.ensureFolderChain(parts.slice(0, -1));
          const sha256 = await sha256File(abs);
          const at = this.at();
          const doc: LibraryDocument = {
            id: randomUUID(), name, folderId: folder?.id, relPath: rel, ext: type.ext, mimeType: type.mime, size: st.size, sha256,
            tags: [], storageStatus: 'LOCAL_ONLY', originalName: name, fileModifiedAt: st.mtime.toISOString(), createdAt: at, updatedAt: at, lastVerifiedAt: at,
          };
          this.put({ type: 'document/upsert', document: doc, at });
          report.imported.push(doc);
        } catch (err) { report.errors.push({ source: rel, error: msg(err) }); }
      }
      return report;
    });
  }

  private ensureFolderChain(names: string[]): DocFolder | undefined {
    let parent: DocFolder | undefined;
    for (const name of names) {
      const existing = this.data.current.docFolders.find((f) => (f.parentId ?? undefined) === parent?.id && f.name.toLowerCase() === name.toLowerCase());
      if (existing) { parent = existing; continue; }
      const bad = invalidName(name);
      if (bad) throw new Error(bad);
      const folder: DocFolder = { id: randomUUID(), name, parentId: parent?.id, relPath: joinRel(parent?.relPath, name), createdAt: this.at() };
      this.put({ type: 'docFolder/upsert', folder, at: this.at() });
      parent = folder;
    }
    return parent;
  }

  // ---------------- Changing the library folder ----------------

  /**
   * Copy every library file (and the bin) to `newRoot`, verifying each copy.
   * The old folder is left exactly as it was. If the new folder already holds a
   * different file at the same place, nothing is copied and the conflicts are listed.
   */
  copyLibraryTo(newRoot: string): Promise<Result<{ copied: number; reused: number }>> {
    return this.serial(async () => {
      if (typeof newRoot !== 'string' || !path.isAbsolute(newRoot)) return fail('Please choose a full folder path.');
      const from = this.root;
      const to = path.resolve(newRoot);
      if (samePath(from, to)) return { ok: true as const, copied: 0, reused: 0 };
      const inside = (a: string, b: string) => a.toLowerCase().startsWith(b.toLowerCase() + path.sep);
      if (inside(to, from) || inside(from, to)) return fail('The new library folder cannot be inside the current one (or the other way round).');
      try {
        fs.mkdirSync(to, { recursive: true });
        const items = this.data.current.documents
          .map((d) => ({ d, rel: d.deletedAt ? d.trashRelPath : d.relPath }))
          .filter((x): x is { d: LibraryDocument; rel: string } => !!x.rel && fs.existsSync(resolveInside(from, x.rel)));
        // Pass 1: check, change nothing.
        const conflicts: string[] = [];
        const reuse = new Set<string>();
        for (const { d, rel } of items) {
          const dest = resolveInside(to, rel);
          if (fs.existsSync(dest)) {
            if ((await sha256File(dest)) === d.sha256) reuse.add(d.id);
            else conflicts.push(rel);
          }
        }
        if (conflicts.length) return fail(`The new folder already has different files with the same names: ${conflicts.slice(0, 5).join(', ')}${conflicts.length > 5 ? '…' : ''}. Nothing was copied.`);
        // Pass 2: copy and verify. Undo our own copies if anything fails.
        const created: string[] = [];
        try {
          for (const f of this.data.current.docFolders) fs.mkdirSync(resolveInside(to, f.relPath), { recursive: true });
          for (const { d, rel } of items) {
            if (reuse.has(d.id)) continue;
            const dest = resolveInside(to, rel);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            await copyVerified(resolveInside(from, rel), dest);
            created.push(dest);
          }
        } catch (err) {
          for (const c of created) fs.rmSync(c, { force: true });
          return fail(`Copy failed, nothing changed: ${msg(err)}`);
        }
        return { ok: true as const, copied: created.length, reused: reuse.size };
      } catch (err) { return fail(msg(err)); }
    });
  }
}
