import { Emo } from '../components/Emo';
import { Palette as IcPalette, PanelTop as IcPanelTop, Rocket as IcRocket, HardDrive as IcHardDrive, ArchiveRestore as IcArchiveRestore, CalendarDays as IcCalendarDays, LibraryBig as IcLibraryBig } from 'lucide-react';
import { ArchiveRestore, Database, Download, FolderOpen, HardDrive, ShieldCheck, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppInfo, BackupInfo, DatabaseDetails, IntegrityReport, LibraryInfo } from '@shared/ipc';
import { formatBytes } from '@shared/logic/filenames';
import type { Settings, ThemePalette } from '@shared/types';
import { COMMON_TIME_ZONES, formatOffset, offsetMinutes } from '@shared/logic/tz';
import { REMINDER_PRESETS } from './calendar/EventForm';
import { api, isDesktop } from '../api';
import { toast } from '../components/Toast';
import { Button, Card, ConfirmDialog, Segmented, Switch } from '../components/ui';
import { useAppStore, useData, useSettings } from '../store/useAppStore';
import { useActivePalette, usePalettePreview } from '../hooks/useTheme';
import { SyncCard } from './SyncCard';
import { CalendarsCard } from './CalendarsCard';
import { MailCard } from '../email/MailCard';

function Row({ label, desc, children }: { label: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="setting-row">
      <div><div className="label">{label}</div>{desc && <div className="desc">{desc}</div>}</div>
      {children}
    </div>
  );
}

const GALLERY: { id: ThemePalette; name: string; blurb: string; swatches: string[] }[] = [
  { id: 'classic', name: 'Carnation Garden', blurb: 'The new look of Classic Pastel. A bright garden journal in morning light: warm white, fresh carnation pink and soft sage, with watercolor carnations.', swatches: ['#FEFAF4', '#FCDFDA', '#F6BDBA', '#F2A3A5', '#B9C49F', '#6F7F57'] },
  { id: 'celestial', name: 'Dreamy Celestial', blurb: 'Lavender and periwinkle sky, baby blue, pastel pink, warm ivory and champagne gold, with clouds, stars and a sleepy cat.', swatches: ['#7775B5', '#9B8BD0', '#DCEBFA', '#F7DCEB', '#FFF9F1', '#E8C987'] },
  { id: 'sunflower-daylight', name: 'Sunflower Daylight', blurb: 'Bloom at Your Own Pace. A bright sunflower garden on a sunny morning: ivory, light sage and fresh yellow, with vintage botanical drawings.', swatches: ['#DCE6D2', '#A9BE91', '#FFF5DE', '#F8D879', '#F2BF4B', '#554A3E'] },
];

