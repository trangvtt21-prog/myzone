// Settings → Connected email (Phase 7B). Read-only access to Gmail or Outlook so
// the user can turn one chosen email into a task, goal note or event. The app
// never reads mail in the background and can never send or delete anything.
import { Link2Off, Mail, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { IntegrationProvider, MailConnection } from '@shared/ipc';
import { api } from '../api';
import { toast } from '../components/Toast';
import { Button, Card, Modal } from '../components/ui';
import { useMail } from './useMail';

export const MAIL_NAME: Record<IntegrationProvider, string> = { google: 'Gmail', microsoft: 'Outlook / Microsoft 365 mail' };

export function MailCard() {
  const st = useMail();
  const [busy, setBusy] = useState<string | null>(null);
  const [disc, setDisc] = useState<MailConnection | null>(null);

  if (!st) return null;
  const heading = <h2 style={{ marginBottom: 6 }}><Mail size={18} style={{ verticalAlign: -3 }} /> Connected email</h2>;
  if (!st.available) return <Card>{heading}<p className="muted" style={{ fontSize: 13 }}>{st.reason}</p></Card>;

  const connect = async (p: IntegrationProvider) => {
    setBusy(p);
    try {
      const r = await api.mail.connect(p);
      toast(r.ok ? 'Connected. Use “From email” on To-do, Notes or Calendar to pick a message.' : r.error, { duration: r.ok ? 7000 : 10000 });
    } finally { setBusy(null); }
  };

  return (
    <Card>
      {heading}
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        Turn an email into a task, a goal note or an event. The app only looks at your mail when you open <b>From email</b> and pick a message,
        copies only what you choose, and <b>can never send, reply, forward or delete</b> email. It uses the app registrations from Connected calendars, with its own read-only sign-in.
      </p>
      {(['google', 'microsoft'] as IntegrationProvider[]).map((p) => {
        const info = st.providers[p];
        const conns = st.connections.filter((c) => c.provider === p);
        return (
          <div key={p} className="cal-provider-block" data-testid={`mail-provider-${p}`}>
            <strong>{MAIL_NAME[p]}</strong>
            {!info.configured ? (
              <p className="muted" style={{ fontSize: 12.5, margin: '6px 0 0' }}>Add the {p === 'google' ? 'Google' : 'Microsoft'} app id under Connected calendars first.</p>
            ) : (
              <>
                {p === 'google' && !info.backendReady && <p className="muted" style={{ fontSize: 12.5 }}>⚠️ {info.backendHint}</p>}
                {conns.map((c) => (
                  <div key={c.id} className="cal-conn row-between wrap" data-testid="mail-connection">
                    <div><b>{c.email ?? 'Connected account'}</b>{c.needsReconnect && <span className="chip st-cancelled" style={{ marginLeft: 6 }}>needs reconnect</span>}
                      <div className="muted" style={{ fontSize: 12 }}><ShieldCheck size={12} style={{ verticalAlign: -2 }} /> Read-only · nothing read in the background</div></div>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {c.needsReconnect && <Button size="sm" disabled={!!busy} onClick={() => connect(p)}>Reconnect</Button>}
                      <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setDisc(c)}><Link2Off size={14} /> Disconnect</Button>
                    </div>
                  </div>
                ))}
                <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
                  <Button size="sm" disabled={!!busy || (p === 'google' && !info.backendReady)} onClick={() => connect(p)}>
                    {busy === p ? 'Waiting for the browser…' : conns.length ? 'Connect another account' : `Connect ${MAIL_NAME[p]}`}
                  </Button>
                  {busy === p && <span className="muted" style={{ fontSize: 12.5 }}>Finish signing in in your browser.</span>}
                </div>
              </>
            )}
          </div>
        );
      })}

      {disc && (
        <Modal open small onClose={() => setDisc(null)} title={`Disconnect ${disc.email ?? MAIL_NAME[disc.provider]}?`}
          footer={<><Button variant="ghost" onClick={() => setDisc(null)}>Cancel</Button>
            <Button variant="danger" onClick={async () => {
              const c = disc;
              setDisc(null);
              const r = await api.mail.disconnect(c.id);
              if (!r.ok) { toast(r.error, { duration: 9000 }); return; }
              toast(r.keptForCalendar ? 'Disconnected. Google access stays on for your connected calendar of the same account.' : r.revoked ? 'Disconnected and access removed at Google.' : r.manualRevokeUrl ? `Disconnected. To also remove the app from your Microsoft account, visit ${r.manualRevokeUrl}.` : 'Disconnected.', { duration: 9000 });
            }}>Disconnect</Button></>}>
          <p className="soft">The app forgets this mail sign-in{disc.provider === 'google' ? ' and asks Google to cancel its access' : ''}. Nothing in your mailbox changes, and the tasks, notes and events you already made stay.</p>
          {disc.provider === 'microsoft' && <p className="muted" style={{ fontSize: 12.5 }}>Microsoft has no “revoke” for apps like this one. You can remove it any time at account.live.com/consent/Manage (personal) or myapps.microsoft.com (work/school).</p>}
        </Modal>
      )}
    </Card>
  );
}
