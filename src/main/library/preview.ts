// Read-only previews of library files. Each format is converted to something
// small and safe for the renderer: images as data URLs, text as text, Word as
// HTML (sanitized again in the renderer), Excel as a few rows of cell text,
// PowerPoint as slide text. PDFs open in a separate viewer window.
import fs from 'node:fs';
import type { LibraryPreview } from '@shared/ipc';
import { fileTypeOf } from './files';

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_TEXT_BYTES = 256 * 1024;
export const MAX_OFFICE_BYTES = 60 * 1024 * 1024;
const MAX_ROWS = 200;
const MAX_COLS = 30;
const MAX_SHEETS = 5;

export async function buildPreview(file: string, name: string): Promise<LibraryPreview> {
  const type = fileTypeOf(name);
  if (!type) return { kind: 'none', reason: 'No preview for this type of file.' };
  const size = fs.statSync(file).size;
  try {
    switch (type.kind) {
      case 'image': {
        if (size > MAX_IMAGE_BYTES) return { kind: 'none', reason: 'This picture is too large to preview. Open it instead.' };
        return { kind: 'image', dataUrl: `data:${type.mime};base64,${fs.readFileSync(file).toString('base64')}` };
      }
      case 'text': {
        const fd = fs.openSync(file, 'r');
        try {
          const buf = Buffer.alloc(Math.min(size, MAX_TEXT_BYTES));
          const n = fs.readSync(fd, buf, 0, buf.length, 0);
          return { kind: 'text', text: buf.subarray(0, n).toString('utf8'), truncated: size > MAX_TEXT_BYTES };
        } finally { fs.closeSync(fd); }
      }
      case 'pdf':
        return { kind: 'pdf' };
      case 'docx': {
        if (size > MAX_OFFICE_BYTES) return { kind: 'none', reason: 'This document is too large to preview. Open it instead.' };
        const mammoth = await import('mammoth');
        const res = await mammoth.convertToHtml({ path: file });
        return { kind: 'html', html: res.value, warnings: res.messages.length };
      }
      case 'xlsx': {
        if (size > MAX_OFFICE_BYTES) return { kind: 'none', reason: 'This workbook is too large to preview. Open it instead.' };
        const { readXlsx } = await import('./xlsx-reader');
        const wb = await readXlsx(fs.readFileSync(file), { sheets: MAX_SHEETS, rows: MAX_ROWS, cols: MAX_COLS });
        const sheets = wb.sheets.map((ws) => ({ name: ws.name, rows: ws.rows, truncated: ws.rowCount > MAX_ROWS || ws.columnCount > MAX_COLS }));
        return { kind: 'table', sheets, moreSheets: wb.totalSheets > MAX_SHEETS };
      }
      case 'pptx': {
        if (size > MAX_OFFICE_BYTES) return { kind: 'none', reason: 'This presentation is too large to preview. Open it instead.' };
        const JSZip = (await import('jszip')).default;
        const zip = await JSZip.loadAsync(fs.readFileSync(file));
        const slideFiles = Object.keys(zip.files)
          .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
          .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
        const slides: { n: number; lines: string[] }[] = [];
        for (const f of slideFiles.slice(0, 200)) {
          const xml = await zip.file(f)!.async('string');
          const lines = xml.split(/<\/a:p>/).map((p) => [...p.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decodeXml(m[1])).join('')).filter((l) => l.trim());
          slides.push({ n: Number(f.match(/slide(\d+)\.xml/)![1]), lines });
        }
        return { kind: 'slides', slides };
      }
    }
  } catch (err) {
    return { kind: 'none', reason: `Preview failed: ${(err as Error).message}. You can still open the file.` };
  }
  return { kind: 'none', reason: 'No preview for this type of file.' };
}

function decodeXml(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
