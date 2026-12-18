import { useEffect, useState } from 'react';
export type LiveStatus = 'disabled' | 'connecting' | 'live' | 'unavailable';
const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
export function useLiveScans(
  token: string | undefined,
  onScan: () => void,
): LiveStatus {
  const [state, setState] = useState<LiveStatus>(
    url && key ? 'connecting' : 'disabled',
  );
  useEffect(() => {
    if (!url || !key || !token) return;
    let closed = false;
    let remove: (() => void) | undefined;
    let timer: number | undefined;
    setState('connecting');
    void (async () => {
      try {
        const { createClient } = await import('@supabase/supabase-js');
        if (closed) return;
        const client = createClient(url, key, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
        });
        await client.realtime.setAuth(token);
        if (closed) return;
        const channel = client
          .channel('cleaning-admin-scan-refresh')
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'scans' },
            () => {
              if (closed || timer !== undefined) return;
              // Invalidate the REST view, never render directly from a change payload.
              timer = window.setTimeout(() => {
                timer = undefined;
                if (!closed) onScan();
              }, 250);
            },
          )
          .subscribe((status) => {
            if (closed) return;
            if (status === 'SUBSCRIBED') setState('live');
            if (
              status === 'CHANNEL_ERROR' ||
              status === 'TIMED_OUT' ||
              status === 'CLOSED'
            )
              setState('unavailable');
          });
        remove = () => {
          void client.removeChannel(channel);
        };
      } catch {
        if (!closed) setState('unavailable');
      }
    })();
    return () => {
      closed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      remove?.();
    };
  }, [token, onScan]);
  return state;
}
