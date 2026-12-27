import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readySettings } from './ready';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';

const root = path.resolve(__dirname, '../..');
const shots = path.join(root, 'test-results', 'screens');
fs.mkdirSync(shots, { recursive: true });
const fixture = path.join(root, 'tests', 'unit', 'fixtures', 'v1-data.json');

const launch = (userData: string) => (readySettings(userData), electron.launch({ args: [root, '--no-sandbox'], env: { ...process.env, MYZONE_USER_DATA: userData, MYZONE_LIBRARY_DIR: path.join(userData, 'library'), NODE_ENV: 'production' } }));
async function dashboard(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().find((p) => !p.url().includes('#/widget')), { timeout: 20_000 }).toBeTruthy();
  const dash = app.windows().find((p) => !p.url().includes('#/widget'))!;
  await dash.waitForLoadState('domcontentloaded');
  await dash.setViewportSize({ width: 1400, height: 900 });
  return dash;
}
const quit = async (app: ElectronApplication) => { await app.evaluate(({ app: a }) => { (a as any).emit('before-quit'); }); await app.close(); };
const readData = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, 'myzone-data.json'), 'utf8'));
const settle = (p: Page) => p.waitForTimeout(600);
const sha = (p: string) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');

async function makeDocx(file: string, text: string) {
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  fs.writeFileSync(file, await z.generateAsync({ type: 'nodebuffer' }));
}

