import Fastify,{LogController,type FastifyRequest, type FastifyReply} from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { createClient, type SupabaseClient, type Session, type User } from '@supabase/supabase-js';
import { z } from 'zod';
import { type Config } from './config.js';
import * as s from './schemas.js';
import { cairoBoundary,cairoToday,period,plusDay,proofCsv,proofPdf,type ProofRow } from './reports.js';

type Row=Record<string,unknown>;
type ProviderError= {name?:string;code?:string;message?:string;status?:number|string;statusCode?:number|string};
type Role='staff'|'admin';
type Profile={id:string;email:string;name:string;role:Role};
type AuthResult={db:SupabaseClient;profile:Profile};
type QueryFilter={room_id?:string;user_id?:string;staff_id?:string;from?:string;to?:string};

export class HttpError extends Error {
  constructor(public readonly statusCode:number,message:string) {super(message);}
}
const errorNames:Record<number,string>={400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',413:'Payload Too Large',429:'Too Many Requests',500:'Internal Server Error',502:'Bad Gateway',503:'Service Unavailable'};
function upstreamUnavailable(error?:ProviderError|null) {
  return !!error && (Number(error.status)>=500 || Number(error.status)===0 || error.name==='AuthRetryableFetchError');
}
function cleanError(statusCode:number,message:string) {return {statusCode,error:errorNames[statusCode]??'Error',message};}
function parse<T extends z.ZodType>(schema:T,input:unknown):z.output<T> {
  const output=schema.safeParse(input);
  if(!output.success) throw new HttpError(400,output.error.issues.slice(0,3).map(x=>`${x.path.join('.')||'request'}: ${x.message}`).join('; '));
  return output.data;
}
function dbError(error:ProviderError|null|undefined,fallback='The database could not complete the request'):void {
  if(!error) return;
  const raw=error.message??'';
  if(error.code==='42501') throw new HttpError(403,'You do not have permission for this action.');
  if(error.code==='P0002'||error.code==='PGRST116') throw new HttpError(404,raw.includes('QR')?'Invalid or inactive room QR.':'Record not found.');
  if(error.code==='23505') throw new HttpError(409,raw.includes('scheduled cleaning')?'This scheduled cleaning is already confirmed.':raw.includes('already has proof')?'This scan already has proof.':'This record conflicts with an existing record.');
  if(error.code==='22023') {
    const approved=['No assignment is active','Scan timestamp outside','Schedules must be assigned','Invalid proof object path','An invalid checklist','A scan ID is required'];
    throw new HttpError(400,approved.some(x=>raw.startsWith(x))?raw:'The supplied details are invalid.');
  }
  if(['23514','23503','22P02','22007','22008'].includes(error.code??'')) throw new HttpError(400,'The supplied details violate a data rule.');
  if(error.code==='PGRST301' || error.status===401) throw new HttpError(401,'Sign in again.');
  throw new HttpError(502,fallback);
}
function first<T>(data:T|T[]|null):T|null {return Array.isArray(data)?(data[0]??null):data;}
function row<T>(data:T|null):T {if(data==null) throw new HttpError(404,'Record not found.'); return data;}
function isRow(val:unknown):val is Row {return !!val && typeof val==='object' && !Array.isArray(val);}
function rows(data:unknown):Row[] {return Array.isArray(data)?data.filter(isRow):[];}
function jwtToken(req:FastifyRequest) {
  const m=/^Bearer ([A-Za-z0-9_.\-]+)$/i.exec(req.headers.authorization??'');
  if(!m?.[1]) throw new HttpError(401,'Sign in to continue.');
  return m[1];
}
function qrToken(value:string) {
  const raw=value.trim();
  if(!raw.includes('://')) return raw;
  try{return new URL(raw).searchParams.get('token')??raw;}catch{return raw;}
}
function timedLimits(max:number) {return {rateLimit:{max,timeWindow:'1 minute'}};}
function isPhoto(input:Buffer,mime:string) {
  if(input.length<12) return false;
  if(mime==='image/jpeg') return input.subarray(0,3).equals(Buffer.from([255,216,255]));
  if(mime==='image/png') return input.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  return input.toString('ascii',0,4)==='RIFF'&& input.toString('ascii',8,12)==='WEBP';
}

export async function createApp(config:Config, provider?:typeof createClient) {
  const supabase=provider??createClient;
  const app=Fastify({
    logger:{level:config.LOG_LEVEL,redact:['req.headers.authorization','req.headers.cookie','res.headers.set-cookie']},
    bodyLimit:1_048_576,
    logController:new LogController({disableRequestLogging:true}),
  });
  await app.register(cors,{origin:config.CORS_ORIGINS.split(',').map(x=>x.trim()).filter(Boolean),methods:['GET','POST','PATCH','OPTIONS']});
  await app.register(rateLimit,{max:180,timeWindow:'1 minute'});
  app.addHook('onSend',async (req,reply,payload)=>{
    reply.header('x-content-type-options','nosniff');
    if(req.url!=='/health') reply.header('cache-control','no-store');
    return payload;
  });
  app.setNotFoundHandler((_req,reply)=>reply.code(404).send(cleanError(404,'Route not found.')));
  app.setErrorHandler((error,req,reply)=>{
    if(error instanceof HttpError) return reply.code(error.statusCode).send(cleanError(error.statusCode,error.message));
    if(error instanceof RangeError) return reply.code(400).send(cleanError(400,error.message));
    const reported=isRow(error)?Number(error.statusCode):NaN;
    const status=reported>=400 && reported<500 ? reported : 500;
    if(status===500) req.log.error({error},'Unhandled backend error');
    const message=status===500?'Something went wrong.':status===413?'Proof photo is too large.':status===429?'Too many requests; try again later.':'Invalid request.';
    return reply.code(status).send(cleanError(status,message));
  });
  function client(token?:string):SupabaseClient {
    return supabase(config.SUPABASE_URL,config.SUPABASE_PUBLISHABLE_KEY,{
      auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
      global:{...(token?{headers:{Authorization:`Bearer ${token}`}}:{}),fetch:(input,init)=>{
        const limit=AbortSignal.timeout(10_000);
        const signal=init?.signal?AbortSignal.any([init.signal,limit]):limit;
        return fetch(input,{...init,signal});
      }},
    });
  }
  async function readProfile(db:SupabaseClient,user:User):Promise<Profile> {
    const {data,error}=await db.from('profiles').select('id,name,role').eq('id',user.id).maybeSingle();
    dbError(error);
    if(!data) throw new HttpError(403,'This account does not have a cleaning profile.');
    const role:Role = data.role==='admin' && user.app_metadata?.role==='admin'?'admin':'staff';
    return {id:user.id,name:String(data.name),email:user.email??'',role};
  }
  async function requireAuth(req:FastifyRequest,role?:Role):Promise<AuthResult> {
    const token=jwtToken(req);
    const db=client(token);
    const {data,error}=await db.auth.getUser(token);
    if(error || !data.user) {
      if(upstreamUnavailable(error)) throw new HttpError(503,'Authentication service is temporarily unavailable.');
      throw new HttpError(401,'Sign in again.');
    }
    const profile=await readProfile(db,data.user);
    if(role && profile.role!==role) throw new HttpError(403,role==='admin'?'Admin access is required.':'Cleaning staff access is required.');
    return {db,profile};
  }
  async function loginPayload(session:Session) {
    return {access_token:session.access_token,expires_at:session.expires_at??Math.floor(Date.now()/1000)+session.expires_in,
      user:await readProfile(client(session.access_token),session.user)};
  }
  async function signedPhoto(db:SupabaseClient,record:Row):Promise<Row> {
    if(typeof record.photo_url!=='string') return {...record,photo_signed_url:null};
    const result=await db.storage.from('cleaning-proofs').createSignedUrl(record.photo_url,300);
    return {...record,photo_signed_url:result.data?.signedUrl??null};
  }
  async function confirm(db:SupabaseClient,b:s.ScanInput) {
    const {data,error}=await db.rpc('confirm_cleaning_scan',{p_scan_id:b.scan_id,p_qr_token:qrToken(b.qr_token),p_scanned_at:b.scanned_at,p_checklist:b.checklist});
    dbError(error);
    return row(first(data));
  }

  app.get('/health',async(req)=>{parse(s.empty,req.query);return {status:'ok'}});
  app.post('/auth/register',{config:timedLimits(8)},async(req,reply)=>{
    const b=parse(s.register,req.body);
    const {data,error}=await client().auth.signUp({email:b.email,password:b.password,options:{data:{name:b.name}}});
    if(error) {
      if(upstreamUnavailable(error)) throw new HttpError(503,'Registration service is temporarily unavailable.');
      if(Number(error.status)===429) throw new HttpError(429,'Too many registration attempts.');
      throw new HttpError(400,'Unable to register with those details.');
    }
    return reply.code(201).send(data.session ? await loginPayload(data.session) :
      {access_token:null,expires_at:null,user:null,confirmation_required:true});
  });
  app.post('/auth/login',{config:timedLimits(15)},async(req)=>{
    const b=parse(s.login,req.body);
    const {data,error}=await client().auth.signInWithPassword(b);
    if(error || !data.session) {
      if(upstreamUnavailable(error)) throw new HttpError(503,'Authentication service is temporarily unavailable.');
      if(Number(error?.status)===429) throw new HttpError(429,'Too many sign-in attempts.');
      throw new HttpError(401,'Email or password is incorrect, or the email is not confirmed.');
    }
    return loginPayload(data.session);
  });
  app.post('/auth/forgot-password',{config:timedLimits(5)},async(req)=>{
    const b=parse(s.forgot,req.body);
    const {error}=await client().auth.resetPasswordForEmail(b.email,{redirectTo:config.PASSWORD_RESET_REDIRECT});
    if(upstreamUnavailable(error)) throw new HttpError(503,'Password reset is temporarily unavailable.');
    return {message:'If the account exists and can receive email, a reset link is on its way.'};
  });
  app.post('/auth/reset-password',{config:timedLimits(5)},async(req)=>{
    const b=parse(s.reset,req.body);
    const token=jwtToken(req);
    const result=await client(token).auth.getUser(token);
    if(upstreamUnavailable(result.error)) throw new HttpError(503,'Authentication service is temporarily unavailable.');
    if(result.error || !result.data.user) throw new HttpError(401,'This recovery session is no longer valid.');
    // GoTrue accepts a recovery (or current user) access token for a password update.
    const request=await fetch(new URL('/auth/v1/user',config.SUPABASE_URL),{
      method:'PUT',headers:{Authorization:`Bearer ${token}`,apikey:config.SUPABASE_PUBLISHABLE_KEY,'content-type':'application/json'},
      body:JSON.stringify({password:b.password}),signal:AbortSignal.timeout(10_000),
    });
    if(!request.ok) throw new HttpError(request.status>=500?503:400,'Password could not be changed. Request a fresh reset link.');
    return {message:'Password updated.'};
  });
  app.get('/auth/me',async(req)=>{parse(s.empty,req.query);return (await requireAuth(req)).profile;});

  app.get('/rooms/my',async(req)=>{
    parse(s.empty,req.query);
    const {db}=await requireAuth(req,'staff');
    const {data,error}=await db.rpc('cleaning_rooms_my');
    dbError(error);
    return {items:rows(data)};
  });
  app.get('/rooms',async(req)=>{
    parse(s.empty,req.query);
    const {db}=await requireAuth(req,'admin');
    const {data,error}=await db.from('rooms').select('*,schedules:cleaning_schedules(*)').order('floor').order('name');
    dbError(error);return {items:data??[]};
  });
  app.post('/rooms',async(req,reply)=>{
    const b=parse(s.newRoom,req.body);
    const {db}=await requireAuth(req,'admin');
    const {data,error}=await db.from('rooms').insert({name:b.name,floor:b.floor}).select().single();
    dbError(error);
    if(b.is_active===false && data) {
      const changed=await db.rpc('update_cleaning_room',{p_id:data.id,p_active:false});
      dbError(changed.error);
      return reply.code(201).send(row(first(changed.data)));
    }
    return reply.code(201).send(row(data));
  });
  app.patch('/rooms/:id',async(req)=>{
    const {id}=parse(s.idParams,req.params), b=parse(s.roomPatch,req.body);
    const {db}=await requireAuth(req,'admin');
    const {data,error}=await db.rpc('update_cleaning_room',{p_id:id,p_name:b.name,p_floor:b.floor,p_active:b.is_active,p_rotate:b.regenerate_qr??false});
    dbError(error);return row(first(data));
  });
  app.post('/rooms/:id/schedules',async(req,reply)=>{
    const {id}=parse(s.idParams,req.params), b=parse(s.newSchedule,req.body);
    const {db}=await requireAuth(req,'admin');
    const {data,error}=await db.from('cleaning_schedules').insert({...b,room_id:id,weekday:b.weekday??null}).select().single();
    dbError(error);return reply.code(201).send(row(data));
  });
  app.patch('/schedules/:id',async(req)=>{
    const {id}=parse(s.idParams,req.params), b=parse(s.schedulePatch,req.body);
    const {db}=await requireAuth(req,'admin');
    const prior=await db.from('cleaning_schedules').select('assigned_to,frequency,weekday,window_start,window_end,is_active').eq('id',id).single();
    dbError(prior.error);
    const next={...row(prior.data),...b};
    if(b.frequency && b.frequency!=='weekly' && b.weekday===undefined) next.weekday=null;
    const values=parse(s.newSchedule,next);
    const {data,error}=await db.from('cleaning_schedules').update(values).eq('id',id).select().single();
    dbError(error);return row(data);
  });
  app.get('/staff',async(req)=>{
    parse(s.empty,req.query);
    const {db}=await requireAuth(req,'admin');
    const {data,error}=await db.from('profiles').select('id,name,role').eq('role','staff').order('name');
    dbError(error);return {items:data??[]};
  });

  app.post('/scans',async(req)=>{
    const b=parse(s.scan,req.body);
    const {db}=await requireAuth(req,'staff');
    return confirm(db,b);
  });
  app.post('/scans/sync',async(req)=>{
    const batch=parse(s.scanBatch,req.body);
    const {db}=await requireAuth(req,'staff');
    const items=[];
    for(const b of batch.scans) {
      try{items.push({scan_id:b.scan_id,ok:true,scan:await confirm(db,b)});}
      catch(error) {
        if(!(error instanceof HttpError)) throw error;
        items.push({scan_id:b.scan_id,ok:false,error:cleanError(error.statusCode,error.message)});
      }
    }
    return {items};
  });
  app.post('/scans/:id/photo',{bodyLimit:7_100_000,config:timedLimits(30)},async(req)=>{
    const {id}=parse(s.idParams,req.params), b=parse(s.photo,req.body);
    const {db,profile}=await requireAuth(req,'staff');
    const decoded=Buffer.from(b.base64,'base64');
    if(decoded.length>5242880) throw new HttpError(413,'Proof photo must be at most 5 MiB.');
    if(decoded.toString('base64').replace(/=+$/,'')!==b.base64.replace(/=+$/,'') || !isPhoto(decoded,b.mime_type)) {
      throw new HttpError(400,'File bytes do not match the declared image format.');
    }
    const result=await db.from('scans').select('*').eq('id',id).eq('user_id',profile.id).single();
    dbError(result.error);
    const previous=row(result.data);
    if(previous.photo_url) return signedPhoto(db,previous);
    const ext=b.mime_type==='image/jpeg'?'jpg':b.mime_type==='image/png'?'png':'webp';
    const path=`${profile.id}/${id}/proof.${ext}`;
    const upload=await db.storage.from('cleaning-proofs').upload(path,decoded,{contentType:b.mime_type,upsert:false});
    if(upload.error) {
      const info=upload.error as ProviderError;
      if(!['409','Duplicate'].includes(String(info.statusCode??info.code)) && !/already exists/i.test(info.message??'')) {
        throw new HttpError(502,'Photo storage is temporarily unavailable; retry the saved scan.');
      }
    }
    const attachment=await db.rpc('attach_cleaning_photo',{p_scan:id,p_path:path});
    dbError(attachment.error);
    return signedPhoto(db,row(first(attachment.data)));
  });

  async function listScanRows(db:SupabaseClient,q:QueryFilter & {page:number;limit:number},own?:string,withLinks=true) {
    const start=(q.page-1)*q.limit;
    let dataQuery=db.from('scans').select('*,staff:profiles!scans_user_id_fkey(name)',{count:'exact'})
      .order('scanned_at',{ascending:false}).order('id').range(start,start+q.limit-1);
    if(q.room_id) dataQuery=dataQuery.eq('room_id',q.room_id);
    const userId=own??q.user_id??q.staff_id;
    if(userId) dataQuery=dataQuery.eq('user_id',userId);
    if(q.from) dataQuery=dataQuery.gte('scanned_at',cairoBoundary(q.from));
    if(q.to) dataQuery=dataQuery.lt('scanned_at',cairoBoundary(plusDay(q.to,1)));
    const result=await dataQuery;
    dbError(result.error);
    const names=new Map<string,Row>();
    const items=rows(result.data);
    if(items.length) {
      const found=await db.rpc('cleaning_scan_room_names',{p_rooms:[...new Set(items.map(x=>String(x.room_id)))]});
      dbError(found.error);
      for(const match of rows(found.data)) names.set(String(match.room_id),match);
    }
    return {items:await Promise.all(items.map(async item=>{
      const room=names.get(String(item.room_id));
      const {staff, photo_url,...details}=item;
      const shaped={...details,room_name:room?.name??'Room',floor:room?.floor??null,
        staff_name:isRow(staff)?staff.name:'Cleaning staff',has_photo:typeof photo_url==='string'};
      if(!withLinks) return shaped;
      const {photo_url:_path,...safe}=await signedPhoto(db,{...shaped,photo_url});
      return safe;
    })),total:result.count??0,page:q.page,limit:q.limit};
  }
  app.get('/scans/my',async(req)=>{
    const b=parse(s.myFilter,req.query);
    const {db,profile}=await requireAuth(req,'staff');
    return listScanRows(db,b,profile.id);
  });
  app.get('/scans',async(req)=>{
    const b=parse(s.listFilter,req.query);
    const {db}=await requireAuth(req,'admin');
    return listScanRows(db,b);
  });
  app.get('/audit',async(req)=>{
    const q=parse(s.listFilter,req.query);
    const {db}=await requireAuth(req,'admin');
    const start=(q.page-1)*q.limit;
    let query=db.from('audit_log').select('*,actor:profiles!audit_log_actor_id_fkey(name),scan:scans!inner(room_id,user_id,room:rooms(name),staff:profiles!scans_user_id_fkey(name))',{count:'exact'})
      .order('id',{ascending:false}).range(start,start+q.limit-1);
    if(q.from) query=query.gte('created_at',cairoBoundary(q.from));
    if(q.to) query=query.lt('created_at',cairoBoundary(plusDay(q.to,1)));
    if(q.room_id) query=query.eq('scan.room_id',q.room_id);
    if(q.user_id??q.staff_id) query=query.eq('scan.user_id',q.user_id??q.staff_id);
    const result=await query;
    dbError(result.error);
    const items=rows(result.data).map(({scan,actor,...entry})=>{
      const related=isRow(scan)?scan:{};
      const room=isRow(related.room)?related.room:{};
      const staff=isRow(related.staff)?related.staff:{};
      return {...entry,room_id:related.room_id,room_name:room.name??'Room',staff_name:staff.name??'Cleaning staff',
        actor_name:isRow(actor)?actor.name??null:null};
    });
    return {items,total:result.count??0,page:q.page,limit:q.limit};
  });
  app.get('/audit/verify',async(req)=>{
    parse(s.empty,req.query);
    const {db}=await requireAuth(req,'admin');
    const {data,error}=await db.rpc('verify_cleaning_audit');
    dbError(error);return row(data);
  });
  async function occurrenceList(db:SupabaseClient,from:string,to:string) {
    const {data,error}=await db.rpc('cleaning_occurrences',{p_from:from,p_to:to});
    dbError(error);return rows(data);
  }
  app.get('/reports/overdue',async(req)=>{
    const q=parse(s.overdueFilter,req.query);
    const {db}=await requireAuth(req,'admin');
    const [from,to]=period(q.from,q.to), today=cairoToday();
    const items=(await occurrenceList(db,from,to)).filter(x=>x.status==='overdue' &&
      (!q.room_id || x.room_id===q.room_id) && (!(q.user_id??q.staff_id)||x.assigned_to===(q.user_id??q.staff_id)))
      .map(x=>({...x,missed:String(x.occurrence_date)<today}));
    return {items,from,to};
  });
  app.get('/reports/proof',async(req,reply)=>{
    const q=parse(s.proofFilter,req.query);
    const {db}=await requireAuth(req,'admin');
    const [from,to]=period(q.from,q.to);
    const roomResult=await db.from('rooms').select('id,name').eq('id',q.room_id).single();
    dbError(roomResult.error);
    const roomName=String(row(roomResult.data).name);
    const collected:ProofRow[]=[];
    for(let page=1;page<=5;page++) {
      const {items,total}=await listScanRows(db,{...q,from,to,page,limit:100},undefined,false);
      if(total>500) throw new HttpError(400,'Narrow the report dates to export no more than 500 scans at once.');
      for(const entry of items) {
        const x:Row=entry;
        collected.push({id:String(x.id),room_name:roomName,staff_name:String(x.staff_name),scanned_at:String(x.scanned_at),
          synced_at:String(x.synced_at),checklist:x.checklist,has_photo:x.has_photo===true});
      }
      if(collected.length>=total || items.length<100) break;
    }
    reply.header('Content-Disposition',`attachment; filename="cleaning-proof-${from}-to-${to}.${q.format}"`);
    return q.format==='csv'?reply.type('text/csv; charset=utf-8').send(proofCsv(collected)):
      reply.type('application/pdf').send(await proofPdf(collected,roomName,from,to));
  });
  async function summary(req:FastifyRequest,_reply:FastifyReply) {
    const q=parse(s.dashboardFilter,req.query);
    const {db}=await requireAuth(req,'admin');
    const today=q.date??cairoToday();
    const dayRows=await occurrenceList(db,plusDay(today,-6),today);
    const todayRows=dayRows.filter(x=>x.occurrence_date===today);
    const overdue=todayRows.filter(x=>x.status==='overdue');
    const missed=dayRows.filter(x=>x.status==='overdue' && String(x.occurrence_date)<today);
    const activeStaff=new Set(todayRows.
      filter(x=>Date.parse(String(x.window_starts_at))<=Date.now() && Date.parse(String(x.window_ends_at))>Date.now())
      .map(x=>x.assigned_to));
    return {date:today,cleanings_today:todayRows.filter(x=>x.status==='done').length,
      overdue_today:overdue.length,missed_rooms:new Set(missed.map(x=>x.room_id)).size,staff_on_duty:activeStaff.size};
  }
  app.get('/dashboard/summary',summary);
  app.get('/dashboard',summary);
  return app;
}
