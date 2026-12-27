import { Emo } from '../components/Emo';
// Document library: real files in a folder you choose (desktop) or in the
// browser's storage (web). The app keeps only metadata: name, type, size,
// checksum, tags and storage status.
import DOMPurify from 'dompurify';
import {
  ChevronLeft,
  AlertTriangle, ArchiveRestore, CloudOff, CloudUpload, Copy, Download, ExternalLink, Eye, FileText, FolderInput, FolderOpen, FolderPlus,
  HardDrive, Image as ImageIcon, Library as LibraryIcon, Pencil, RefreshCw, Search, ShieldCheck, Sheet, Presentation, Trash2, Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { allTags, searchDocuments } from '@shared/logic/notes';
import { formatBytes, SUPPORTED_EXTENSIONS } from '@shared/logic/filenames';
import type { ImportReport, LibraryInfo, LibraryPreview, RecoveryReport } from '@shared/ipc';
import type { DocFolder, LibraryDocument, StorageStatus } from '@shared/types';
import { api, isDesktop } from '../api';
import { FolderFormModal, FolderSelect, FolderTree, folderPath, TagInput } from '../components/Knowledge';
import { toast } from '../components/Toast';
import { Button, Card, ConfirmDialog, EmptyState, Field, IconButton, Modal, TextInput, cx } from '../components/ui';
import { useOpenParam } from '../hooks/useOpenParam';
import { NotesArt } from '../illustrations/cosmos';
import { useData, useDispatch } from '../store/useAppStore';

const ACCEPT = SUPPORTED_EXTENSIONS.map((e) => `.${e}`).join(',');

export const STATUS_LABEL: Record<StorageStatus, { label: string; hint: string }> = {
  LOCAL_ONLY: { label: 'On this device', hint: 'The file stays on this device only.' },
  SYNC_PENDING: { label: 'Waiting to sync', hint: 'You chose to sync this file. It uploads (checked by size and checksum) the next time cloud sync runs, if sync is turned on in Settings.' },
  SYNCED: { label: 'Synced', hint: 'A verified copy is in your private cloud.' },
};

function TypeIcon({ ext, size = 18 }: { ext: string; size?: number }) {
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) return <ImageIcon size={size} />;
  if (ext === 'xlsx' || ext === 'csv') return <Sheet size={size} />;
  if (ext === 'pptx') return <Presentation size={size} />;
  return <FileText size={size} />;
}

type View = { kind: 'folder'; id: string | null } | { kind: 'bin' };

