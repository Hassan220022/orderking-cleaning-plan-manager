import { useEffect, useRef, useState } from 'react';

export type LiveStatus = 'disabled' | 'connecting' | 'live' | 'unavailable';
export type ScanRefresh = 'insert' | 'update' | 'reconnected';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

/** Invalidations keep the dashboard current without trusting any row payload. */
const watched = [
  { schema: 'public', table: 'scans', events: ['INSERT', 'UPDATE'] as const },
  { schema: 'public', table: 'rooms', events: ['*'] as const },
  { schema: 'public', table: 'cleaning_schedules', events: ['*'] as const },
];
const POLL_INTERVAL_MS = 20_000;

function channelName() {
  const random = globalThis.crypto?.randomUUID?.();
  return `cleaning-admin-${random ?? Math.random().toString(36).slice(2)}`;
}

export function useLiveScans(
  token: string | undefined,
  onRefresh: (reason: ScanRefresh) => void,
): LiveStatus {
  const [connection, setConnection] = useState<{
    token: string;
    status: LiveStatus;
  }>();
  const tokenRef = useRef(token);
  const refreshRef = useRef(onRefresh);
  const setAuthRef = useRef<((next: string) => Promise<unknown>) | undefined>(undefined);

  // Track the latest token and callback without tearing down the socket.
  useEffect(() => {
    tokenRef.current = token;
    refreshRef.current = onRefresh;
  });

  const hasToken = Boolean(token);

  // Realtime keeps its identity across mounts of a session: the socket and
  // channel are built once a token exists, not on every token rotation.
  useEffect(() => {
    if (!url || !key || !hasToken) return;
    const initialToken = tokenRef.current;
    if (!initialToken) return;
    const name = channelName();
    let closed = false;
    let generation = 0;
    let unsubscribe: (() => Promise<unknown>) | undefined;
    let refreshTimer: number | undefined;
    let retry: number | undefined;
    let poll: number | undefined;
    let attempts = 0;
    let gap = false;
    let joined = false;
    let pending: ScanRefresh | undefined;

    const currentToken = () => tokenRef.current ?? initialToken;

    function show(next: LiveStatus) {
      if (!closed) setConnection({ token: currentToken(), status: next });
    }

    function invalidate(reason: ScanRefresh) {
      if (pending !== 'insert') pending = reason;
      if (refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        const next = pending;
        pending = undefined;
        if (!closed && next) refreshRef.current(next);
      }, 250);
    }

    function stopPolling() {
      if (poll !== undefined) window.clearInterval(poll);
      poll = undefined;
    }

    // While Realtime is connected it is the only refresh trigger. When it is
    // not, fall back to visible-tab polling and refresh on tab return.
    function startPolling() {
      if (poll !== undefined || closed) return;
      poll = window.setInterval(() => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
          invalidate('reconnected');
        }
      }, POLL_INTERVAL_MS);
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
      joined = false;
      gap = true;
      show('unavailable');
      startPolling();
      scheduleRetry();
    }

    async function connect(retrying = false) {
      if (closed || !navigator.onLine) return;
      const current = ++generation;
      const active = () => !closed && generation === current;
      joined = false;
      const prior = unsubscribe;
      unsubscribe = undefined;
      if (prior) await prior();
      if (!active()) return;
      if (!retrying) show('connecting');

      try {
        const { createClient } = await import('@supabase/supabase-js');
        if (!active()) return;
        const client = createClient(config().url, config().key, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
        });
        await client.realtime.setAuth(currentToken());
        if (!active()) return;
        const setAuth = (next: string) => client.realtime.setAuth(next);
        setAuthRef.current = setAuth;

        let channel = client.channel(name);
        for (const source of watched) {
          for (const event of source.events) {
            channel = channel.on('postgres_changes', { ...source, event }, () => {
              if (!active() || !joined || !navigator.onLine) return;
              invalidate(event === 'INSERT' && source.table === 'scans' ? 'insert' : 'update');
            });
          }
        }
        unsubscribe = async () => {
          // Each mount owns its own socket, so a retired channel can never
          // race a remount or a StrictMode cleanup. A rotated token is pushed
          // through setAuth in place instead of rebuilding this client.
          if (setAuthRef.current === setAuth) setAuthRef.current = undefined;
          await client.realtime.disconnect().catch(() => undefined);
          void client.removeChannel(channel).catch(() => undefined);
        };
        channel.subscribe((next) => {
          if (!active()) return;
          if (next === 'SUBSCRIBED' && navigator.onLine) {
            joined = true;
            cancelRetry();
            stopPolling();
            attempts = 0;
            show('live');
            if (gap) invalidate('reconnected');
            gap = false;
          } else if (next === 'CHANNEL_ERROR' || next === 'TIMED_OUT' || next === 'CLOSED') {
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
    const becameVisible = () => {
      // Only the disconnected states need a catch-up refresh: a live channel
      // already delivers its own events, so tab return must not re-fetch.
      if (document.visibilityState === 'visible' && navigator.onLine && !joined) {
        invalidate('reconnected');
      }
    };
    window.addEventListener('offline', becameOffline);
    window.addEventListener('online', becameOnline);
    document.addEventListener('visibilitychange', becameVisible);
    if (navigator.onLine) void connect();
    else unavailable();

    return () => {
      closed = true;
      cancelRetry();
      stopPolling();
      setAuthRef.current = undefined;
      window.removeEventListener('offline', becameOffline);
      window.removeEventListener('online', becameOnline);
      document.removeEventListener('visibilitychange', becameVisible);
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      void unsubscribe?.();
    };
  }, [hasToken]);

  // Silent token rotation: push the fresh JWT into the existing socket and
  // mirror it onto the reported status so consumers keep reading 'live'.
  useEffect(() => {
    if (!token) return;
    const setAuth = setAuthRef.current;
    if (!setAuth) return;
    void Promise.resolve(setAuth(token))
      .catch(() => undefined)
      .then(() => {
        setConnection((c) => (c && c.token !== token ? { token, status: c.status } : c));
      });
  }, [token]);

  if (!url || !key || !token) return 'disabled';
  return connection?.token === token ? connection.status : 'connecting';
}

function config() {
  return { url: url ?? '', key: key ?? '' };
}
