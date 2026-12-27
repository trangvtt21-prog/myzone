// @vitest-environment node
// Document library file operations against real temporary folders.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyAction } from '../../src/shared/actions';
import { createEmptyData } from '../../src/shared/defaults';
import { actionSchema, MAIN_ONLY_ACTIONS } from '../../src/shared/schema';
import type { Action, AppData } from '../../src/shared/types';
import { LibraryService, type DataPort } from '../../src/main/library/library-service';
import { copyVerified, invalidName, resolveInside, sanitizeName, uniqueName, TEMP_PREFIX } from '../../src/main/library/files';

class MemoryData implements DataPort {
  current: AppData = createEmptyData();
  log: Action[] = [];
  dispatch(action: Action) {
    const parsed = actionSchema.safeParse(action); // everything the library writes must be valid
    if (!parsed.success) return { ok: false, error: parsed.error.message };
    this.log.push(parsed.data);
    this.current = applyAction(this.current, parsed.data);
    return { ok: true };
  }
}

let tmp: string;
let root: string;
let src: string;
let data: MemoryData;
let lib: LibraryService;
const sha = (p: string) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const write = (name: string, content: string | Buffer) => { const p = path.join(src, name); fs.writeFileSync(p, content); return p; };
const PDF = (text: string) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-lib-'));
  root = path.join(tmp, 'Library');
  src = path.join(tmp, 'source');
  fs.mkdirSync(src);
  data = new MemoryData();
  lib = new LibraryService(data, () => root);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('names and paths', () => {
  it('rejects names Windows cannot store', () => {
    for (const bad of ['', '   ', 'a<b', 'a:b', 'a"b', 'a/b', 'a\\b', 'a|b', 'a?b', 'a*b', 'tab\tname', 'ends.', 'ends ', 'CON', 'con.txt', 'NUL', 'COM1', 'lpt9.pdf', 'x'.repeat(201), '.trash', `${TEMP_PREFIX}x`]) {
      expect(invalidName(bad), bad).not.toBeNull();
    }
    for (const ok of ['Report.pdf', 'Ghi chú tiếng Việt.docx', 'a (2).png', 'CONTRACT.pdf', 'com10.txt']) expect(invalidName(ok), ok).toBeNull();
  });

  it('sanitizes imported names instead of failing', () => {
    expect(sanitizeName('a:b?.pdf')).toBe('a_b_.pdf');
    expect(sanitizeName('CON.txt')).toBe('_CON.txt');
    expect(sanitizeName('trailing. ')).toBe('trailing');
  });

  it('never lets a library path escape the library folder', () => {
    for (const bad of ['../x', 'a/../../x', '..\\x', '/etc/passwd', 'C:\\Windows\\x', '\\\\server\\share', './a', '']) {
      expect(() => resolveInside(root, bad), bad).toThrow();
    }
    expect(resolveInside(root, 'Work/Plans/a.pdf')).toBe(path.join(root, 'Work', 'Plans', 'a.pdf'));
  });

  it('finds free names case-insensitively', () => {
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'Report.pdf'), 'x');
    fs.writeFileSync(path.join(root, 'report (2).PDF'), 'x');
    expect(uniqueName(root, 'REPORT.pdf')).toBe('REPORT (3).pdf');
    expect(uniqueName(root, 'Other.pdf')).toBe('Other.pdf');
  });

  it('copyVerified never overwrites an existing file', async () => {
    const a = write('a.txt', 'new');
    const b = write('b.txt', 'keep me');
    await expect(copyVerified(a, b)).rejects.toThrow();
    expect(fs.readFileSync(b, 'utf8')).toBe('keep me');
  });
});

