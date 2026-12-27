// RemotePort over supabase-js: calls the sync_push / sync_pull SQL functions
// as the signed-in user (Row Level Security applies to every call).
import type { SupabaseClient } from '@supabase/supabase-js';
import { redact } from './config';
import type { PushChange, PushResult, RemotePort, SyncItem, SyncTable } from './engine';

export class SupabaseRemote implements RemotePort {
  constructor(private client: SupabaseClient) {}

  async push(deviceId: string, changes: PushChange[]): Promise<PushResult[]> {
    const { data, error } = await this.client.rpc('sync_push', { p_device_id: deviceId, p_changes: changes });
    if (error) throw new Error(redact(`Upload failed: ${error.message}`));
    return data as PushResult[];
  }

  async pull(since: number, limit: number): Promise<SyncItem[]> {
    const { data, error } = await this.client.rpc('sync_pull', { p_since: since, p_limit: limit });
    if (error) throw new Error(redact(`Download failed: ${error.message}`));
    return (data as { tbl: SyncTable; sv: number; item: Omit<SyncItem, 'table'> }[]).map((r) => ({ ...r.item, table: r.tbl, server_version: Number(r.sv) }));
  }
}
