// @vitest-environment node
// Phase 3: notes data model, migration v3 -> v4, note history, knowledge backup,
// previews, and the portable (IndexedDB) library used by the browser build.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { applyAction } from '../../src/shared/actions';
import { createEmptyData } from '../../src/shared/defaults';
import { migrateAndValidate } from '../../src/shared/migrations';
import { actionSchema, SCHEMA_VERSION } from '../../src/shared/schema';
import { searchNotes, notesLinkedTo, describeLink, allTags, searchDocuments } from '../../src/shared/logic/notes';
import type { Action, ActionInput, AppData, Note } from '../../src/shared/types';
import { NoteHistoryService, VERSION_INTERVAL_MS } from '../../src/main/note-history';
import { buildKnowledgeBackup, parseKnowledgeBackup, summarize } from '../../src/main/knowledge-backup';
import { buildPreview } from '../../src/main/library/preview';
import { IdbStore } from '../../src/renderer/src/storage/idb';
import { BrowserLibrary } from '../../src/renderer/src/storage/browser-library';
import fixture from './fixtures/v1-data.json';

const at = '2026-12-14T10:00:00.000Z';
const act = (data: AppData, ...actions: ActionInput[]) => actions.reduce((d, a) => {
  const parsed = actionSchema.parse({ ...a, at });
  return applyAction(d, parsed);
}, data);
const note = (p: Partial<Note> = {}): Note => ({ id: 'n1', title: 'Plan', content: '', color: 'cream', pinned: false, createdAt: at, updatedAt: at, ...p });

let tmp: string;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-kb-')); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('v3 -> v4 migration', () => {
  it('adds note folders and the library without touching existing notes', () => {
    const v3 = migrateAndValidate(JSON.parse(JSON.stringify(fixture)), at).data;
    const { noteFolders: _a, docFolders: _b, documents: _c, ...asV3 } = { ...v3, schemaVersion: 3 };
    void _a; void _b; void _c;
    const r = migrateAndValidate(JSON.parse(JSON.stringify(asV3)), at);
    expect(SCHEMA_VERSION).toBe(6);
    expect(r).toMatchObject({ migrated: true, repaired: false, fromVersion: 3, dropped: [] });
    expect(r.data.notes).toEqual(v3.notes); // plain-text notes unchanged, no format field added
    expect(r.data.notes[0].format).toBeUndefined();
    expect([r.data.noteFolders, r.data.docFolders, r.data.documents]).toEqual([[], [], []]);
    for (const k of ['goals', 'tasks', 'habits', 'categories', 'goalCategories', 'events', 'eventCategories'] as const) expect(r.data[k]).toEqual(v3[k]);
    expect(r.data.migrationLog?.at(-1)).toMatchObject({ from: 3, to: 6, notes: [expect.stringMatching(/1 existing note/), expect.stringMatching(/no past progress was created/), expect.stringMatching(/countdowns/)] });
    // v1 goes all the way to v4 in one load.
    expect(migrateAndValidate(JSON.parse(JSON.stringify(fixture)), at).data.schemaVersion).toBe(6);
  });

  it('keeps fields from newer versions and quarantines only broken library records', () => {
    const d = { ...createEmptyData(), notes: [note({ futureField: 1 } as Partial<Note>)], documents: [{ id: 'bad', name: 'x' }] };
    const r = migrateAndValidate(d, at);
    expect((r.data.notes[0] as Record<string, unknown>).futureField).toBe(1);
    expect(r.dropped).toEqual([expect.objectContaining({ collection: 'documents' })]);
  });
});

