import { useEffect, useState } from 'react';
import type { MailStatus } from '@shared/ipc';
import { api } from '../api';

export function useMail(): MailStatus | null {
  const [s, setS] = useState<MailStatus | null>(null);
  useEffect(() => {
    let alive = true;
    api.mail.status().then((x) => { if (alive) setS(x); }).catch(() => undefined);
    const off = api.mail.onStatus(setS);
    return () => { alive = false; off(); };
  }, []);
  return s;
}
