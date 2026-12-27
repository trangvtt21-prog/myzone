// Settings → Connected calendars (Phase 7A). Google Calendar and Outlook /
// Microsoft 365 events shown next to your own. Read-only unless you allow
// changes; disconnect any time (your own calendar keeps working).
import { CalendarPlus, Link2Off, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { IntegrationConnection, IntegrationProvider } from '@shared/ipc';
import { api } from '../api';
import { toast } from '../components/Toast';
import { Button, Card, Field, Modal, Switch, TextInput } from '../components/ui';
import { useIntegrations } from './calendar/ExternalEvent';

const NAME: Record<IntegrationProvider, string> = { google: 'Google Calendar', microsoft: 'Outlook / Microsoft 365' };
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString() : 'not yet');

export function CalendarsCard() {
  const st = useIntegrations();
  const [busy, setBusy] = useState<string | null>(null);
  const [forms, setForms] = useState<Record<IntegrationProvider, { clientId: string; tenant: string }>>({ google: { clientId: '', tenant: '' }, microsoft: { clientId: '', tenant: 'common' } });
  const [disc, setDisc] = useState<{ c: IntegrationConnection; remove: boolean } | null>(null);
  const say = (r: { ok: boolean; error?: string }, okText: string) => { if (r.ok) toast(okText, { duration: 6000 }); else toast(r.error ?? 'Something went wrong', { duration: 10000 }); };
  const run = async <T extends { ok: boolean; error?: string }>(key: string, fn: () => Promise<T>, okText: string) => {
    setBusy(key);
    try { const r = await fn(); say(r, okText); return r; } finally { setBusy(null); }
  };

  if (!st) return null;
  const heading = <h2 style={{ marginBottom: 6 }}><CalendarPlus size={18} style={{ verticalAlign: -3 }} /> Connected calendars</h2>;
  if (!st.available) return <Card>{heading}<p className="muted" style={{ fontSize: 13 }}>{st.reason}</p></Card>;

  return (
    <Card>
      {heading}
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        See your Google Calendar and Outlook events next to your own. They are <b>read-only</b> unless you allow changes, and nothing is ever changed there without you pressing a button.
        Your own calendar keeps working if you disconnect.
      </p>

      {(['google', 'microsoft'] as IntegrationProvider[]).map((p) => {
        const info = st.providers[p];
        const conns = st.connections.filter((c) => c.provider === p);
        return (
          <div key={p} className="cal-provider-block" data-testid={`provider-${p}`}>
            <div className="row-between"><strong>{NAME[p]}</strong>{info.configured && <span className="muted" style={{ fontSize: 12 }}>App id …{info.clientId?.slice(-8)}</span>}</div>
            {!info.configured ? (
              <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>
                  {p === 'google'
                    ? 'Paste the OAuth client id of your Google Cloud project (type “Desktop app”). The client secret stays on your private server function, never in this app. See PHASE7A_CALENDARS.md.'
                    : 'Paste the Application (client) id of your Microsoft Entra app registration (platform “Mobile and desktop applications”, redirect http://127.0.0.1). No secret is needed. See PHASE7A_CALENDARS.md.'}
                </p>
                <Field label={p === 'google' ? 'Google OAuth client id' : 'Microsoft application (client) id'}>
                  <TextInput value={forms[p].clientId} onChange={(e) => setForms({ ...forms, [p]: { ...forms[p], clientId: e.target.value } })} placeholder={p === 'google' ? '1234567890-abc….apps.googleusercontent.com' : '00000000-0000-0000-0000-000000000000'} aria-label={`${NAME[p]} client id`} />
                </Field>
                {p === 'microsoft' && (
                  <Field label="Accounts"><select className="input" aria-label="Microsoft account type" value={forms.microsoft.tenant} onChange={(e) => setForms({ ...forms, microsoft: { ...forms.microsoft, tenant: e.target.value } })}>
                    <option value="common">Personal and work/school accounts</option><option value="consumers">Personal (Outlook.com) only</option><option value="organizations">Work/school only</option>
                  </select></Field>
                )}
                <div><Button size="sm" disabled={!!busy || !forms[p].clientId.trim()} onClick={() => run(`cfg-${p}`, () => api.integrations.configure(p, forms[p].clientId, p === 'microsoft' ? forms.microsoft.tenant : undefined), 'Saved')}>Save</Button></div>
              </div>
            ) : (
              <>
                {p === 'google' && !info.backendReady && <p className="muted" style={{ fontSize: 12.5 }}>⚠️ {info.backendHint}</p>}
                {conns.map((c) => (
                  <div key={c.id} className="cal-conn" data-testid="connection">
                    <div className="row-between wrap">
                      <div><b>{c.email ?? 'Connected account'}</b>{c.needsReconnect && <span className="chip st-cancelled" style={{ marginLeft: 6 }}>needs reconnect</span>}
                        <div className="muted" style={{ fontSize: 12 }}>Last sync: {when(c.lastSyncAt)}{c.lastError ? ` · ${c.lastError}` : ''}</div></div>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {c.needsReconnect && <Button size="sm" onClick={() => run(`conn-${p}`, () => api.integrations.connect(p), 'Reconnected')}>Reconnect</Button>}
                        <Button size="sm" variant="soft" disabled={!!busy} onClick={() => run(`sync-${c.id}`, () => api.integrations.syncNow(c.id), 'Calendars are up to date')}><RefreshCw size={14} /> Sync now</Button>
                        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setDisc({ c, remove: true })}><Link2Off size={14} /> Disconnect</Button>
                      </div>
                    </div>
                    <div className="cal-list" role="group" aria-label={`Calendars of ${c.email ?? NAME[p]}`}>
                      {c.calendars.map((k) => (
                        <label key={k.id} className="cal-pick">
                          <input type="checkbox" checked={k.selected} disabled={!!busy} onChange={(e) => run(`sel-${k.id}`, () => api.integrations.selectCalendar(c.id, k.id, e.target.checked), e.target.checked ? `Showing “${k.name}”` : `Hidden “${k.name}”`)} />
                          <span className="cal-swatch" style={{ background: k.color || 'var(--c-blue)' }} />
                          <span className="grow truncate">{k.name}{k.primary ? ' (main)' : ''}</span>
                          <span className="muted" style={{ fontSize: 12 }}>{k.selected ? `${k.events} events` : ''}{!k.canEdit ? ' · read-only' : ''}</span>
                        </label>
                      ))}
                      {c.calendars.length === 0 && <p className="muted" style={{ fontSize: 12.5 }}>No calendars found. <button type="button" className="link-button" onClick={() => run(`ref-${c.id}`, () => api.integrations.refreshCalendars(c.id), 'Updated')}>Look again</button></p>}
                    </div>
                    <Switch checked={c.writeAllowed} label="Allow changes from this app"
                      onChange={(on) => run(`w-${c.id}`, () => api.integrations.setWriteAccess(c.id, on), on ? 'Changes allowed. You still confirm every change.' : 'Changes turned off. Events are read-only again.')} />
                    <p className="muted" style={{ fontSize: 12, margin: '2px 0 0' }}>
                      {c.writeAllowed ? <><ShieldCheck size={12} style={{ verticalAlign: -2 }} /> You can edit, delete or add events there from the calendar; each change needs your click.</> : 'Read-only: the app only reads your events.'}
                    </p>
                  </div>
                ))}
                <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
                  <Button size="sm" disabled={!!busy || (p === 'google' && !info.backendReady)} onClick={() => run(`conn-${p}`, () => api.integrations.connect(p), 'Connected! Choose which calendars to show.')}>
                    {busy === `conn-${p}` ? 'Waiting for the browser…' : conns.length ? 'Connect another account' : `Connect ${NAME[p]}`}
                  </Button>
                  {busy === `conn-${p}` && <span className="muted" style={{ fontSize: 12.5 }}>Finish signing in in your browser.</span>}
                </div>
              </>
            )}
          </div>
        );
      })}

      {disc && (
        <Modal open small onClose={() => setDisc(null)} title={`Disconnect ${disc.c.email ?? NAME[disc.c.provider]}?`}
          footer={<><Button variant="ghost" onClick={() => setDisc(null)}>Cancel</Button>
            <Button variant="danger" onClick={async () => {
              const { c, remove } = disc;
              setDisc(null);
              const r = await api.integrations.disconnect(c.id, remove);
              if (!r.ok) { toast(r.error, { duration: 9000 }); return; }
              toast(r.keptForMail ? 'Disconnected. Google access stays on because your connected email uses the same Google account; disconnect it too to remove all access.' : r.revoked ? 'Disconnected and access removed at Google.' : r.manualRevokeUrl ? 'Disconnected. To also remove the app from your Microsoft account, open the account page shown in Settings help.' : 'Disconnected.', { duration: 9000 });
            }}>Disconnect</Button></>}>
          <p className="soft">The app forgets this account's sign-in{disc.c.provider === 'google' ? ' and asks Google to cancel its access' : ''}. Nothing is deleted in {NAME[disc.c.provider]}.</p>
          <Switch checked={disc.remove} onChange={(v) => setDisc({ ...disc, remove: v })} label="Also remove its events from this app" />
          {disc.c.provider === 'microsoft' && <p className="muted" style={{ fontSize: 12.5 }}>Microsoft has no “revoke” for apps like this one. You can remove it any time at account.live.com/consent/Manage (personal) or myapps.microsoft.com (work/school).</p>}
        </Modal>
      )}
    </Card>
  );
}
