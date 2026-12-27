// Phase 5: Row Level Security and Storage policies, tested with two separate
// accounts against a local Supabase stack. Skipped when no stack is running.
import { describe, expect, it, beforeAll } from 'vitest';
import { change, env, newClient, signUp, type TestUser } from './helpers';

const TABLES = ['categories', 'goals', 'milestones', 'tasks', 'habits', 'habit_logs', 'events', 'external_events', 'notes', 'folders', 'documents'];
const DEVICE = 'test-device-0001';

describe.skipIf(!env)('RLS: two accounts are fully isolated', () => {
  let a: TestUser;
  let b: TestUser;
  const goalUuid = crypto.randomUUID();

  beforeAll(async () => {
    a = await signUp('a');
    b = await signUp('b');
    const r = await a.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [change({ uuid: goalUuid })] });
    expect(r.error).toBeNull();
    expect(r.data[0].status).toBe('applied');
  });

  it('B cannot see A\'s rows (direct select and sync_pull)', async () => {
    for (const t of TABLES) {
      const { data, error } = await b.client.from(t).select('*');
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
    const pull = await b.client.rpc('sync_pull', { p_since: 0, p_limit: 1000 });
    expect(pull.error).toBeNull();
    expect(pull.data).toEqual([]);
    const own = await a.client.rpc('sync_pull', { p_since: 0, p_limit: 1000 });
    expect(own.data.map((r: { item: { uuid: string } }) => r.item.uuid)).toContain(goalUuid);
    expect(own.data[0].item.user_id).toBeUndefined(); // owner id is never sent back
  });

  it('B cannot update or delete A\'s rows', async () => {
    const upd = await b.client.from('goals').update({ data: { id: 'goal-1', title: 'hacked' } }).eq('uuid', goalUuid).select();
    expect(upd.data ?? []).toEqual([]);
    const del = await b.client.from('goals').delete().eq('uuid', goalUuid).select();
    expect(del.data ?? []).toEqual([]);
    const still = await a.client.from('goals').select('data').eq('uuid', goalUuid).single();
    expect(still.data!.data.title).toBe('Private goal');
  });

  it('B cannot insert a row owned by A, nor move a row to A', async () => {
    const ins = await b.client.from('goals').insert({ user_id: a.id, uuid: crypto.randomUUID(), local_id: 'x', data: { id: 'x' } });
    expect(ins.error).not.toBeNull();
    const mine = crypto.randomUUID();
    await b.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [change({ uuid: mine })] });
    const move = await b.client.from('goals').update({ user_id: a.id }).eq('uuid', mine);
    expect(move.error).not.toBeNull();
    const aSees = await a.client.from('goals').select('uuid').eq('uuid', mine);
    expect(aSees.data).toEqual([]);
  });

  it('the same UUID in two accounts is two separate rows (no cross-account clash)', async () => {
    const r = await b.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [change({ uuid: goalUuid, data: { id: 'goal-1', title: 'B goal' } })] });
    expect(r.data[0].status).toBe('applied');
    const aRow = await a.client.from('goals').select('data').eq('uuid', goalUuid).single();
    const bRow = await b.client.from('goals').select('data').eq('uuid', goalUuid).single();
    expect(aRow.data!.data.title).toBe('Private goal');
    expect(bRow.data!.data.title).toBe('B goal');
  });

  it('signed-out (anon) callers get nothing', async () => {
    const anon = newClient();
    for (const t of [...TABLES, 'devices', 'sync_ops']) {
      const { data } = await anon.from(t).select('*');
      expect(data ?? []).toEqual([]);
    }
    const ins = await anon.from('goals').insert({ uuid: crypto.randomUUID(), local_id: 'x', data: {} });
    expect(ins.error).not.toBeNull();
    const rpc = await anon.rpc('sync_pull', { p_since: 0 });
    expect(rpc.error).not.toBeNull();
    const push = await anon.rpc('sync_push', { p_device_id: DEVICE, p_changes: [change()] });
    expect(push.error).not.toBeNull();
  });

  it('devices and sync_ops are private too', async () => {
    await a.client.from('devices').upsert({ device_id: DEVICE, name: 'A laptop' });
    expect((await b.client.from('devices').select('*')).data).toEqual([]);
    const bOps = (await b.client.from('sync_ops').select('user_id')).data!;
    expect(bOps.every((o) => o.user_id === b.id)).toBe(true);
    const aOps = (await a.client.from('sync_ops').select('user_id')).data!;
    expect(aOps.length).toBeGreaterThan(0);
    expect(aOps.every((o) => o.user_id === a.id)).toBe(true);
    expect((await a.client.from('devices').select('name')).data).toEqual([{ name: 'A laptop' }]);
  });

  it('push is idempotent, detects conflicts, keeps tombstones', async () => {
    const op = change();
    const first = await a.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [op] });
    const again = await a.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [op] });
    expect(first.data[0].status).toBe('applied');
    expect(again.data[0].status).toBe('duplicate');
    expect(again.data[0].server_version).toBe(first.data[0].server_version);
    const sv = first.data[0].server_version;

    // Another device updates with the right base: applied.
    const upd = await a.client.rpc('sync_push', { p_device_id: 'test-device-0002', p_changes: [change({ uuid: op.uuid, data: { id: 'goal-1', title: 'v2' }, version: 2, base_server_version: sv })] });
    expect(upd.data[0].status).toBe('applied');
    // A stale base: conflict, server row returned, nothing overwritten.
    const stale = await a.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [change({ uuid: op.uuid, data: { id: 'goal-1', title: 'stale' }, base_server_version: sv })] });
    expect(stale.data[0].status).toBe('conflict');
    expect(stale.data[0].row.data.title).toBe('v2');
    // Same content with an old base is not a conflict.
    const same = await a.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [change({ uuid: op.uuid, data: { id: 'goal-1', title: 'v2' }, base_server_version: sv })] });
    expect(same.data[0].status).toBe('unchanged');

    const tomb = await a.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [change({ uuid: op.uuid, deleted: true, base_server_version: upd.data[0].server_version })] });
    expect(tomb.data[0].status).toBe('applied');
    const row = await a.client.from('goals').select('deleted, data').eq('uuid', op.uuid).single();
    expect(row.data).toEqual({ deleted: true, data: null });
  });

  it('rejects unknown tables and oversized batches', async () => {
    const r = await a.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [change({ table: 'devices' })] });
    expect(r.data[0].status).toBe('error');
    const big = await a.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: Array.from({ length: 501 }, () => change()) });
    expect(big.error).not.toBeNull();
  });

  it('pull is ordered by server_version and paged', async () => {
    const ops = Array.from({ length: 5 }, (_, i) => change({ table: 'tasks', local_id: `t${i}`, data: { id: `t${i}` } }));
    await a.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: ops });
    const page1 = await a.client.rpc('sync_pull', { p_since: 0, p_limit: 3 });
    expect(page1.data).toHaveLength(3);
    const svs = page1.data.map((r: { sv: number }) => r.sv);
    expect([...svs].sort((x, y) => x - y)).toEqual(svs);
    const page2 = await a.client.rpc('sync_pull', { p_since: svs[2], p_limit: 1000 });
    expect(page2.data.every((r: { sv: number }) => r.sv > svs[2])).toBe(true);
  });

  it('deleting my cloud data removes only my rows', async () => {
    const c = await signUp('c');
    await c.client.rpc('sync_push', { p_device_id: DEVICE, p_changes: [change()] });
    const n = await c.client.rpc('sync_delete_my_data');
    expect(n.data).toBe(1);
    expect((await a.client.from('goals').select('uuid').eq('uuid', goalUuid)).data).toHaveLength(1);
  });
});