describe('import', () => {
  it('copies files in, records metadata and checksum, and leaves the original untouched', async () => {
    const p = write('Plan.pdf', PDF('plan'));
    const before = { hash: sha(p), mtime: fs.statSync(p).mtimeMs };
    const r = await lib.importPaths([p]);
    expect(r.errors).toEqual([]);
    expect(r.imported).toHaveLength(1);
    const d = r.imported[0];
    expect(d).toMatchObject({ name: 'Plan.pdf', relPath: 'Plan.pdf', ext: 'pdf', mimeType: 'application/pdf', storageStatus: 'LOCAL_ONLY', originalName: 'Plan.pdf', tags: [] });
    expect(d.sha256).toBe(before.hash);
    expect(d.size).toBe(fs.statSync(p).size);
    expect(sha(path.join(root, 'Plan.pdf'))).toBe(before.hash);
    expect({ hash: sha(p), mtime: fs.statSync(p).mtimeMs }).toEqual(before); // original unchanged
    expect(data.current.documents).toHaveLength(1);
    // The database holds metadata only, never file contents.
    expect(JSON.stringify(data.current)).not.toContain('%PDF');
    expect(fs.readdirSync(root).filter((n) => n.startsWith(TEMP_PREFIX))).toEqual([]);
  });

  it('gives duplicate names a number and skips identical content in the same folder', async () => {
    const a = write('Notes.txt', 'first');
    await lib.importPaths([a]);
    fs.writeFileSync(a, 'second (different content, same name)');
    const r2 = await lib.importPaths([a]);
    expect(r2.imported[0].name).toBe('Notes (2).txt');
    const r3 = await lib.importPaths([a]); // same content as Notes (2)
    expect(r3.imported).toEqual([]);
    expect(r3.duplicates[0]).toMatchObject({ existingName: 'Notes (2).txt' });
    expect(fs.readFileSync(path.join(root, 'Notes.txt'), 'utf8')).toBe('first'); // never overwritten
    expect(fs.readdirSync(root).sort()).toEqual(['Notes (2).txt', 'Notes.txt']);
  });

  it('reports unsupported, missing and disguised files without stopping the batch', async () => {
    const good = write('ok.png', PNG);
    const exe = write('setup.exe', 'MZ');
    const fake = write('invoice.pdf', 'MZ this is not a pdf');
    const r = await lib.importPaths([exe, path.join(src, 'nope.pdf'), fake, src, 'relative/path.pdf', good]);
    expect(r.imported.map((d) => d.name)).toEqual(['ok.png']);
    expect(r.errors.map((e) => e.error)).toEqual([
      expect.stringMatching(/Unsupported file type/),
      'File not found',
      expect.stringMatching(/does not look like a \.pdf/),
      expect.stringMatching(/Only files/),
      'Not a valid file path',
    ]);
  });

  it('accepts every supported type', async () => {
    const files = [
      write('a.pdf', PDF('a')), write('b.docx', Buffer.from('PK\x03\x04docx')), write('c.xlsx', Buffer.from('PK\x03\x04xlsx')),
      write('d.pptx', Buffer.from('PK\x03\x04pptx')), write('e.txt', 'hello'), write('f.png', PNG),
      write('g.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0])), write('h.gif', 'GIF89a'), write('i.webp', Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), write('j.bmp', 'BM\0\0'),
    ];
    const r = await lib.importPaths(files);
    expect(r.errors).toEqual([]);
    expect(r.imported.map((d) => d.mimeType)).toEqual([
      'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/plain', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp',
    ]);
  });

  it('streams a large file (200 MB) with a verified checksum', async () => {
    const big = path.join(src, 'big.txt');
    const chunk = Buffer.alloc(1024 * 1024, 'abcdefghij');
    const fd = fs.openSync(big, 'w');
    for (let i = 0; i < 200; i++) fs.writeSync(fd, chunk);
    fs.closeSync(fd);
    const expected = createHash('sha256');
    for (let i = 0; i < 200; i++) expected.update(chunk);
    const heapBefore = process.memoryUsage().rss;
    const r = await lib.importPaths([big]);
    expect(r.errors).toEqual([]);
    expect(r.imported[0].size).toBe(200 * 1024 * 1024);
    expect(r.imported[0].sha256).toBe(expected.digest('hex'));
    expect(fs.statSync(path.join(root, 'big.txt')).size).toBe(200 * 1024 * 1024);
    // Streaming: memory did not grow by anything like the file size.
    expect(process.memoryUsage().rss - heapBefore).toBeLessThan(120 * 1024 * 1024);
  }, 120_000);
});

describe('folders and file operations', () => {
  it('creates nested folders as real folders and refuses clashes and bad names', async () => {
    const work = await lib.createFolder('Work');
    expect(work.ok).toBe(true);
    if (!work.ok) return;
    const plans = await lib.createFolder('Plans', work.folder.id);
    expect(plans.ok && plans.folder.relPath).toBe('Work/Plans');
    expect(fs.statSync(path.join(root, 'Work', 'Plans')).isDirectory()).toBe(true);
    expect(await lib.createFolder('work')).toMatchObject({ ok: false, error: expect.stringMatching(/already there/) });
    expect(await lib.createFolder('a:b')).toMatchObject({ ok: false });
    expect(await lib.createFolder('PRN')).toMatchObject({ ok: false, error: expect.stringMatching(/reserved/) });
    expect(await lib.createFolder('x', 'no-such-folder')).toMatchObject({ ok: false });
  });

  it('renames safely: keeps the extension, refuses taken names, never overwrites', async () => {
    const [a, b] = (await lib.importPaths([write('a.txt', 'A'), write('b.txt', 'B')])).imported;
    expect(await lib.rename(a.id, 'b.txt')).toMatchObject({ ok: false, error: expect.stringMatching(/already in this folder/) });
    expect(await lib.rename(a.id, 'B.TXT')).toMatchObject({ ok: false, error: expect.stringMatching(/already/) });
    expect(await lib.rename(a.id, 'a.pdf')).toMatchObject({ ok: false, error: expect.stringMatching(/keep the "\.txt"/) });
    expect(await lib.rename(a.id, 'bad|name.txt')).toMatchObject({ ok: false });
    expect(fs.readFileSync(path.join(root, 'b.txt'), 'utf8')).toBe('B');
    expect(await lib.rename(a.id, 'Alpha.txt')).toEqual({ ok: true });
    expect(fs.readFileSync(path.join(root, 'Alpha.txt'), 'utf8')).toBe('A');
    expect(fs.existsSync(path.join(root, 'a.txt'))).toBe(false);
    expect(data.current.documents.find((d) => d.id === a.id)).toMatchObject({ name: 'Alpha.txt', relPath: 'Alpha.txt' });
    expect(b.name).toBe('b.txt');
  });

  it('moves and copies with numbered names when the target has the same name', async () => {
    const f = await lib.createFolder('Archive');
    if (!f.ok) throw new Error(f.error);
    const [doc] = (await lib.importPaths([write('r.txt', 'root copy')])).imported;
    const [inArchive] = (await lib.importPaths([write('r.txt', 'archive copy')], f.folder.id)).imported;
    expect(inArchive.name).toBe('r.txt');
    const moved = await lib.move(doc.id, f.folder.id);
    expect(moved).toEqual({ ok: true, name: 'r (2).txt' });
    expect(fs.readFileSync(path.join(root, 'Archive', 'r.txt'), 'utf8')).toBe('archive copy');
    expect(fs.readFileSync(path.join(root, 'Archive', 'r (2).txt'), 'utf8')).toBe('root copy');
    const copied = await lib.copy(doc.id, null);
    expect(copied.ok && copied.document).toMatchObject({ name: 'r (2).txt', relPath: 'r (2).txt', storageStatus: 'LOCAL_ONLY' });
    if (copied.ok) expect(copied.document.sha256).toBe(data.current.documents.find((d) => d.id === doc.id)!.sha256);
    const again = await lib.copy(doc.id, f.folder.id);
    expect(again.ok && again.document.name).toBe('r (3).txt');
  });

  it('renames and moves folders with everything inside them', async () => {
    const a = await lib.createFolder('A'); if (!a.ok) throw new Error();
    const b = await lib.createFolder('B', a.folder.id); if (!b.ok) throw new Error();
    const c = await lib.createFolder('C'); if (!c.ok) throw new Error();
    const [doc] = (await lib.importPaths([write('deep.txt', 'deep')], b.folder.id)).imported;
    expect(doc.relPath).toBe('A/B/deep.txt');
    expect(await lib.renameFolder(a.folder.id, 'Alpha')).toEqual({ ok: true });
    expect(data.current.documents[0].relPath).toBe('Alpha/B/deep.txt');
    expect(fs.readFileSync(path.join(root, 'Alpha', 'B', 'deep.txt'), 'utf8')).toBe('deep');
    expect(await lib.moveFolder(a.folder.id, b.folder.id)).toMatchObject({ ok: false, error: expect.stringMatching(/into itself/) });
    expect(await lib.moveFolder(b.folder.id, c.folder.id)).toEqual({ ok: true });
    expect(data.current.documents[0].relPath).toBe('C/B/deep.txt');
    expect(data.current.docFolders.find((f) => f.id === b.folder.id)).toMatchObject({ parentId: c.folder.id, relPath: 'C/B' });
    expect(fs.readFileSync(path.join(root, 'C', 'B', 'deep.txt'), 'utf8')).toBe('deep');
    expect(await lib.renameFolder(c.folder.id, 'Alpha')).toMatchObject({ ok: false });
  });

  it('only deletes empty folders and keeps unknown files on disk', async () => {
    const f = await lib.createFolder('Box'); if (!f.ok) throw new Error();
    const [doc] = (await lib.importPaths([write('x.txt', 'x')], f.folder.id)).imported;
    expect(await lib.deleteFolder(f.folder.id)).toMatchObject({ ok: false, error: expect.stringMatching(/still has files/) });
    await lib.trash(doc.id);
    fs.writeFileSync(path.join(root, 'Box', 'mine.txt'), 'added in Explorer');
    expect(await lib.deleteFolder(f.folder.id)).toMatchObject({ ok: false, error: expect.stringMatching(/not in the library/) });
    fs.rmSync(path.join(root, 'Box', 'mine.txt'));
    expect(await lib.deleteFolder(f.folder.id)).toEqual({ ok: true });
    expect(fs.existsSync(path.join(root, 'Box'))).toBe(false);
    // The trashed file can still be restored, to the top level.
    expect(await lib.restore(doc.id)).toEqual({ ok: true, name: 'x.txt' });
    expect(fs.readFileSync(path.join(root, 'x.txt'), 'utf8')).toBe('x');
  });

  it('deletes to the bin, restores without overwriting, and purges only from the bin', async () => {
    const [doc] = (await lib.importPaths([write('t.txt', 'one')])).imported;
    expect(await lib.purge(doc.id)).toMatchObject({ ok: false, error: expect.stringMatching(/bin first/) });
    expect(await lib.trash(doc.id)).toEqual({ ok: true });
    const trashed = data.current.documents[0];
    expect(trashed.deletedAt).toBeTruthy();
    expect(fs.existsSync(path.join(root, 't.txt'))).toBe(false);
    expect(fs.readFileSync(path.join(root, trashed.trashRelPath!), 'utf8')).toBe('one');
    // Something new took the name meanwhile.
    await lib.importPaths([write('t.txt', 'two')]);
    expect(await lib.restore(doc.id)).toEqual({ ok: true, name: 't (2).txt' });
    expect(fs.readFileSync(path.join(root, 't.txt'), 'utf8')).toBe('two');
    expect(fs.readFileSync(path.join(root, 't (2).txt'), 'utf8')).toBe('one');
    await lib.trash(doc.id);
    const trashPath = path.join(root, data.current.documents.find((d) => d.id === doc.id)!.trashRelPath!);
    expect(await lib.purge(doc.id)).toEqual({ ok: true });
    expect(fs.existsSync(trashPath)).toBe(false);
    expect(data.current.documents.map((d) => d.name)).toEqual(['t.txt']);
  });

  it('exports a verified copy and never replaces an existing file', async () => {
    const [doc] = (await lib.importPaths([write('e.txt', 'export me')])).imported;
    const out = path.join(tmp, 'out');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'e.txt'), 'already here');
    const r = await lib.exportTo(doc.id, path.join(out, 'e.txt'));
    expect(r).toEqual({ ok: true, path: path.join(out, 'e (2).txt') });
    expect(fs.readFileSync(path.join(out, 'e.txt'), 'utf8')).toBe('already here');
    expect(fs.readFileSync(path.join(out, 'e (2).txt'), 'utf8')).toBe('export me');
    expect(await lib.exportTo(doc.id, path.join(tmp, 'missing-dir', 'e.txt'))).toMatchObject({ ok: false });
  });

  it('verifies checksums and notices changed files', async () => {
    const [doc] = (await lib.importPaths([write('v.txt', 'original')])).imported;
    expect(await lib.verify(doc.id)).toMatchObject({ ok: true, matches: true });
    fs.writeFileSync(path.join(root, 'v.txt'), 'edited outside the app');
    expect(await lib.verify(doc.id)).toMatchObject({ ok: true, matches: false });
  });

  it('serializes concurrent imports so names never collide', async () => {
    const files = Array.from({ length: 6 }, (_, i) => { const d = path.join(src, `d${i}`); fs.mkdirSync(d); const p = path.join(d, 'same.txt'); fs.writeFileSync(p, `content ${i}`); return p; });
    const reports = await Promise.all(files.map((f) => lib.importPaths([f])));
    const names = reports.flatMap((r) => r.imported.map((d) => d.name)).sort();
    expect(names).toEqual(['same (2).txt', 'same (3).txt', 'same (4).txt', 'same (5).txt', 'same (6).txt', 'same.txt']);
    expect(new Set(fs.readdirSync(root)).size).toBe(6);
  });
});

