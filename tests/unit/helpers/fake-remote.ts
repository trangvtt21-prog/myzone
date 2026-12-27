// In-memory server with the same push/pull rules as supabase/migrations/*_sync_functions.sql.
import type { PushChange, PushResult, RemotePort, SyncItem } from '../../../src/shared/sync/engine';

export class FakeRemote implements RemotePort {
  rows = new Map<string, SyncItem>();
  ops = new Map<string, PushResult>();
  seq = 0;
  /** make the next N calls fail as if the network dropped */
  failNext = 0;
  /** apply the next push but lose the answer */
  loseNextAnswer = false;
  pushes = 0;

  async push(deviceId: string, changes: PushChange[]): Promise<PushResult[]> {
    if (this.failNext > 0) { this.failNext--; throw new Error('network down'); }
    this.pushes++;
    const out: PushResult[] = [];
    for (const c of changes) {
      const prev = this.ops.get(c.op_id);
      if (prev) { out.push({ ...prev, status: 'duplicate' }); continue; }
      const k = `${c.table}:${c.uuid}`;
      const cur = this.rows.get(k);
      if (cur && (c.base_server_version === null || cur.server_version !== c.base_server_version)) {
        if (JSON.stringify(cur.data) === JSON.stringify(c.deleted ? null : c.data) && cur.deleted === c.deleted) {
          const r: PushResult = { op_id: c.op_id, status: 'unchanged', server_version: cur.server_version };
          this.ops.set(c.op_id, r); out.push(r);
        } else out.push({ op_id: c.op_id, status: 'conflict', row: structuredClone(cur) });
        continue;
      }
      const { op_id: _o, base_server_version: _b, ...rest } = c;
      const item: SyncItem = { ...structuredClone(rest), data: c.deleted ? null : structuredClone(c.data), server_version: ++this.seq, device_id: deviceId };
      this.rows.set(k, item);
      const r: PushResult = { op_id: c.op_id, status: 'applied', server_version: item.server_version };
      this.ops.set(c.op_id, r);
      out.push(r);
    }
    if (this.loseNextAnswer) { this.loseNextAnswer = false; throw new Error('connection reset'); }
    return out;
  }

  async pull(since: number, limit: number): Promise<SyncItem[]> {
    if (this.failNext > 0) { this.failNext--; throw new Error('network down'); }
    return [...this.rows.values()].filter((r) => r.server_version > since).sort((a, b) => a.server_version - b.server_version).slice(0, limit).map((r) => structuredClone(r));
  }

  live(table: string) {
    return [...this.rows.values()].filter((r) => r.table === table && !r.deleted);
  }
}