describe.skipIf(!env)('Storage: private bucket, per-user folders', () => {
  let a: TestUser;
  let b: TestUser;
  const bytes = new TextEncoder().encode('private file ✨');

  beforeAll(async () => {
    a = await signUp('fa');
    b = await signUp('fb');
  });

  it('owner can upload, read and list in their folder', async () => {
    const path = `${a.id}/doc-1/abc.txt`;
    const up = await a.client.storage.from('user-files').upload(path, bytes, { contentType: 'text/plain', upsert: false });
    expect(up.error).toBeNull();
    const dl = await a.client.storage.from('user-files').download(path);
    expect(new Uint8Array(await dl.data!.arrayBuffer())).toEqual(bytes);
    const list = await a.client.storage.from('user-files').list(`${a.id}/doc-1`);
    expect(list.data!.map((f) => f.name)).toEqual(['abc.txt']);
    // Never silently overwritten: a second upload to the same path fails.
    const again = await a.client.storage.from('user-files').upload(path, new TextEncoder().encode('other'), { upsert: false });
    expect(again.error).not.toBeNull();
  });

  it('another account cannot read, list, overwrite, delete or add files in it', async () => {
    const path = `${a.id}/doc-2/secret.txt`;
    await a.client.storage.from('user-files').upload(path, bytes, { upsert: false });
    const dl = await b.client.storage.from('user-files').download(path);
    expect(dl.error).not.toBeNull();
    const list = await b.client.storage.from('user-files').list(`${a.id}/doc-2`);
    expect(list.data ?? []).toEqual([]);
    const up = await b.client.storage.from('user-files').upload(`${a.id}/doc-2/evil.txt`, bytes);
    expect(up.error).not.toBeNull();
    const over = await b.client.storage.from('user-files').upload(path, new TextEncoder().encode('x'), { upsert: true });
    expect(over.error).not.toBeNull();
    await b.client.storage.from('user-files').remove([path]);
    const still = await a.client.storage.from('user-files').download(path);
    expect(still.error).toBeNull();
    const signed = await b.client.storage.from('user-files').createSignedUrl(path, 60);
    expect(signed.error).not.toBeNull();
  });

  it('the bucket is not public and anon has no access', async () => {
    const path = `${a.id}/doc-3/x.txt`;
    await a.client.storage.from('user-files').upload(path, bytes);
    const { data } = newClient().storage.from('user-files').getPublicUrl(path);
    const res = await fetch(data.publicUrl);
    expect(res.ok).toBe(false);
    const anonDl = await newClient().storage.from('user-files').download(path);
    expect(anonDl.error).not.toBeNull();
    const anonUp = await newClient().storage.from('user-files').upload(`${a.id}/x/y.txt`, bytes);
    expect(anonUp.error).not.toBeNull();
  });

  it('files outside a user folder are refused', async () => {
    const r = await a.client.storage.from('user-files').upload(`shared/x.txt`, bytes);
    expect(r.error).not.toBeNull();
  });
});
