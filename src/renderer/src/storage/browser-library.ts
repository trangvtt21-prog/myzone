// Document library for the browser build (and a future mobile/PWA build).
// Same metadata and rules as the desktop library, but the file bytes live in
// IndexedDB instead of a folder, and files come in through the browser's file
// picker / drag and drop (File objects). No file-system paths are ever used.
import { folderDescendants } from '@shared/actions';
import {
  extOf, fileTypeOf, invalidName, joinRel, nextFreeName, sanitizeName, SUPPORTED_EXTENSIONS,
} from '@shared/logic/filenames';
import type { ImportReport, LibraryApi, LibraryPreview, OpResult, RecoveryReport } from '@shared/ipc';
import type { Action, AppData, DocFolder, LibraryDocument } from '@shared/types';
import type { IdbStore } from './idb';
import { saveFile } from './save-file';

export interface DataHost {
  readonly current: AppData;
  apply(action: Action): Promise<void>;
}

interface StoredBlob { type: string; bytes: ArrayBuffer }

const MAX_PREVIEW_IMAGE = 25 * 1024 * 1024;
const MAX_PREVIEW_TEXT = 256 * 1024;

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const msg = (e: unknown) => (e as Error)?.message ?? String(e);

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function newId(): string {
  return crypto.randomUUID();
}

/** File/Blob → ArrayBuffer that works in browsers and in jsdom/Node tests. */
async function readBytes(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Response(file).arrayBuffer();
}

