// File helpers for the document library: Windows-safe names, paths that can
// never escape the library folder, streaming copies with checksums, and type
// detection. Plain Node only, so all of it is unit-tested without Electron.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

import { MAX_NAME_LENGTH, extOf, fileTypeOf, invalidName, joinRel, nextFreeName, sanitizeName, FILE_TYPES, SUPPORTED_EXTENSIONS, TEMP_PREFIX, TRASH_DIR, type FileType } from '@shared/logic/filenames';

export { MAX_NAME_LENGTH, extOf, fileTypeOf, invalidName, joinRel, sanitizeName, FILE_TYPES, SUPPORTED_EXTENSIONS, TEMP_PREFIX, TRASH_DIR };
export type { FileType };

/**
 * Resolve a library-relative path. Throws if it is absolute, uses "..", or
 * would end up outside the library folder in any other way.
 */
export function resolveInside(root: string, rel: string): string {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) throw new Error('Invalid path');
  if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.startsWith('\\\\') || rel.startsWith('/')) throw new Error('Path must be inside the library');
  const parts = rel.split(/[\\/]+/);
  if (parts.some((p) => p === '..' || p === '.' || p === '')) throw new Error('Path must be inside the library');
  const base = path.resolve(root);
  const full = path.resolve(base, ...parts);
  const relCheck = path.relative(base, full);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) throw new Error('Path must be inside the library');
  return full;
}

/** Names already used in a folder, compared case-insensitively (as Windows does). */
export function namesIn(dir: string): Set<string> {
  try {
    return new Set(fs.readdirSync(dir).map((n) => n.toLowerCase()));
  } catch {
    return new Set();
  }
}

/** "Report.pdf" → "Report (2).pdf" … until neither the disk nor `taken` has it. */
export function uniqueName(dir: string, name: string, taken: Set<string> = new Set()): string {
  return nextFreeName(name, new Set([...namesIn(dir), ...taken]));
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), new Transform({
    transform(chunk, _enc, cb) { hash.update(chunk); cb(); },
  }));
  return hash.digest('hex');
}

/**
 * Stream `src` to a new file `dest` (never overwriting: fails if dest exists)
 * while computing its SHA-256, then re-read `dest` to verify the copy.
 * Works for files of any size; memory use stays small. On failure nothing is left at dest.
 */
export async function copyVerified(src: string, dest: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash('sha256');
  let size = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) { hash.update(chunk); size += chunk.length; cb(null, chunk); },
  });
  try {
    await pipeline(fs.createReadStream(src), tap, fs.createWriteStream(dest, { flags: 'wx' }));
    const sha256 = hash.digest('hex');
    const check = await sha256File(dest);
    if (check !== sha256) throw new Error('The copy does not match the original (checksum mismatch)');
    return { sha256, size };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') fs.rmSync(dest, { force: true });
    throw err;
  }
}

/**
 * Move a file or folder to a path that must not exist yet. Same-volume moves are
 * a rename; across drives the file is copied, verified, and only then removed.
 */
export async function moveNoOverwrite(src: string, dest: string): Promise<void> {
  if (fs.existsSync(dest) && !samePath(src, dest)) throw Object.assign(new Error('Something with that name is already there'), { code: 'EEXIST' });
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV' || fs.statSync(src).isDirectory()) throw err;
    await copyVerified(src, dest);
    fs.rmSync(src);
  }
}

/** Same file on a case-insensitive file system (Windows): "a.pdf" vs "A.pdf". */
export function samePath(a: string, b: string): boolean {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

const MAGIC: Partial<Record<FileType['kind'] | 'png' | 'jpg' | 'gif' | 'webp' | 'bmp', (b: Buffer) => boolean>> = {
  pdf: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  docx: (b) => b[0] === 0x50 && b[1] === 0x4b,
  xlsx: (b) => b[0] === 0x50 && b[1] === 0x4b,
  pptx: (b) => b[0] === 0x50 && b[1] === 0x4b,
  png: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  webp: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  bmp: (b) => b.subarray(0, 2).toString('latin1') === 'BM',
};

/** Check the first bytes match the extension, so a renamed .exe cannot pose as a PDF. Text files are not checked. */
export function contentMatchesType(file: string, type: FileType): boolean {
  const key = type.kind === 'image' ? (type.ext === 'jpeg' ? 'jpg' : type.ext) : type.kind;
  const check = MAGIC[key as keyof typeof MAGIC];
  if (!check) return true;
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(16);
    const n = fs.readSync(fd, buf, 0, 16, 0);
    if (n === 0) return false;
    return check(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
}
