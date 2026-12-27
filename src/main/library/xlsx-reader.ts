// Read-only .xlsx preview with JSZip (replaces exceljs, whose dependency chain had
// open security advisories). Reads sheet names, shared strings and cell values for
// a preview grid; nothing is written and no file is extracted to disk.
import JSZip from 'jszip';

export interface XlsxSheet { name: string; rows: string[][]; rowCount: number; columnCount: number }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    return ENT[e.toLowerCase()] ?? m;
  });
}

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1]) : undefined;
};

/** All <t> texts inside an element (shared string or inline string, including rich text runs). */
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((m) => decodeXml(m[1] ?? '')).join('');

/** "BC12" -> 55 (1-based column) */
export function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '').toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function isDateFormat(code: string | undefined): boolean {
  if (!code) return false;
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  return /[dmyhs]/i.test(bare) && !/^[#0.,%\s]*$/.test(bare);
}

/** Excel serial date (1900 system) -> YYYY-MM-DD[ HH:mm] */
export function excelDate(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400_000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(serial);
  const day = d.toISOString().slice(0, 10);
  const hasTime = Math.abs(serial % 1) > 1e-9;
  return hasTime ? `${day} ${d.toISOString().slice(11, 16)}` : day;
}

function trimNumber(v: string): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return String(Number.isInteger(n) ? n : Number(n.toPrecision(15)));
}

export async function readXlsx(buf: Buffer | Uint8Array, limits: { sheets: number; rows: number; cols: number }): Promise<{ sheets: XlsxSheet[]; totalSheets: number }> {
  const zip = await JSZip.loadAsync(buf);
  const read = async (p: string) => (await zip.file(p)?.async('string')) ?? null;
  const workbook = await read('xl/workbook.xml');
  if (!workbook) throw new Error('This is not an Excel workbook.');
  const rels = (await read('xl/_rels/workbook.xml.rels')) ?? '';
  const relTarget = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id') ?? '', attr(m[0], 'Target') ?? '']));

  const shared = [...((await read('xl/sharedStrings.xml')) ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));

  // Which cell styles are dates.
  const stylesXml = (await read('xl/styles.xml')) ?? '';
  const customFormats = new Map([...stylesXml.matchAll(/<numFmt\b[^>]*>/g)].map((m) => [Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode') ?? '']));
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? '';
  const dateStyle = [...cellXfs.matchAll(/<xf\b[^>]*>/g)].map((m) => { const id = Number(attr(m[0], 'numFmtId') ?? 0); return BUILTIN_DATE.has(id) || isDateFormat(customFormats.get(id)); });

  const sheetTags = [...workbook.matchAll(/<sheet\b[^>]*\/?>/g)].map((m) => m[0]);
  const out: XlsxSheet[] = [];
  for (const tag of sheetTags.slice(0, limits.sheets)) {
    const name = attr(tag, 'name') ?? 'Sheet';
    const rid = attr(tag, 'r:id') ?? '';
    let target = relTarget.get(rid) ?? '';
    target = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    const xml = (await read(target.replace(/\/\.\//g, '/'))) ?? '';
    const rows: string[][] = [];
    let rowCount = 0;
    let columnCount = 0;
    for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
      const body = rm[2] ?? '';
      const cells: string[] = [];
      let any = false;
      for (const cm of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const head = cm[1];
        const inner = cm[2] ?? '';
        const ref = attr(` ${head}`, 'r');
        const col = ref ? columnIndex(ref) : cells.length + 1;
        const type = attr(` ${head}`, 't');
        const style = Number(attr(` ${head}`, 's') ?? 0);
        const v = /<v>([^<]*)<\/v>/.exec(inner)?.[1];
        let text = '';
        if (type === 's') text = shared[Number(v)] ?? '';
        else if (type === 'inlineStr') text = texts(inner);
        else if (type === 'b') text = v === '1' ? 'true' : v === '0' ? 'false' : '';
        else if (type === 'str' || type === 'e') text = decodeXml(v ?? '');
        else if (v !== undefined) text = dateStyle[style] ? excelDate(Number(v)) : trimNumber(v);
        columnCount = Math.max(columnCount, col);
        if (!text) continue;
        any = true;
        if (col <= limits.cols) { while (cells.length < col - 1) cells.push(''); cells[col - 1] = text; }
      }
      if (!any) continue;
      rowCount++;
      if (rows.length < limits.rows) rows.push(cells);
    }
    const width = Math.min(columnCount, limits.cols);
    out.push({ name, rows: rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')), rowCount, columnCount });
  }
  return { sheets: out, totalSheets: sheetTags.length };
}