export class BrowserLibrary implements LibraryApi {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private host: DataHost, private idb: IdbStore, private now: () => Date = () => new Date()) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private at() { return this.now().toISOString(); }
  private get data() { return this.host.current; }

  private doc(id: string): LibraryDocument {
    const d = this.data.documents.find((x) => x.id === id);
    if (!d) throw new Error('That file is not in the library');
    return d;
  }

  private folder(id: string | null | undefined): DocFolder | undefined {
    if (!id) return undefined;
    const f = this.data.docFolders.find((x) => x.id === id);
    if (!f) throw new Error('That folder does not exist');
    return f;
  }

  private usedNames(folderId: string | undefined, exceptId?: string): Set<string> {
    const docs = this.data.documents.filter((d) => !d.deletedAt && (d.folderId ?? undefined) === (folderId ?? undefined) && d.id !== exceptId).map((d) => d.name);
    const folders = this.data.docFolders.filter((f) => (f.parentId ?? undefined) === (folderId ?? undefined)).map((f) => f.name);
    return new Set([...docs, ...folders].map((n) => n.toLowerCase()));
  }

  private async blob(id: string): Promise<StoredBlob> {
    const b = await this.idb.get<StoredBlob>('blobs', id);
    if (!b) throw new Error('The file data is missing from this browser.');
    return b;
  }

  async info() {
    return { root: 'This browser (IndexedDB)', isDefault: true, exists: true, backend: 'indexeddb' as const };
  }

  async chooseRoot() {
    return { ok: false as const, error: 'In the browser, files are kept in the browser’s own storage.' };
  }

  importFiles(files: File[], folderId?: string): Promise<ImportReport> {
    return this.serial(async () => {
      const report: ImportReport = { imported: [], duplicates: [], errors: [] };
      let target: DocFolder | undefined;
      try { target = this.folder(folderId); } catch (e) { report.errors.push(...files.map((f) => ({ source: f.name, error: msg(e) }))); return report; }
      for (const file of files) {
        try {
          const type = fileTypeOf(file.name);
          if (!type) throw new Error(`Unsupported file type ".${extOf(file.name) || '?'}". Supported: ${SUPPORTED_EXTENSIONS.join(', ')}`);
          const bytes = await readBytes(file);
          const sha256 = await sha256Hex(bytes);
          const dup = this.data.documents.find((d) => !d.deletedAt && d.sha256 === sha256 && (d.folderId ?? undefined) === target?.id);
          if (dup) { report.duplicates.push({ source: file.name, existingId: dup.id, existingName: dup.name }); continue; }
          const name = nextFreeName(sanitizeName(file.name), this.usedNames(target?.id));
          const id = newId();
          await this.idb.put('blobs', id, { type: type.mime, bytes } satisfies StoredBlob);
          const check = await this.blob(id);
          if (check.bytes.byteLength !== bytes.byteLength) throw new Error('Saving the file failed (size mismatch)');
          const at = this.at();
          const doc: LibraryDocument = {
            id, name, folderId: target?.id, relPath: joinRel(target?.relPath, name), ext: type.ext, mimeType: type.mime,
            size: bytes.byteLength, sha256, tags: [], storageStatus: 'LOCAL_ONLY', originalName: file.name.slice(0, 255),
            fileModifiedAt: file.lastModified ? new Date(file.lastModified).toISOString() : undefined,
            createdAt: at, updatedAt: at, lastVerifiedAt: at,
          };
          await this.host.apply({ type: 'document/upsert', document: doc, at });
          report.imported.push(doc);
        } catch (e) {
          report.errors.push({ source: file.name, error: msg(e) });
        }
      }
      return report;
    });
  }

  async importPaths(paths: string[]): Promise<ImportReport> {
    return { imported: [], duplicates: [], errors: paths.map((p) => ({ source: p, error: 'File paths cannot be used in the browser. Pick the files instead.' })) };
  }

  async pickAndImport(): Promise<ImportReport | null> {
    return null; // the page uses <input type="file"> in the browser
  }

  createFolder(name: string, parentId?: string): Promise<OpResult<{ folder: DocFolder }>> {
    return this.serial(async () => {
      const bad = invalidName(name);
      if (bad) return fail(bad);
      try {
        const parent = this.folder(parentId);
        const clean = name.trim();
        if (this.usedNames(parent?.id).has(clean.toLowerCase())) return fail(`A folder or file named "${clean}" is already there.`);
        const folder: DocFolder = { id: newId(), name: clean, parentId: parent?.id, relPath: joinRel(parent?.relPath, clean), createdAt: this.at() };
        await this.host.apply({ type: 'docFolder/upsert', folder, at: this.at() });
        return { ok: true as const, folder };
      } catch (e) { return fail(msg(e)); }
    });
  }

  private async rebase(f: DocFolder, newRel: string, change: Partial<DocFolder>) {
    const oldRel = f.relPath;
    const swap = (rel: string) => (rel === oldRel ? newRel : rel.startsWith(`${oldRel}/`) ? newRel + rel.slice(oldRel.length) : rel);
    const at = this.at();
    const inside = folderDescendants(this.data.docFolders, f.id);
    await this.host.apply({ type: 'docFolder/upsert', folder: { ...f, ...change, relPath: newRel }, at });
    for (const sub of this.data.docFolders.filter((x) => inside.has(x.id))) await this.host.apply({ type: 'docFolder/upsert', folder: { ...sub, relPath: swap(sub.relPath) }, at });
    for (const d of this.data.documents.filter((x) => x.relPath === oldRel || x.relPath.startsWith(`${oldRel}/`))) {
      await this.host.apply({ type: 'document/upsert', document: { ...d, relPath: swap(d.relPath), updatedAt: at }, at });
    }
  }

  renameFolder(id: string, name: string): Promise<OpResult> {
    return this.serial(async () => {
      const bad = invalidName(name);
      if (bad) return fail(bad);
      try {
        const f = this.folder(id)!;
        const clean = name.trim();
        const used = this.usedNames(f.parentId);
        used.delete(f.name.toLowerCase());
        if (used.has(clean.toLowerCase())) return fail(`A folder or file named "${clean}" is already there.`);
        await this.rebase(f, joinRel(this.folder(f.parentId)?.relPath, clean), { name: clean });
        return { ok: true as const };
      } catch (e) { return fail(msg(e)); }
    });
  }

  moveFolder(id: string, parentId: string | null): Promise<OpResult> {
    return this.serial(async () => {
      try {
        const f = this.folder(id)!;
        if (parentId === id || (parentId && folderDescendants(this.data.docFolders, id).has(parentId))) return fail('A folder cannot be moved into itself.');
        const parent = this.folder(parentId);
        if ((f.parentId ?? null) === (parent?.id ?? null)) return { ok: true as const };
        if (this.usedNames(parent?.id).has(f.name.toLowerCase())) return fail(`The destination already has something named "${f.name}".`);
        await this.rebase(f, joinRel(parent?.relPath, f.name), { parentId: parent?.id });
        return { ok: true as const };
      } catch (e) { return fail(msg(e)); }
    });
  }

  deleteFolder(id: string): Promise<OpResult> {
    return this.serial(async () => {
      try {
        this.folder(id);
        if (folderDescendants(this.data.docFolders, id).size) return fail('This folder has sub-folders. Delete or move them first.');
        if (this.data.documents.some((d) => !d.deletedAt && d.folderId === id)) return fail('This folder still has files. Move them or delete them first.');
        const at = this.at();
        for (const d of this.data.documents.filter((x) => x.deletedAt && x.folderId === id)) {
          await this.host.apply({ type: 'document/upsert', document: { ...d, folderId: undefined, relPath: d.name, updatedAt: at }, at });
        }
        await this.host.apply({ type: 'docFolder/remove', id, at });
        return { ok: true as const };
      } catch (e) { return fail(msg(e)); }
    });
  }

  rename(id: string, newName: string): Promise<OpResult> {
    return this.serial(async () => {
      const bad = invalidName(newName);
      if (bad) return fail(bad);
      try {
        const d = this.doc(id);
        if (d.deletedAt) return fail('That file is in the bin. Restore it first.');
        const clean = newName.trim();
        if (extOf(clean) !== d.ext) return fail(`Please keep the ".${d.ext}" ending so the file still opens.`);
        if (this.usedNames(d.folderId, d.id).has(clean.toLowerCase())) return fail(`A file named "${clean}" is already in this folder. Nothing was overwritten.`);
        const at = this.at();
        await this.host.apply({ type: 'document/upsert', document: { ...d, name: clean, relPath: joinRel(this.folder(d.folderId)?.relPath, clean), updatedAt: at }, at });
        return { ok: true as const };
      } catch (e) { return fail(msg(e)); }
    });
  }

  move(id: string, folderId: string | null): Promise<OpResult<{ name: string }>> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        const target = this.folder(folderId);
        if ((d.folderId ?? null) === (target?.id ?? null)) return { ok: true as const, name: d.name };
        const name = nextFreeName(d.name, this.usedNames(target?.id));
        const at = this.at();
        await this.host.apply({ type: 'document/upsert', document: { ...d, name, folderId: target?.id, relPath: joinRel(target?.relPath, name), updatedAt: at }, at });
        return { ok: true as const, name };
      } catch (e) { return fail(msg(e)); }
    });
  }

  copy(id: string, folderId: string | null): Promise<OpResult<{ document: LibraryDocument }>> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        const target = this.folder(folderId);
        const b = await this.blob(d.id);
        const sha256 = await sha256Hex(b.bytes);
        const name = nextFreeName(d.name, this.usedNames(target?.id));
        const newDocId = newId();
        await this.idb.put('blobs', newDocId, { type: b.type, bytes: b.bytes.slice(0) } satisfies StoredBlob);
        const at = this.at();
        const document: LibraryDocument = {
          ...d, id: newDocId, name, folderId: target?.id, relPath: joinRel(target?.relPath, name), sha256, size: b.bytes.byteLength,
          storageStatus: 'LOCAL_ONLY', syncConsentAt: undefined, syncedAt: undefined, createdAt: at, updatedAt: at, lastVerifiedAt: at, tags: [...d.tags],
        };
        await this.host.apply({ type: 'document/upsert', document, at });
        return { ok: true as const, document };
      } catch (e) { return fail(msg(e)); }
    });
  }

  /** Browser "export" = download a copy. */
  async exportFile(id: string): Promise<OpResult<{ path: string }>> {
    try {
      const d = this.doc(id);
      const b = await this.blob(d.id);
      const r = await saveFile(d.name, new Blob([b.bytes], { type: b.type }));
      if (r === 'canceled') return fail('Export canceled');
      return { ok: true, path: d.name };
    } catch (e) { return fail(msg(e)); }
  }

  trash(id: string): Promise<OpResult> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        if (d.deletedAt) return { ok: true as const };
        const at = this.at();
        await this.host.apply({ type: 'document/upsert', document: { ...d, deletedAt: at, updatedAt: at }, at });
        return { ok: true as const };
      } catch (e) { return fail(msg(e)); }
    });
  }

  restore(id: string): Promise<OpResult<{ name: string }>> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        if (!d.deletedAt) return { ok: true as const, name: d.name };
        const folder = d.folderId ? this.data.docFolders.find((f) => f.id === d.folderId) : undefined;
        const name = nextFreeName(d.name, this.usedNames(folder?.id, d.id));
        const at = this.at();
        await this.host.apply({ type: 'document/upsert', document: { ...d, name, folderId: folder?.id, relPath: joinRel(folder?.relPath, name), deletedAt: undefined, updatedAt: at }, at });
        return { ok: true as const, name };
      } catch (e) { return fail(msg(e)); }
    });
  }

  purge(id: string): Promise<OpResult> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        if (!d.deletedAt) return fail('Move the file to the bin first.');
        await this.idb.delete('blobs', id);
        await this.host.apply({ type: 'document/remove', id, at: this.at() });
        return { ok: true as const };
      } catch (e) { return fail(msg(e)); }
    });
  }

  verify(id: string): Promise<OpResult<{ matches: boolean; sha256: string }>> {
    return this.serial(async () => {
      try {
        const d = this.doc(id);
        const b = await this.blob(d.id);
        const sha256 = await sha256Hex(b.bytes);
        return { ok: true as const, matches: sha256 === d.sha256 && b.bytes.byteLength === d.size, sha256 };
      } catch (e) { return fail(msg(e)); }
    });
  }

  async preview(id: string): Promise<LibraryPreview> {
    try {
      const d = this.doc(id);
      const type = fileTypeOf(d.name);
      const b = await this.blob(d.id);
      if (type?.kind === 'image') {
        if (b.bytes.byteLength > MAX_PREVIEW_IMAGE) return { kind: 'none', reason: 'This picture is too large to preview.' };
        const bin = Array.from(new Uint8Array(b.bytes), (c) => String.fromCharCode(c)).join('');
        return { kind: 'image', dataUrl: `data:${type.mime};base64,${btoa(bin)}` };
      }
      if (type?.kind === 'text') {
        const slice = b.bytes.slice(0, MAX_PREVIEW_TEXT);
        return { kind: 'text', text: new TextDecoder().decode(slice), truncated: b.bytes.byteLength > MAX_PREVIEW_TEXT };
      }
      if (type?.kind === 'pdf') return { kind: 'pdf' };
      return { kind: 'none', reason: 'Previews of Word, Excel and PowerPoint files are available in the desktop app. You can download the file instead.' };
    } catch (e) { return { kind: 'none', reason: msg(e) }; }
  }

  async open(id: string): Promise<OpResult> {
    try {
      const d = this.doc(id);
      const b = await this.blob(d.id);
      const url = URL.createObjectURL(new Blob([b.bytes], { type: b.type }));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return { ok: true };
    } catch (e) { return fail(msg(e)); }
  }

  async showInFolder(): Promise<OpResult> {
    return fail('Not available in the browser');
  }

  openPdf(id: string): Promise<OpResult> {
    return this.open(id);
  }

  /** Startup check: flag records whose bytes are missing, clear the flag when they are back, and list stray blobs. */
  recover(): Promise<RecoveryReport> {
    return this.serial(async () => {
      const report: RecoveryReport = { tempFilesRemoved: [], missing: [], reappeared: [], changed: [], orphans: [], foldersRecreated: [] };
      const keys = new Set(await this.idb.keys('blobs'));
      const at = this.at();
      for (const d of this.data.documents) {
        if (!keys.has(d.id)) {
          if (!d.deletedAt) {
            report.missing.push(d.id);
            if (!d.missingSince) await this.host.apply({ type: 'document/upsert', document: { ...d, missingSince: at }, at });
          }
        } else if (d.missingSince) {
          report.reappeared.push(d.id);
          await this.host.apply({ type: 'document/upsert', document: { ...d, missingSince: undefined }, at });
        }
        keys.delete(d.id);
      }
      report.orphans = [...keys];
      return report;
    });
  }

  lastRecoveryReport: RecoveryReport | null = null;

  async lastRecovery() {
    return this.lastRecoveryReport;
  }

  async adopt(relPaths: string[]): Promise<ImportReport> {
    return { imported: [], duplicates: [], errors: relPaths.map((p) => ({ source: p, error: 'Not available in the browser' })) };
  }
}
