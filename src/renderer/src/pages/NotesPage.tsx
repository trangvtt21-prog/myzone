import { Emo } from '../components/Emo';
// Notes knowledge base: nested folders, favorites, tags, search, rich text with
// autosave, version history, soft delete with a bin, and links to goals,
// milestones, tasks and calendar events.
import DOMPurify from 'dompurify';
import {
  ChevronLeft, FolderOpen,
  ArchiveRestore, FileText, FolderPlus, History, Link2, NotebookPen, Plus, Search, Pin, StarOff, Trash2, X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { allTags, describeLink, noteSnippet, notesLinkedTo, sameLink, searchNotes, type NoteScope } from '@shared/logic/notes';
import type { NoteVersion } from '@shared/ipc';
import type { Note, NoteFolder, NoteLink, PastelColor } from '@shared/types';
import { api } from '../api';
import { FolderFormModal, FolderSelect, FolderTree, TagInput } from '../components/Knowledge';
import { RichTextEditor, plainToHtml } from '../components/RichTextEditor';
import { toast } from '../components/Toast';
import { Button, Card, ColorPicker, ConfirmDialog, EmptyState, IconButton, Modal, cx, tint } from '../components/ui';
import { useOpenParam } from '../hooks/useOpenParam';
import { newId, newNote } from '../factories';
import { NotesArt } from '../illustrations/cosmos';
import { useData, useDispatch } from '../store/useAppStore';
import { FromEmailButton } from '../email/EmailImport';

/** Kept for the widget: favorites first, then newest; deleted notes are left out. */
export function sortNotes(notes: Note[]) {
  return notes.filter((n) => !n.deletedAt).sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.updatedAt.localeCompare(a.updatedAt)));
}

const COLORS: PastelColor[] = ['cream', 'pink', 'lavender', 'blue', 'mint', 'peach'];
const AUTOSAVE_MS = 400;

type ScopeKey = 'all' | 'favorites' | 'unfiled' | 'deleted' | `folder:${string}`;
const toScope = (k: ScopeKey): NoteScope => (k.startsWith('folder:') ? { kind: 'folder', id: k.slice(7) } : { kind: k as 'all' });