test('notes knowledge base and document library, with recovery after restart', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'myzone-e2e-kb-'));
  const lib = path.join(userData, 'library');
  const src = path.join(userData, 'to-import');
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(userData, 'myzone-data.json'), fs.readFileSync(fixture, 'utf8'));
  fs.writeFileSync(path.join(src, 'Plan.txt'), 'Study plan for December ✨');
  fs.writeFileSync(path.join(src, 'Contract.pdf'), '%PDF-1.4\n%%EOF\n');
  fs.writeFileSync(path.join(src, 'photo.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64'));
  await makeDocx(path.join(src, 'Letter.docx'), 'Dear Chang, hello from Word');
  const dupDir = path.join(src, 'other');
  fs.mkdirSync(dupDir);
  fs.writeFileSync(path.join(dupDir, 'Plan.txt'), 'A different plan with the same name');
  const originalHash = sha(path.join(src, 'Plan.txt'));

  let app = await launch(userData);
  let dash = await dashboard(app);

  // ---- v1 data migrated to the current version: the old plain note is still there ----
  const migrated = readData(userData);
  expect(migrated.schemaVersion).toBe(6);
  expect(migrated.notes[0]).toMatchObject({ id: 'n1', content: 'Pastel stickers' });
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Notes', exact: true }).click();
  await expect(dash.getByRole('heading', { name: 'Notes', level: 1 })).toBeVisible();
  await expect(dash.getByText('Pastel stickers')).toBeVisible();

  // ---- Folders (nested) ----
  await dash.getByRole('button', { name: 'New folder' }).click();
  await dash.getByLabel('Folder name').fill('Study');
  await dash.getByRole('button', { name: 'Save folder' }).click();
  await dash.getByRole('button', { name: 'New folder inside Study' }).click({ force: true });
  await dash.getByLabel('Folder name').fill('IELTS');
  await dash.getByRole('button', { name: 'Save folder' }).click();
  await expect(dash.getByRole('tree', { name: 'Note folders' }).getByText('IELTS')).toBeVisible();

  // ---- Rich note in the IELTS folder ----
  await dash.getByRole('tree', { name: 'Note folders' }).getByRole('button', { name: 'IELTS', exact: true }).click();
  await dash.getByRole('button', { name: 'New note' }).first().click();
  await dash.getByLabel('Note title').fill('Speaking practice');
  const editor = dash.getByRole('textbox', { name: 'Note text' });
  await editor.click();
  await dash.getByRole('button', { name: 'Heading 1' }).click();
  await dash.keyboard.type('Topics');
  await dash.keyboard.press('Enter');
  await dash.getByRole('button', { name: 'Checklist' }).click();
  await dash.keyboard.type('Describe a place');
  await dash.keyboard.press('Enter');
  await dash.keyboard.type('Talk about a book');
  await dash.keyboard.press('Enter');
  await dash.keyboard.press('Enter');
  await dash.getByRole('button', { name: 'Bullet list' }).click();
  await dash.keyboard.type('Record yourself');
  await dash.keyboard.press('Enter');
  await dash.keyboard.press('Enter');
  await dash.getByRole('button', { name: 'Insert table' }).click();
  await dash.keyboard.type('Week');
  await dash.keyboard.press('Tab');
  await dash.keyboard.type('Score');
  // A link on selected text.
  await editor.locator('h1').click();
  await dash.keyboard.press('End');
  await dash.keyboard.down('Shift');
  await dash.keyboard.press('Home');
  await dash.keyboard.up('Shift');
  await dash.getByRole('button', { name: 'Link', exact: true }).click();
  await dash.getByLabel('Link address').fill('ielts.org');
  await dash.getByRole('button', { name: 'Apply' }).click();
  await editor.locator('ul[data-type="taskList"] li').first().locator('input[type="checkbox"]').check();
  // Tags, favorite and a link to a goal.
  await dash.getByLabel('Add tag').fill('english');
  await dash.keyboard.press('Enter');
  await dash.getByLabel('Add tag').fill('speaking');
  await dash.keyboard.press('Enter');
  await dash.getByRole('button', { name: 'Pin note' }).click();
  await dash.getByRole('button', { name: 'Link to…' }).click();
  await dash.getByLabel('Search items to link').fill('IELTS');
  await dash.getByRole('dialog').getByRole('button', { name: /IELTS 7.5/ }).click();
  await dash.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(dash.getByText('Saved')).toBeVisible();
  await settle(dash);
  await dash.screenshot({ path: path.join(shots, 'notes.png') });

  await expect.poll(() => readData(userData).notes.some((x: any) => x.title === 'Speaking practice' && x.links?.length), { timeout: 5000 }).toBe(true);
  let d = readData(userData);
  const n = d.notes.find((x: any) => x.title === 'Speaking practice');
  expect(n).toMatchObject({ format: 'html', pinned: true, tags: ['english', 'speaking'], links: [{ type: 'goal', id: 'g-ielts' }] });
  expect(n.folderId).toBe(d.noteFolders.find((f: any) => f.name === 'IELTS').id);
  expect(d.noteFolders.find((f: any) => f.name === 'IELTS').parentId).toBe(d.noteFolders.find((f: any) => f.name === 'Study').id);
  expect(n.content).toContain('<h1><a');
  expect(n.content).toContain('href="https://ielts.org"');
  expect(n.content).toContain('data-type="taskList"');
  expect(n.content).toContain('data-checked="true"');
  expect(n.content).toContain('<table');
  expect(n.content).toContain('<ul><li><p>Record yourself</p></li></ul>');
  expect(n.text).toContain('Describe a place');

  // ---- Search and tag filter ----
  await dash.getByRole('button', { name: 'All notes' }).click();
  await dash.getByLabel('Search notes').fill('book');
  await expect(dash.getByRole('button', { name: 'Note Speaking practice' })).toBeVisible();
  await expect(dash.getByRole('button', { name: 'Note Ideas' })).toHaveCount(0);
  await dash.getByLabel('Search notes').fill('');
  await dash.getByLabel('Filter by tag').getByRole('button', { name: /#english/ }).click();
  await expect(dash.getByRole('button', { name: /^Note / })).toHaveCount(1);
  await dash.getByLabel('Filter by tag').getByRole('button', { name: /#english/ }).click();

  // ---- The goal page lists the linked note ----
  await dash.goto(dash.url().replace(/#.*$/, '#/goals/g-ielts'));
  await expect(dash.getByText('Notes about this goal')).toBeVisible();
  await expect(dash.getByRole('link', { name: /Speaking practice/ })).toBeVisible();
  await dash.getByRole('link', { name: /Speaking practice/ }).click();
  await expect(dash.getByLabel('Note title')).toHaveValue('Speaking practice');

  // ---- Soft delete, restore and version history ----
  await dash.getByRole('button', { name: 'Delete note' }).click();
  await dash.getByRole('button', { name: 'Recently deleted' }).click();
  await expect(dash.getByRole('button', { name: 'Note Speaking practice' })).toBeVisible();
  await dash.getByRole('button', { name: 'Restore', exact: true }).click();
  await dash.getByRole('button', { name: 'All notes' }).click();
  await dash.getByRole('button', { name: 'Note Speaking practice' }).click();
  await dash.getByRole('button', { name: 'Version history' }).click();
  await expect(dash.getByRole('dialog').getByText('Before deleting')).toBeVisible();
  await dash.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click();

  // ---- Library: import (picker path, File objects and paths), duplicates, metadata ----
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Library', exact: true }).click();
  await expect(dash.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible();
  await dash.getByRole('button', { name: 'New library folder' }).click();
  await dash.getByLabel('Folder name').fill('Work');
  await dash.getByRole('button', { name: 'Save folder' }).click();
  expect(fs.statSync(path.join(lib, 'Work')).isDirectory()).toBe(true);
  await dash.getByRole('button', { name: 'All files (top level)' }).click();
  // Files chosen in a file input reach the main process as paths (webUtils), then get copied.
  await dash.getByTestId('library-file-input').setInputFiles([path.join(src, 'Plan.txt'), path.join(src, 'photo.png')]);
  await expect(dash.getByRole('row', { name: 'File Plan.txt' })).toBeVisible();
  const rep = await dash.evaluate((files) => (window as any).api.library.importPaths(files), [path.join(src, 'Contract.pdf'), path.join(src, 'Letter.docx'), path.join(dupDir, 'Plan.txt'), path.join(src, 'Plan.txt'), path.join(src, 'nope.pdf')]);
  expect(rep.imported.map((x: any) => x.name)).toEqual(['Contract.pdf', 'Letter.docx', 'Plan (2).txt']);
  expect(rep.duplicates.map((x: any) => x.existingName)).toEqual(['Plan.txt']);
  expect(rep.errors).toEqual([{ source: path.join(src, 'nope.pdf'), error: 'File not found' }]);
  expect(sha(path.join(src, 'Plan.txt'))).toBe(originalHash); // original untouched
  expect(fs.readFileSync(path.join(lib, 'Plan.txt'), 'utf8')).toBe('Study plan for December ✨');
  expect(fs.readFileSync(path.join(lib, 'Plan (2).txt'), 'utf8')).toBe('A different plan with the same name');
  // A window cannot write library records directly.
  const forged = await dash.evaluate(() => (window as any).api.dispatch({ type: 'document/remove', id: 'x', at: new Date().toISOString() }));
  expect(forged.ok).toBe(false);

  // Previews.
  await dash.getByRole('row', { name: 'File Plan.txt' }).click();
  await expect(dash.getByLabel('Preview')).toContainText('Study plan for December');
  await expect(dash.getByText(originalHash)).toBeVisible();
  await dash.getByRole('row', { name: 'File Letter.docx' }).click();
  await expect(dash.getByLabel('Preview')).toContainText('Dear Chang, hello from Word');
  await dash.getByRole('row', { name: 'File photo.png' }).click();
  await expect(dash.getByLabel('Preview').locator('img')).toBeVisible();

  // Rename (taken name refused), tags, move into a folder, sync consent.
  await dash.getByRole('row', { name: 'File Plan (2).txt' }).click();
  await dash.getByRole('button', { name: 'Rename' }).click();
  await dash.getByLabel('File name').fill('plan.TXT');
  await dash.getByRole('dialog').getByRole('button', { name: 'Rename' }).click();
  await expect(dash.getByRole('alert')).toContainText('already in this folder');
  await dash.getByLabel('File name').fill('Plan B.txt');
  await dash.getByRole('dialog').getByRole('button', { name: 'Rename' }).click();
  await expect(dash.getByRole('row', { name: 'File Plan B.txt' })).toBeVisible();
  await dash.getByLabel('Add file tag').fill('study');
  await dash.keyboard.press('Enter');
  await dash.getByRole('button', { name: 'Move', exact: true }).click();
  await dash.getByLabel('To folder').selectOption({ label: 'Work' });
  await dash.getByRole('button', { name: 'Move here' }).click();
  await expect(dash.getByRole('row', { name: 'File Plan B.txt' })).toHaveCount(0);
  await expect.poll(() => fs.existsSync(path.join(lib, 'Work', 'Plan B.txt'))).toBe(true);
  await dash.getByLabel('Search files').fill('#study');
  await expect(dash.getByRole('row', { name: 'File Plan B.txt' })).toBeVisible();
  await dash.getByLabel('Search files').fill('');
  await dash.getByRole('row', { name: 'File Contract.pdf' }).click();
  await dash.getByRole('button', { name: 'Mark for sync' }).click();
  await expect(dash.getByRole('dialog')).toContainText('only if cloud sync is turned on');
  await dash.getByRole('button', { name: 'Yes, mark for sync' }).click();
  await expect(dash.getByRole('row', { name: 'File Contract.pdf' })).toContainText('Waiting to sync');
  await settle(dash);
  await dash.screenshot({ path: path.join(shots, 'library.png') });

  // Delete to the bin and restore.
  await dash.getByRole('button', { name: 'Delete photo.png' }).click();
  await expect.poll(() => fs.existsSync(path.join(lib, 'photo.png'))).toBe(false);
  await dash.getByRole('button', { name: /^Bin/ }).click();
  await dash.getByRole('button', { name: 'Restore photo.png' }).click();
  await dash.getByRole('button', { name: 'All files (top level)' }).click();
  await expect(dash.getByRole('row', { name: 'File photo.png' })).toBeVisible();
  await expect.poll(() => fs.existsSync(path.join(lib, 'photo.png'))).toBe(true);

  await settle(dash);
  d = readData(userData);
  expect(d.documents).toHaveLength(5);
  expect(d.documents.find((x: any) => x.name === 'Contract.pdf')).toMatchObject({ storageStatus: 'SYNC_PENDING', mimeType: 'application/pdf' });
  expect(d.documents.find((x: any) => x.name === 'Plan B.txt')).toMatchObject({ relPath: 'Work/Plan B.txt', tags: ['study'] });
  expect(JSON.stringify(d)).not.toContain('Dear Chang'); // file contents are never in the database
  await quit(app);

  // ---- Recovery after restart: a file vanished, another appeared, a crash left a temp file ----
  fs.rmSync(path.join(lib, 'Letter.docx'));
  fs.writeFileSync(path.join(lib, 'Work', 'Added in Explorer.txt'), 'hi');
  fs.writeFileSync(path.join(lib, '.importing-crash'), 'partial');
  app = await launch(userData);
  dash = await dashboard(app);
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Library', exact: true }).click();
  await expect(dash.getByText(/1 file is missing/)).toBeVisible();
  await expect(dash.getByText(/is not listed yet/)).toBeVisible();
  expect(fs.existsSync(path.join(lib, '.importing-crash'))).toBe(false);
  await dash.getByRole('button', { name: 'Add them' }).click();
  await dash.getByRole('tree', { name: 'Library folders' }).getByRole('button', { name: /^Work( \d+)?$/ }).click();
  await expect(dash.getByRole('row', { name: 'File Added in Explorer.txt' })).toBeVisible();
  await expect(dash.getByText(/is not listed yet/)).toHaveCount(0);
  // Notes are all still there.
  await dash.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Notes', exact: true }).click();
  await expect(dash.getByRole('button', { name: 'Note Speaking practice' })).toBeVisible();
  await quit(app);
});
