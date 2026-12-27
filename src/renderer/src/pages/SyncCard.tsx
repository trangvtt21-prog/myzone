// Settings → Private cloud sync (Phase 5). Every step is explicit: connect a
// project, sign in, then agree before anything is copied to the cloud.
import { Cloud, CloudOff, Download, KeyRound, LogOut, RefreshCw, Trash2, UploadCloud } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { SyncConflictEntry, SyncDevice, SyncHistoryEntry, SyncStatus } from '@shared/ipc';
import { api } from '../api';
import { toast } from '../components/Toast';
import { Button, Card, ConfirmDialog, Field, Modal, Switch, TextInput } from '../components/ui';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'never');
const TABLE_NAMES: Record<string, string> = {
  categories: 'Category', goals: 'Goal', milestones: 'Milestone', tasks: 'Task', habits: 'Habit', habit_logs: 'Check-in',
  events: 'Event', external_events: 'External event', notes: 'Note', folders: 'Folder', documents: 'File',
};

function Row({ label, desc, children }: { label: string; desc?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="setting-row">
      <div><div className="label">{label}</div>{desc && <div className="desc">{desc}</div>}</div>
      {children}
    </div>
  );
}

export function SyncCard() {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [reset, setReset] = useState<null | { step: 'email' | 'code'; code: string; pw: string }>(null);
  const [consent, setConsent] = useState(false);
  const [disconnect, setDisconnect] = useState<null | 'local' | 'delete'>(null);
  const [deleteWord, setDeleteWord] = useState('');
  const [history, setHistory] = useState<SyncHistoryEntry[] | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflictEntry[] | null>(null);
  const [devices, setDevices] = useState<SyncDevice[] | null>(null);

  useEffect(() => {
    api.sync.status().then(setSt);
    return api.sync.onStatus(setSt);
  }, []);
  const refresh = useCallback(() => { api.sync.status().then(setSt); }, []);
  const run = async <T,>(fn: () => Promise<T>) => { setBusy(true); try { return await fn(); } finally { setBusy(false); refresh(); } };
  const say = (r: { ok: boolean; error?: string }, okText: string) => { if (r.ok) toast(okText, { duration: 6000 }); else if (r.error) toast(r.error, { duration: 9000 }); };

  if (!st) return null;
  const heading = <h2 style={{ marginBottom: 6 }}><Cloud size={18} style={{ verticalAlign: -3 }} /> Private cloud sync</h2>;

  if (!st.available) {
    return <Card>{heading}<p className="muted" style={{ fontSize: 13 }}>{st.reason}</p></Card>;
  }

  // 1) Connect a Supabase project.
  if (!st.configured) {
    return (
      <Card>
        {heading}
        <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
          Optional. Keep a private copy of your data in your own Supabase project and use it on more than one device.
          Nothing leaves this device until you sign in and agree.
        </p>
        <Field label="Project URL" htmlFor="sync-url"><TextInput id="sync-url" placeholder="https://xxxx.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
        <Field label="Publishable (anon) key" htmlFor="sync-key"><TextInput id="sync-key" placeholder="sb_publishable_… or eyJ…" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" /></Field>
        <p className="muted" style={{ fontSize: 12, margin: '4px 0 10px' }}>Use only the public key from Project Settings → API. Never the service_role or secret key; the app refuses them.</p>
        <Button onClick={() => run(async () => say(await api.sync.configure(url, key), 'Project saved. Now sign in.'))} disabled={busy || !url || !key}>Connect</Button>
      </Card>
    );
  }

  // 2) Sign in.
  if (!st.signedIn) {
    return (
      <Card>
        {heading}
        <Row label="Project" desc={st.url ?? ''}>
          <Button variant="ghost" onClick={() => run(async () => say(await api.sync.clearConfig(), 'Project removed.'))} disabled={busy}>Change</Button>
        </Row>
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => {
          if (mode === 'signin') say(await api.sync.signIn(email, password), 'Signed in.');
          else { const r = await api.sync.signUp(email, password); say(r, r.ok && r.needsConfirmation ? 'Account created. Confirm your email, then sign in.' : 'Account created.'); }
          setPassword('');
        }); }}>
          <Field label="Email" htmlFor="sync-email"><TextInput id="sync-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></Field>
          <Field label="Password" htmlFor="sync-pw"><TextInput id="sync-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} /></Field>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button type="submit" disabled={busy || !email || !password}><KeyRound size={15} /> {mode === 'signin' ? 'Sign in' : 'Create account'}</Button>
            <Button type="button" variant="ghost" onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}>{mode === 'signin' ? 'Create an account instead' : 'I already have an account'}</Button>
            <Button type="button" variant="ghost" onClick={() => setReset({ step: 'email', code: '', pw: '' })}>Forgot password?</Button>
          </div>
        </form>
        <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
          {st.secureStorage === 'os-encrypted' ? 'Your login is kept encrypted by Windows for your user account.' : 'Secure storage is not available here, so you will need to sign in again after restarting.'}
        </p>
        <Modal open={!!reset} onClose={() => setReset(null)} title="Reset your password" small footer={<>
          <Button variant="ghost" onClick={() => setReset(null)}>Cancel</Button>
          {reset?.step === 'email'
            ? <Button onClick={() => run(async () => { const r = await api.sync.sendPasswordReset(email); say(r, 'If that account exists, a code is on its way to your email.'); if (r.ok) setReset({ step: 'code', code: '', pw: '' }); })} disabled={busy || !email}>Send code</Button>
            : <Button onClick={() => run(async () => { const r = await api.sync.completePasswordReset(email, reset!.code, reset!.pw); say(r, 'Password changed. You are signed in.'); if (r.ok) setReset(null); })} disabled={busy || !reset?.code || !reset?.pw}>Change password</Button>}
        </>}>
          <Field label="Email" htmlFor="reset-email"><TextInput id="reset-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          {reset?.step === 'code' && <>
            <Field label="Code from the email" htmlFor="reset-code"><TextInput id="reset-code" inputMode="numeric" value={reset.code} onChange={(e) => setReset({ ...reset, code: e.target.value })} /></Field>
            <Field label="New password" htmlFor="reset-pw"><TextInput id="reset-pw" type="password" autoComplete="new-password" value={reset.pw} onChange={(e) => setReset({ ...reset, pw: e.target.value })} /></Field>
          </>}
        </Modal>
      </Card>
    );
  }

  // 3) Signed in, waiting for consent.
  if (!st.enabled) {
    return (
      <Card>
        {heading}
        <Row label="Signed in" desc={st.email ?? ''}>
          <Button variant="ghost" onClick={() => setDisconnect('local')} disabled={busy}><LogOut size={15} /> Sign out</Button>
        </Row>
        <Row label="Start syncing" desc="Copies your goals, tasks, habits, events, notes and file details to your private account, and brings in anything already there. Library files are only uploaded if you choose them one by one.">
          <Button onClick={() => setConsent(true)} disabled={busy}><UploadCloud size={15} /> Start</Button>
        </Row>
        <ConfirmDialog open={consent} title="Copy your data to your private cloud account?" confirmLabel="Yes, start syncing"
          message={<>Your data on this device will be uploaded to <b>{st.url}</b> under <b>{st.email}</b>, and kept in step with your other devices. Only you can read it (row-level security). Library files stay on this device unless you choose them in the Library. You can stop at any time, and delete the cloud copy.</>}
          onCancel={() => setConsent(false)}
          onConfirm={() => { setConsent(false); void run(async () => say(await api.sync.enable(), 'Sync is on ☁️')); }} />
        {disconnectDialog()}
      </Card>
    );
  }

  function disconnectDialog() {
    return (
      <Modal open={!!disconnect} onClose={() => { setDisconnect(null); setDeleteWord(''); }} title={disconnect === 'delete' ? 'Delete my cloud data' : 'Stop syncing on this device'} small footer={<>
        <Button variant="ghost" onClick={() => { setDisconnect(null); setDeleteWord(''); }}>Cancel</Button>
        <Button variant="danger" disabled={busy || (disconnect === 'delete' && deleteWord !== 'DELETE')} onClick={() => { const del = disconnect === 'delete'; setDisconnect(null); setDeleteWord(''); void run(async () => {
          const r = await api.sync.disconnect({ deleteCloudData: del });
          say(r, del && r.ok ? `Cloud data deleted (${r.deletedRows ?? 0} items, ${r.deletedFiles ?? 0} files). Everything on this device is still here.` : 'This device is disconnected. Your data on this device is unchanged.');
        }); }}>{disconnect === 'delete' ? 'Delete cloud data' : 'Disconnect'}</Button>
      </>}>
        {disconnect === 'delete' ? <>
          <p className="soft">This removes everything in your cloud account (all synced items and uploaded files) for <b>{st?.email}</b>, and disconnects this device. Your data on this device is not touched. Other devices keep their own copies but stop receiving updates. Consider <b>Export my cloud data</b> first.</p>
          <Field label='Type DELETE to confirm' htmlFor="del-word"><TextInput id="del-word" value={deleteWord} onChange={(e) => setDeleteWord(e.target.value)} /></Field>
        </> : <p className="soft">This device signs out and stops syncing. Your data on this device stays as it is, and your cloud copy stays in your account.</p>}
      </Modal>
    );
  }

  // 4) Syncing.
  const statusText = st.syncing ? 'Syncing…'
    : st.lastOk === false ? `Problem: ${st.lastError ?? 'unknown'}${st.nextRetryAt ? ` · trying again ${new Date(st.nextRetryAt).toLocaleTimeString()}` : ''}`
    : `Last synced ${when(st.lastSyncAt)}`;
  return (
    <Card>
      {heading}
      <Row label="Account" desc={`${st.email} · ${st.url}`}>
        <span className="chip chip-ok" data-testid="sync-status">{st.syncing ? 'Syncing' : st.lastOk === false ? 'Needs attention' : 'On'}</span>
      </Row>
      <Row label="Status" desc={<>
        {statusText}
        {st.pending > 0 && ` · ${st.pending} change${st.pending === 1 ? '' : 's'} waiting`}
        {st.failing > 0 && ` · ${st.failing} failing`}
        {st.filesWaiting > 0 && ` · ${st.filesWaiting} file${st.filesWaiting === 1 ? '' : 's'} to upload`}
      </>}>
        <Button onClick={() => run(async () => { const r = await api.sync.syncNow(); say(r, r.ok ? `Synced ✓ (${r.pulled} in, ${r.pushed} out${r.conflicts ? `, ${r.conflicts} conflict${r.conflicts === 1 ? '' : 's'}` : ''})` : ''); })} disabled={busy || st.syncing}>
          <RefreshCw size={15} /> Sync now
        </Button>
      </Row>
      <Row label="Sync automatically" desc="After changes, every few minutes, and when another device changes something.">
        <Switch checked={st.autoSync} onChange={(v) => run(async () => { await api.sync.setAutoSync(v); })} label="Sync automatically" />
      </Row>
      {st.filesCloudOnly > 0 && (
        <Row label="Files in the cloud only" desc={`${st.filesCloudOnly} file${st.filesCloudOnly === 1 ? ' is' : 's are'} in your cloud but not on this device. Downloads are checked and never replace a different file.`}>
          <Button variant="outline" onClick={() => run(async () => { const r = await api.sync.downloadAllFiles(); if (r.ok) toast(`${r.downloaded} file(s) downloaded${r.errors.length ? `; ${r.errors.length} could not be` : ''}.`, { duration: 8000 }); else say(r, ''); })} disabled={busy}><Download size={15} /> Download</Button>
        </Row>
      )}
      {st.conflicts > 0 && (
        <Row label="Conflicts" desc={`${st.conflicts} item${st.conflicts === 1 ? ' was' : 's were'} changed on two devices. The newer change was kept; you can bring back the other one.`}>
          <Button variant="outline" onClick={() => api.sync.conflicts().then(setConflicts)}>Review</Button>
        </Row>
      )}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', margin: '6px 0 4px' }}>
        <Button variant="ghost" onClick={() => api.sync.history().then(setHistory)}>Sync history</Button>
        <Button variant="ghost" onClick={() => api.sync.devices().then(setDevices)}>Devices</Button>
        <Button variant="ghost" onClick={() => run(async () => { const r = await api.sync.exportAccount(); if (r.ok) toast(`Exported ${r.rows} items and a list of ${r.files} files → ${r.path}`, { duration: 9000 }); else if (r.error) toast(r.error, { duration: 9000 }); })} disabled={busy}>Export my cloud data</Button>
        <Button variant="ghost" onClick={() => setDisconnect('local')} disabled={busy}><CloudOff size={15} /> Disconnect this device</Button>
        <Button variant="ghost" onClick={() => setDisconnect('delete')} disabled={busy}><Trash2 size={15} /> Delete my cloud data</Button>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>This device: {st.deviceName}. Login kept {st.secureStorage === 'os-encrypted' ? 'encrypted by Windows' : 'in memory only'}.</p>
      {disconnectDialog()}

      <Modal open={!!history} onClose={() => setHistory(null)} title="Sync history">
        {history?.length ? (
          <table className="sync-table"><thead><tr><th>When</th><th>Why</th><th>In</th><th>Out</th><th>Files</th><th>Result</th></tr></thead><tbody>
            {history.map((h) => <tr key={h.id}><td>{when(h.finishedAt)}</td><td>{h.trigger}</td><td>{h.pulled}</td><td>{h.pushed}</td><td>{h.filesUp}↑ {h.filesDown}↓</td><td title={h.error ?? ''}>{h.ok ? (h.error ? '✓ (see notes)' : '✓') : `✗ ${h.error ?? ''}`}</td></tr>)}
          </tbody></table>
        ) : <p className="muted">No syncs yet.</p>}
      </Modal>

      <Modal open={!!devices} onClose={() => setDevices(null)} title="Devices on this account">
        {devices?.length ? devices.map((d) => (
          <Row key={d.deviceId} label={`${d.name ?? 'Device'}${d.thisDevice ? ' (this device)' : ''}`} desc={`${d.platform ?? ''} · app ${d.appVersion ?? '?'} · last sync ${when(d.lastSyncAt)}${d.lastError ? ` · ${d.lastError}` : ''}`} />
        )) : <p className="muted">No devices yet.</p>}
      </Modal>

      <Modal open={!!conflicts} onClose={() => setConflicts(null)} title="Conflicts">
        {conflicts?.length ? conflicts.map((c) => {
          const other = c.kept === 'local' ? c.remote : c.local;
          return (
            <div key={c.id} className="setting-row" style={{ alignItems: 'flex-start' }}>
              <div>
                <div className="label">{TABLE_NAMES[c.table] ?? c.table}: {c.title}</div>
                <div className="desc">{c.reason} · {when(c.detectedAt)}</div>
                {other && <div className="desc">Other version: “{String(other.title ?? other.name ?? '').slice(0, 80)}”</div>}
              </div>
              <div className="row" style={{ gap: 6 }}>
                {other && <Button variant="outline" onClick={() => run(async () => { say(await api.sync.useConflictVersion(c.id), 'The other version is back.'); setConflicts(await api.sync.conflicts()); })}>Use other version</Button>}
                <Button variant="ghost" onClick={() => run(async () => { await api.sync.dismissConflict(c.id); setConflicts(await api.sync.conflicts()); })}>OK</Button>
              </div>
            </div>
          );
        }) : <p className="muted">No conflicts.</p>}
      </Modal>
    </Card>
  );
}
