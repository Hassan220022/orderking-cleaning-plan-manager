import type { Pending, Photo, Receipt, RoomIdentity, ScanInput } from './domain';

export interface KV {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
}
const prefix = (user: string) => `cleanplan:v1:queue:${encodeURIComponent(user)}:`;

export function pendingStore(kv: KV, user: string) {
  const key = (id: string) => prefix(user) + id;
  return {
    async list(): Promise<Pending[]> {
      const keys = (await kv.getAllKeys()).filter((k) => k.startsWith(prefix(user)));
      const items = await Promise.all(keys.map((key) => kv.getItem(key)));
      return items
        .flatMap((item) => {
          if (!item) return [];
          try {
            const value = JSON.parse(item) as Pending;
            return typeof value?.input?.scan_id === 'string' &&
              typeof value.input.scanned_at === 'string'
              ? [value]
              : [];
          } catch {
            return [];
          }
        })
        .sort((a, b) => a.input.scanned_at.localeCompare(b.input.scanned_at));
    },
    save: (p: Pending) => kv.setItem(key(p.input.scan_id), JSON.stringify(p)),
    remove: (id: string) => kv.removeItem(key(id)),
  };
}

type QueueStorage = Pick<ReturnType<typeof pendingStore>, 'save' | 'remove'>;

export interface QueueChange {
  id: string;
  item: Pending | null;
  room?: RoomIdentity;
}

export interface SyncIO {
  sync(scans: ScanInput[]): Promise<unknown>;
  photo(id: string, photo: Photo): Promise<unknown>;
  outcome(
    response: unknown,
    id: string,
  ): { ok: boolean; retry: boolean; error?: string; room?: RoomIdentity };
  retryable(error: unknown): boolean;
  isConflict?(error: unknown): boolean;
  failure(error: unknown): string;
  shouldContinue?: () => boolean;
  onChange?: (change: QueueChange) => void;
}

export function applyQueueChange(
  current: readonly Pending[],
  { id, item }: QueueChange,
): Pending[] {
  const updated = current.filter((record) => record.input.scan_id !== id);
  if (item) updated.push(item);
  return updated.sort((a, b) => a.input.scanned_at.localeCompare(b.input.scanned_at));
}

export function updateReceipt(
  current: Receipt | null,
  { id, item, room }: QueueChange,
): Receipt | null {
  if (!current || current.id !== id) return current;
  const identity = room ?? item?.room ?? current.room;
  const state: Receipt['state'] = !item
    ? 'synced'
    : item.error
      ? item.scanSynced
        ? 'proof-rejected'
        : 'rejected'
      : item.scanSynced
        ? 'proof-pending'
        : 'queued';
  return { ...current, state, room: identity, error: item?.error };
}

/** Operates on the already-loaded session snapshot. All mutations go to storage before observers. */
export async function syncPending(store: QueueStorage, io: SyncIO, snapshot: readonly Pending[]) {
  const result = { synced: 0, rejected: 0, waiting: 0 };
  const items = snapshot.filter((i) => !i.error);
  const scans = items.filter((i) => !i.scanSynced);
  const photos = items.filter((i) => i.scanSynced && i.photo);
  const save = async (item: Pending) => {
    await store.save(item);
    io.onChange?.({ id: item.input.scan_id, item, room: item.room });
  };
  const remove = async (id: string, room?: RoomIdentity) => {
    await store.remove(id);
    io.onChange?.({ id, item: null, room });
  };

  for (let i = 0; i < scans.length; i += 20) {
    if (io.shouldContinue?.() === false) return result;
    const batch = scans.slice(i, i + 20);
    let body: unknown;
    try {
      body = await io.sync(batch.map((p) => p.input));
    } catch (error) {
      // A dropped batch leaves its scans queued; other batches and photos still run.
      if (!io.retryable(error)) throw error;
      result.waiting += batch.length;
      continue;
    }
    for (const p of batch) {
      const state = io.outcome(body, p.input.scan_id);
      if (!state.ok) {
        if (!state.retry) {
          await save({
            ...p,
            error: state.error ?? 'Scan rejected by the server.',
          });
          result.rejected++;
        } else result.waiting++;
        continue;
      }
      const room = state.room ?? p.room;
      if (!p.photo) {
        await remove(p.input.scan_id, room);
        result.synced++;
      } else {
        const photoPending = { ...p, scanSynced: true, room };
        await save(photoPending);
        photos.push(photoPending);
      }
    }
  }

  for (const p of photos) {
    if (io.shouldContinue?.() === false) return result;
    if (!p.photo) continue;
    try {
      await io.photo(p.input.scan_id, p.photo);
      await remove(p.input.scan_id, p.room);
      result.synced++;
    } catch (error) {
      if (io.isConflict?.(error)) {
        await remove(p.input.scan_id, p.room);
        result.synced++;
      } else if (io.retryable(error)) result.waiting++;
      else {
        await save({
          ...p,
          photo: undefined,
          error: `Cleaning synced, proof photo not accepted: ${io.failure(error)}`,
        });
        result.rejected++;
      }
    }
  }

  return result;
}
