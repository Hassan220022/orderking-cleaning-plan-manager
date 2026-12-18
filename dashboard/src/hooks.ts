import { useEffect, useState } from 'react';
import { api, isUnauthorized } from './api';

type State<T> = { data?: T; error?: string; pending: boolean };
export function useData<T>(
  path: string,
  token: string,
  refresh: number,
  onUnauthorized: () => void,
  enabled = true,
) {
  const [state, setState] = useState<State<T>>({ pending: enabled });
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh is a caller-controlled reload counter
  useEffect(() => {
    if (!enabled) {
      setState({ pending: false });
      return;
    }
    const abort = new AbortController();
    setState((s) => ({ data: s.data, pending: true }));
    api<T>(path, token, { signal: abort.signal })
      .then((data) => {
        if (!abort.signal.aborted) setState({ data, pending: false });
      })
      .catch((e: unknown) => {
        if (abort.signal.aborted) return;
        if (isUnauthorized(e)) {
          onUnauthorized();
          return;
        }
        setState((s) => ({
          data: s.data,
          pending: false,
          error: e instanceof Error ? e.message : 'Could not load data.',
        }));
      });
    return () => abort.abort();
  }, [path, token, refresh, onUnauthorized, enabled]);
  return state;
}