/** Theme Gallery: preview a palette on the whole app, then apply it (saved and synced). */
function ThemeGallery() {
  const s = useSettings();
  const set = useAppStore((st) => st.setSetting);
  const { preview, setPreview } = usePalettePreview();
  const active = useActivePalette();
  const saved = s.appearance?.palette ?? 'classic';
  useEffect(() => () => setPreview(null), [setPreview]); // leaving Settings ends a preview

  const apply = async (id: ThemePalette) => {
    setPreview(null);
    if (id === saved) return;
    await set('appearance', { palette: id, updatedAt: new Date().toISOString() });
    toast(`${GALLERY.find((g) => g.id === id)?.name} applied ✨`);
  };

  return (
    <div className="theme-gallery-wrap">
      <div className="label" style={{ marginBottom: 2 }}>Theme Gallery</div>
      <div className="desc muted" style={{ marginBottom: 10 }}>Preview a theme on the whole app, then apply it. Your choice syncs to your other devices when cloud sync is on.</div>
      <div className="theme-gallery" role="list">
        {GALLERY.map((g) => {
          const isSaved = saved === g.id;
          const isPreview = preview === g.id;
          return (
            <div key={g.id} role="listitem" className={['theme-card', active === g.id && 'on-screen', isSaved && 'saved'].filter(Boolean).join(' ')} data-testid={`theme-${g.id}`}>
              <div className={`theme-thumb thumb-${g.id}`} aria-hidden="true">
                <span className="thumb-side" /><span className="thumb-card" /><span className="thumb-card short" />
              </div>
              <div className="row-between" style={{ gap: 8 }}>
                <div className="grow">
                  <div className="label">{g.name}</div>
                  <div className="desc">{g.blurb}</div>
                </div>
              </div>
              <div className="theme-swatches" aria-hidden="true">{g.swatches.map((c) => <span key={c} style={{ background: c }} />)}</div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {isSaved ? (
                  <span className="chip chip-ok">✓ In use</span>
                ) : (
                  <>
                    <Button size="sm" variant="outline" onClick={() => setPreview(isPreview ? null : g.id)} aria-pressed={isPreview}>{isPreview ? 'End preview' : 'Preview'}</Button>
                    <Button size="sm" onClick={() => apply(g.id)}>Apply</Button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {preview && preview !== saved && (
        <div className="theme-preview-bar" role="status">
          Previewing {GALLERY.find((g) => g.id === preview)?.name}. Nothing is saved yet.
          <Button size="sm" onClick={() => apply(preview)}>Apply</Button>
          <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>Cancel</Button>
        </div>
      )}
    </div>
  );
}

export function SettingsPage() {
  const s = useSettings();
  const set = useAppStore((st) => st.setSetting);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [confirmImport, setConfirmImport] = useState(false);
  useEffect(() => { api.app.info().then(setInfo); }, []);

  const doExport = async () => {
    const r = await api.backup.exportData();
    if (r.ok) toast('Backup saved 💾');
    else if (r.error) toast(r.error);
  };
  const doImport = async () => {
    setConfirmImport(false);
    const r = await api.backup.importData();
    if (r.ok) toast('Backup restored ✨');
    else if (r.error) toast(r.error);
  };

  return (
    <div className="page" style={{ maxWidth: 820 }}>
      <div className="page-header"><div><h1>Settings <Emo e="⚙️" /></h1><p>Make it yours.</p></div></div>

      <div className="stack" style={{ gap: 18 }}>
        <Card>
          <h2 style={{ marginBottom: 6 }}><Emo e="🎨" icon={IcPalette} tone="lavender" />{' '}Appearance</h2>
          <ThemeGallery />
          <Row label="Mode" desc="Light, dark, or follow your device.">
            <Segmented label="Theme" value={s.theme} onChange={(v) => set('theme', v)} options={[
              { value: 'light', label: '☀️ Light' }, { value: 'dark', label: '🌙 Dark' }, { value: 'system', label: '💻 System' },
            ]} />
          </Row>
          <Row label="Week starts on">
            <Segmented label="Week start" value={String(s.weekStartsOn) as '0' | '1'} onChange={(v) => set('weekStartsOn', Number(v) as 0 | 1)} options={[
              { value: '1', label: 'Monday' }, { value: '0', label: 'Sunday' },
            ]} />
          </Row>
        </Card>

        <Card>
          <h2 style={{ marginBottom: 6 }}><Emo e="🪟" icon={IcPanelTop} tone="blue" />{' '}Floating widget</h2>
          <Row label="Show floating widget" desc="A small window with today’s tasks, habits and countdowns. Shortcut: Ctrl+Shift+W">
            <Switch label="Show widget" checked={s.showWidget} onChange={(v) => set('showWidget', v)} />
          </Row>
          <Row label="Widget always on top" desc="Keep the widget above other windows.">
            <Switch label="Widget always on top" checked={s.alwaysOnTopWidget} onChange={(v) => set('alwaysOnTopWidget', v)} />
          </Row>
          <Row label="Widget opacity" desc={`${Math.round(s.widget.opacity * 100)}%`}>
            <input type="range" min={0.5} max={1} step={0.05} value={s.widget.opacity} style={{ width: 180 }} aria-label="Widget opacity"
              onChange={(e) => set('widget', { ...s.widget, opacity: Number(e.target.value) })} />
          </Row>
          <Row label="Dashboard always on top" desc="Also available from the pin button in the title bar.">
            <Switch label="Dashboard always on top" checked={s.alwaysOnTopDashboard} onChange={(v) => set('alwaysOnTopDashboard', v)} />
          </Row>
        </Card>

        <Card>
          <h2 style={{ marginBottom: 6 }}><Emo e="🚀" icon={IcRocket} tone="peach" />{' '}Startup & closing</h2>
          <Row label="Launch when Windows starts" desc={isDesktop ? 'Works in the installed app.' : 'Available in the desktop app.'}>
            <Switch label="Launch at startup" checked={s.launchAtStartup} onChange={(v) => set('launchAtStartup', v)} />
          </Row>
          <Row label="When launched at startup, open" desc="What appears after you sign in to Windows.">
            <Segmented<Settings['startWith']> label="Start with" value={s.startWith} onChange={(v) => set('startWith', v)} options={[
              { value: 'widget', label: 'Widget' }, { value: 'dashboard', label: 'Dashboard' }, { value: 'tray', label: 'Tray only' },
            ]} />
          </Row>
          <Row label="Closing the dashboard keeps the app running" desc="The app stays in the system tray. Quit from the tray icon menu.">
            <Switch label="Close to tray" checked={s.closeToTray} onChange={(v) => set('closeToTray', v)} />
          </Row>
        </Card>

        <Card>
          <h2 style={{ marginBottom: 6 }}><Emo e="💾" icon={IcHardDrive} tone="mint" />{' '}Your data</h2>
          <p className="muted" style={{ marginBottom: 10 }}>Everything is stored on this computer. Cloud sync is optional and off unless you turn it on below.</p>
          <Row label="Export backup" desc="Save all goals, tasks, habits and notes to a .json file.">
            <Button variant="outline" onClick={doExport} disabled={!isDesktop}><Download size={15} /> Export</Button>
          </Row>
          <Row label="Import backup" desc="Replace current data with a backup file.">
            <Button variant="outline" onClick={() => setConfirmImport(true)} disabled={!isDesktop}><Upload size={15} /> Import</Button>
          </Row>
          <Row label="Data folder" desc={info?.dataPath}>
            <Button variant="outline" onClick={() => api.backup.openDataFolder()} disabled={!isDesktop}><FolderOpen size={15} /> Open</Button>
          </Row>
        </Card>

        <CalendarSettingsCard />

        <LibrarySettingsCard />

        <DatabaseCard />

        <SyncCard />
        <CalendarsCard />
        <MailCard />

        <BackupsCard />

        <p className="muted" style={{ textAlign: 'center', fontSize: 13 }}>Myzone {info?.version} · made with 💖</p>
      </div>

      <ConfirmDialog open={confirmImport} title="Import a backup?" message="Your current data will be replaced by the backup. Export a backup first if you want to keep it." confirmLabel="Choose file"
        onCancel={() => setConfirmImport(false)} onConfirm={doImport} />
    </div>
  );
}

const REASONS: Record<string, string> = {
  'pre-migration': 'Before the app upgraded your data',
  'pre-import': 'Before an import replaced your data',
  'pre-restore': 'Before a backup was restored',
  'pre-database': 'Before your data moved into the database',
  manual: 'Manual backup',
};

function BackupsCard() {
  const data = useData();
  const revision = useAppStore((s) => s.revision);
  const [list, setList] = useState<BackupInfo[]>([]);
  const [restoring, setRestoring] = useState<BackupInfo | null>(null);
  useEffect(() => { api.backup.list().then(setList); }, [revision]);
  const log = data.migrationLog ?? [];
  const live = (n: { deletedAt?: string }[]) => n.filter((x) => !x.deletedAt).length;

  const restore = async () => {
    if (!restoring) return;
    const r = await api.backup.restore(restoring.file);
    setRestoring(null);
    if (r.ok) toast('Backup restored. Your previous data was saved too, so you can undo this from the list.');
    else toast(r.error ?? 'Could not restore that backup');
    api.backup.list().then(setList);
  };

  return (
    <Card>
      <h2 style={{ marginBottom: 6 }}><Emo e="🗂️" icon={IcArchiveRestore} tone="gold" />{' '}Backups & rollback</h2>
      <p className="muted" style={{ marginBottom: 10 }}>
        Right now: {live(data.goals)} goals in {live(data.goalCategories)} categories, {data.tasks.length} tasks, {data.habits.length} habits, {live(data.notes)} notes, {live(data.documents)} library files (data version {data.schemaVersion}).
      </p>
      {log.length > 0 && (
        <details style={{ marginBottom: 10 }}>
          <summary className="label" style={{ cursor: 'pointer' }}>Upgrade history ({log.length})</summary>
          {log.map((e, i) => (
            <div key={i} className="desc" style={{ marginTop: 6 }}>
              <strong>v{e.from} → v{e.to}</strong> on {new Date(e.at).toLocaleString()}{e.backupFile ? ` · backup: ${e.backupFile}` : ''}
              <ul style={{ margin: '4px 0 0 18px' }}>{e.notes.map((n, j) => <li key={j}>{n}</li>)}</ul>
            </div>
          ))}
        </details>
      )}
      {list.length === 0 ? <p className="muted">No automatic backups yet.</p> : (
        <div className="list" role="list" aria-label="Backups">
          {list.map((b) => (
            <div key={b.file} role="listitem" className="list-item compact">
              <div className="grow">
                <div className="item-title">{REASONS[b.reason] ?? b.reason}</div>
                <div className="item-meta">
                  <span>{new Date(b.createdAt).toLocaleString()}</span>
                  {b.counts && <span>{b.counts.goals} goals · {b.counts.tasks} tasks · {b.counts.habits} habits · {b.counts.notes} notes</span>}
                  <span>data v{b.schemaVersion ?? '?'}</span>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={() => setRestoring(b)}><ArchiveRestore size={14} /> Restore</Button>
            </div>
          ))}
        </div>
      )}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
        <Button variant="ghost" size="sm" onClick={() => api.backup.openBackupsFolder()} disabled={!isDesktop}><FolderOpen size={14} /> Open backups folder</Button>
      </div>
      <ConfirmDialog open={!!restoring} title="Restore this backup?" confirmLabel="Restore"
        message={<>Your current data is saved as a new backup first, then replaced with the one from {restoring ? new Date(restoring.createdAt).toLocaleString() : ''}. Older data is upgraded automatically.</>}
        onCancel={() => setRestoring(null)} onConfirm={restore} />
    </Card>
  );
}

function CalendarSettingsCard() {
  const s = useSettings();
  const set = useAppStore((st) => st.setSetting);
  const c = s.calendar;
  const update = (patch: Partial<Settings['calendar']>) => set('calendar', { ...c, ...patch });
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : COMMON_TIME_ZONES;
  const zones = [...new Set([c.timeZone, ...COMMON_TIME_ZONES, ...all])];
  return (
    <Card>
      <h2 style={{ marginBottom: 6 }}><Emo e="📅" icon={IcCalendarDays} tone="blue" />{' '}Calendar</h2>
      <Row label="Time zone" desc="The calendar shows every event in this zone. Each event also keeps its own zone.">
        <select className="select" style={{ width: 260 }} aria-label="Calendar time zone" value={c.timeZone} onChange={(e) => update({ timeZone: e.target.value })}>
          {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')} ({formatOffset(offsetMinutes(Date.now(), z))})</option>)}
        </select>
      </Row>
      <Row label="Opens in" desc="The view the calendar starts with.">
        <Segmented label="Default calendar view" value={c.defaultView} onChange={(v) => update({ defaultView: v })} options={[{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }, { value: 'day', label: 'Day' }]} />
      </Row>
      <Row label="Default reminder" desc="Added to new events. You can change it per event.">
        <select className="select" style={{ width: 200 }} aria-label="Default reminder" value={c.defaultReminderMinutes ?? ''} onChange={(e) => update({ defaultReminderMinutes: e.target.value === '' ? null : Number(e.target.value) })}>
          <option value="">No reminder</option>
          {REMINDER_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </Row>
      <Row label="Reminder notifications" desc="Show a Windows notification when a reminder is due (the app must be running, e.g. in the tray).">
        <Switch checked={c.remindersEnabled} onChange={(v) => update({ remindersEnabled: v })} label="Reminder notifications" />
      </Row>
    </Card>
  );
}

function LibrarySettingsCard() {
  const data = useData();
  const settings = useSettings();
  const [info, setInfo] = useState<LibraryInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  useEffect(() => { api.library.info().then(setInfo); }, [settings.library?.rootDir]);
  const files = data.documents.filter((d) => !d.deletedAt).length;

  const choose = async () => {
    setBusy(true);
    try {
      const r = await api.library.chooseRoot();
      if (!r.ok) { if (r.error) toast(r.error, { duration: 9000 }); return; }
      toast(`Library folder changed. ${r.copied} file(s) copied and checked${r.reused ? `, ${r.reused} already there` : ''}. The old folder was left as it was.`, { duration: 8000 });
      api.library.info().then(setInfo);
    } finally { setBusy(false); }
  };
  const exportKb = async () => {
    const r = await api.knowledge.exportBackup();
    if (r.ok) toast(`Saved: ${r.summary.notes} notes, ${r.summary.versions} versions, ${r.summary.documents} file records → ${r.path}`, { duration: 8000 });
    else if (r.error) toast(r.error);
  };
  const importKb = async () => {
    setConfirmRestore(false);
    const r = await api.knowledge.importBackup();
    if (r.ok) toast(`Restored ${r.summary.notes} notes and ${r.summary.documents} file records.${r.missingFiles ? ` ${r.missingFiles} file(s) are not in the library folder yet.` : ''} Your previous data was backed up first.`, { duration: 9000 });
    else if (r.error) toast(r.error, { duration: 9000 });
  };

  return (
    <Card>
      <h2 style={{ marginBottom: 6 }}><Emo e="📚" icon={IcLibraryBig} tone="lavender" />{' '}Notes & document library</h2>
      <Row label="Library folder" desc={info ? `${info.backend === 'filesystem' ? info.root : 'Stored in this browser'} · ${files} file${files === 1 ? '' : 's'}` : '…'}>
        <Button variant="outline" onClick={choose} disabled={!isDesktop || busy}><HardDrive size={15} /> Change…</Button>
      </Row>
      <p className="desc" style={{ margin: '-4px 0 10px' }}>Your files stay in this folder as normal files. Changing it copies them to the new folder and checks every copy; the old folder is not touched.</p>
      <Row label="Back up notes & documents" desc="Notes, folders, version history and file details (names, sizes, checksums). Back up the library folder itself like any other folder.">
        <Button variant="outline" onClick={exportKb}><Download size={15} /> Back up</Button>
      </Row>
      <Row label="Restore notes & documents" desc="Replaces notes and file details with a backup. Everything else is kept, and your current data is backed up first.">
        <Button variant="outline" onClick={() => setConfirmRestore(true)}><Upload size={15} /> Restore</Button>
      </Row>
      <ConfirmDialog open={confirmRestore} title="Restore notes & documents?" confirmLabel="Choose backup"
        message="Your current notes and file details will be replaced by the backup (goals, tasks, habits and events are not changed). A full backup of your current data is made first, so you can undo this from Backups & rollback."
        onCancel={() => setConfirmRestore(false)} onConfirm={importKb} />
    </Card>
  );
}

const TABLE_LABELS: Record<string, string> = {
  categories: 'Categories', goals: 'Goals', milestones: 'Milestones', tasks: 'Tasks', habits: 'Habits', habit_logs: 'Habit check-ins',
  events: 'Events', external_events: 'External events', notes: 'Notes', folders: 'Folders', documents: 'Documents', migration_log: 'Upgrade log',
};

/** Phase 4: the local database (SQLite on Windows, IndexedDB in the browser / on mobile). */
function DatabaseCard() {
  const data = useData();
  const [details, setDetails] = useState<DatabaseDetails | null>(null);
  const [report, setReport] = useState<IntegrityReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmImport, setConfirmImport] = useState(false);
  const refresh = () => api.database.details().then(setDetails).catch(() => undefined);
  useEffect(() => { refresh(); }, [data]);

  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } finally { setBusy(false); refresh(); } };
  const check = () => run(async () => {
    const r = await api.database.check();
    setReport(r);
    toast(r.ok ? `Database check passed${r.warnings.length ? ` with ${r.warnings.length} note(s)` : ''} ✅` : `Database check found ${r.errors.length} problem(s)`, { duration: 7000 });
  });
  const backup = () => run(async () => {
    const r = await api.database.backup();
    toast(r.ok ? `Database backed up and checked: ${r.file}` : r.error, { duration: 8000 });
  });
  const exportCopy = () => run(async () => {
    const r = await api.database.exportCopy();
    if (r.ok) toast(`Database copy saved: ${r.path}`, { duration: 8000 });
    else if (r.error) toast(r.error, { duration: 8000 });
  });
  const importCopy = () => run(async () => {
    setConfirmImport(false);
    const r = await api.database.importCopy();
    if (r.ok) toast(`Restored ${r.counts.goals} goals, ${r.counts.tasks} tasks, ${r.counts.notes} notes from the copy. Your previous data was backed up first.`, { duration: 9000 });
    else if (r.error) toast(r.error, { duration: 9000 });
  });

  const info = details?.info;
  const engine = info?.engine === 'sqlite' ? 'SQLite' : info?.engine === 'indexeddb' ? 'IndexedDB' : 'JSON file';
  const counts = details?.counts ?? {};
  const fileType = isDesktop ? '.db' : '.json';
  return (
    <Card>
      <h2 style={{ marginBottom: 6 }}><Database size={18} style={{ verticalAlign: -3 }} /> Database</h2>
      <Row label="Storage" desc={info ? (info.active ? `${engine} · ${details?.location}${details?.sizeBytes ? ` · ${formatBytes(details.sizeBytes)}` : ''}` : info.reason ?? 'Not in use') : '…'}>
        <span className={`chip ${info?.active ? 'chip-ok' : ''}`} data-testid="db-status">{info?.active ? `${engine} active` : 'JSON only'}</span>
      </Row>
      {info?.active && info.reason && <p className="muted" style={{ margin: '-4px 0 10px', fontSize: 13 }}>{info.reason}</p>}
      {info?.lastError && <p className="muted" style={{ margin: '-4px 0 10px', fontSize: 13, color: 'var(--danger, #c0392b)' }}>Last save to the database failed: {info.lastError}. Your data is safe in the {isDesktop ? 'JSON file' : 'previous storage'}; the database is rebuilt from it next time.</p>}
      {isDesktop && details?.legacyFile && <p className="muted" style={{ margin: '-4px 0 10px', fontSize: 13 }}>Your original data file is kept and updated alongside the database, so going back to an older version is always possible.</p>}
      {info?.active && (
        <div className="db-counts" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '4px 0 12px' }}>
          {Object.entries(counts).filter(([, c]) => c.total > 0).map(([t, c]) => (
            <span key={t} className="chip">{TABLE_LABELS[t] ?? t}: {c.total - c.deleted}{c.deleted ? ` (+${c.deleted} in bin)` : ''}</span>
          ))}
        </div>
      )}
      <Row label="Check database" desc="Looks for damage, broken links between items, invalid dates and library files that are missing.">
        <Button variant="outline" onClick={check} disabled={busy || !info?.active}><ShieldCheck size={15} /> Check</Button>
      </Row>
      {report && (
        <div className="db-report" data-testid="db-report" style={{ margin: '0 0 12px', fontSize: 13 }}>
          <div className={report.ok ? 'muted' : ''} style={{ fontWeight: 600 }}>{report.ok ? '✅ No problems found' : `⚠️ ${report.errors.length} problem(s)`}{report.warnings.length ? ` · ${report.warnings.length} note(s)` : ''}</div>
          {[...report.errors, ...report.warnings].slice(0, 8).map((m, i) => <div key={i} className="desc">• {m}</div>)}
          {report.errors.length + report.warnings.length > 8 && <div className="desc">…and {report.errors.length + report.warnings.length - 8} more</div>}
        </div>
      )}
      <Row label="Back up database" desc={isDesktop ? 'Makes a checked copy in the backups folder.' : 'Downloads a copy of every table.'}>
        <Button variant="outline" onClick={backup} disabled={busy || !info?.active}><ArchiveRestore size={15} /> Back up</Button>
      </Row>
      <Row label="Export a copy" desc={`Save the whole database as a ${fileType} file anywhere you like.`}>
        <Button variant="outline" onClick={exportCopy} disabled={busy || !info?.active}><Download size={15} /> Export</Button>
      </Row>
      <Row label="Restore from a copy" desc={`Replace your data with a ${fileType} copy. Your current data is backed up first.`}>
        <Button variant="outline" onClick={() => setConfirmImport(true)} disabled={busy}><Upload size={15} /> Restore</Button>
      </Row>
      <ConfirmDialog open={confirmImport} title="Restore from a database copy?" confirmLabel="Choose file"
        message="All your current data will be replaced by the copy. A backup of your current data is made first, so you can undo this from Backups & rollback."
        onCancel={() => setConfirmImport(false)} onConfirm={importCopy} />
    </Card>
  );
}