describe('recovery after restart', () => {
  it('cleans unfinished imports, flags missing files, notices returns and lists files added outside the app', async () => {
    const f = await lib.createFolder('Sub'); if (!f.ok) throw new Error();
    const [keep, gone] = (await lib.importPaths([write('keep.txt', 'k'), write('gone.txt', 'g')])).imported;
    // Simulate a crash mid-import, a file deleted in Explorer, and files dropped into the folder.
    fs.writeFileSync(path.join(root, `${TEMP_PREFIX}abc`), 'half a file');
    fs.writeFileSync(path.join(root, 'Sub', `${TEMP_PREFIX}def`), 'half a file');
    fs.renameSync(path.join(root, 'gone.txt'), path.join(tmp, 'gone-elsewhere.txt'));
    fs.writeFileSync(path.join(root, 'Sub', 'dropped.png'), PNG);
    fs.writeFileSync(path.join(root, 'ignored.exe'), 'MZ');
    fs.rmSync(path.join(root, 'Sub'), { recursive: true, force: false }); // folder removed too…
    fs.mkdirSync(path.join(root, 'Sub2'));
    fs.writeFileSync(path.join(root, 'Sub2', 'dropped.png'), PNG);

    // "Restart": a new service over the same saved data.
    const lib2 = new LibraryService(data, () => root);
    const r = await lib2.recover();
    expect(r.tempFilesRemoved).toEqual([`${TEMP_PREFIX}abc`]);
    expect(r.missing).toEqual([gone.id]);
    expect(r.foldersRecreated).toEqual(['Sub']);
    expect(r.orphans).toEqual(['Sub2/dropped.png']);
    expect(data.current.documents.find((d) => d.id === gone.id)!.missingSince).toBeTruthy();
    expect(data.current.documents.find((d) => d.id === keep.id)!.missingSince).toBeUndefined();
    expect(await lib2.rename(gone.id, 'renamed.txt')).toMatchObject({ ok: false, error: expect.stringMatching(/missing/) });

    // The file comes back: the flag clears.
    fs.renameSync(path.join(tmp, 'gone-elsewhere.txt'), path.join(root, 'gone.txt'));
    const r2 = await lib2.recover();
    expect(r2.reappeared).toEqual([gone.id]);
    expect(data.current.documents.find((d) => d.id === gone.id)!.missingSince).toBeUndefined();

    // Files found in the folder can be added in place (no copy).
    const adopted = await lib2.adopt(r2.orphans);
    expect(adopted.imported[0]).toMatchObject({ name: 'dropped.png', relPath: 'Sub2/dropped.png' });
    expect(data.current.docFolders.find((x) => x.name === 'Sub2')).toBeTruthy();
    expect((await lib2.recover()).orphans).toEqual([]);
    expect(await lib2.adopt(['../escape.png'])).toMatchObject({ errors: [expect.objectContaining({ error: expect.stringMatching(/inside the library/) })] });
  });

  it('flags everything when the whole library folder is unavailable, without recreating it', async () => {
    await lib.importPaths([write('a.txt', 'a')]);
    fs.renameSync(root, path.join(tmp, 'unplugged'));
    const r = await new LibraryService(data, () => root).recover();
    expect(r.missing).toHaveLength(1);
    expect(fs.existsSync(root)).toBe(false);
  });
});

