import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {AppState,Platform,Pressable,RefreshControl,ScrollView,StyleSheet,View,useColorScheme} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {StatusBar} from 'expo-status-bar';
import {randomUUID} from 'expo-crypto';
import * as Network from 'expo-network';
import * as Linking from 'expo-linking';
import {Auth} from './src/Auth';
import {HistoryScreen,ProfileScreen,RoomScreen,ScanScreen,type ThemeMode} from './src/Screens';
import {ApiError,api,failure,isRetryable,syncOutcome} from './src/api';
import {parseQR,type Pending,type Photo,type Room,type Scan,type Session} from './src/domain';
import {pendingStore,syncPending} from './src/queue';
import {cacheRooms,loadSession,readRooms,saveSession,storage} from './src/storage';
import {cancelReminders,planReminders,reminderKey,requestReminders} from './src/reminders';
import {Button,Copy,Glyph,Notice,PaletteContext,Skeleton,dayPalette,layout,nightPalette,usePalette,type Icon} from './src/ui';
import {recoveryAccessToken} from './src/deepLink';
type Tab='rooms'|'scan'|'history'|'profile';
const tabs:ReadonlyArray<{id:Tab;label:string;icon:Icon;test:string}>=[
  {id:'rooms',label:'Rooms',icon:'business-outline',test:'rooms-tab'},
  {id:'scan',label:'Scan',icon:'scan-outline',test:'scan-tab'},
  {id:'history',label:'History',icon:'time-outline',test:'scan-history-tab'},
  {id:'profile',label:'Profile',icon:'person-circle-outline',test:'profile-tab'}
];
const themeKey='cleanplan:v1:theme';
function onlineFrom(x:Network.NetworkState) {
  if(Platform.OS==='web'&&typeof navigator!=='undefined') return navigator.onLine;
  return x.isConnected!==false&&x.isInternetReachable!==false;
}
function Workspace({session,signOut,theme,onTheme}:{session:Session;signOut:(reason?:string)=>void;theme:ThemeMode;onTheme:(x:ThemeMode)=>void}) {
  const p=usePalette();const [tab,setTab]=useState<Tab>('rooms');
  const [rooms,setRooms]=useState<Room[]>([]),[roomsLoading,setRoomsLoading]=useState(true),[roomsError,setRoomsError]=useState('');
  const [history,setHistory]=useState<Scan[]>([]),[histLoading,setHistLoading]=useState(false),[histError,setHistError]=useState(''),[histMore,setHistMore]=useState(false),[page,setPage]=useState(1);
  const [online,setOnline]=useState(Platform.OS==='web'&&typeof navigator!=='undefined'?navigator.onLine:true);
  const [pending,setPending]=useState<Pending[]>([]),[syncing,setSyncing]=useState(false),[syncMessage,setSyncMessage]=useState('');
  const [rawToken,setToken]=useState<string|null>(null),[invalid,setInvalid]=useState(false),[lastSaved,setLastSaved]=useState(''),[scanErr,setScanErr]=useState(''),[scanBusy,setScanBusy]=useState(false),[scanKey,setScanKey]=useState(0);
  const [reminders,setReminders]=useState(false),[setting,setSetting]=useState(false),[prefsError,setPrefsError]=useState('');
  const scanIdentity=useRef<{scan_id:string;scanned_at:string}|null>(null);
  const syncLock=useRef(false), confirmLock=useRef(false), mounted=useRef(true), roomSeq=useRef(0), histSeq=useRef(0);
  const store=useMemo(()=>pendingStore(storage,session.profile.id),[session.profile.id]);
  const live=useCallback(()=>mounted.current&&Date.now()<session.expiresAt,[session.expiresAt]);
  const expired=useCallback((err:unknown)=>{
    if(err instanceof ApiError&&err.status===401){signOut('Your session expired. Sign in again to sync saved scans.');return true;}
    return false;
  },[signOut]);
  const reloadQueue=useCallback(async()=>{const list=await store.list();if(mounted.current)setPending(list);},[store]);
  const refreshRooms=useCallback(async()=>{
    const version=++roomSeq.current;
    setRoomsLoading(true);setRoomsError('');
    try {
      const result=await api.rooms(session.token);
      if(version!==roomSeq.current||!live())return;
      setRooms(result);void cacheRooms(session.profile.id,result).catch(()=>{});void planReminders(session.profile.id,result).catch(()=>{});
    } catch(err) {
      if(!expired(err)&&live()&&version===roomSeq.current) setRoomsError(isRetryable(err)?'Can’t refresh rooms. Previously loaded rooms are shown if available.':failure(err));
    } finally { if(mounted.current&&version===roomSeq.current)setRoomsLoading(false); }
  },[session.token,session.profile.id,expired,live]);
  const refreshHistory=useCallback(async(index=1)=>{
    const version=++histSeq.current;
    setHistLoading(true);setHistError('');
    try {
      const result=await api.history(session.token,index);
      if(version!==histSeq.current||!live())return;
      setHistory(previous=>index===1?result.rows:[...new Map([...previous,...result.rows].map(x=>[x.id,x])).values()]);
      setPage(index);setHistMore(result.more);
    } catch(err){if(!expired(err)&&live()&&version===histSeq.current)setHistError(failure(err));}
    finally {if(mounted.current&&version===histSeq.current)setHistLoading(false);}
  },[session.token,expired,live]);
  const sendPending=useCallback(async()=>{
    if(!live()||syncLock.current||(Platform.OS==='web'&&typeof navigator!=='undefined'&&!navigator.onLine))return;
    syncLock.current=true;setSyncing(true);setSyncMessage('');
    try {
      const result=await syncPending(store,{
        sync:input=>api.sync(session.token,input),
        photo:async(id,photo)=>{try{return await api.photo(session.token,id,photo);}catch(e){if(expired(e))return Promise.reject(new ApiError(0,'Sign in again to sync proof.'));throw e;}},
        outcome:syncOutcome,retryable:isRetryable,failure,shouldContinue:live
      });
      if(result.synced>0||result.rejected>0) {
        void refreshRooms();void refreshHistory();
        if(result.synced>0)setLastSaved(result.synced===1?'Cleaning synced and saved to history.':`${result.synced} cleanings synced and saved to history.`);
        if(result.rejected>0)setSyncMessage('A scan or proof upload was rejected. Open History for details.');
      }
    } catch(e) {if(!expired(e)&&!isRetryable(e)&&live())setSyncMessage(failure(e));}
    finally {syncLock.current=false;if(mounted.current){setSyncing(false);void reloadQueue().catch(()=>{});}}
  },[live,store,session.token,expired,refreshRooms,refreshHistory,reloadQueue]);
  useEffect(()=>{
    mounted.current=true;
    void readRooms(session.profile.id).then(x=>{if(roomSeq.current===0&&mounted.current)setRooms(x);}).finally(()=>{if(mounted.current)void refreshRooms();});
    void reloadQueue().catch(()=>{if(mounted.current)setSyncMessage('Could not open the local scan queue.');});
    void storage.getItem(reminderKey(session.profile.id)).then(x=>{if(mounted.current)setReminders(x==='on');}).catch(()=>{});
    return ()=>{mounted.current=false;};
  },[session.profile.id,reloadQueue,refreshRooms]);
  useEffect(()=>{
    void Network.getNetworkStateAsync().then(x=>setOnline(onlineFrom(x))).catch(()=>{});
    const network=Network.addNetworkStateListener(x=>setOnline(onlineFrom(x)));
    const listener=AppState.addEventListener('change',state=>{
      if(state==='active') {
        if(!live()) signOut('Your session expired. Sign in again to sync saved scans.');
        else {void Network.getNetworkStateAsync().then(x=>setOnline(onlineFrom(x))).catch(()=>{});void sendPending();}
      }
    });
    const onWeb=()=>{if(typeof navigator!=='undefined')setOnline(navigator.onLine);};
    const webPoll=Platform.OS==='web'&&typeof window!=='undefined'?setInterval(onWeb,2000):null;
    if(Platform.OS==='web'&&typeof window!=='undefined'){window.addEventListener('online',onWeb);window.addEventListener('offline',onWeb);}
    return ()=>{
      network.remove();listener.remove();if(webPoll!==null)clearInterval(webPoll);
      if(Platform.OS==='web'&&typeof window!=='undefined'){window.removeEventListener('online',onWeb);window.removeEventListener('offline',onWeb);}
    };
  },[live,sendPending,signOut]);
  useEffect(()=>{
    if(!online)return;
    void sendPending();const timer=setInterval(()=>{void sendPending();},14000);
    return ()=>clearInterval(timer);
  },[online,sendPending]);
  useEffect(()=>{if(tab==='history')void refreshHistory();},[tab,refreshHistory]);
  const clearScan=()=>{scanIdentity.current=null;setToken(null);setInvalid(false);setScanErr('');setScanKey(k=>k+1);};
  const navigate=(next:Tab)=>{if(next!==tab&&next!=='scan')clearScan();setTab(next);};
  const onRead=(read:string)=>{
    setLastSaved('');setScanErr('');
    const token=parseQR(read);
    scanIdentity.current=token?{scan_id:randomUUID(),scanned_at:new Date().toISOString()}:null;
    setInvalid(!token);setToken(token);
  };
  async function confirm(checklist:Record<string,boolean>,photo?:Photo) {
    if(!rawToken||!scanIdentity.current||!live()||confirmLock.current)return;
    confirmLock.current=true;setScanBusy(true);setScanErr('');
    try {
      const input={...scanIdentity.current,qr_token:rawToken,...(Object.keys(checklist).length?{checklist}:{})};
      const item={input,...photo?{photo}:{}};
      await store.save(item);
      if(mounted.current)setPending(previous=>[...previous.filter(p=>p.input.scan_id!==input.scan_id),item]);
      void reloadQueue().catch(()=>{});
      clearScan();setLastSaved('Scan saved on this device · pending sync.');
      if(online)void sendPending();
    } catch(e) {setScanErr(`Could not save locally. Keep this screen open and try again. ${failure(e)}`);}
    finally {confirmLock.current=false;if(mounted.current)setScanBusy(false);}
  }
  async function toggleReminders(){
    setSetting(true);setPrefsError('');
    try {
      if(reminders){await storage.setItem(reminderKey(session.profile.id),'off');await cancelReminders(session.profile.id);setReminders(false);}
      else {
        if(!await requestReminders()) {setPrefsError('Enable notifications in your device Settings before turning on reminders.');return;}
        await storage.setItem(reminderKey(session.profile.id),'on');await planReminders(session.profile.id,rooms);setReminders(true);
      }
    } catch(e){setPrefsError(failure(e));}finally{setSetting(false);}
  }
  const count=pending.filter(x=>!x.error).length;
  return <>
    <View style={[appStyles.header,{backgroundColor:p.surface,borderBottomColor:p.line}]}>
      <View style={layout.row}>
        <View style={[layout.iconBox,{backgroundColor:p.accent}]}><Glyph name="scan-outline" color={p.accentInk}/></View>
        <View style={{flex:1}}><Copy kind="section">Cleaning Plan</Copy><Copy kind="small" color={p.faint}>STAFF WORKSPACE</Copy></View>
        <View style={{alignItems:'flex-end',gap:3}}>
          <View style={{flexDirection:'row',gap:4,alignItems:'center'}}><View style={{width:7,height:7,borderRadius:5,backgroundColor:online?p.good:p.warn}}/><Copy kind="small" color={online?p.good:p.warn}>{online?'Online':'Offline'}</Copy></View>
          <View testID="scan-pending-count"><Copy kind="small" color={count?p.warn:p.faint}>{count} {count===1?'scan':'scans'} pending sync</Copy></View>
        </View>
      </View>
    </View>
    <ScrollView key={tab} keyboardShouldPersistTaps="handled" style={{flex:1}} contentContainerStyle={[layout.page,{paddingTop:14}]} refreshControl={tab==='rooms'||tab==='history'?<RefreshControl refreshing={tab==='rooms'?roomsLoading:histLoading} onRefresh={()=>{if(tab==='rooms')void refreshRooms();else void refreshHistory();}} tintColor={p.brand}/>:undefined}>
      {syncMessage?<Notice message={syncMessage} tone="bad"/>:null}
      {tab==='rooms'?<RoomScreen rooms={rooms} loading={roomsLoading} error={roomsError} refresh={()=>{void refreshRooms();}} scan={()=>navigate('scan')}/>:null}
      {tab==='scan'?<ScanScreen key={scanKey} read={onRead} token={rawToken} invalid={invalid} reset={clearScan} confirm={(list,photo)=>{void confirm(list,photo);}} busy={scanBusy} error={scanErr} online={online} lastSaved={lastSaved}/>:null}
      {tab==='history'?<HistoryScreen history={history} pending={pending} loading={histLoading} more={histMore} error={histError} refresh={()=>{void refreshHistory();}} next={()=>{void refreshHistory(page+1);}} sync={()=>{void sendPending();}} syncing={syncing} onRemove={id=>{void store.remove(id).then(reloadQueue).catch(e=>setSyncMessage(failure(e)));}}/>:null}
      {tab==='profile'?<ProfileScreen session={session} theme={theme} onTheme={onTheme} reminders={reminders} onReminders={()=>{void toggleReminders();}} onSignOut={()=>{void cancelReminders(session.profile.id).catch(()=>{});signOut();}} online={online} setting={setting} error={prefsError}/>:null}
    </ScrollView>
    <View accessibilityLabel="Navigation" style={[appStyles.nav,{backgroundColor:p.surface,borderTopColor:p.line}]}>
      {tabs.map(t=><Pressable key={t.id} accessibilityRole="tab" accessibilityState={{selected:tab===t.id}} accessibilityLabel={t.label} testID={t.test} onPress={()=>navigate(t.id)} style={appStyles.navTab}>
        <View style={[appStyles.navIcon,{backgroundColor:tab===t.id?p.surface2:'transparent'}]}><Glyph name={t.icon} color={tab===t.id?p.brand:p.faint} size={22}/></View>
        <Copy kind="small" color={tab===t.id?p.brand:p.faint}>{t.label}</Copy>
      </Pressable>)}
    </View>
  </>;
}
export default function App(){
  const system=useColorScheme();const [theme,setTheme]=useState<ThemeMode>('system');
  const [session,setSession]=useState<Session|null>(null),[boot,setBoot]=useState(true),[recovery,setRecovery]=useState<string|null>(null),[notice,setNotice]=useState('');
  const dark=theme==='dark'||(theme==='system'&&system==='dark');const p=dark?nightPalette:dayPalette;
  const signOut=useCallback((reason?:string)=>{setSession(null);setNotice(reason??'');void saveSession(null).catch(()=>{});},[]);
  const onAuth=useCallback(async(s:Session)=>{await saveSession(s);setRecovery(null);setNotice('');setSession(s);},[]);
  const onTheme=useCallback((x:ThemeMode)=>{setTheme(x);void storage.setItem(themeKey,x).catch(()=>{});},[]);
  useEffect(()=>{
    let mounted=true;
    void Promise.all([loadSession(),storage.getItem(themeKey)]).then(([s,x])=>{
      if(!mounted)return;
      if(s&&s.expiresAt>Date.now())setSession(s);
      else if(s)signOut('Your session expired. Please sign in again.');
      if(x==='light'||x==='dark'||x==='system')setTheme(x);
    }).catch(()=>{if(mounted)setNotice('Could not restore the saved session. Please sign in.');}).finally(()=>{if(mounted)setBoot(false);});
    const onLink=(url:string|null)=>{const token=recoveryAccessToken(url);if(token&&mounted){signOut();setRecovery(token);}};
    void Linking.getInitialURL().then(onLink).catch(()=>{});
    const sub=Linking.addEventListener('url',({url})=>onLink(url));
    return()=>{mounted=false;sub.remove();};
  },[signOut]);
  useEffect(()=>{
    if(!session)return;
    const timer=setTimeout(()=>signOut('Your session expired. Sign in again to sync saved scans.'),Math.max(0,session.expiresAt-Date.now()));
    return()=>clearTimeout(timer);
  },[session,signOut]);
  return <SafeAreaProvider style={{backgroundColor:p.background}}>
    <PaletteContext.Provider value={p}>
      <StatusBar style={dark?'light':'dark'}/>
      <SafeAreaView style={[appStyles.shell,{backgroundColor:p.background}]} edges={['top','bottom']}>
        {boot?<View style={{padding:18,marginTop:50}}><Copy kind="title">Cleaning Plan Manager</Copy><Skeleton/></View>:
          session&&!recovery?<Workspace key={session.profile.id} session={session} signOut={signOut} theme={theme} onTheme={onTheme}/>:
          <Auth onAuth={onAuth} recovery={recovery} notice={notice} onCloseRecovery={()=>setRecovery(null)}/>}
      </SafeAreaView>
    </PaletteContext.Provider>
  </SafeAreaProvider>;
}
const appStyles=StyleSheet.create({
  shell:{width:'100%',maxWidth:470,alignSelf:'center',flex:1},
  header:{borderBottomWidth:1,paddingHorizontal:15,paddingVertical:8},
  nav:{flexDirection:'row',justifyContent:'space-evenly',borderTopWidth:1,paddingHorizontal:7,paddingVertical:4},
  navTab:{flex:1,alignItems:'center',justifyContent:'center',minHeight:47,gap:2},
  navIcon:{borderRadius:15,width:47,height:26,justifyContent:'center',alignItems:'center'}
});
