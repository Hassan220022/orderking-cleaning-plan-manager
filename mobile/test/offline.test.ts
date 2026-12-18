import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ApiError, isConflict, isRetryable, resolveRoomIdentity, syncOutcome } from '../src/api';
import { cleanRoom, dayKey, parseQR } from '../src/domain';
import { applyQueueChange, type KV, pendingStore, syncPending, updateReceipt } from '../src/queue';

function mem(): KV {
  const m = new Map<string, string>();
  return {
    getItem: async (k) => m.get(k) ?? null,
    setItem: async (k, v) => {
      m.set(k, v);
    },
    removeItem: async (k) => {
      m.delete(k);
    },
    getAllKeys: async () => [...m.keys()],
  };
}
const id = '550e8400-e29b-41d4-a716-446655440000';
const data = {
  scan_id: id,
  qr_token: 'room_token_123456789012',
  scanned_at: '2026-12-18T10:00:00.000Z',
};
const photo = { data: 'abc', mime: 'image/jpeg' as const };
test('actual room QR tokens and app links accepted; unrelated strings and sites rejected', () => {
  assert.equal(parseQR(data.qr_token), data.qr_token);
  assert.equal(parseQR(`cleaningplan://room/${data.qr_token}`), data.qr_token);
  assert.equal(parseQR(`https://example.com/room/${data.qr_token}`), null);
  assert.equal(parseQR('wrong'), null);
  assert.equal(parseQR(''), null);
});
test('pending scans are account-scoped, durable, and idempotently overwritten', async () => {
  const db = mem();
  await pendingStore(db, 'staff-a').save({ input: data, photo });
  assert.deepEqual(await pendingStore(db, 'staff-b').list(), []);
  assert.deepEqual(await pendingStore(db, 'staff-a').list(), [{ input: data, photo }]);
  await pendingStore(db, 'staff-a').save({
    input: data,
    photo,
    scanSynced: true,
  });
  assert.equal((await pendingStore(db, 'staff-a').list()).length, 1);
});
test('request transport error retains the full queue with original UUID and timestamp', async () => {
  const store = pendingStore(mem(), 'staff');
  await store.save({ input: data });
  const snapshot = await store.list();
  assert.deepEqual(
    await syncPending(
      store,
      {
        sync: async () => {
          throw new ApiError(0, 'No connection');
        },
        photo: async () => {},
        outcome: syncOutcome,
        retryable: isRetryable,
        failure: String,
      },
      snapshot,
    ),
    { synced: 0, rejected: 0, waiting: 1 },
  );
  assert.deepEqual(await store.list(), [{ input: data }]);
});
test('a non-retryable batch failure still aborts the sync', async () => {
  const store = pendingStore(mem(), 'staff');
  await store.save({ input: data });
  await assert.rejects(
    () =>
      syncPending(
        store,
        {
          sync: async () => {
            throw new ApiError(400, 'Bad request');
          },
          photo: async () => {},
          outcome: syncOutcome,
          retryable: isRetryable,
          failure: String,
        },
        [{ input: data }],
      ),
    ApiError,
  );
  assert.deepEqual(await store.list(), [{ input: data }]);
});
test('a dropped later batch never cancels an accepted earlier batch or its proof upload', async () => {
  const store = pendingStore(mem(), 'staff');
  const first = { input: data, photo };
  const later = Array.from({ length: 20 }, (_, i) => ({
    input: { ...data, scan_id: `660e8400-e29b-41d4-a716-44665544${String(i).padStart(4, '0')}` },
  }));
  await store.save(first);
  for (const item of later) await store.save(item);
  const snapshot = [first, ...later];
  let batches = 0;
  const uploaded: string[] = [];
  const result = await syncPending(
    store,
    {
      sync: async (items) => {
        batches++;
        assert.ok(items.length <= 20, 'server batch cap');
        if (batches === 2) throw new ApiError(0, 'Connection dropped');
        return {
          items: items.map((item) => ({
            scan_id: item.scan_id,
            ok: true,
            scan: { id: item.scan_id },
          })),
        };
      },
      photo: async (proofId) => {
        uploaded.push(proofId);
      },
      outcome: syncOutcome,
      retryable: isRetryable,
      failure: String,
    },
    snapshot,
  );
  assert.equal(batches, 2);
  assert.deepEqual(uploaded, [id]);
  assert.equal(result.synced, 20);
  assert.equal(result.rejected, 0);
  assert.equal(result.waiting, 1);
  assert.deepEqual(await store.list(), later.slice(19));
});
test('a proof photo already on the server counts as synced on replay', async () => {
  const store = pendingStore(mem(), 'staff');
  await store.save({ input: data, photo, scanSynced: true });
  const result = await syncPending(
    store,
    {
      sync: async () => {
        throw new Error('scan phase must not run for a synced scan');
      },
      photo: async () => {
        throw new ApiError(409, 'Photo already uploaded');
      },
      outcome: syncOutcome,
      retryable: isRetryable,
      isConflict,
      failure: String,
    },
    await store.list(),
  );
  assert.deepEqual(result, { synced: 1, rejected: 0, waiting: 0 });
  assert.deepEqual(await store.list(), []);
});
test('capture sync and optional proof retry do not create a second cleaning', async () => {
  const store = pendingStore(mem(), 'staff');
  await store.save({ input: data, photo });
  let batches = 0,
    photos = 0;
  const options = {
    sync: async (items: (typeof data)[]) => {
      batches++;
      assert.deepEqual(items, [data]);
      return { items: [{ scan_id: id, ok: true, scan: { id } }] };
    },
    photo: async (proofId: string) => {
      assert.equal(proofId, id);
      if (++photos === 1) throw new ApiError(0, 'Offline again');
    },
    outcome: syncOutcome,
    retryable: isRetryable,
    failure: String,
  };
  assert.deepEqual(await syncPending(store, options, await store.list()), {
    synced: 0,
    rejected: 0,
    waiting: 1,
  });
  assert.deepEqual(await store.list(), [{ input: data, photo, scanSynced: true }]);
  assert.deepEqual(await syncPending(store, options, await store.list()), {
    synced: 1,
    rejected: 0,
    waiting: 0,
  });
  assert.deepEqual(await store.list(), []);
  assert.equal(batches, 1);
  assert.equal(photos, 2);
});
test('a permanent server rejection is visible and never replayed as a new scan', async () => {
  const store = pendingStore(mem(), 'staff');
  await store.save({ input: data });
  let count = 0;
  const opt = {
    sync: async () => {
      count++;
      return {
        items: [
          {
            scan_id: id,
            ok: false,
            error: { statusCode: 403, message: 'Not assigned' },
          },
        ],
      };
    },
    photo: async () => {},
    outcome: syncOutcome,
    retryable: isRetryable,
    failure: String,
  };
  assert.equal((await syncPending(store, opt, await store.list())).rejected, 1);
  assert.equal((await store.list())[0]?.error, 'Not assigned');
  await syncPending(store, opt, await store.list());
  assert.equal(count, 1);
});
test('a replay is success and retryable response keeps scan unchanged', () => {
  assert.deepEqual(syncOutcome({ items: [{ scan_id: id, ok: true, duplicate: true }] }, id), {
    ok: true,
    retry: false,
  });
  assert.deepEqual(
    syncOutcome(
      {
        items: [
          {
            scan_id: id,
            ok: false,
            error: { statusCode: 503, message: 'Unavailable' },
          },
        ],
      },
      id,
    ),
    { ok: false, retry: true, error: 'Unavailable' },
  );
  assert.deepEqual(syncOutcome({}, id), { ok: false, retry: true });
});
test('Cairo dates and server schedule conversion are explicit', () => {
  assert.equal(dayKey(new Date('2026-12-17T22:05:00Z')), '2026-12-18');
  assert.equal(
    cleanRoom({
      id,
      room_id: id,
      name: 'Room',
      floor: 2,
      status: 'done',
      window_ends_at: '2026-12-17T11:00:00Z',
    })?.window_end,
    '2026-12-17T11:00:00Z',
  );
  assert.equal(cleanRoom({ id, room_id: id, name: 'Room', floor: 2, status: 'done' })?.floor, '2');
});
test('queue reads pass exactly one argument to storage adapters with callback overloads', async () => {
  const db = mem();
  const guarded: KV = {
    ...db,
    getItem: async (...args: [string]) => {
      assert.equal(args.length, 1, 'AsyncStorage optional callback must not receive the map index');
      return db.getItem(args[0]);
    },
  };
  const store = pendingStore(guarded, 'staff');
  await store.save({ input: data });
  assert.deepEqual(await store.list(), [{ input: data }]);
});