describe('changing the library folder', () => {
  it('copies everything (with the bin) and verifies it, leaving the old folder untouched', async () => {
    const f = await lib.createFolder('Work'); if (!f.ok) throw new Error();
    await lib.importPaths([write('a.txt', 'a')], f.folder.id);
    const [b] = (await lib.importPaths([write('b.txt', 'b')])).imported;
    await lib.trash(b.id);
    const next = path.join(tmp, 'NewLibrary');
    const r = await lib.copyLibraryTo(next);
    expect(r).toEqual({ ok: true, copied: 2, reused: 0 });
    expect(fs.readFileSync(path.join(next, 'Work', 'a.txt'), 'utf8')).toBe('a');
    expect(fs.readFileSync(path.join(root, 'Work', 'a.txt'), 'utf8')).toBe('a');
    // Running it again reuses identical files.
    expect(await lib.copyLibraryTo(next)).toEqual({ ok: true, copied: 0, reused: 2 });
  });

  it('aborts without copying anything when the new folder has different files with the same names', async () => {
    await lib.importPaths([write('a.txt', 'a'), write('c.txt', 'c')]);
    const next = path.join(tmp, 'Other');
    fs.mkdirSync(next);
    fs.writeFileSync(path.join(next, 'a.txt'), 'someone else’s file');
    const r = await lib.copyLibraryTo(next);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/a\.txt.*Nothing was copied/) });
    expect(fs.readdirSync(next)).toEqual(['a.txt']);
    expect(fs.readFileSync(path.join(next, 'a.txt'), 'utf8')).toBe('someone else’s file');
    expect(await lib.copyLibraryTo(path.join(root, 'inside'))).toMatchObject({ ok: false });
  });
});

