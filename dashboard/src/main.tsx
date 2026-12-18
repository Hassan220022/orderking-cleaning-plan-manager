import {StrictMode,useCallback,useEffect,useState} from 'react';
import type {FormEvent, ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowDownRight, ArrowRight, BadgeCheck, Building2, CheckCircle2, ChevronDown, ClipboardCheck, Clock3, Fingerprint, LayoutGrid, LogOut, Moon, QrCode, RefreshCw, ShieldCheck, Sun, Users, Warehouse} from 'lucide-react';
import {api, ApiError, list, query} from './api';
import type {List, Miss, Scan, Staff, Summary} from './api';
import {useData} from './hooks';
import {RoomsPage} from './rooms';
import type {PageProps} from './rooms';
import {OverdueTable, ProofPage} from './proof';
import {Badge, Busy, Field, Intro, Notice, Panel, Placeholder, Spinner, formValues} from './ui';
import {cairoDate, dateLabel, timestamp} from './time';
import {useLiveScans} from './realtime';
import './style.css';

type Page = 'overview'|'rooms'|'proof';
type Session = {token:string; user:Staff; expires:number};
type AuthResponse = {access_token:string; expires_at:number; user:Staff};
type Theme = 'light'|'dark';
const nav = [
  {id:'overview',label:'Overview',icon:LayoutGrid},
  {id:'rooms',label:'Rooms & schedules',icon:Building2},
  {id:'proof',label:'Proof trail',icon:Fingerprint},
] as const;
const validPage = ():Page => ['overview','rooms','proof'].includes(window.location.hash.slice(1))?window.location.hash.slice(1) as Page:'overview';
function Brand({sub = 'OPERATIONS CONSOLE'}: {sub?:string}) {
  return <div className="brand flex items-center gap-3"><div className="brand-mark"><QrCode size={23} strokeWidth={2.35}/></div><div><strong>Cleaning Plan</strong><small>{sub}</small></div></div>;
}
function App() {
  const [session,setSession] = useState<Session>();
  const [page,setPage] = useState<Page>(validPage);
  const [message,setMessage] = useState<{text:string;error:boolean}>();
  const [theme,setTheme] = useState<Theme>(()=>{try {return localStorage.getItem('cleaning-plan-theme')==='dark'?'dark':'light';}catch{return 'light';}});
  useEffect(()=>{document.documentElement.dataset.theme=theme;try{localStorage.setItem('cleaning-plan-theme',theme);}catch{/* private storage */}},[theme]);
  const notify=useCallback((text:string,error=false)=>setMessage({text,error}),[]);
  const dismiss=useCallback(()=>setMessage(undefined),[]);
  const logout=useCallback(()=>{setSession(undefined);notify('You have signed out.');},[notify]);
  const unauthorized=useCallback(()=>{setSession(undefined);notify('Your session expired. Please sign in again.',true);},[notify]);
  useEffect(()=>{
    const onHash=()=>setPage(validPage());window.addEventListener('hashchange',onHash);return()=>window.removeEventListener('hashchange',onHash);
  },[]);
  useEffect(()=>{
    if(!session?.expires)return;
    const wait=session.expires*1000-Date.now();
    if(wait<=0){unauthorized();return;}
    const id=window.setTimeout(unauthorized,Math.min(wait,2_147_000_000));return()=>window.clearTimeout(id);
  },[session,unauthorized]);
  function navigate(next:Page) {setPage(next);window.location.hash=next;}
  const themeSwitch=<button className="icon-button theme" type="button" title="Toggle color theme" aria-label={theme==='light'?'Use dark theme':'Use light theme'} onClick={()=>setTheme(p=>p==='light'?'dark':'light')}>{theme==='light'?<Moon size={17}/>:<Sun size={17}/>}</button>;
  const props=session?{token:session.token,onUnauthorized:unauthorized,notify}:undefined;
  return <>
    {session && props ? <div className="app-shell">
      <aside className="sidebar">
        <Brand/>
        <p className="side-label">WORKSPACE</p>
        <nav aria-label="Dashboard" className="flex flex-col gap-1.5">{nav.map(({id,label,icon:Icon})=><button type="button" key={id}
          data-testid={'nav-'+id} className={'nav-link '+(page===id?'active':'')} aria-current={page===id?'page':undefined} onClick={()=>navigate(id)}><Icon size={19}/><span>{label}</span>{page===id&&<ChevronDown className="nav-indicator" size={15}/>}</button>)}</nav>
        <div className="sidebar-foot">
          <div className="workspace-tag flex items-center gap-2"><Warehouse size={17}/><span><strong>Facilities</strong><small>OrderKing workspace</small></span></div>
          <div className="flex items-center justify-between gap-2"><p className="side-note"><span/> Admin console</p>{themeSwitch}</div>
        </div>
      </aside>
      <main className="main min-w-0">
        <header className="topbar flex items-center justify-between gap-4">
          <div className="top-left flex items-center gap-2"><span>Facilities</span><span aria-hidden="true">/</span><strong>{nav.find(n=>n.id===page)?.label}</strong></div>
          <div className="flex items-center gap-2.5"><span className="top-date"><Clock3 size={15}/> Cairo time</span><div className="identity"><div className="avatar">{session.user.name.slice(0,2).toUpperCase()}</div><span><strong>{session.user.name}</strong><small>Administrator</small></span></div>
          <button className="icon-button" aria-label="Sign out" onClick={logout} title="Sign out"><LogOut size={17}/></button></div>
        </header>
        <div className="workspace">{page==='overview'?<Overview {...props} navigate={navigate}/>:page==='rooms'?<RoomsPage {...props}/>:<ProofPage {...props}/>}</div>
      </main>
    </div> : <Login ready={setSession} themeSwitch={themeSwitch}/>}
    {message && <Notice text={message.text} error={message.error} dismiss={dismiss}/>}
  </>;
}
function Login({ready,themeSwitch}: {ready:(session:Session)=>void;themeSwitch:ReactNode}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  async function submit(e:FormEvent<HTMLFormElement>) {
    const f=formValues(e);setBusy(true);setError('');
    try {
      const data=await api<AuthResponse>('/auth/login',undefined,{method:'POST',body:{email:String(f.get('email')).trim(),password:String(f.get('password'))}});
      if(!data.access_token) throw new Error('Sign-in did not return an access token.');
      const user=await api<Staff>('/auth/me',data.access_token);
      if(user.role!=='admin') throw new ApiError(403,'This console is for administrators. Cleaning staff should use the mobile app.');
      ready({token:data.access_token,user,expires:data.expires_at});
    } catch(e) {setError(e instanceof Error?e.message:'Could not sign in.');}
    finally {setBusy(false);}
  }
  return <main className="login-page">
    <div className="login-brand flex items-center justify-between"><Brand/>{themeSwitch}</div>
    <div className="login-grid">
      <section className="login-hero">
        <div className="eyebrow">ORDERKING / FACILITIES</div>
        <h1>Every room,<br/>accounted for.</h1>
        <p>Plan cleaning windows, see what staff really scanned, and keep proof ready for review.</p>
        <div className="hero-detail" aria-hidden="true"><QrCode size={104}/><span>01 / ROOM CHECK-IN</span></div>
      </section>
      <section className="login-card">
        <span className="room-icon"><ShieldCheck size={22}/></span><p className="eyebrow">ADMIN WORKSPACE</p><h2>Sign in</h2>
        <p className="sub">Use the administrator account for this cleaning workspace.</p>
        <form className="form-stack" onSubmit={submit}>
          <Field label="Email address"><input name="email" data-testid="admin-email" type="email" autoComplete="username" placeholder="admin@example.com" required/></Field>
          <Field label="Password"><input name="password" data-testid="admin-password" type="password" autoComplete="current-password" placeholder="Enter your password" required/></Field>
          {error && <p role="alert" className="error-color">{error}</p>}
          <button className="button primary sign-in" data-testid="admin-login" disabled={busy}>{busy?<Spinner/>:<ArrowRight size={17}/>} {busy?'Signing in…':'Sign in'}</button>
        </form>
        <p className="login-note"><ShieldCheck size={15}/> The API verifies your administrator role.</p>
      </section>
    </div>
  </main>;
}
function Overview({token,onUnauthorized,notify,navigate}: PageProps & {navigate:(page:Page)=>void}) {
  const [refresh,setRefresh]=useState(0);
  const today = cairoDate();
  const stats=useData<Summary>('/dashboard/summary',token,refresh,onUnauthorized);
  const scans=useData<List<Scan>>('/scans'+query({from:today,to:today,page:1,limit:8}),token,refresh,onUnauthorized);
  const overdue=useData<List<Miss>>('/reports/overdue'+query({from:today,to:today}),token,refresh,onUnauthorized);
  const invalidate=useCallback(()=>setRefresh(n=>n+1),[]);
  const live=useLiveScans(token,invalidate);
  const refreshAll=()=>{invalidate();notify('Refreshing dashboard.');};
  const rows=scans.data?list(scans.data):[];
  const misses=overdue.data?list(overdue.data):[];
  const cards = [
    {title:'Cleanings today', value:stats.data?.cleanings_today, label:'Confirmed QR scans',icon:ClipboardCheck,tone:'green'},
    {title:'Overdue today', value:stats.data?.overdue_today, label:stats.data ? stats.data.missed_rooms+' rooms missed on earlier days this week' : 'Rooms with overdue windows',icon:ArrowDownRight,tone:'gold'},
    {title:'Staff on duty', value:stats.data?.staff_on_duty, label:'Staff assigned today',icon:Users,tone:'blue'},
  ];
  return <>
    <Intro eyebrow={'Daily operations / '+dateLabel()} title="Cleaning overview" text="See today’s room activity and review scans as they sync."
      actions={<><button className="button secondary" onClick={refreshAll}><RefreshCw size={17}/> Refresh</button>
      <button className="button primary" onClick={()=>navigate('proof')}><Fingerprint size={17}/> Open proof trail</button></>}/>
    {stats.error ? <Panel title="Today’s metrics"><Placeholder title="Metrics unavailable" text={stats.error} error retry={refreshAll}/></Panel> :
    <div className="metric-grid grid gap-4 md:grid-cols-3">{cards.map(({title,value,label,icon:Icon,tone})=><section className="metric" key={title}>
      <div className="flex items-center justify-between gap-2"><p>{title}</p><span className={'metric-icon '+tone}><Icon size={22}/></span></div>
      <div className="metric-number">{stats.pending?<span className="skeleton number"/>:value?.toLocaleString()??'—'}</div><small>{label}</small>
    </section>)}</div>}
    <div className="grid gap-5 xl:grid-cols-[1.25fr_1fr]">
      <Panel title="Recent cleanings" caption="Latest room scans received today." action={<div className="flex items-center gap-3">{live!=='disabled'&&<Badge label={live==='live'?'Live':live==='connecting'?'Connecting':'Manual refresh'} tone={live==='live'?'good':'quiet'}/>}<button className="text-button" onClick={()=>navigate('proof')}>All evidence <ArrowRight size={15}/></button></div>}>
        {scans.error?<Placeholder title="Scans unavailable" text={scans.error} error retry={refreshAll}/>:scans.pending?<Busy/>:rows.length ? <div className="table-wrap">
          <table><thead><tr><th>Room</th><th>Staff</th><th>Scanned at</th><th>Status</th></tr></thead><tbody>
            {rows.map(s=><tr key={s.id}><td><strong>{s.room_name??'Room'}</strong><small className="mono">{s.id.slice(0,8)}</small></td><td>{s.staff_name??'—'}</td><td>{timestamp(s.scanned_at)}</td><td><Badge label="Confirmed" tone="good"/></td></tr>)}
          </tbody></table></div>:<Placeholder title="No scans yet today" text="Confirmed cleanings appear after a staff device syncs."/>}
      </Panel>
      <Panel title="Overdue windows" caption="Rooms needing a follow-up." action={<span className="count-pill">{misses.length} open</span>}>
        {overdue.error?<Placeholder title="Overdue list unavailable" text={overdue.error} error retry={refreshAll}/>:overdue.pending?<Busy/>:misses.length?<OverdueTable entries={misses}/>:<div className="empty"><CheckCircle2 className="good-text" size={25}/><strong>Nothing overdue today</strong><p>All relevant windows are covered or still open.</p></div>}
      </Panel>
    </div>
    <div className="hint flex items-center gap-2"><BadgeCheck size={17}/> Reports record scan and sync time separately so offline work remains traceable.</div>
  </>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>);
