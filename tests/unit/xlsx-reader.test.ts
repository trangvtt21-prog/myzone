// @vitest-environment node
// Phase 8: spreadsheet previews use a small JSZip reader (exceljs was removed for
// its vulnerable dependency chain). The fixture was written by exceljs 4.4.
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { columnIndex, excelDate, readXlsx } from '../../src/main/library/xlsx-reader';

const sample = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample.xlsx'));

describe('xlsx preview reader', () => {
  it('reads sheet names, shared / rich / inline strings, numbers, booleans, formulas and dates', async () => {
    const wb = await readXlsx(sample, { sheets: 10, rows: 100, cols: 30 });
    expect(wb.totalSheets).toBe(2);
    expect(wb.sheets[0]).toEqual({
      name: 'Budget & Plan', rowCount: 5, columnCount: 5,
      rows: [['Item', 'Amount', 'Due', 'Paid', 'Note'], ['Rent', '450.5', '2026-12-01', 'true', 'monthly <fixed>'], ['Tuition', '1200', '2027-01-15', 'false', 'rich text'], ['', '1650.5', '', '', ''], ['', '', '', '', 'sparse cell']],
    });
    expect(wb.sheets[1]).toMatchObject({ name: 'Ghi chú', rows: [['Tiếng Việt', 'ok']] });
  });

  it('respects the preview limits', async () => {
    const wb = await readXlsx(sample, { sheets: 1, rows: 2, cols: 2 });
    expect(wb.sheets).toHaveLength(1);
    expect(wb.totalSheets).toBe(2);
    expect(wb.sheets[0].rows).toEqual([['Item', 'Amount'], ['Rent', '450.5']]);
    expect(wb.sheets[0].rowCount).toBe(5);
  });

  it('refuses files that are not workbooks, and helpers work', async () => {
    const z = new JSZip(); z.file('hello.txt', 'hi');
    await expect(readXlsx(await z.generateAsync({ type: 'uint8array' }), { sheets: 1, rows: 1, cols: 1 })).rejects.toThrow(/not an Excel workbook/);
    await expect(readXlsx(Buffer.from('PK\x03\x04junk'), { sheets: 1, rows: 1, cols: 1 })).rejects.toThrow();
    expect(columnIndex('A1')).toBe(1); expect(columnIndex('AB12')).toBe(28);
    expect(excelDate(46357)).toBe('2026-12-01'); expect(excelDate(46357.5)).toBe('2026-12-01 12:00');
  });
});
