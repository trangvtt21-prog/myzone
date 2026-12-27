// IPC for the document library, note history and knowledge backups.
// The renderer only ever passes ids and names; file paths are resolved here.
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { IPC, type RecoveryReport } from '@shared/ipc';
import type { DataService } from './data-service';
import type { SettingsService } from './settings-service';
import type { WindowManager } from './windows';
import { isRunnable, RUNNABLE_MESSAGE, trusted } from './ipc';
import { LibraryService } from './library/library-service';
import { SUPPORTED_EXTENSIONS } from './library/files';
import { buildPreview } from './library/preview';
import { NoteHistoryService } from './note-history';
import { buildKnowledgeBackup, parseKnowledgeBackup, summarize } from './knowledge-backup';

export function defaultLibraryRoot(): string {
  return process.env.MYZONE_LIBRARY_DIR || path.join(app.getPath('documents'), 'Myzone Library');
}

const str = (v: unknown, max = 1000): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const optId = (v: unknown): string | undefined => (str(v, 64) ? v : undefined);
const nullableId = (v: unknown): string | null => (str(v, 64) ? v : null);

export function registerLibraryIpc(data: DataService, settings: SettingsService, windows: WindowManager) {
  const getRoot = () => settings.get('library').rootDir ?? defaultLibraryRoot();
  const library = new LibraryService(data, getRoot);
  const history = new NoteHistoryService(app.getPath('userData'));
  data.onBeforeApply(history.beforeApply);

  let lastRecovery: RecoveryReport | null = null;
  const recover = async () => { lastRecovery = await library.recover(); return lastRecovery; };
  // Startup check: clean unfinished imports, flag missing files, find files added outside the app.
  if (!data.isReadOnly) recover().catch((err) => console.error('[library] recovery failed', err));

  const handle = (channel: string, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown) =>
    ipcMain.handle(channel, (e, ...args) => {
      if (!trusted(e, windows)) throw new Error('Untrusted sender');
      if (data.isReadOnly && channel !== IPC.libInfo && channel !== IPC.libPreview && channel !== IPC.noteHistory && channel !== IPC.libRecovery && channel !== IPC.libOpen && channel !== IPC.libOpenPdf && channel !== IPC.libShowInFolder && channel !== IPC.knowledgeExport) {
        return { ok: false, error: 'The app is read-only right now, so files were not changed.' };
      }
      return fn(e, ...args);
    });
  const parentOf = (e: IpcMainInvokeEvent) => windows.fromWebContents(e.sender.id) ?? undefined;
  const id = (v: unknown) => { if (!str(v, 64)) throw new Error('Invalid id'); return v; };

  handle(IPC.libInfo, () => {
    const root = getRoot();
    return { root, isDefault: !settings.get('library').rootDir, exists: fs.existsSync(root), backend: 'filesystem' };
  });

  handle(IPC.libChooseRoot, async (e) => {
    const opts = { title: 'Choose a folder for your document library', defaultPath: getRoot(), properties: ['openDirectory' as const, 'createDirectory' as const] };
    const parent = parentOf(e);
    const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    const target = res.filePaths[0];
    const copied = await library.copyLibraryTo(target);
    if (!copied.ok) return copied;
    const set = settings.set('library', { rootDir: target });
    if (!set.ok) return { ok: false, error: set.error ?? 'Could not save the setting' };
    await recover();
    return { ok: true, root: target, copied: copied.copied, reused: copied.reused };
  });

  handle(IPC.libImportPaths, (_e, paths, folderId) => {
    const list = Array.isArray(paths) ? paths.filter((p) => str(p, 4000)).slice(0, 500) : [];
    return library.importPaths(list, optId(folderId));
  });
  handle(IPC.libPickAndImport, async (e, folderId) => {
    const opts = {
      title: 'Import files into the library',
      properties: ['openFile' as const, 'multiSelections' as const],
      filters: [
        { name: 'Documents and pictures', extensions: SUPPORTED_EXTENSIONS },
        { name: 'All files', extensions: ['*'] },
      ],
    };
    const parent = parentOf(e);
    const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths.length) return null;
    return library.importPaths(res.filePaths, optId(folderId));
  });

  handle(IPC.libCreateFolder, (_e, name, parentId) => library.createFolder(String(name ?? ''), optId(parentId)));
  handle(IPC.libRenameFolder, (_e, fid, name) => library.renameFolder(id(fid), String(name ?? '')));
  handle(IPC.libMoveFolder, (_e, fid, parentId) => library.moveFolder(id(fid), nullableId(parentId)));
  handle(IPC.libDeleteFolder, (_e, fid) => library.deleteFolder(id(fid)));
  handle(IPC.libRename, (_e, did, name) => library.rename(id(did), String(name ?? '')));
  handle(IPC.libMove, (_e, did, folderId) => library.move(id(did), nullableId(folderId)));
  handle(IPC.libCopy, (_e, did, folderId) => library.copy(id(did), nullableId(folderId)));
  handle(IPC.libTrash, (_e, did) => library.trash(id(did)));
  handle(IPC.libRestore, (_e, did) => library.restore(id(did)));
  handle(IPC.libPurge, (_e, did) => library.purge(id(did)));
  handle(IPC.libVerify, (_e, did) => library.verify(id(did)));
  handle(IPC.libRecover, () => recover());
  handle(IPC.libRecovery, () => lastRecovery);
  handle(IPC.libAdopt, (_e, rels) => library.adopt(Array.isArray(rels) ? rels.filter((r) => str(r, 1000)).slice(0, 1000) : []));

  handle(IPC.libExport, async (e, did) => {
    const doc = data.current.documents.find((d) => d.id === did);
    if (!doc) return { ok: false, error: 'That file is not in the library' };
    const opts = { title: 'Export a copy', defaultPath: path.join(app.getPath('downloads'), doc.name), filters: [{ name: doc.ext.toUpperCase(), extensions: [doc.ext] }] };
    const parent = parentOf(e);
    const res = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    return library.exportTo(doc.id, res.filePath);
  });

  const livePath = (did: unknown) => {
    const p = library.filePath(id(did));
    if (!fs.existsSync(p)) throw new Error('The file is missing from the library folder.');
    return p;
  };
  handle(IPC.libPreview, async (_e, did) => {
    try {
      const doc = data.current.documents.find((d) => d.id === did);
      if (!doc) return { kind: 'none', reason: 'That file is not in the library.' };
      return await buildPreview(livePath(did), doc.name);
    } catch (err) {
      return { kind: 'none', reason: (err as Error).message };
    }
  });
  handle(IPC.libOpen, async (_e, did) => {
    try {
      const file = livePath(did);
      if (isRunnable(file)) return { ok: false, error: RUNNABLE_MESSAGE };
      const err = await shell.openPath(file);
      return err ? { ok: false, error: err } : { ok: true };
    } catch (err) { return { ok: false, error: (err as Error).message }; }
  });
  handle(IPC.libShowInFolder, (_e, did) => {
    try { shell.showItemInFolder(livePath(did)); return { ok: true }; } catch (err) { return { ok: false, error: (err as Error).message }; }
  });
  handle(IPC.libOpenPdf, (_e, did) => {
    try {
      const file = livePath(did);
      if (!/\.pdf$/i.test(file)) return { ok: false, error: 'Not a PDF' };
      // Chromium's built-in PDF viewer, in a locked-down window that can only show this file.
      const win = new BrowserWindow({
        width: 900, height: 1000, title: path.basename(file), autoHideMenuBar: true,
        webPreferences: { plugins: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
      });
      const url = pathToFileURL(file).href;
      win.webContents.setWindowOpenHandler(({ url: u }) => { if (u.startsWith('https://')) shell.openExternal(u); return { action: 'deny' }; });
      win.webContents.on('will-navigate', (ev, u) => { if (u !== url) ev.preventDefault(); });
      win.loadURL(url);
      return { ok: true };
    } catch (err) { return { ok: false, error: (err as Error).message }; }
  });

  // ----- note history -----
  handle(IPC.noteHistory, (_e, noteId) => (str(noteId, 64) ? history.list(noteId) : []));
  handle(IPC.noteRestoreVersion, (_e, noteId, versionId) => {
    if (!str(noteId, 64) || !str(versionId, 100)) return { ok: false, error: 'Invalid version' };
    const note = data.current.notes.find((n) => n.id === noteId);
    const v = history.get(noteId, versionId);
    if (!note || !v) return { ok: false, error: 'That version was not found' };
    history.record(note, 'restore-version', true); // keep what is being replaced
    const at = new Date().toISOString();
    const r = data.dispatch({ type: 'note/update', id: noteId, patch: { title: v.title, content: v.content, format: v.format, text: v.format === 'html' ? htmlToText(v.content) : null }, at }, 'main');
    return r.ok ? { ok: true } : { ok: false, error: r.error ?? 'Could not restore' };
  });

  // ----- knowledge backup -----
  handle(IPC.knowledgeExport, async (e) => {
    const stamp = new Date().toISOString().slice(0, 10);
    const opts = {
      title: 'Back up notes & documents',
      defaultPath: path.join(app.getPath('documents'), `myzone-notes-documents-${stamp}.json`),
      filters: [{ name: 'Backup', extensions: ['json'] }],
    };
    const parent = parentOf(e);
    const res = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    const backup = buildKnowledgeBackup(data.current, history.all(), getRoot());
    const text = JSON.stringify(backup, null, 1);
    fs.writeFileSync(res.filePath, text, 'utf8');
    if (fs.readFileSync(res.filePath, 'utf8') !== text) return { ok: false, error: 'The backup file could not be verified' };
    return { ok: true, path: res.filePath, summary: summarize(backup) };
  });
  handle(IPC.knowledgeImport, async (e) => {
    const opts = { title: 'Restore notes & documents', properties: ['openFile' as const], filters: [{ name: 'Backup', extensions: ['json'] }] };
    const parent = parentOf(e);
    const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    let raw: unknown;
    try { raw = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')); } catch (err) { return { ok: false, error: `Could not read that file: ${(err as Error).message}` }; }
    const parsed = parseKnowledgeBackup(raw);
    if (!parsed.ok) return parsed;
    const b = parsed.backup;
    // The whole data file is snapshotted (pre-import) by DataService before this is applied.
    const r = data.dispatch({ type: 'knowledge/restore', notes: b.notes, noteFolders: b.noteFolders, docFolders: b.docFolders, documents: b.documents, at: new Date().toISOString() }, 'main');
    if (!r.ok) return { ok: false, error: r.error ?? 'Restore failed' };
    for (const [noteId, versions] of Object.entries(b.noteHistory)) history.merge(noteId, versions);
    const report = await recover();
    return { ok: true, summary: summarize(b), missingFiles: report.missing.length };
  });

  return { library, history };
}

/** Very small HTML → text for search (the renderer does the real extraction while editing). */
export function htmlToText(html: string): string {
  return html.replace(/<(br|\/p|\/h[1-6]|\/li|\/tr)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, 200_000);
}
