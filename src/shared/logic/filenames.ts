// File-name rules shared by the desktop library (real folders on Windows) and
// the browser library (IndexedDB). Pure functions: no Node or DOM APIs.

export const TRASH_DIR = '.trash';
export const TEMP_PREFIX = '.importing-';
export const MAX_NAME_LENGTH = 200;

export interface FileType { ext: string; mime: string; kind: 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'text' | 'image' }

export const FILE_TYPES: Record<string, FileType> = {
  pdf: { ext: 'pdf', mime: 'application/pdf', kind: 'pdf' },
  docx: { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'docx' },
  xlsx: { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'xlsx' },
  pptx: { ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'pptx' },
  txt: { ext: 'txt', mime: 'text/plain', kind: 'text' },
  md: { ext: 'md', mime: 'text/markdown', kind: 'text' },
  csv: { ext: 'csv', mime: 'text/csv', kind: 'text' },
  png: { ext: 'png', mime: 'image/png', kind: 'image' },
  jpg: { ext: 'jpg', mime: 'image/jpeg', kind: 'image' },
  jpeg: { ext: 'jpeg', mime: 'image/jpeg', kind: 'image' },
  gif: { ext: 'gif', mime: 'image/gif', kind: 'image' },
  webp: { ext: 'webp', mime: 'image/webp', kind: 'image' },
  bmp: { ext: 'bmp', mime: 'image/bmp', kind: 'image' },
};

export const SUPPORTED_EXTENSIONS = Object.keys(FILE_TYPES);

export function extOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

export function fileTypeOf(name: string): FileType | null {
  return FILE_TYPES[extOf(name)] ?? null;
}

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[<>:"/\\|?*\u0000-\u001f]/;

/** Returns an error message if `name` is not a valid Windows file or folder name, else null. */
export function invalidName(name: string): string | null {
  if (typeof name !== 'string' || !name.trim()) return 'The name cannot be empty.';
  if (name.length > MAX_NAME_LENGTH) return `The name is too long (max ${MAX_NAME_LENGTH} characters).`;
  if (BAD_CHARS.test(name)) return 'A name cannot contain any of these characters: < > : " / \\ | ? *';
  if (/[. ]$/.test(name)) return 'A name cannot end with a dot or a space.';
  if (name !== name.trimStart()) return 'A name cannot start with a space.';
  if (RESERVED.test(name)) return `"${name}" is reserved by Windows. Please choose another name.`;
  if (name.startsWith(TEMP_PREFIX) || name.toLowerCase() === TRASH_DIR) return 'That name is reserved by the library.';
  return null;
}

/** Make an arbitrary (e.g. imported) name valid, keeping as much of it as possible. */
export function sanitizeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  let out = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim();
  if (!out) out = 'file';
  if (RESERVED.test(out)) out = `_${out}`;
  if (out.startsWith(TEMP_PREFIX) || out.toLowerCase() === TRASH_DIR) out = `_${out}`;
  if (out.length > MAX_NAME_LENGTH) {
    const e = extOf(out);
    const ext = e ? `.${e}` : '';
    out = out.slice(0, MAX_NAME_LENGTH - ext.length) + ext;
  }
  return out;
}

/** "Report.pdf" → "Report (2).pdf" … until `used` (lower-cased names) does not have it. */
export function nextFreeName(name: string, used: Set<string>): string {
  if (!used.has(name.toLowerCase())) return name;
  const e = extOf(name);
  const ext = e ? `.${name.slice(-e.length)}` : '';
  const stem = ext ? name.slice(0, -ext.length) : name;
  const base = stem.replace(/ \(\d+\)$/, '');
  for (let i = 2; i < 100_000; i++) {
    let candidate = `${base} (${i})${ext}`;
    if (candidate.length > MAX_NAME_LENGTH) candidate = `${base.slice(0, MAX_NAME_LENGTH - ext.length - 8)} (${i})${ext}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  throw new Error('Could not find a free name');
}

/** Library-relative paths always use forward slashes. */
export function joinRel(...parts: (string | undefined)[]): string {
  return parts.filter((p): p is string => !!p).join('/');
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}