export function NotesPage() {
  const data = useData();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [scope, setScope] = useState<ScopeKey>('all');
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(params.get('note'));
  const [showFolders, setShowFolders] = useState(false);
  useEffect(() => setShowFolders(false), [scope]);
  const [folderForm, setFolderForm] = useState<{ id?: string; name: string; parentId: string | null } | null>(null);
  const [deleteFolder, setDeleteFolder] = useState<NoteFolder | null>(null);
  const [purge, setPurge] = useState<Note | null>(null);

  // ?note=<id> (from a goal or event page) opens that note.
  useEffect(() => {
    const id = params.get('note');
    if (id) { setOpenId(id); setScope('all'); }
  }, [params]);

  const folders = useMemo(() => data.noteFolders.filter((f) => !f.deletedAt), [data.noteFolders]);
  const list = useMemo(() => searchNotes(data, toScope(scope), query, tagFilter), [data, scope, query, tagFilter]);
  const tags = useMemo(() => allTags(data.notes), [data.notes]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of data.notes) if (!n.deletedAt && n.folderId) m.set(n.folderId, (m.get(n.folderId) ?? 0) + 1);
    return m;
  }, [data.notes]);
  const deletedCount = data.notes.filter((n) => n.deletedAt).length;
  const openNote = data.notes.find((n) => n.id === openId) ?? null;

  useOpenParam('new', () => create());

  const select = (id: string | null) => {
    setOpenId(id);
    if (params.get('note')) setParams({}, { replace: true });
  };

  const create = () => {
    const folderId = scope.startsWith('folder:') ? scope.slice(7) : undefined;
    const n = newNote({
      color: COLORS[data.notes.length % COLORS.length], format: 'html', content: '', text: '', tags: [], links: [], folderId,
      pinned: scope === 'favorites',
    });
    dispatch({ type: 'note/add', note: n });
    if (scope === 'deleted') setScope('all');
    select(n.id);
  };

  const remove = (n: Note) => {
    dispatch({ type: 'note/delete', id: n.id });
    if (openId === n.id) select(null);
    toast('Note moved to Recently deleted', { actionLabel: 'Undo', onAction: () => dispatch({ type: 'note/restore', id: n.id }), duration: 7000 });
  };

  const saveFolder = (name: string, parentId: string | null): string | null => {
    if (!name) return 'Please enter a name.';
    const clash = folders.some((f) => f.id !== folderForm?.id && (f.parentId ?? null) === parentId && f.name.toLowerCase() === name.toLowerCase());
    if (clash) return `There is already a folder called "${name}" there.`;
    if (folderForm?.id) dispatch({ type: 'noteFolder/update', id: folderForm.id, patch: { name, parentId } });
    else {
      const id = newId();
      dispatch({ type: 'noteFolder/add', folder: { id, name, parentId: parentId ?? undefined, order: Date.now(), createdAt: new Date().toISOString() } });
      setScope(`folder:${id}`);
    }
    return null;
  };

  const scopeTitle = scope === 'all' ? 'All notes' : scope === 'favorites' ? 'Pinned' : scope === 'unfiled' ? 'Not in a folder' : scope === 'deleted' ? 'Recently deleted' : folders.find((f) => `folder:${f.id}` === scope)?.name ?? 'Folder';

  return (
    <div className="page notes-page">
      <div className="page-header">
        <div>
          <h1>Notes <Emo /></h1>
          <p>Your thoughts, plans and ideas, safely kept and easy to find.</p>
        </div>
        <div className="row wrap">
          <FromEmailButton target="note" />
          <div className="search">
            <Search size={15} />
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search notes and #tags" aria-label="Search notes" />
          </div>
          <Button onClick={create}><Plus size={16} /> New note</Button>
        </div>
      </div>

      <div className={cx('kb-layout', openId && 'has-open', showFolders && 'show-folders')}>
        <aside className="kb-side card" aria-label="Note folders">
          <nav className="kb-scopes">
            {([['all', 'All notes', <FileText key="a" size={15} />], ['favorites', 'Pinned', <Pin key="f" size={15} />], ['unfiled', 'Not in a folder', <NotebookPen key="u" size={15} />]] as const).map(([k, label, icon]) => (
              <button key={k} type="button" className={cx('tree-row tree-label', scope === k && 'active')} onClick={() => setScope(k)}>{icon}<span>{label}</span></button>
            ))}
          </nav>
          <div className="row-between kb-side-head">
            <span className="eyebrow">Folders</span>
            <IconButton small label="New folder" onClick={() => setFolderForm({ name: '', parentId: scope.startsWith('folder:') ? scope.slice(7) : null })}><FolderPlus size={15} /></IconButton>
          </div>
          {folders.length ? (
            <FolderTree label="Note folders" folders={folders} counts={counts} selected={scope.startsWith('folder:') ? scope.slice(7) : null}
              onSelect={(id) => setScope(`folder:${id}`)}
              onAddChild={(f) => setFolderForm({ name: '', parentId: f.id })}
              onEdit={(f) => setFolderForm({ id: f.id, name: f.name, parentId: f.parentId ?? null })}
              onDelete={(f) => setDeleteFolder(f)} />
          ) : <p className="muted kb-hint">No folders yet. Folders can hold other folders.</p>}
          <button type="button" className={cx('tree-row tree-label kb-bin', scope === 'deleted' && 'active')} onClick={() => setScope('deleted')}>
            <Trash2 size={15} /><span>Recently deleted</span>{deletedCount > 0 && <span className="tree-count">{deletedCount}</span>}
          </button>
        </aside>

        <section className="kb-list card" aria-label={scopeTitle}>
          <div className="kb-list-head">
            <h2>{scopeTitle}</h2>
            <span className="muted">{list.length} note{list.length === 1 ? '' : 's'}</span>
            <button type="button" className="chip mobile-only" aria-expanded={showFolders} onClick={() => setShowFolders((v) => !v)}><FolderOpen size={14} /> Folders</button>
          </div>
          {tags.length > 0 && scope !== 'deleted' && (
            <div className="kb-tags" aria-label="Filter by tag">
              {tags.slice(0, 20).map(({ tag, count }) => {
                const on = tagFilter.some((t) => t.toLowerCase() === tag.toLowerCase());
                return <button key={tag} type="button" className={cx('chip', on && 'active')} aria-pressed={on} onClick={() => setTagFilter((f) => (on ? f.filter((t) => t.toLowerCase() !== tag.toLowerCase()) : [...f, tag]))}>#{tag} <span className="muted">{count}</span></button>;
              })}
            </div>
          )}
          {list.length === 0 ? (
            <EmptyState compact art={<NotesArt />} title={query || tagFilter.length ? 'No matching notes' : scope === 'deleted' ? 'Nothing here' : 'No notes yet'}
              text={query || tagFilter.length ? 'Try another word or tag.' : scope === 'deleted' ? 'Deleted notes stay here until you delete them forever.' : 'Jot down ideas, lists or sweet reminders.'}
              action={!query && scope !== 'deleted' ? <Button onClick={create}><Plus size={16} /> Write a note</Button> : undefined} />
          ) : (
            <ul className="kb-items">
              {list.map((n) => (
                <li key={n.id}>
                  <div role="button" tabIndex={0} className={cx('kb-item', tint(n.color), openId === n.id && 'active')} aria-label={`Note ${n.title || 'Untitled'}`}
                    onClick={() => select(n.id)} onKeyDown={(e) => { if (e.key === 'Enter') select(n.id); }}>
                    <div className="row-between" style={{ gap: 6 }}>
                      <strong className="truncate">{n.title || <span className="muted">Untitled</span>}</strong>
                      {n.pinned && <Pin size={14} className="fav-star" aria-label="Pinned" />}
                    </div>
                    <div className="kb-snippet">{noteSnippet(n) || <span className="muted">Empty note</span>}</div>
                    <div className="kb-meta">
                      <span>{new Date(n.deletedAt ?? n.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                      {(n.tags ?? []).slice(0, 3).map((t) => <span key={t} className="tag small">#{t}</span>)}
                      {(n.links ?? []).length > 0 && <span title="Linked items"><Link2 size={12} /> {n.links!.length}</span>}
                    </div>
                    {scope === 'deleted' && (
                      <div className="row" style={{ gap: 6, marginTop: 6 }} onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" variant="soft" onClick={() => dispatch({ type: 'note/restore', id: n.id })}><ArchiveRestore size={14} /> Restore</Button>
                        <Button size="sm" variant="ghost" onClick={() => setPurge(n)}>Delete forever</Button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="kb-editor" aria-label="Note editor">
          <button type="button" className="btn btn-ghost btn-sm mobile-only mobile-back" onClick={() => select(null)}><ChevronLeft size={16} /> All notes</button>
          {openNote && !openNote.deletedAt ? (
            <NoteEditor key={openNote.id} note={openNote} onClose={() => select(null)} onDelete={() => remove(openNote)} navigate={navigate} />
          ) : openNote?.deletedAt ? (
            <Card className="kb-placeholder">
              <p>This note is in Recently deleted.</p>
              <Button variant="soft" onClick={() => dispatch({ type: 'note/restore', id: openNote.id })}><ArchiveRestore size={15} /> Restore it</Button>
            </Card>
          ) : (
            <Card className="kb-placeholder"><EmptyState compact art={<NotesArt />} title="Pick a note" text="Or start a fresh one." action={<Button onClick={create}><Plus size={16} /> New note</Button>} /></Card>
          )}
        </section>
      </div>

      {folderForm && (
        <FolderFormModal open title={folderForm.id ? 'Edit folder' : 'New folder'} folders={folders} initial={folderForm} rootLabel="Top level"
          onClose={() => setFolderForm(null)} onSave={saveFolder} />
      )}
      <ConfirmDialog open={!!deleteFolder} title="Delete folder?" confirmLabel="Delete folder"
        message={<>“{deleteFolder?.name}” and its sub-folders will be removed. <strong>No notes are deleted</strong>: they move up to the parent folder.</>}
        onCancel={() => setDeleteFolder(null)}
        onConfirm={() => { if (deleteFolder) { dispatch({ type: 'noteFolder/delete', id: deleteFolder.id }); if (scope === `folder:${deleteFolder.id}`) setScope('all'); } setDeleteFolder(null); }} />
      <ConfirmDialog open={!!purge} title="Delete forever?" confirmLabel="Delete forever"
        message={<>“{purge?.title || 'Untitled'}” and its version history will be permanently deleted. This cannot be undone.</>}
        onCancel={() => setPurge(null)}
        onConfirm={() => { if (purge) dispatch({ type: 'note/purge', id: purge.id }); setPurge(null); }} />
    </div>
  );
}

/** Edits save automatically (debounced) while you type, and when you leave the note. */
export function NoteEditor({ note, onClose, onDelete, navigate }: { note: Note; onClose: () => void; onDelete: () => void; navigate: (to: string) => void }) {
  const data = useData();
  const dispatch = useDispatch();
  const [title, setTitle] = useState(note.title);
  const [reload, setReload] = useState(0);
  const [saved, setSaved] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const initialHtml = useMemo(() => (note.format === 'html' ? note.content : plainToHtml(note.content)), [reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const body = useRef<{ html: string; text: string } | null>(null);
  const latestTitle = useRef(title);
  latestTitle.current = title;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteRef = useRef(note);
  noteRef.current = note;

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const n = noteRef.current;
    const patch: { title?: string; content?: string; text?: string; format?: 'html' } = {};
    if (latestTitle.current !== n.title) patch.title = latestTitle.current;
    if (body.current && (body.current.html !== n.content || n.format !== 'html')) {
      patch.content = body.current.html;
      patch.text = body.current.text.slice(0, 200_000);
      patch.format = 'html';
    }
    if (Object.keys(patch).length) dispatch({ type: 'note/update', id: n.id, patch });
    setSaved(true);
  };
  const schedule = () => {
    setSaved(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, AUTOSAVE_MS);
  };

  useEffect(() => {
    const onHide = () => flush();
    window.addEventListener('beforeunload', onHide);
    return () => { window.removeEventListener('beforeunload', onHide); flush(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    flush();
    const n = noteRef.current;
    const empty = !latestTitle.current.trim() && !(body.current?.text ?? (n.format === 'html' ? n.text ?? '' : n.content)).trim();
    if (empty && !(n.links ?? []).length) dispatch({ type: 'note/purge', id: n.id }); // discard a blank new note
    onClose();
  };

  const setLinks = (links: NoteLink[]) => dispatch({ type: 'note/update', id: note.id, patch: { links } });
  const folders = data.noteFolders.filter((f) => !f.deletedAt);
  const tagSuggestions = allTags(data.notes).map((t) => t.tag);

  return (
    <Card className={cx('note-editor-pane tinted', tint(note.color))}>
      <div className="row-between note-editor-head">
        <span className={cx('save-state', !saved && 'pending')} aria-live="polite">{saved ? 'Saved' : 'Saving…'}</span>
        <div className="row" style={{ gap: 4 }}>
          <IconButton small label={note.pinned ? 'Unpin note' : 'Pin note'} active={note.pinned} onClick={() => dispatch({ type: 'note/setFavorite', id: note.id, favorite: !note.pinned })}>
            {note.pinned ? <StarOff size={15} /> : <Pin size={15} />}
          </IconButton>
          <IconButton small label="Version history" onClick={() => { flush(); setHistoryOpen(true); }}><History size={15} /></IconButton>
          <IconButton small danger label="Delete note" onClick={() => { flush(); onDelete(); }}><Trash2 size={15} /></IconButton>
          <Button size="sm" variant="soft" onClick={close}>Done</Button>
        </div>
      </div>
      <input className="title-input" value={title} onChange={(e) => { setTitle(e.target.value); schedule(); }} placeholder="Title" aria-label="Note title" maxLength={200} autoFocus={!note.title && !note.content}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget.parentElement?.querySelector('.rte-content') as HTMLElement | null)?.focus(); } }} />
      <RichTextEditor key={reload} html={initialHtml}
        onChange={(html, text) => { body.current = { html, text }; schedule(); }} />
      <div className="note-props">
        <div className="note-prop"><span className="eyebrow">Tags</span>
          <TagInput tags={note.tags ?? []} suggestions={tagSuggestions} onChange={(t) => dispatch({ type: 'note/update', id: note.id, patch: { tags: t } })} />
        </div>
        <div className="note-prop"><span className="eyebrow">Folder</span>
          <FolderSelect folders={folders} value={note.folderId ?? null} rootLabel="Not in a folder" label="Note folder"
            onChange={(id) => dispatch({ type: 'note/update', id: note.id, patch: { folderId: id } })} />
        </div>
        <div className="note-prop"><span className="eyebrow">Linked to</span>
          <div className="row wrap" style={{ gap: 6 }}>
            {(note.links ?? []).map((l) => {
              const info = describeLink(data, l);
              return (
                <span key={`${l.type}:${l.id}`} className={cx('chip link-chip', !info.exists && 'gone')}>
                  <button type="button" className="link-chip-go" onClick={() => { flush(); navigate(info.route); }} title={info.exists ? 'Open' : 'This item was deleted'}>{info.icon} {info.label}</button>
                  <button type="button" aria-label={`Unlink ${info.label}`} onClick={() => setLinks((note.links ?? []).filter((x) => !sameLink(x, l)))}><X size={11} /></button>
                </span>
              );
            })}
            <Button size="sm" variant="ghost" onClick={() => setLinkOpen(true)}><Link2 size={14} /> Link to…</Button>
          </div>
        </div>
        <div className="note-prop"><span className="eyebrow">Color</span>
          <ColorPicker value={note.color} onChange={(c) => dispatch({ type: 'note/update', id: note.id, patch: { color: c } })} />
        </div>
      </div>
      {historyOpen && <HistoryModal note={note} onClose={() => setHistoryOpen(false)} onRestored={() => { body.current = null; setReload((r) => r + 1); }} />}
      {linkOpen && <LinkPicker existing={note.links ?? []} onClose={() => setLinkOpen(false)} onAdd={(l) => setLinks([...(note.links ?? []), l])} />}
    </Card>
  );
}

function HistoryModal({ note, onClose, onRestored }: { note: Note; onClose: () => void; onRestored: () => void }) {
  const [versions, setVersions] = useState<NoteVersion[] | null>(null);
  const [sel, setSel] = useState<NoteVersion | null>(null);
  useEffect(() => { api.notes.history(note.id).then((v) => { const r = [...v].reverse(); setVersions(r); setSel(r[0] ?? null); }); }, [note.id]);
  const restore = async () => {
    if (!sel) return;
    const r = await api.notes.restoreVersion(note.id, sel.id);
    if (!r.ok) { toast(r.error); return; }
    toast('Earlier version restored. The text you replaced is kept in the history too.');
    onRestored();
    onClose();
  };
  const reasonLabel = { edit: 'Before edits', delete: 'Before deleting', 'restore-version': 'Before restoring', import: 'Imported' } as const;
  return (
    <Modal open onClose={onClose} title="Version history" footer={<>
      <Button variant="ghost" onClick={onClose}>Close</Button>
      <Button onClick={restore} disabled={!sel}>Restore this version</Button>
    </>}>
      {versions === null ? <p className="muted">Loading…</p> : versions.length === 0 ? (
        <p className="muted">No earlier versions yet. A version is kept automatically every few minutes while you edit.</p>
      ) : (
        <div className="history-layout">
          <ul className="history-list" aria-label="Versions">
            {versions.map((v) => (
              <li key={v.id}><button type="button" className={cx('tree-row tree-label', sel?.id === v.id && 'active')} onClick={() => setSel(v)}>
                <span>{new Date(v.savedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                <span className="muted" style={{ fontSize: 12 }}>{reasonLabel[v.reason]}</span>
              </button></li>
            ))}
          </ul>
          <div className="history-preview card">
            {sel && <>
              <h3>{sel.title || 'Untitled'}</h3>
              {sel.format === 'html'
                ? <div className="rte-content readonly" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(sel.content, { FORBID_TAGS: ['style', 'img'], FORBID_ATTR: ['style'] }) }} />
                : <div style={{ whiteSpace: 'pre-wrap' }}>{sel.content}</div>}
            </>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function LinkPicker({ existing, onClose, onAdd }: { existing: NoteLink[]; onClose: () => void; onAdd: (l: NoteLink) => void }) {
  const data = useData();
  const [type, setType] = useState<NoteLink['type']>('goal');
  const [q, setQ] = useState('');
  const options = useMemo(() => {
    const goals = data.goals.filter((g) => !g.deletedAt);
    const all: { link: NoteLink; label: string; sub?: string }[] =
      type === 'goal' ? goals.map((g) => ({ link: { type, id: g.id }, label: `${g.emoji ?? '🎯'} ${g.title}` }))
        : type === 'milestone' ? goals.flatMap((g) => g.milestones.filter((m) => !m.deletedAt).map((m) => ({ link: { type, id: m.id, goalId: g.id }, label: m.title, sub: g.title })))
          : type === 'task' ? data.tasks.map((t) => ({ link: { type, id: t.id }, label: t.title, sub: t.completed ? 'done' : t.dueDate }))
            : data.events.filter((e) => !e.deletedAt).map((e) => ({ link: { type, id: e.id }, label: e.title, sub: e.start.replace('T', ' ') }));
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((o) => !existing.some((l) => sameLink(l, o.link)) && words.every((w) => `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(w))).slice(0, 100);
  }, [data, type, q, existing]);
  return (
    <Modal open small onClose={onClose} title="Link this note" footer={<Button variant="ghost" onClick={onClose}>Done</Button>}>
      <div className="stack" style={{ gap: 10 }}>
        <div className="segmented" role="tablist" aria-label="Link to">
          {(['goal', 'milestone', 'task', 'event'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={type === t} className={cx(type === t && 'active')} onClick={() => setType(t)}>{t === 'event' ? 'Event' : t[0].toUpperCase() + t.slice(1)}</button>
          ))}
        </div>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" aria-label="Search items to link" />
        <ul className="pick-list">
          {options.length === 0 && <li className="muted">Nothing to link here.</li>}
          {options.map((o) => (
            <li key={o.link.id}><button type="button" className="tree-row tree-label" onClick={() => onAdd(o.link)}>
              <span className="truncate">{o.label}</span>{o.sub && <span className="muted" style={{ fontSize: 12 }}>{o.sub}</span>}
            </button></li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

/** "Notes" section for goal, milestone, task and event pages. */
export function LinkedNotes({ type, id, goalId, title = 'Notes' }: { type: NoteLink['type']; id: string; goalId?: string; title?: string }) {
  const data = useData();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const notes = notesLinkedTo(data.notes, type, id);
  const create = () => {
    const n = newNote({ format: 'html', content: '', text: '', tags: [], links: [{ type, id, ...(goalId ? { goalId } : {}) }] });
    dispatch({ type: 'note/add', note: n });
    navigate(`/notes?note=${n.id}`);
  };
  return (
    <div className="linked-notes">
      <div className="row-between"><span className="eyebrow">{title}</span><Button size="sm" variant="ghost" onClick={create}><Plus size={14} /> New linked note</Button></div>
      {notes.length === 0 ? <p className="muted" style={{ fontSize: 13 }}>No notes linked yet.</p> : (
        <ul className="linked-notes-list">
          {notes.map((n) => (
            <li key={n.id}><Link to={`/notes?note=${n.id}`} className={cx('kb-item compact', tint(n.color))}>
              <strong className="truncate">{n.title || 'Untitled'}</strong>
              <span className="kb-snippet">{noteSnippet(n, 90)}</span>
            </Link></li>
          ))}
        </ul>
      )}
    </div>
  );
}
