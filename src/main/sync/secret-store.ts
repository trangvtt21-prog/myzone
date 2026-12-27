// Where the login session (access and refresh tokens) is kept.
// On Windows, Electron's safeStorage encrypts it with DPAPI for the current
// Windows user, so another user or a copied file cannot read it. If no secure
// storage is available, the session is kept in memory only (sign in again
// after a restart) rather than written in plain text.
import fs from 'node:fs';
import path from 'node:path';

export interface SecretStore {
  readonly kind: 'os-encrypted' | 'memory';
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  clear(): void;
}

export interface Encryptor {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
}

const safeName = (key: string) => key.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 100);

export class EncryptedFileSecretStore implements SecretStore {
  readonly kind = 'os-encrypted' as const;
  constructor(private dir: string, private enc: Encryptor) {
    fs.mkdirSync(dir, { recursive: true });
  }
  private file(key: string) { return path.join(this.dir, `${safeName(key)}.bin`); }
  get(key: string): string | null {
    try { return this.enc.decryptString(fs.readFileSync(this.file(key))); } catch { return null; }
  }
  set(key: string, value: string): void {
    const tmp = `${this.file(key)}.tmp`;
    fs.writeFileSync(tmp, this.enc.encryptString(value), { mode: 0o600 });
    fs.renameSync(tmp, this.file(key));
  }
  remove(key: string): void { fs.rmSync(this.file(key), { force: true }); }
  clear(): void {
    for (const f of fs.readdirSync(this.dir)) if (f.endsWith('.bin') || f.endsWith('.tmp')) fs.rmSync(path.join(this.dir, f), { force: true });
  }
}

export class MemorySecretStore implements SecretStore {
  readonly kind = 'memory' as const;
  private m = new Map<string, string>();
  get(key: string) { return this.m.get(key) ?? null; }
  set(key: string, value: string) { this.m.set(key, value); }
  remove(key: string) { this.m.delete(key); }
  clear() { this.m.clear(); }
}

export function createSecretStore(dir: string, enc: Encryptor | null): SecretStore {
  if (enc && enc.isEncryptionAvailable()) return new EncryptedFileSecretStore(dir, enc);
  return new MemorySecretStore();
}
