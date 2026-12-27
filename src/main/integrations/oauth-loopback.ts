// Receives the OAuth redirect on http://127.0.0.1:<random port>/ (RFC 8252
// loopback redirect for installed apps). Only the expected state is accepted;
// the page shown in the browser never contains the code.
import http from 'node:http';

export interface LoopbackResult { code: string }

export interface Loopback {
  redirectUri: string;
  wait(): Promise<LoopbackResult>;
  close(): void;
}

const page = (title: string, text: string) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font-family:system-ui,sans-serif;background:#0b1020;color:#f4f5fb;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center;background:#141b31;padding:32px 40px;border-radius:24px;box-shadow:0 8px 28px rgba(2,6,18,.4)"><div style="font-size:30px;color:#e8d39b">✦</div><h2>${title}</h2><p>${text}</p></div>`;

export async function startLoopback(expectedState: string, timeoutMs = 5 * 60_000): Promise<Loopback> {
  let resolve!: (r: LoopbackResult) => void;
  let reject!: (e: Error) => void;
  const done = new Promise<LoopbackResult>((res, rej) => { resolve = res; reject = rej; });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/' || req.method !== 'GET') { res.writeHead(404).end(); return; }
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');
    if (state !== expectedState) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('Not this sign-in', 'This link does not belong to the sign-in that Myzone started.'));
      return;
    }
    if (error || !code) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page('Not connected', 'Access was not given. You can close this tab.'));
      reject(new Error(error === 'access_denied' ? 'Access was not given.' : 'Sign-in did not finish.'));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(page('Connected!', 'You can close this tab and go back to Myzone.'));
    resolve({ code });
  });
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok()); });
  const port = (server.address() as { port: number }).port;
  const timer = setTimeout(() => reject(new Error('Sign-in timed out. Please try again.')), timeoutMs);
  const close = () => { clearTimeout(timer); server.close(); server.closeAllConnections?.(); };
  return { redirectUri: `http://127.0.0.1:${port}`, wait: () => done.finally(close), close };
}
