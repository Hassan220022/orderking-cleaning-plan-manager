import type { Pending, Photo, ScanInput } from './domain';
export interface KV {
  getItem(key:string):Promise<string|null>;
  setItem(key:string,value:string):Promise<void>;
  removeItem(key:string):Promise<void>;
  getAllKeys():Promise<readonly string[]>;
}
const prefix=(user:string)=>`cleanplan:v1:queue:${encodeURIComponent(user)}:`;
export function pendingStore(kv:KV,user:string) {
  const key=(id:string)=>prefix(user)+id;
  return {
    async list():Promise<Pending[]> {
      const items=await Promise.all((await kv.getAllKeys()).filter(k=>k.startsWith(prefix(user))).map(key=>kv.getItem(key)));
      return items.flatMap(item=>{
        if (!item) return [];
        try { const value=JSON.parse(item) as Pending; return value?.input?.scan_id ? [value] : []; }
        catch { return []; }
      }).sort((a,b)=>a.input.scanned_at.localeCompare(b.input.scanned_at));
    },
    save:(p:Pending)=>kv.setItem(key(p.input.scan_id),JSON.stringify(p)),
    remove:(id:string)=>kv.removeItem(key(id))
  };
}
export interface SyncIO {
  sync(scans:ScanInput[]):Promise<unknown>;
  photo(id:string,photo:Photo):Promise<unknown>;
  outcome(response:unknown,id:string):{ok:boolean;retry:boolean;error?:string};
  retryable(error:unknown):boolean;
  failure(error:unknown):string;
  shouldContinue?:()=>boolean;
}
export async function syncPending(store: ReturnType<typeof pendingStore>, io:SyncIO) {
  const result={synced:0,rejected:0,waiting:0};
  const items=(await store.list()).filter(i=>!i.error);
  const scans=items.filter(i=>!i.scanSynced);
  for(let i=0;i<scans.length;i+=20) {
    if(io.shouldContinue?.()===false) return result;
    const batch=scans.slice(i,i+20);
    const body=await io.sync(batch.map(p=>p.input));
    for (const p of batch) {
      const state=io.outcome(body,p.input.scan_id);
      if (!state.ok) {
        if (!state.retry) {await store.save({...p,error:state.error??'Scan rejected by the server.'}); result.rejected++;}
        else result.waiting++;
        continue;
      }
      if (!p.photo) { await store.remove(p.input.scan_id); result.synced++; }
      else await store.save({...p,scanSynced:true});
    }
  }
  for (const p of await store.list()) {
    if(io.shouldContinue?.()===false) return result;
    if (!p.scanSynced||!p.photo||p.error) continue;
    try { await io.photo(p.input.scan_id,p.photo); await store.remove(p.input.scan_id); result.synced++; }
    catch(error) {
      if (io.retryable(error)) result.waiting++;
      else { await store.save({...p,error:`Cleaning synced, proof photo not accepted: ${io.failure(error)}`}); result.rejected++; }
    }
  }
  return result;
}
