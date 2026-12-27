// Small building blocks shared by Notes and the Library: tag input, nested folder tree, folder form.
import { ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, Pencil, Trash2, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Button, Field, Modal, TextInput, cx } from './ui';

export function TagInput({ tags, onChange, suggestions = [], label = 'Tags' }: { tags: string[]; onChange: (tags: string[]) => void; suggestions?: string[]; label?: string }) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const t = raw.trim().replace(/^#/, '').slice(0, 40);
    if (!t || tags.some((x) => x.toLowerCase() === t.toLowerCase()) || tags.length >= 50) { setText(''); return; }
    onChange([...tags, t]);
    setText('');
  };
  const listId = useMemo(() => `tags-${Math.random().toString(36).slice(2)}`, []);
  return (
    <div className="tag-input" aria-label={label}>
      {tags.map((t) => (
        <span key={t} className="tag">#{t}
          <button type="button" aria-label={`Remove tag ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}><X size={11} /></button>
        </span>
      ))}
      <input className="tag-entry" value={text} list={listId} placeholder={tags.length ? 'Add tag' : 'Add tags…'} aria-label={`Add ${label.toLowerCase().replace(/s$/, '')}`}
        onChange={(e) => { const v = e.target.value; if (/[,\n]$/.test(v)) add(v.slice(0, -1)); else setText(v); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); add(text); }
          if (e.key === 'Backspace' && !text && tags.length) onChange(tags.slice(0, -1));
        }}
        onBlur={() => text && add(text)} />
      <datalist id={listId}>{suggestions.filter((s) => !tags.includes(s)).slice(0, 30).map((s) => <option key={s} value={s} />)}</datalist>
    </div>
  );
}

export interface TreeFolder { id: string; name: string; parentId?: string }

export function FolderTree<F extends TreeFolder>({ folders, selected, onSelect, onEdit, onDelete, onAddChild, counts, label }: {
  folders: F[];
  selected: string | null;
  onSelect: (id: string) => void;
  onEdit?: (f: F) => void;
  onDelete?: (f: F) => void;
  onAddChild?: (f: F) => void;
  counts?: Map<string, number>;
  label: string;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const children = useMemo(() => {
    const m = new Map<string, F[]>();
    for (const f of folders) {
      const k = f.parentId && folders.some((p) => p.id === f.parentId) ? f.parentId : '';
      m.set(k, [...(m.get(k) ?? []), f]);
    }
    for (const list of m.values()) list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return m;
  }, [folders]);

  const render = (parent: string, depth: number): ReactNode => (children.get(parent) ?? []).map((f) => {
    const kids = children.get(f.id)?.length ?? 0;
    const open = !collapsed.has(f.id);
    return (
      <li key={f.id} role="treeitem" aria-expanded={kids ? open : undefined} aria-selected={selected === f.id}>
        <div className={cx('tree-row', selected === f.id && 'active')} style={{ paddingLeft: 8 + depth * 14 }}>
          <button type="button" className="tree-toggle" aria-label={open ? `Collapse ${f.name}` : `Expand ${f.name}`} onClick={() => setCollapsed((s) => { const n = new Set(s); if (n.has(f.id)) n.delete(f.id); else n.add(f.id); return n; })} style={{ visibility: kids ? 'visible' : 'hidden' }}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          <button type="button" className="tree-label" onClick={() => onSelect(f.id)} title={f.name}>
            {selected === f.id ? <FolderOpen size={15} /> : <Folder size={15} />}
            <span className="truncate">{f.name}</span>
            {counts?.get(f.id) ? <span className="tree-count">{counts.get(f.id)}</span> : null}
          </button>
          <span className="tree-actions">
            {onAddChild && <button type="button" aria-label={`New folder inside ${f.name}`} title="New folder inside" onClick={() => onAddChild(f)}><FolderPlus size={13} /></button>}
            {onEdit && <button type="button" aria-label={`Edit folder ${f.name}`} title="Rename or move" onClick={() => onEdit(f)}><Pencil size={13} /></button>}
            {onDelete && <button type="button" aria-label={`Delete folder ${f.name}`} title="Delete folder" onClick={() => onDelete(f)}><Trash2 size={13} /></button>}
          </span>
        </div>
        {kids > 0 && open && <ul role="group">{render(f.id, depth + 1)}</ul>}
      </li>
    );
  });

  return <ul className="tree" role="tree" aria-label={label}>{render('', 0)}</ul>;
}

/** Folders that `id` may be moved into (not itself or anything inside it). */
export function moveTargets<F extends TreeFolder>(folders: F[], id: string | null): F[] {
  if (!id) return folders;
  const banned = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) if (f.parentId && banned.has(f.parentId) && !banned.has(f.id)) { banned.add(f.id); grew = true; }
  }
  return folders.filter((f) => !banned.has(f.id));
}

export function folderPath<F extends TreeFolder>(folders: F[], id: string | undefined | null): string {
  const parts: string[] = [];
  let cur = folders.find((f) => f.id === id);
  let guard = 0;
  while (cur && guard++ < 100) { parts.unshift(cur.name); cur = folders.find((f) => f.id === cur!.parentId); }
  return parts.join(' / ');
}

export function FolderSelect<F extends TreeFolder>({ folders, value, onChange, rootLabel, id, label }: { folders: F[]; value: string | null; onChange: (id: string | null) => void; rootLabel: string; id?: string; label?: string }) {
  const options = folders.map((f) => ({ id: f.id, path: folderPath(folders, f.id) })).sort((a, b) => a.path.localeCompare(b.path));
  return (
    <select id={id} className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={label}>
      <option value="">{rootLabel}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.path}</option>)}
    </select>
  );
}

/** Create / rename / move a folder. */
export function FolderFormModal<F extends TreeFolder>({ open, title, folders, initial, onClose, onSave, rootLabel }: {
  open: boolean;
  title: string;
  folders: F[];
  initial: { id?: string; name: string; parentId: string | null };
  onClose: () => void;
  onSave: (name: string, parentId: string | null) => Promise<string | null> | string | null;
  rootLabel: string;
}) {
  const [name, setName] = useState(initial.name);
  const [parentId, setParentId] = useState<string | null>(initial.parentId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const err = await onSave(name.trim(), parentId);
    setBusy(false);
    if (err) setError(err); else onClose();
  };
  return (
    <Modal open={open} onClose={onClose} small title={title} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button onClick={save} disabled={!name.trim() || busy}>Save folder</Button>
    </>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (name.trim()) save(); }}>
        <Field label="Folder name" htmlFor="folder-name"><TextInput id="folder-name" autoFocus value={name} maxLength={200} onChange={(e) => { setName(e.target.value); setError(null); }} /></Field>
        <Field label="Inside" htmlFor="folder-parent"><FolderSelect id="folder-parent" folders={moveTargets(folders, initial.id ?? null)} value={parentId} onChange={setParentId} rootLabel={rootLabel} /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}
