import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {parseQR,cleanRoom,dayKey} from '../src/domain';
import {pendingStore,syncPending,type KV} from '../src/queue';
import {ApiError,isRetryable,syncOutcome} from '../src/api';
import {recoveryAccessToken} from '../src/deepLink';
function mem():KV {
  const m=new Map<string,string>();
  return {getItem:async(k)=>m.get(k)??null,setItem:async(k,v)=>{m.set(k,v);},removeItem:async(k)=>{m.delete(k);},getAllKeys:async()=>[...m.keys()]};
}
const id='550e8400-e29b-41d4-a716-446655440000';
const data={scan_id:id,qr_token:'room_token_123456789012',scanned_at:'2026-12-18T10:00:00.000Z'};
const photo={data:'abc',mime:'image/jpeg' as const};
test('actual room QR tokens and app links accepted; unrelated strings and sites rejected',()=>{
  assert.equal(parseQR(data.qr_token),data.qr_token);
  assert.equal(parseQR('cleaningplan://room/'+data.qr_token),data.qr_token);
  assert.equal(parseQR('https://example.com/room/'+data.qr_token),null);
  assert.equal(parseQR('wrong'),null);
  assert.equal(parseQR(''),null);
});
test('pending scans are account-scoped, durable, and idempotently overwritten',async()=>{
  const db=mem();
  await pendingStore(db,'staff-a').save({input:data,photo});
  assert.deepEqual(await pendingStore(db,'staff-b').list(),[]);
  assert.deepEqual(await pendingStore(db,'staff-a').list(),[{input:data,photo}]);
  await pendingStore(db,'staff-a').save({input:data,photo,scanSynced:true});
  assert.equal((await pendingStore(db,'staff-a').list()).length,1);
});
test('request transport error retains the full queue with original UUID and timestamp',async()=>{
  const store=pendingStore(mem(),'staff');
  await store.save({input:data});
  const expected=new ApiError(0,'No connection');
  await assert.rejects(()=>syncPending(store,{sync:async()=>{throw expected;},photo:async()=>{},outcome:syncOutcome,retryable:isRetryable,failure:String}),expected);
  assert.deepEqual(await store.list(),[{input:data}]);
});
test('capture sync and optional proof retry do not create a second cleaning',async()=>{
  const store=pendingStore(mem(),'staff');await store.save({input:data,photo});
  let batches=0,photos=0;
  const options={
    sync:async (items:typeof data[])=>{batches++;assert.deepEqual(items,[data]);return {items:[{scan_id:id,ok:true,scan:{id}}]};},
    photo:async(proofId:string)=>{ assert.equal(proofId,id); if(++photos===1) throw new ApiError(0,'Offline again'); },
    outcome:syncOutcome,retryable:isRetryable,failure:String
  };
  assert.deepEqual(await syncPending(store,options),{synced:0,rejected:0,waiting:1});
  assert.deepEqual(await store.list(),[{input:data,photo,scanSynced:true}]);
  assert.deepEqual(await syncPending(store,options),{synced:1,rejected:0,waiting:0});
  assert.deepEqual(await store.list(),[]);
  assert.equal(batches,1);
  assert.equal(photos,2);
});
test('a permanent server rejection is visible and never replayed as a new scan',async()=>{
  const store=pendingStore(mem(),'staff');await store.save({input:data});
  let count=0;
  const opt={sync:async()=>{count++;return {items:[{scan_id:id,ok:false,error:{statusCode:403,message:'Not assigned'}}]};},photo:async()=>{},outcome:syncOutcome,retryable:isRetryable,failure:String};
  assert.equal((await syncPending(store,opt)).rejected,1);
  assert.equal((await store.list())[0]?.error,'Not assigned');
  await syncPending(store,opt);
  assert.equal(count,1);
});
test('a replay is success and retryable response keeps scan unchanged',()=>{
  assert.deepEqual(syncOutcome({items:[{scan_id:id,ok:true,duplicate:true}]},id),{ok:true,retry:false});
  assert.deepEqual(syncOutcome({items:[{scan_id:id,ok:false,error:{statusCode:503,message:'Unavailable'}}]},id),{ok:false,retry:true,error:'Unavailable'});
  assert.deepEqual(syncOutcome({},id),{ok:false,retry:true});
});
test('Cairo dates and server schedule conversion are explicit',()=>{
  assert.equal(dayKey(new Date('2026-12-17T22:05:00Z')),'2026-12-18');
  assert.equal(cleanRoom({id,room_id:id,name:'Room',floor:2,status:'done',window_ends_at:'2026-12-17T11:00:00Z'})?.window_end,'2026-12-17T11:00:00Z');
  assert.equal(cleanRoom({id,room_id:id,name:'Room',floor:2,status:'done'})?.floor,'2');
});
test('password recovery accepts only exact app URL and recovery access token',()=>{
  assert.equal(recoveryAccessToken('cleaningplan://reset-password#type=recovery&access_token=token'),'token');
  assert.equal(recoveryAccessToken('cleaningplan://reset-password#type=signup&access_token=token'),null);
  assert.equal(recoveryAccessToken('cleaningplan://wrong#type=recovery&access_token=token'),null);
  assert.equal(recoveryAccessToken('https://example.com#type=recovery&access_token=token'),null);
});
test('queue reads pass exactly one argument to storage adapters with callback overloads',async()=>{
  const db=mem();
  const guarded:KV={...db,getItem:async (...args:[string])=>{
    assert.equal(args.length,1,'AsyncStorage optional callback must not receive the map index');
    return db.getItem(args[0]);
  }};
  const store=pendingStore(guarded,'staff');await store.save({input:data});
  assert.deepEqual(await store.list(),[{input:data}]);
});