describe('metadata actions', () => {
  it('only main-process actions can create or remove library records', () => {
    expect([...MAIN_ONLY_ACTIONS].sort()).toEqual(['docFolder/remove', 'docFolder/upsert', 'document/markSynced', 'document/remove', 'document/upsert', 'knowledge/restore']);
  });

  it('sync needs explicit consent and nothing becomes SYNCED without it', async () => {
    const [doc] = (await lib.importPaths([write('s.txt', 's')])).imported;
    const at = new Date().toISOString();
    expect(actionSchema.safeParse({ type: 'document/requestSync', id: doc.id, at }).success).toBe(false);
    expect(actionSchema.safeParse({ type: 'document/requestSync', id: doc.id, consent: false, at }).success).toBe(false);
    data.dispatch({ type: 'document/markSynced', id: doc.id, at });
    expect(data.current.documents[0].storageStatus).toBe('LOCAL_ONLY');
    data.dispatch({ type: 'document/requestSync', id: doc.id, consent: true, at });
    expect(data.current.documents[0]).toMatchObject({ storageStatus: 'SYNC_PENDING', syncConsentAt: at });
    data.dispatch({ type: 'document/cancelSync', id: doc.id, at });
    expect(data.current.documents[0]).toMatchObject({ storageStatus: 'LOCAL_ONLY' });
    expect(data.current.documents[0].syncConsentAt).toBeUndefined();
    data.dispatch({ type: 'document/setTags', id: doc.id, tags: ['Work', 'work', ' plan '], at });
    expect(data.current.documents[0].tags).toEqual(['Work', 'plan']);
  });
});