test('idle and rejected-only snapshots never call transport or list storage', async () => {
  const fail = async () => {
    throw new Error('unexpected idle operation');
  };
  const store = { list: fail, save: fail, remove: fail };
  const io = {
    sync: fail,
    photo: fail,
    outcome: syncOutcome,
    retryable: isRetryable,
    failure: String,
  };
  assert.deepEqual(await syncPending(store, io, []), {
    synced: 0,
    rejected: 0,
    waiting: 0,
  });
  assert.deepEqual(await syncPending(store, io, [{ input: data, error: 'Not assigned' }]), {
    synced: 0,
    rejected: 0,
    waiting: 0,
  });
});

test('sync consumes one snapshot; history can retain a known rejected entry across other successes', async () => {
  const store = pendingStore(mem(), 'staff');
  const rejected = {
    input: { ...data, scan_id: 'another' },
    error: 'Room not assigned',
  };
  const entry = { input: data };
  let session = [rejected, entry];
  await store.save(rejected);
  await store.save(entry);
  const wrapper = {
    ...store,
    list: async () => {
      throw new Error('must not rescan storage');
    },
  };
  const outcome = await syncPending(
    wrapper,
    {
      sync: async () => ({
        items: [
          {
            scan_id: id,
            ok: true,
            scan: { id, room_id: 'room-001', room_name: 'North Hall' },
          },
        ],
      }),
      photo: async () => {},
      outcome: syncOutcome,
      retryable: isRetryable,
      failure: String,
      onChange(change) {
        session = applyQueueChange(session, change);
      },
    },
    session,
  );
  assert.equal(outcome.synced, 1);
  assert.deepEqual(session, [rejected]);
  assert.deepEqual(await store.list(), [rejected]);
});

