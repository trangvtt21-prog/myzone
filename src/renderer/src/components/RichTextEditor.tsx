// Rich text editor for notes (TipTap / ProseMirror). Content is HTML limited to
// the editor's schema: headings, paragraphs, bold/italic/underline/strike,
// bullet, numbered and check lists, quotes, code, tables and links.
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem } from '@tiptap/extension-task-item';
import { TaskList } from '@tiptap/extension-task-list';
import { Placeholder } from '@tiptap/extensions';
import {
  Bold, Code, Heading1, Heading2, Heading3, Italic, Link2, List, ListChecks, ListOrdered, Minus, Quote, Redo2, Strikethrough,
  Table as TableIcon, Underline as UnderlineIcon, Undo2, Unlink,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { cx } from './ui';

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/** Old notes are plain text: turn them into paragraphs for the editor (nothing is saved until you edit). */
export function plainToHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return text.split(/\n/).map((line) => `<p>${esc(line)}</p>`).join('');
}

export function RichTextEditor({ html, onChange, label = 'Note text', placeholder = 'Write something lovely…', autoFocus }: {
  html: string;
  onChange: (html: string, text: string) => void;
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          protocols: ['http', 'https', 'mailto'],
          isAllowedUri: (url) => SAFE_LINK.test(url),
          HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
        },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: false } }),
      Placeholder.configure({ placeholder }),
    ],
    content: html,
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: { 'aria-label': label, role: 'textbox', 'aria-multiline': 'true', class: 'rte-content', spellcheck: 'true' },
      // Ctrl+click opens a link (in the default browser / mail app).
      handleClick: (_view, _pos, event) => {
        const a = (event.target as HTMLElement).closest('a');
        if (a && (event.ctrlKey || event.metaKey)) {
          const href = a.getAttribute('href') ?? '';
          if (SAFE_LINK.test(href)) api.app.openDocument(href);
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.getHTML(), e.getText({ blockSeparator: '\n' })),
  });

  useEffect(() => () => editor?.destroy(), [editor]);

  if (!editor) return null;
  return (
    <div className="rte">
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  // Re-render on selection changes so active states are right.
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    editor.on('transaction', f);
    return () => { editor.off('transaction', f); };
  }, [editor]);
  const [linkOpen, setLinkOpen] = useState(false);
  const [url, setUrl] = useState('');
  const chain = () => editor.chain().focus();
  const inTable = editor.isActive('table');

  const applyLink = () => {
    const u = url.trim();
    if (!u) chain().extendMarkRange('link').unsetLink().run();
    else {
      const href = /^[a-z]+:/i.test(u) ? u : `https://${u}`;
      if (!SAFE_LINK.test(href)) return;
      chain().extendMarkRange('link').setLink({ href }).run();
    }
    setLinkOpen(false);
  };

  return (
    <div className="rte-toolbar" role="toolbar" aria-label="Formatting">
      <Tb label="Heading 1" active={editor.isActive('heading', { level: 1 })} onClick={() => chain().toggleHeading({ level: 1 }).run()}><Heading1 size={16} /></Tb>
      <Tb label="Heading 2" active={editor.isActive('heading', { level: 2 })} onClick={() => chain().toggleHeading({ level: 2 }).run()}><Heading2 size={16} /></Tb>
      <Tb label="Heading 3" active={editor.isActive('heading', { level: 3 })} onClick={() => chain().toggleHeading({ level: 3 }).run()}><Heading3 size={16} /></Tb>
      <span className="rte-sep" />
      <Tb label="Bold" active={editor.isActive('bold')} onClick={() => chain().toggleBold().run()}><Bold size={16} /></Tb>
      <Tb label="Italic" active={editor.isActive('italic')} onClick={() => chain().toggleItalic().run()}><Italic size={16} /></Tb>
      <Tb label="Underline" active={editor.isActive('underline')} onClick={() => chain().toggleUnderline().run()}><UnderlineIcon size={16} /></Tb>
      <Tb label="Strikethrough" active={editor.isActive('strike')} onClick={() => chain().toggleStrike().run()}><Strikethrough size={16} /></Tb>
      <Tb label="Code" active={editor.isActive('code')} onClick={() => chain().toggleCode().run()}><Code size={16} /></Tb>
      <span className="rte-sep" />
      <Tb label="Bullet list" active={editor.isActive('bulletList')} onClick={() => chain().toggleBulletList().run()}><List size={16} /></Tb>
      <Tb label="Numbered list" active={editor.isActive('orderedList')} onClick={() => chain().toggleOrderedList().run()}><ListOrdered size={16} /></Tb>
      <Tb label="Checklist" active={editor.isActive('taskList')} onClick={() => chain().toggleTaskList().run()}><ListChecks size={16} /></Tb>
      <Tb label="Quote" active={editor.isActive('blockquote')} onClick={() => chain().toggleBlockquote().run()}><Quote size={16} /></Tb>
      <Tb label="Divider" onClick={() => chain().setHorizontalRule().run()}><Minus size={16} /></Tb>
      <span className="rte-sep" />
      <Tb label="Link" active={editor.isActive('link') || linkOpen} onClick={() => { setUrl(editor.getAttributes('link').href ?? ''); setLinkOpen((o) => !o); }}><Link2 size={16} /></Tb>
      {editor.isActive('link') && <Tb label="Remove link" onClick={() => chain().extendMarkRange('link').unsetLink().run()}><Unlink size={16} /></Tb>}
      <Tb label="Insert table" active={inTable} onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><TableIcon size={16} /></Tb>
      {inTable && (
        <span className="rte-table-tools">
          <button type="button" className="chip" onClick={() => chain().addRowAfter().run()}>+ row</button>
          <button type="button" className="chip" onClick={() => chain().addColumnAfter().run()}>+ column</button>
          <button type="button" className="chip" onClick={() => chain().deleteRow().run()}>− row</button>
          <button type="button" className="chip" onClick={() => chain().deleteColumn().run()}>− column</button>
          <button type="button" className="chip" onClick={() => chain().deleteTable().run()}>Delete table</button>
        </span>
      )}
      <span className="grow" />
      <Tb label="Undo" onClick={() => chain().undo().run()} disabled={!editor.can().undo()}><Undo2 size={16} /></Tb>
      <Tb label="Redo" onClick={() => chain().redo().run()} disabled={!editor.can().redo()}><Redo2 size={16} /></Tb>
      {linkOpen && (
        <form className="rte-link" onSubmit={(e) => { e.preventDefault(); applyLink(); }}>
          <input className="input" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://… or mailto:…" aria-label="Link address" />
          <button type="submit" className="btn btn-soft btn-sm">Apply</button>
          <span className="muted" style={{ fontSize: 12 }}>Ctrl+click a link to open it</span>
        </form>
      )}
    </div>
  );
}

function Tb({ label, active, children, ...rest }: { label: string; active?: boolean; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cx('rte-btn', active && 'active')} aria-label={label} title={label} aria-pressed={active} onMouseDown={(e) => e.preventDefault()} {...rest}>
      {children}
    </button>
  );
}
