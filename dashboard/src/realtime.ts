import { useEffect, useState } from 'react';

export type LiveStatus = 'disabled' | 'connecting' | 'live' | 'unavailable';
export type ScanRefresh = 'insert' | 'update' | 'reconnected';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
const subscription = { schema: 'public', table: 'scans' } as const;

export function useLiveScans(
  token: string | undefined,
  onRefresh: (reason: ScanRefresh) => void,
): LiveStatus {
  const [connection, setConnection] = useState<{
    token: string;
    status: LiveStatus;
  }>();

  useEffect(() => {
    if (!url || !key || !token) return;
    const config = { url, key, token };
    let closed = false;
    let generation = 0;
    let unsubscribe: (() => Promise<unknown>) | undefined;
    let refreshTimer: number | undefined;
    let retry: number | undefined;
    let attempts = 0;
    let gap = false;
    let pending: ScanRefresh | undefined;

    function show(status: LiveStatus) {
      if (!closed) setConnection({ token: config.token, status });
    }

    function invalidate(reason: ScanRefresh) {
      // Invalidate the authorized REST view; never read or display row payloads.
      if (pending !== 'insert') pending = reason;
      if (refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        const next = pending;
        pending = undefined;
        if (!closed && next) onRefresh(next);
      }, 250);
    }

    function cancelRetry() {
      if (retry !== undefined) window.clearTimeout(retry);
      retry = undefined;
    }

    function scheduleRetry() {
      if (closed || !navigator.onLine || retry !== undefined) return;
      const delay = Math.min(1000 * 2 ** Math.min(attempts++, 5), 30_000);
      retry = window.setTimeout(() => {
        retry = undefined;
        void connect(true);
      }, delay);
    }

    function unavailable() {
      gap = true;
      show('unavailable');
      scheduleRetry();
    }

    async function connect(retrying = false) {
      if (closed || !navigator.onLine) return;
      const current = ++generation;
      const active = () => !closed && generation === current;
      const prior = unsubscribe;
      unsubscribe = undefined;
      if (prior) await prior();
      if (!active()) return;
      if (!retrying) show('connecting');

      try {
        const { createClient } = await import('@supabase/supabase-js');
        if (!active()) return;
        const client = createClient(config.url, config.key, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
        });
        await client.realtime.setAuth(config.token);
        if (!active()) return;

        let joined = false;
        const channel = client
          .channel('cleaning-admin-scan-refresh')
          .on('postgres_changes', { ...subscription, event: 'INSERT' }, () => {
            if (active() && joined && navigator.onLine) invalidate('insert');
          })
          .on('postgres_changes', { ...subscription, event: 'UPDATE' }, () => {
            if (active() && joined && navigator.onLine) invalidate('update');
          });
        unsubscribe = async () => {
          // This client belongs only to this subscription. Close the socket so
          // a rejected/timed-out channel cannot continue trying after replacement.
          await client.realtime.disconnect().catch(() => undefined);
          void client.removeChannel(channel).catch(() => undefined);
        };
        channel.subscribe((status) => {
          if (!active()) return;
          if (status === 'SUBSCRIBED' && navigator.onLine) {
            joined = true;
            cancelRetry();
            attempts = 0;
            show('live');
            if (gap) invalidate('reconnected');
            gap = false;
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            joined = false;
            unavailable();
          }
        });
      } catch {
        if (active()) unavailable();
      }
    }

    const becameOffline = () => {
      cancelRetry();
      unavailable();
    };
    const becameOnline = () => {
      cancelRetry();
      void connect(true);
    };
    window.addEventListener('offline', becameOffline);
    window.addEventListener('online', becameOnline);
    if (navigator.onLine) void connect();
    else unavailable();

    return () => {
      closed = true;
      cancelRetry();
      window.removeEventListener('offline', becameOffline);
      window.removeEventListener('online', becameOnline);
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      void unsubscribe?.();
    };
  }, [token, onRefresh]);

  if (!url || !key || !token) return 'disabled';
  return connection?.token === token ? connection.status : 'connecting';
}
