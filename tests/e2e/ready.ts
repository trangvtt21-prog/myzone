import fs from 'node:fs';
import path from 'node:path';

/** Settings of someone who has already finished the first start and turned the floating widget on. */
export function readySettings(userData: string) {
  const file = path.join(userData, 'myzone-settings.json');
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ onboarded: true, showWidget: true }));
}
