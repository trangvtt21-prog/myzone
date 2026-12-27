// Exporting a report. Only runs when the user presses the button; the file goes where they choose.
import { api, isDesktop } from '../api';
import { toast } from '../components/Toast';
import { saveFile } from '../storage/save-file';

export type CsvCell = string | number | null | undefined;
export interface CsvSection { title: string; header: string[]; rows: CsvCell[][] }

function cell(v: CsvCell): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(Math.round(v * 1e4) / 1e4);
  // Text that a spreadsheet would run as a formula is kept as text.
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Sections one below the other, separated by an empty line. Empty cells mean "not recorded". */
export const toCsv = (sections: CsvSection[]) =>
  sections.map((s) => [[s.title], s.header, ...s.rows].map((r) => r.map(cell).join(',')).join('\r\n')).join('\r\n\r\n') + '\r\n';

const fileName = (name: string) => name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'report';

export async function exportCsv(name: string, sections: CsvSection[]): Promise<void> {
  const text = `\uFEFF${toCsv(sections)}`; // the mark makes Excel read accents correctly
  const file = `${fileName(name)}.csv`;
  if (isDesktop) return report(await api.saveReport({ kind: 'csv', name: file, text }));
  const r = await saveFile(file, new Blob([text], { type: 'text/csv;charset=utf-8' }));
  if (r !== 'canceled') toast('Report saved as CSV');
}

export async function exportPdf(name: string): Promise<void> {
  if (isDesktop) return report(await api.saveReport({ kind: 'pdf', name: `${fileName(name)}.pdf` }));
  // Phones and browsers: the print sheet offers "Save as PDF".
  const title = document.title;
  document.title = fileName(name);
  window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
  window.print();
}

function report(r: { ok: boolean; canceled?: boolean; error?: string }) {
  if (r.ok) toast('Report saved');
  else if (!r.canceled) toast(r.error ?? 'The report could not be saved.');
}
