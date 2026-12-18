import {useEffect, useState} from 'react';
import {api, ApiError} from './api';
type State<T> = {data?:T; error?:string; pending:boolean};
export function useData<T>(path: string, token: string, refresh: number, onUnauthorized: () => void, enabled = true) {
  const [state, setState] = useState<State<T>>({pending: enabled});
  useEffect(() => {
    if (!enabled) {setState({pending:false});return;}
    const abort = new AbortController();
    setState(s => ({data:s.data, pending:true}));
    api<T>(path, token, {signal:abort.signal}).then(data => setState({data,pending:false})).catch((e: unknown) => {
      if (abort.signal.aborted) return;
      if (e instanceof ApiError && e.status === 401) {onUnauthorized(); return;}
      setState({pending:false,error:e instanceof Error ? e.message : 'Could not load data.'});
    });
    return () => abort.abort();
  }, [path,token,refresh,onUnauthorized,enabled]);
  return state;
}