describe('notes reducer', () => {
  it('soft deletes, restores, purges only from the bin, and favorites', () => {
    let d = act(createEmptyData(), { type: 'note/add', note: note() });
    d = act(d, { type: 'note/purge', id: 'n1' });
    expect(d.notes).toHaveLength(1); // not in the bin yet
    d = act(d, { type: 'note/delete', id: 'n1' });
    expect(d.notes[0].deletedAt).toBe(at);
    d = act(d, { type: 'note/restore', id: 'n1' }, { type: 'note/setFavorite', id: 'n1', favorite: true });
    expect(d.notes[0]).toMatchObject({ deletedAt: undefined, pinned: true });
    d = act(d, { type: 'note/delete', id: 'n1' }, { type: 'note/purge', id: 'n1' });
    expect(d.notes).toEqual([]);
  });

  it('nests folders, prevents cycles, and never deletes notes with a folder', () => {
    const f = (id: string, parentId?: string) => ({ id, name: id, parentId, order: 0, createdAt: at });
    let d = act(createEmptyData(), { type: 'noteFolder/add', folder: f('a') }, { type: 'noteFolder/add', folder: f('b', 'a') }, { type: 'noteFolder/add', folder: f('c', 'b') });
    d = act(d, { type: 'noteFolder/add', folder: f('x', 'missing') });
    expect(d.noteFolders.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    const before = d;
    d = act(d, { type: 'noteFolder/update', id: 'a', patch: { parentId: 'c' } });
    expect(d).toBe(before); // cycle refused
    d = act(d, { type: 'note/add', note: note({ id: 'n1', folderId: 'c' }) }, { type: 'note/add', note: note({ id: 'n2', folderId: 'a' }) });
    d = act(d, { type: 'noteFolder/delete', id: 'b' });
    expect(d.noteFolders.filter((x) => x.deletedAt).map((x) => x.id)).toEqual(['b', 'c']);
    expect(d.notes.map((n) => [n.id, n.folderId, n.deletedAt])).toEqual([['n1', 'a', undefined], ['n2', 'a', undefined]]);
  });

  it('accepts rich HTML notes far larger than the old 20k limit', () => {
    const content = `<p>${'x'.repeat(100_000)}</p>`;
    expect(actionSchema.safeParse({ type: 'note/add', note: note({ content, format: 'html', text: 'x' }), at }).success).toBe(true);
  });

  it('searches title, text and tags, filters by folder and tag, and lists linked notes', () => {
    let d = createEmptyData();
    d = { ...d, goals: [{ ...(fixture.goals[0] as object), id: 'g1', title: 'IELTS', categoryId: 'gcat-learning', priority: 'medium', order: 0, milestones: [{ id: 'm1', title: 'Mock test', done: false }] } as AppData['goals'][0]] };
    d = act(d,
      { type: 'noteFolder/add', folder: { id: 'f1', name: 'Study', order: 0, createdAt: at } },
      { type: 'noteFolder/add', folder: { id: 'f2', name: 'Exams', parentId: 'f1', order: 0, createdAt: at } },
      { type: 'note/add', note: note({ id: 'a', title: 'Vocabulary', format: 'html', content: '<p>Words <b>daily</b></p>', text: 'Words daily', tags: ['English'], folderId: 'f2', links: [{ type: 'goal', id: 'g1' }, { type: 'milestone', id: 'm1', goalId: 'g1' }] }) },
      { type: 'note/add', note: note({ id: 'b', title: 'Groceries', content: 'milk, eggs', tags: ['home'] }) },
      { type: 'note/add', note: note({ id: 'c', title: 'Old', content: 'daily words', deletedAt: at }) },
    );
    expect(searchNotes(d, { kind: 'all' }, 'daily').map((n) => n.id)).toEqual(['a']);
    expect(searchNotes(d, { kind: 'all' }, '#english').map((n) => n.id)).toEqual(['a']);
    expect(searchNotes(d, { kind: 'all' }, '', ['HOME']).map((n) => n.id)).toEqual(['b']);
    expect(searchNotes(d, { kind: 'folder', id: 'f1' }).map((n) => n.id)).toEqual(['a']); // includes sub-folders
    expect(searchNotes(d, { kind: 'folder', id: 'f1', includeSubfolders: false })).toEqual([]);
    expect(searchNotes(d, { kind: 'unfiled' }).map((n) => n.id)).toEqual(['b']);
    expect(searchNotes(d, { kind: 'deleted' }).map((n) => n.id)).toEqual(['c']);
    expect(notesLinkedTo(d.notes, 'goal', 'g1').map((n) => n.id)).toEqual(['a']);
    expect(describeLink(d, { type: 'milestone', id: 'm1', goalId: 'g1' })).toMatchObject({ label: 'Mock test (IELTS)', route: '/goals/g1', exists: true });
    expect(describeLink(d, { type: 'task', id: 'nope' })).toMatchObject({ exists: false });
    expect(allTags(d.notes).map((t) => t.tag)).toEqual(['English', 'home']);
  });

  it('searches documents by name and tag across folders', () => {
    const doc = (id: string, name: string, tags: string[], folderId?: string) => ({ id, name, folderId, relPath: name, ext: 'pdf', mimeType: 'application/pdf', size: 1, sha256: 'a'.repeat(64), tags, storageStatus: 'LOCAL_ONLY' as const, originalName: name, createdAt: at, updatedAt: at });
    const docs = [doc('1', 'Contract.pdf', ['work']), doc('2', 'Invoice March.pdf', ['finance', 'work'], 'f'), doc('3', 'Photo.pdf', [])];
    expect(searchDocuments(docs, { folderId: null }).map((d) => d.id)).toEqual(['1', '3']);
    expect(searchDocuments(docs, { folderId: null, query: 'invoice' }).map((d) => d.id)).toEqual(['2']);
    expect(searchDocuments(docs, { folderId: null, tags: ['work'] }).map((d) => d.id)).toEqual(['1', '2']);
    expect(searchDocuments(docs, { folderId: null, query: '#finance' }).map((d) => d.id)).toEqual(['2']);
  });
});

describe('note version history', () => {
  it('keeps the previous version at most every couple of minutes, and on delete', () => {
    let now = new Date(at);
    const h = new NoteHistoryService(tmp, () => now);
    const data = act(createEmptyData(), { type: 'note/add', note: note({ content: 'v1' }) });
    const upd = (content: string) => actionSchema.parse({ type: 'note/update', id: 'n1', patch: { content }, at }) as Action;
    h.beforeApply(upd('v2'), data);
    expect(h.list('n1').map((v) => v.content)).toEqual(['v1']);
    h.beforeApply(upd('v3'), { ...data, notes: [note({ content: 'v2' })] }); // typing again 0s later: skipped
    expect(h.list('n1')).toHaveLength(1);
    now = new Date(Date.parse(at) + VERSION_INTERVAL_MS + 1);
    h.beforeApply(upd('v4'), { ...data, notes: [note({ content: 'v3' })] });
    expect(h.list('n1').map((v) => v.content)).toEqual(['v1', 'v3']);
    h.beforeApply(actionSchema.parse({ type: 'note/delete', id: 'n1', at }) as Action, { ...data, notes: [note({ content: 'v4' })] });
    expect(h.list('n1').map((v) => [v.content, v.reason])).toEqual([['v1', 'edit'], ['v3', 'edit'], ['v4', 'delete']]);
    // Survives a restart (new service, same folder).
    expect(new NoteHistoryService(tmp).list('n1')).toHaveLength(3);
    expect(() => h.list('../../etc')).not.toThrow();
    expect(h.list('../../etc')).toEqual([]);
    h.beforeApply(actionSchema.parse({ type: 'note/purge', id: 'n1', at }) as Action, { ...data, notes: [note({ content: 'v4', deletedAt: at })] });
    expect(h.list('n1')).toEqual([]);
  });

  it('caps the number of versions', () => {
    let t = Date.parse(at);
    const h = new NoteHistoryService(tmp, () => new Date(t));
    for (let i = 0; i < 130; i++) { t += VERSION_INTERVAL_MS + 1; h.record(note({ content: `v${i}` }), 'edit'); }
    const list = h.list('n1');
    expect(list).toHaveLength(100);
    expect(list.at(-1)!.content).toBe('v129');
  });
});

describe('knowledge backup', () => {
  it('round-trips notes, folders, history and document metadata', () => {
    const h = new NoteHistoryService(tmp);
    h.record(note({ content: 'old text' }), 'edit', true);
    let d = act(createEmptyData(),
      { type: 'note/add', note: note({ content: '<p>new</p>', format: 'html', text: 'new', tags: ['a'] }) },
      { type: 'noteFolder/add', folder: { id: 'f', name: 'F', order: 0, createdAt: at } },
      { type: 'docFolder/upsert', folder: { id: 'df', name: 'Work', relPath: 'Work', createdAt: at } },
      { type: 'document/upsert', document: { id: 'd1', name: 'a.pdf', folderId: 'df', relPath: 'Work/a.pdf', ext: 'pdf', mimeType: 'application/pdf', size: 10, sha256: 'b'.repeat(64), tags: ['x'], storageStatus: 'SYNC_PENDING', syncConsentAt: at, originalName: 'a.pdf', createdAt: at, updatedAt: at } },
    );
    const backup = JSON.parse(JSON.stringify(buildKnowledgeBackup(d, h.all(), 'C:\\Lib', at)));
    const parsed = parseKnowledgeBackup(backup);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(summarize(parsed.backup)).toEqual({ notes: 1, noteFolders: 1, documents: 1, docFolders: 1, versions: 1 });
    // Restore into empty data: only knowledge collections change.
    const before = { ...createEmptyData(), tasks: d.tasks };
    d = act(before, { type: 'knowledge/restore', notes: parsed.backup.notes, noteFolders: parsed.backup.noteFolders, docFolders: parsed.backup.docFolders, documents: parsed.backup.documents });
    expect(d.notes[0].content).toBe('<p>new</p>');
    expect(d.documents[0]).toMatchObject({ storageStatus: 'SYNC_PENDING', relPath: 'Work/a.pdf' });
    expect(d.goalCategories).toEqual(before.goalCategories);
    const h2 = new NoteHistoryService(path.join(tmp, 'other'));
    expect(h2.merge('n1', parsed.backup.noteHistory.n1)).toBe(1);
    expect(h2.merge('n1', parsed.backup.noteHistory.n1)).toBe(0); // idempotent
  });

  it('rejects other files and newer backups', () => {
    expect(parseKnowledgeBackup({ hello: 1 }).ok).toBe(false);
    expect(parseKnowledgeBackup(createEmptyData()).ok).toBe(false);
    const b = buildKnowledgeBackup(createEmptyData(), {}, 'x');
    expect(parseKnowledgeBackup({ ...b, appSchemaVersion: 99 })).toMatchObject({ ok: false, error: expect.stringMatching(/newer version/) });
  });
});

describe('previews', () => {
  it('previews Word, Excel, PowerPoint, text and images; PDFs open in the viewer', async () => {
    const docx = new JSZip();
    docx.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    docx.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    docx.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello from Word &amp; friends</w:t></w:r></w:p></w:body></w:document>');
    fs.writeFileSync(path.join(tmp, 'a.docx'), await docx.generateAsync({ type: 'nodebuffer' }));
    const p1 = await buildPreview(path.join(tmp, 'a.docx'), 'a.docx');
    expect(p1).toMatchObject({ kind: 'html', html: expect.stringContaining('Hello from Word &amp; friends') });

    fs.copyFileSync(path.join(__dirname, 'fixtures', 'sample.xlsx'), path.join(tmp, 'b.xlsx'));
    expect(await buildPreview(path.join(tmp, 'b.xlsx'), 'b.xlsx')).toMatchObject({ kind: 'table', moreSheets: false, sheets: [{ name: 'Budget & Plan', rows: [['Item', 'Amount', 'Due', 'Paid', 'Note'], ['Rent', '450.5', '2026-12-01', 'true', 'monthly <fixed>'], ['Tuition', '1200', '2027-01-15', 'false', 'rich text'], ['', '1650.5', '', '', ''], ['', '', '', '', 'sparse cell']], truncated: false }, { name: 'Ghi chú', rows: [['Tiếng Việt', 'ok']] }] });

    const pptx = new JSZip();
    pptx.file('ppt/slides/slide2.xml', '<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>');
    pptx.file('ppt/slides/slide1.xml', '<p:sld><a:p><a:r><a:t>Title &amp; </a:t></a:r><a:r><a:t>more</a:t></a:r></a:p><a:p><a:r><a:t>Line 2</a:t></a:r></a:p></p:sld>');
    pptx.file('ppt/slides/slide10.xml', '<p:sld></p:sld>');
    fs.writeFileSync(path.join(tmp, 'c.pptx'), await pptx.generateAsync({ type: 'nodebuffer' }));
    expect(await buildPreview(path.join(tmp, 'c.pptx'), 'c.pptx')).toEqual({ kind: 'slides', slides: [{ n: 1, lines: ['Title & more', 'Line 2'] }, { n: 2, lines: ['Second'] }, { n: 10, lines: [] }] });

    fs.writeFileSync(path.join(tmp, 'd.txt'), 'plain ✨');
    expect(await buildPreview(path.join(tmp, 'd.txt'), 'd.txt')).toEqual({ kind: 'text', text: 'plain ✨', truncated: false });
    fs.writeFileSync(path.join(tmp, 'e.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(await buildPreview(path.join(tmp, 'e.png'), 'e.png')).toEqual({ kind: 'image', dataUrl: 'data:image/png;base64,iVBORw==' });
    fs.writeFileSync(path.join(tmp, 'f.pdf'), '%PDF-1.4');
    expect(await buildPreview(path.join(tmp, 'f.pdf'), 'f.pdf')).toEqual({ kind: 'pdf' });
    fs.writeFileSync(path.join(tmp, 'broken.docx'), 'PK not really');
    expect(await buildPreview(path.join(tmp, 'broken.docx'), 'broken.docx')).toMatchObject({ kind: 'none', reason: expect.stringMatching(/Preview failed/) });
  });
});

describe('browser (IndexedDB) library', () => {
  const setup = (name: string) => {
    let data = createEmptyData();
    const host = { get current() { return data; }, apply: async (a: Action) => { data = applyAction(data, actionSchema.parse(a)); } };
    const idb = new IdbStore(name);
    return { lib: new BrowserLibrary(host, idb), idb, get data() { return data; } };
  };
  const file = (name: string, text: string) => new File([text], name, { type: 'text/plain', lastModified: Date.parse(at) });

  it('stores files in IndexedDB with checksums, numbered duplicate names, and no file paths', async () => {
    const s = setup('t1');
    const r = await s.lib.importFiles([file('a.txt', 'hello'), file('a.txt', 'different'), file('a.txt', 'hello'), file('virus.exe', 'MZ')]);
    expect(r.imported.map((d) => d.name)).toEqual(['a.txt', 'a (2).txt']);
    expect(r.duplicates).toHaveLength(1);
    expect(r.errors[0].error).toMatch(/Unsupported/);
    expect(r.imported[0].sha256).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    expect(await s.lib.preview(r.imported[0].id)).toEqual({ kind: 'text', text: 'hello', truncated: false });
    expect((await s.lib.importPaths(['C:\\x.pdf'])).errors[0].error).toMatch(/cannot be used in the browser/);
    expect(await s.lib.verify(r.imported[1].id)).toMatchObject({ ok: true, matches: true });
  });

  it('supports folders, rename, move, copy, bin and recovery', async () => {
    const s = setup('t2');
    const f = await s.lib.createFolder('Work');
    if (!f.ok) throw new Error(f.error);
    const [doc] = (await s.lib.importFiles([file('x.txt', 'x')])).imported;
    await s.lib.importFiles([file('x.txt', 'other')], f.folder.id);
    expect(await s.lib.move(doc.id, f.folder.id)).toEqual({ ok: true, name: 'x (2).txt' });
    expect(s.data.documents.find((d) => d.id === doc.id)).toMatchObject({ relPath: 'Work/x (2).txt', folderId: f.folder.id });
    expect(await s.lib.rename(doc.id, 'x.txt')).toMatchObject({ ok: false });
    expect(await s.lib.renameFolder(f.folder.id, 'Jobs')).toEqual({ ok: true });
    expect(s.data.documents.find((d) => d.id === doc.id)!.relPath).toBe('Jobs/x (2).txt');
    const c = await s.lib.copy(doc.id, null);
    expect(c.ok && c.document.name).toBe('x (2).txt');
    expect(await s.lib.trash(doc.id)).toEqual({ ok: true });
    expect(await s.lib.restore(doc.id)).toEqual({ ok: true, name: 'x (2).txt' });
    await s.lib.trash(doc.id);
    expect(await s.lib.purge(doc.id)).toEqual({ ok: true });
    expect(await s.idb.get('blobs', doc.id)).toBeUndefined();
    // Recovery: bytes lost for one record.
    const [y] = (await s.lib.importFiles([file('y.txt', 'y')])).imported;
    await s.idb.delete('blobs', y.id);
    const rep = await s.lib.recover();
    expect(rep.missing).toEqual([y.id]);
    expect(s.data.documents.find((d) => d.id === y.id)!.missingSince).toBeTruthy();
  });

  it('keeps data across a reopen of the database', async () => {
    const a = new IdbStore('persist');
    await a.put('kv', 'data', { hello: 1 });
    a.close();
    const b = new IdbStore('persist');
    expect(await b.get('kv', 'data')).toEqual({ hello: 1 });
    expect(await b.keys('kv')).toEqual(['data']);
  });
});
