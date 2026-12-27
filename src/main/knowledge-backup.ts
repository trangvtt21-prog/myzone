// Backup and restore for the knowledge base: notes, note folders, note
// version history and document-library metadata. The library files themselves
// stay in the library folder (back that folder up like any other folder); the
// backup records each file's path, size and SHA-256 so a restore can check them.
import { z } from 'zod';
import { docFolderSchema, documentSchema, noteFolderSchema, noteSchema, SCHEMA_VERSION } from '@shared/schema';
import type { AppData } from '@shared/types';
import type { NoteVersion } from './note-history';

export const KNOWLEDGE_FORMAT = 'myzone-knowledge';

const versionSchema = z.object({
  id: z.string().min(1).max(100),
  savedAt: z.string(),
  editedAt: z.string(),
  title: z.string().max(200),
  content: z.string().max(500_000),
  format: z.enum(['plain', 'html']),
  reason: z.enum(['edit', 'delete', 'restore-version', 'import']),
});

export const knowledgeBackupSchema = z.looseObject({
  format: z.literal(KNOWLEDGE_FORMAT),
  version: z.literal(1),
  exportedAt: z.string(),
  appSchemaVersion: z.number().int(),
  libraryRoot: z.string().max(1000).optional(),
  notes: z.array(noteSchema),
  noteFolders: z.array(noteFolderSchema),
  docFolders: z.array(docFolderSchema),
  documents: z.array(documentSchema),
  noteHistory: z.record(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), z.array(versionSchema)),
});

export type KnowledgeBackup = z.infer<typeof knowledgeBackupSchema>;

export function buildKnowledgeBackup(data: AppData, history: Record<string, NoteVersion[]>, libraryRoot: string, at = new Date().toISOString()): KnowledgeBackup {
  const noteIds = new Set(data.notes.map((n) => n.id));
  return {
    format: KNOWLEDGE_FORMAT,
    version: 1,
    exportedAt: at,
    appSchemaVersion: SCHEMA_VERSION,
    libraryRoot,
    notes: data.notes,
    noteFolders: data.noteFolders,
    docFolders: data.docFolders,
    documents: data.documents,
    noteHistory: Object.fromEntries(Object.entries(history).filter(([id]) => noteIds.has(id))),
  };
}

export function parseKnowledgeBackup(raw: unknown): { ok: true; backup: KnowledgeBackup } | { ok: false; error: string } {
  const r = knowledgeBackupSchema.safeParse(raw);
  if (!r.success) {
    const first = r.error.issues[0];
    return { ok: false, error: `This is not a valid notes & documents backup (${first ? `${first.path.join('.')}: ${first.message}` : 'unknown error'}).` };
  }
  if (r.data.appSchemaVersion > SCHEMA_VERSION) return { ok: false, error: 'This backup was made by a newer version of the app. Please update first.' };
  return { ok: true, backup: r.data };
}

export function summarize(b: Pick<KnowledgeBackup, 'notes' | 'noteFolders' | 'docFolders' | 'documents' | 'noteHistory'>) {
  return {
    notes: b.notes.filter((n) => !n.deletedAt).length,
    noteFolders: b.noteFolders.filter((f) => !f.deletedAt).length,
    documents: b.documents.filter((d) => !d.deletedAt).length,
    docFolders: b.docFolders.length,
    versions: Object.values(b.noteHistory).reduce((s, v) => s + v.length, 0),
  };
}