export function LibraryPage() {
  const data = useData();
  const dispatch = useDispatch();
  const [info, setInfo] = useState<LibraryInfo | null>(null);
  const [view, setView] = useState<View>({ kind: 'folder', id: null });
  const [showFolders, setShowFolders] = useState(false);
  useEffect(() => setShowFolders(false), [view]);
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [folderForm, setFolderForm] = useState<{ id?: string; name: string; parentId: string | null } | null>(null);
  const [confirm, setConfirm] = useState<null | { kind: 'purge' | 'sync' | 'folder'; doc?: LibraryDocument; folder?: DocFolder }>(null);
  const [rename, setRename] = useState<LibraryDocument | null>(null);
  const [moveCopy, setMoveCopy] = useState<{ doc: LibraryDocument; mode: 'move' | 'copy' } | null>(null);
  const [recovery, setRecovery] = useState<RecoveryReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useOpenParam('doc', (id) => { const d = data.documents.find((x) => x.id === id); if (d) { setQuery(''); setTagFilter([]); setView(d.deletedAt ? { kind: 'bin' } : { kind: 'folder', id: d.folderId ?? null }); setSelId(id); } });

  useEffect(() => {
    api.library.info().then(setInfo);
    api.library.lastRecovery().then(setRecovery);
  }, []);

  const folders = data.docFolders;
  const currentFolder = view.kind === 'folder' ? view.id : null;
  const docs = useMemo(() => searchDocuments(data.documents, view.kind === 'bin' ? { bin: true, query, tags: tagFilter } : { folderId: currentFolder, query, tags: tagFilter }), [data.documents, view, currentFolder, query, tagFilter]);
  const subfolders = view.kind === 'folder' && !query && !tagFilter.length ? folders.filter((f) => (f.parentId ?? null) === currentFolder).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const tags = useMemo(() => allTags(data.documents), [data.documents]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of data.documents) if (!d.deletedAt && d.folderId) m.set(d.folderId, (m.get(d.folderId) ?? 0) + 1);
    return m;
  }, [data.documents]);
  const binCount = data.documents.filter((d) => d.deletedAt).length;
  const missing = data.documents.filter((d) => !d.deletedAt && d.missingSince);
  const sel = data.documents.find((d) => d.id === selId) ?? null;

  const report = (r: ImportReport | null) => {
    if (!r) return;
    const parts: string[] = [];
    if (r.imported.length) parts.push(`Imported ${r.imported.length} file${r.imported.length === 1 ? '' : 's'}`);
    if (r.duplicates.length) parts.push(`${r.duplicates.length} already in this folder (skipped)`);
    if (r.errors.length) parts.push(`${r.errors.length} could not be imported: ${r.errors.slice(0, 2).map((e) => `${e.source.split(/[\\/]/).pop()}: ${e.error}`).join('; ')}`);
    toast(parts.join(' · ') || 'Nothing imported', { duration: r.errors.length ? 9000 : 4000 });
    if (r.imported.length === 1) setSelId(r.imported[0].id);
  };
  const importFiles = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    try { report(await api.library.importFiles(files, currentFolder ?? undefined)); } finally { setBusy(false); }
  };
  const pick = async () => {
    if (isDesktop) { setBusy(true); try { report(await api.library.pickAndImport(currentFolder ?? undefined)); } finally { setBusy(false); } }
    else fileInput.current?.click();
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (view.kind !== 'folder') return;
    importFiles([...e.dataTransfer.files]);
  };

  const run = async (p: Promise<{ ok: boolean; error?: string }>, okMsg?: string) => {
    const r = await p;
    if (!r.ok) { if (r.error) toast(r.error, { duration: 8000 }); return false; }
    if (okMsg) toast(okMsg);
    return true;
  };

  const saveFolder = async (name: string, parentId: string | null): Promise<string | null> => {
    if (folderForm?.id) {
      const f = folders.find((x) => x.id === folderForm.id)!;
      if (name !== f.name) { const r = await api.library.renameFolder(f.id, name); if (!r.ok) return r.error; }
      if ((f.parentId ?? null) !== parentId) { const r = await api.library.moveFolder(f.id, parentId); if (!r.ok) return r.error; }
      return null;
    }
    const r = await api.library.createFolder(name, parentId ?? undefined);
    if (!r.ok) return r.error;
    setView({ kind: 'folder', id: r.folder.id });
    return null;
  };

  const recheck = async () => {
    setBusy(true);
    try {
      const r = await api.library.recover();
      setRecovery(r);
      toast(r.missing.length || r.orphans.length ? `${r.missing.length} missing · ${r.orphans.length} new file(s) found in the folder` : 'All library files are where they should be ✨');
    } finally { setBusy(false); }
  };

  const crumbs = view.kind === 'folder' && currentFolder ? folderPath(folders, currentFolder) : '';

  return (
    <div className="page library-page" onDragOver={(e) => { if (view.kind === 'folder') { e.preventDefault(); setDragOver(true); } }} onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
      <div className="page-header">
        <div>
          <h1>Library <Emo /></h1>
          <p className="row" style={{ gap: 6 }}>
            <HardDrive size={14} />
            <span className="truncate" title={info?.root}>{info ? (info.backend === 'filesystem' ? info.root : 'Stored in this browser') : '…'}</span>
            {isDesktop && <Link to="/settings" className="muted" style={{ fontSize: 13 }}>Change folder</Link>}
          </p>
        </div>
        <div className="row wrap">
          <div className="search">
            <Search size={15} />
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or #tag" aria-label="Search files" />
          </div>
          <Button onClick={pick} disabled={busy || view.kind === 'bin'}><Upload size={16} /> Import files</Button>
          <input ref={fileInput} type="file" multiple accept={ACCEPT} hidden aria-label="Choose files to import" data-testid="library-file-input"
            onChange={(e) => { importFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
        </div>
      </div>

      {(missing.length > 0 || (recovery?.orphans.length ?? 0) > 0) && (
        <Card className="lib-alert" role="status">
          <AlertTriangle size={18} />
          <div className="grow">
            {missing.length > 0 && <div><strong>{missing.length} file{missing.length === 1 ? ' is' : 's are'} missing</strong> from the library folder (moved or deleted outside the app). Their details are kept; put the files back and press “Check again”.</div>}
            {(recovery?.orphans.length ?? 0) > 0 && <div><strong>{recovery!.orphans.length} file{recovery!.orphans.length === 1 ? '' : 's'}</strong> in the library folder {recovery!.orphans.length === 1 ? 'is' : 'are'} not listed yet.</div>}
          </div>
          {(recovery?.orphans.length ?? 0) > 0 && <Button size="sm" variant="soft" onClick={async () => { report(await api.library.adopt(recovery!.orphans)); recheck(); }}>Add them</Button>}
          <Button size="sm" variant="ghost" onClick={recheck} disabled={busy}><RefreshCw size={14} /> Check again</Button>
        </Card>
      )}

      <div className={cx('kb-layout lib-layout', selId && 'has-open', showFolders && 'show-folders')}>
        <aside className="kb-side card" aria-label="Library folders">
          <button type="button" className={cx('tree-row tree-label', view.kind === 'folder' && !currentFolder && 'active')} onClick={() => setView({ kind: 'folder', id: null })}>
            <LibraryIcon size={15} /><span>All files (top level)</span>
          </button>
          <div className="row-between kb-side-head">
            <span className="eyebrow">Folders</span>
            <IconButton small label="New library folder" onClick={() => setFolderForm({ name: '', parentId: currentFolder })}><FolderPlus size={15} /></IconButton>
          </div>
          {folders.length ? (
            <FolderTree label="Library folders" folders={folders} counts={counts} selected={currentFolder}
              onSelect={(id) => { setView({ kind: 'folder', id }); setQuery(''); }}
              onAddChild={(f) => setFolderForm({ name: '', parentId: f.id })}
              onEdit={(f) => setFolderForm({ id: f.id, name: f.name, parentId: f.parentId ?? null })}
              onDelete={(f) => setConfirm({ kind: 'folder', folder: f })} />
          ) : <p className="muted kb-hint">Folders you make here are real folders on disk.</p>}
          <button type="button" className={cx('tree-row tree-label kb-bin', view.kind === 'bin' && 'active')} onClick={() => setView({ kind: 'bin' })}>
            <Trash2 size={15} /><span>Bin</span>{binCount > 0 && <span className="tree-count">{binCount}</span>}
          </button>
          <Button size="sm" variant="ghost" onClick={recheck} disabled={busy} style={{ marginTop: 8 }}><ShieldCheck size={14} /> Check files</Button>
        </aside>

        <section className={cx('kb-list card lib-list', dragOver && 'drag-over')} aria-label="Files">
          <div className="kb-list-head">
            <h2>{view.kind === 'bin' ? 'Bin' : query || tagFilter.length ? 'Search results' : crumbs || 'Library'}</h2>
            <span className="muted">{docs.length} file{docs.length === 1 ? '' : 's'}</span>
            <button type="button" className="chip mobile-only" aria-expanded={showFolders} onClick={() => setShowFolders((v) => !v)}><FolderOpen size={14} /> Folders</button>
          </div>
          {tags.length > 0 && (
            <div className="kb-tags" aria-label="Filter files by tag">
              {tags.slice(0, 20).map(({ tag, count }) => {
                const on = tagFilter.some((t) => t.toLowerCase() === tag.toLowerCase());
                return <button key={tag} type="button" className={cx('chip', on && 'active')} aria-pressed={on} onClick={() => setTagFilter((f) => (on ? f.filter((t) => t.toLowerCase() !== tag.toLowerCase()) : [...f, tag]))}>#{tag} <span className="muted">{count}</span></button>;
              })}
            </div>
          )}
          {subfolders.length > 0 && (
            <ul className="lib-folders">
              {subfolders.map((f) => (
                <li key={f.id}><button type="button" className="lib-folder" onClick={() => setView({ kind: 'folder', id: f.id })}><FolderOpen size={18} /> <span className="truncate">{f.name}</span></button></li>
              ))}
            </ul>
          )}
          {docs.length === 0 && subfolders.length === 0 ? (
            <EmptyState compact art={<NotesArt />} title={view.kind === 'bin' ? 'The bin is empty' : query || tagFilter.length ? 'No matching files' : 'No files here yet'}
              text={view.kind === 'bin' ? 'Deleted files wait here until you delete them forever.' : `Import or drop PDF, Word, Excel, PowerPoint, text files and pictures. Your originals are never changed.`}
              action={view.kind === 'folder' && !query ? <Button onClick={pick}><Upload size={16} /> Import files</Button> : undefined} />
          ) : (
            <table className="lib-table">
              <thead><tr><th>Name</th><th>Size</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id} className={cx(selId === d.id && 'active', d.missingSince && 'missing')} onClick={() => setSelId(d.id)} aria-label={`File ${d.name}`}>
                    <td>
                      <div className="row" style={{ gap: 8, minWidth: 0 }}>
                        <span className={cx('lib-icon', `ext-${d.ext}`)}><TypeIcon ext={d.ext} /></span>
                        <div style={{ minWidth: 0 }}>
                          <div className="truncate lib-name">{d.name}</div>
                          <div className="kb-meta">
                            {(query || tagFilter.length > 0 || view.kind === 'bin') && d.folderId && <span>{folderPath(folders, d.folderId)}</span>}
                            {d.tags.slice(0, 3).map((t) => <span key={t} className="tag small">#{t}</span>)}
                            {d.missingSince && <span className="chip st-cancelled">missing</span>}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="muted nowrap">{formatBytes(d.size)}</td>
                    <td><span className={cx('sync-badge', `s-${d.storageStatus}`)} title={STATUS_LABEL[d.storageStatus].hint}>{d.storageStatus === 'LOCAL_ONLY' ? <HardDrive size={12} /> : d.storageStatus === 'SYNC_PENDING' ? <CloudUpload size={12} /> : <ShieldCheck size={12} />} {STATUS_LABEL[d.storageStatus].label}</span></td>
                    <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                      {view.kind === 'bin' ? <>
                        <IconButton small label={`Restore ${d.name}`} onClick={() => run(api.library.restore(d.id), 'Restored')}><ArchiveRestore size={14} /></IconButton>
                        <IconButton small danger label={`Delete ${d.name} forever`} onClick={() => setConfirm({ kind: 'purge', doc: d })}><Trash2 size={14} /></IconButton>
                      </> : <>
                        <IconButton small label={`Open ${d.name}`} onClick={() => run(api.library.open(d.id))}><ExternalLink size={14} /></IconButton>
                        <IconButton small danger label={`Delete ${d.name}`} onClick={async () => {
                          if (await run(api.library.trash(d.id))) toast(`“${d.name}” moved to the bin`, { actionLabel: 'Undo', onAction: () => run(api.library.restore(d.id)), duration: 7000 });
                        }}><Trash2 size={14} /></IconButton>
                      </>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {view.kind === 'folder' && <p className="muted lib-drop-hint">Tip: drag files here to import them{currentFolder ? ' into this folder' : ''}.</p>}
        </section>

        <section className="kb-editor" aria-label="File details">
          <button type="button" className="btn btn-ghost btn-sm mobile-only mobile-back" onClick={() => setSelId(null)}><ChevronLeft size={16} /> All files</button>
          {sel ? <DocDetails key={sel.id} doc={sel} folders={folders} onRename={() => setRename(sel)} onMove={(mode) => setMoveCopy({ doc: sel, mode })}
            onSync={() => setConfirm({ kind: 'sync', doc: sel })} onCancelSync={() => dispatch({ type: 'document/cancelSync', id: sel.id })} tagSuggestions={tags.map((t) => t.tag)} />
            : <Card className="kb-placeholder"><p className="muted">Select a file to preview it and see its details.</p></Card>}
        </section>
      </div>

      {folderForm && <FolderFormModal open title={folderForm.id ? 'Edit folder' : 'New library folder'} folders={folders} initial={folderForm} rootLabel="Library (top level)" onClose={() => setFolderForm(null)} onSave={saveFolder} />}
      {rename && <RenameModal doc={rename} onClose={() => setRename(null)} />}
      {moveCopy && <MoveCopyModal {...moveCopy} folders={folders} onClose={() => setMoveCopy(null)} />}
      <ConfirmDialog open={confirm?.kind === 'purge'} title="Delete forever?" confirmLabel="Delete forever"
        message={<>“{confirm?.doc?.name}” will be permanently removed from the library folder. This cannot be undone.</>}
        onCancel={() => setConfirm(null)} onConfirm={() => { if (confirm?.doc) run(api.library.purge(confirm.doc.id)); setConfirm(null); }} />
      <ConfirmDialog open={confirm?.kind === 'folder'} title="Delete folder?" confirmLabel="Delete folder"
        message={<>Only empty folders can be deleted. Files in the bin that came from “{confirm?.folder?.name}” will be restored to the top level.</>}
        onCancel={() => setConfirm(null)} onConfirm={async () => { const f = confirm?.folder; setConfirm(null); if (f && await run(api.library.deleteFolder(f.id), 'Folder deleted') && currentFolder === f.id) setView({ kind: 'folder', id: f.parentId ?? null }); }} />
      <ConfirmDialog open={confirm?.kind === 'sync'} title="Sync this file to your private cloud?" confirmLabel="Yes, mark for sync"
        message={<>“{confirm?.doc?.name}” will be uploaded to your <strong>private</strong> cloud storage the next time sync runs (only if cloud sync is turned on in Settings). Only files you mark like this are ever uploaded. Until it is uploaded you can undo this.</>}
        onCancel={() => setConfirm(null)} onConfirm={() => { if (confirm?.doc) dispatch({ type: 'document/requestSync', id: confirm.doc.id, consent: true }); setConfirm(null); }} />
    </div>
  );
}

function DocGoals({ doc }: { doc: LibraryDocument }) {
  const { goals } = useData();
  const dispatch = useDispatch();
  const ids = doc.goalIds ?? [];
  const set = (goalIds: string[]) => dispatch({ type: 'document/setGoals', id: doc.id, goalIds });
  const free = goals.filter((g) => !g.deletedAt && !ids.includes(g.id));
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {goals.filter((g) => ids.includes(g.id)).map((g) => <span key={g.id} className={cx('chip link-chip', g.deletedAt && 'gone')}><Link to={`/goals/${g.id}`} className="goal-link">{g.emoji} {g.title}</Link><button type="button" aria-label={`Unlink ${g.title}`} onClick={() => set(ids.filter((x) => x !== g.id))}><X size={12} /></button></span>)}
      {free.length > 0 && <select className="select select-sm" aria-label="Link to a goal" value="" onChange={(e) => e.target.value && set([...ids, e.target.value])}><option value="">Link to a goal</option>{free.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}</select>}
    </div>
  );
}

function DocDetails({ doc, folders, onRename, onMove, onSync, onCancelSync, tagSuggestions }: {
  doc: LibraryDocument; folders: DocFolder[]; onRename: () => void; onMove: (m: 'move' | 'copy') => void; onSync: () => void; onCancelSync: () => void; tagSuggestions: string[];
}) {
  const dispatch = useDispatch();
  const [preview, setPreview] = useState<LibraryPreview | null>(null);
  const [verify, setVerify] = useState<string | null>(null);
  useEffect(() => {
    if (doc.deletedAt || doc.missingSince) { setPreview(null); return; }
    let live = true;
    api.library.preview(doc.id).then((p) => { if (live) setPreview(p); });
    return () => { live = false; };
  }, [doc.id, doc.deletedAt, doc.missingSince, doc.sha256]);
  const act = async (p: Promise<{ ok: boolean; error?: string; path?: string }>, ok?: (r: { path?: string }) => string) => {
    const r = await p;
    if (!r.ok) { if (r.error) toast(r.error, { duration: 8000 }); return; }
    if (ok) toast(ok(r));
  };
  const live = !doc.deletedAt;

  return (
    <Card className="doc-details">
      <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
        <span className={cx('lib-icon big', `ext-${doc.ext}`)}><TypeIcon ext={doc.ext} size={22} /></span>
        <div style={{ minWidth: 0 }}>
          <h3 className="doc-title">{doc.name}</h3>
          <div className="muted" style={{ fontSize: 13 }}>{doc.ext.toUpperCase()} · {formatBytes(doc.size)}{doc.folderId ? ` · ${folderPath(folders, doc.folderId)}` : ''}</div>
        </div>
      </div>
      {live && (
        <div className="row wrap doc-actions">
          {doc.ext === 'pdf'
            ? <Button size="sm" variant="soft" onClick={() => act(api.library.openPdf(doc.id))}><Eye size={14} /> View PDF</Button>
            : <Button size="sm" variant="soft" onClick={() => act(api.library.open(doc.id))}><ExternalLink size={14} /> Open</Button>}
          <Button size="sm" variant="ghost" onClick={onRename}><Pencil size={14} /> Rename</Button>
          <Button size="sm" variant="ghost" onClick={() => onMove('move')}><FolderInput size={14} /> Move</Button>
          <Button size="sm" variant="ghost" onClick={() => onMove('copy')}><Copy size={14} /> Copy</Button>
          <Button size="sm" variant="ghost" onClick={() => act(api.library.exportFile(doc.id) as Promise<{ ok: boolean; error?: string; path?: string }>, (r) => `Exported a copy to ${r.path}`)}><Download size={14} /> Export</Button>
          {isDesktop && <Button size="sm" variant="ghost" onClick={() => act(api.library.showInFolder(doc.id))}><FolderOpen size={14} /> Show in folder</Button>}
        </div>
      )}

      {live && (
        <div className="doc-preview" aria-label="Preview">
          {doc.missingSince ? <p className="muted">The file is missing from the library folder, so there is nothing to preview.</p>
            : !preview ? <p className="muted">Loading preview…</p> : <PreviewView p={preview} onPdf={() => act(api.library.openPdf(doc.id))} />}
        </div>
      )}

      <div className="note-props">
        <div className="note-prop"><span className="eyebrow">Tags</span>
          <TagInput tags={doc.tags} suggestions={tagSuggestions} label="File tags" onChange={(t) => dispatch({ type: 'document/setTags', id: doc.id, tags: t })} />
        </div>
        <div className="note-prop"><span className="eyebrow">Goals</span><DocGoals doc={doc} /></div>
        <div className="note-prop"><span className="eyebrow">Cloud</span>
          <div className="row wrap" style={{ gap: 8 }}>
            <span className={cx('sync-badge', `s-${doc.storageStatus}`)}>{STATUS_LABEL[doc.storageStatus].label}</span>
            {live && doc.storageStatus === 'LOCAL_ONLY' && <Button size="sm" variant="ghost" onClick={onSync}><CloudUpload size={14} /> Mark for sync</Button>}
            {doc.storageStatus === 'SYNC_PENDING' && <Button size="sm" variant="ghost" onClick={onCancelSync}><CloudOff size={14} /> Keep on this device only</Button>}
            {live && !!doc.missingSince && !!doc.cloudFile && (
              <Button size="sm" variant="ghost" onClick={async () => {
                const r = await api.sync.downloadFile(doc.id);
                if (r.ok) { toast(r.keptBoth ? 'Downloaded. A different file was already there, so both were kept (the download is named “… (cloud copy)”).' : 'Downloaded and checked ✓', { duration: 8000 }); await api.library.recover(); }
                else toast(r.error, { duration: 8000 });
              }}><Download size={14} /> Download from cloud</Button>
            )}
            <p className="muted" style={{ fontSize: 12, margin: 0, flexBasis: '100%' }}>{STATUS_LABEL[doc.storageStatus].hint}</p>
          </div>
        </div>
      </div>

      <dl className="doc-meta">
        <dt>Type</dt><dd>{doc.mimeType}</dd>
        <dt>Size</dt><dd>{formatBytes(doc.size)} ({doc.size.toLocaleString()} bytes)</dd>
        <dt>SHA-256</dt><dd className="mono" title={doc.sha256}>{doc.sha256}</dd>
        <dt>Added</dt><dd>{new Date(doc.createdAt).toLocaleString()}</dd>
        {doc.originalName !== doc.name && <><dt>Original name</dt><dd>{doc.originalName}</dd></>}
        {doc.importedFrom && <><dt>Imported from</dt><dd className="truncate" title={doc.importedFrom}>{doc.importedFrom}</dd></>}
        {doc.lastVerifiedAt && <><dt>Last checked</dt><dd>{new Date(doc.lastVerifiedAt).toLocaleString()}</dd></>}
        {doc.syncConsentAt && <><dt>Sync agreed</dt><dd>{new Date(doc.syncConsentAt).toLocaleString()}</dd></>}
      </dl>
      {live && !doc.missingSince && (
        <Button size="sm" variant="ghost" onClick={async () => {
          const r = await api.library.verify(doc.id);
          setVerify(!r.ok ? r.error : r.matches ? 'The file matches its checksum.' : 'The file has changed since it was imported (checksum differs).');
        }}><ShieldCheck size={14} /> Verify checksum</Button>
      )}
      {verify && <p role="status" style={{ fontSize: 13 }}>{verify}</p>}
    </Card>
  );
}

function PreviewView({ p, onPdf }: { p: LibraryPreview; onPdf: () => void }) {
  switch (p.kind) {
    case 'image': return <img src={p.dataUrl} alt="Preview" className="doc-img" />;
    case 'text': return <pre className="doc-text">{p.text}{p.truncated ? '\n…' : ''}</pre>;
    case 'html': return <div className="doc-html rte-content readonly" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(p.html, { FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form'], FORBID_ATTR: ['style'], ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|data:image\/)/i }) }} />;
    case 'table': return (
      <div className="doc-sheets">
        {p.sheets.map((s) => (
          <div key={s.name}>
            <div className="eyebrow">{s.name}</div>
            <div className="doc-table-wrap"><table className="doc-table"><tbody>{s.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
            {s.truncated && <p className="muted" style={{ fontSize: 12 }}>Showing the first rows and columns.</p>}
          </div>
        ))}
        {p.moreSheets && <p className="muted" style={{ fontSize: 12 }}>More sheets in the file.</p>}
      </div>
    );
    case 'slides': return (
      <ol className="doc-slides">
        {p.slides.map((s) => <li key={s.n}><span className="eyebrow">Slide {s.n}</span>{s.lines.length ? s.lines.map((l, i) => <div key={i}>{l}</div>) : <div className="muted">(no text)</div>}</li>)}
      </ol>
    );
    case 'pdf': return <div className="row wrap" style={{ gap: 10 }}><span className="muted">PDFs open in their own viewer window.</span><Button size="sm" variant="soft" onClick={onPdf}><Eye size={14} /> View PDF</Button></div>;
    case 'none': return <p className="muted">{p.reason}</p>;
  }
}

function RenameModal({ doc, onClose }: { doc: LibraryDocument; onClose: () => void }) {
  const [name, setName] = useState(doc.name);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const r = await api.library.rename(doc.id, name.trim());
    if (!r.ok) setError(r.error); else onClose();
  };
  return (
    <Modal open small onClose={onClose} title="Rename file" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={!name.trim()}>Rename</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="File name" htmlFor="doc-name"><TextInput id="doc-name" autoFocus value={name} maxLength={200} onChange={(e) => { setName(e.target.value); setError(null); }} /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

function MoveCopyModal({ doc, mode, folders, onClose }: { doc: LibraryDocument; mode: 'move' | 'copy'; folders: DocFolder[]; onClose: () => void }) {
  const [target, setTarget] = useState<string | null>(mode === 'move' ? null : doc.folderId ?? null);
  const go = async () => {
    const r = mode === 'move' ? await api.library.move(doc.id, target) : await api.library.copy(doc.id, target);
    if (!r.ok) { toast(r.error, { duration: 8000 }); return; }
    const newName = 'name' in r ? r.name : r.document.name;
    toast(`${mode === 'move' ? 'Moved' : 'Copied'}${newName !== doc.name ? ` as “${newName}” (a file with that name was already there)` : ''}`);
    onClose();
  };
  return (
    <Modal open small onClose={onClose} title={mode === 'move' ? `Move “${doc.name}”` : `Copy “${doc.name}”`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={go}>{mode === 'move' ? 'Move here' : 'Copy here'}</Button></>}>
      <Field label="To folder" htmlFor="move-target"><FolderSelect id="move-target" folders={folders} value={target} onChange={setTarget} rootLabel="Library (top level)" /></Field>
      <p className="muted" style={{ fontSize: 13 }}>If a file with the same name is already there, the {mode === 'move' ? 'moved' : 'new'} file gets a number like “(2)”. Nothing is overwritten.</p>
    </Modal>
  );
}