test('receipt models queue, proof, rejection, verified room and never exposes QR tokens', () => {
  const initial = { id, scannedAt: data.scanned_at, state: 'queued' as const };
  const room = { id: 'room-1', name: 'North Hall', floor: '2' };
  assert.equal(
    updateReceipt(initial, {
      id,
      item: { input: data, scanSynced: true, photo },
      room,
    })?.state,
    'proof-pending',
  );
  assert.equal(
    updateReceipt(initial, { id, item: { input: data, error: 'Not assigned' } })?.state,
    'rejected',
  );
  assert.equal(
    updateReceipt(initial, {
      id,
      item: { input: data, scanSynced: true, error: 'File rejected' },
    })?.state,
    'proof-rejected',
  );
  const accepted = updateReceipt(initial, { id, item: null, room });
  assert.equal(accepted?.state, 'synced');
  assert.deepEqual(accepted?.room, room);
  assert.equal(JSON.stringify(accepted).includes(data.qr_token), false);
  assert.strictEqual(updateReceipt(initial, { id: 'someone-else', item: null }), initial);
});

test('room identification requires a server-confirmed ID and never infers a match from a QR token', () => {
  assert.equal(resolveRoomIdentity({ room_name: 'North Hall' }), undefined);
  assert.equal(resolveRoomIdentity({ room_id: 'r-1', qr_token: data.qr_token }), undefined);
  assert.deepEqual(resolveRoomIdentity({ room_id: 'r-1', room_name: 'North Hall', floor: 2 }), {
    id: 'r-1',
    name: 'North Hall',
    floor: '2',
  });
  const knownRooms = new Map([['r-1', 'North Hall']]);
  assert.deepEqual(
    syncOutcome(
      { items: [{ scan_id: id, ok: true, scan: { id, room_id: 'r-1' } }] },
      id,
      knownRooms,
    ),
    { ok: true, retry: false, room: { id: 'r-1', name: 'North Hall' } },
  );
});
