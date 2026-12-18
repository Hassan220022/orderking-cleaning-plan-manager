import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { Room, Session } from './domain';
import { dayKey } from './domain';
export const storage=AsyncStorage;
let webSession:Session|null=null;
const TOKEN='cleanplan.session.v1.token';
const INFO='cleanplan.session.v1.info';
export async function loadSession():Promise<Session|null> {
  if(Platform.OS==='web') return webSession;
  const [token,info]=await Promise.all([SecureStore.getItemAsync(TOKEN),SecureStore.getItemAsync(INFO)]);
  if(!token||!info) return null;
  try {return {token,...JSON.parse(info)} as Session;} catch { return null; }
}
export async function saveSession(session:Session|null):Promise<void> {
  if(Platform.OS==='web') { webSession=session; return; }
  if(!session) {
    await Promise.all([SecureStore.deleteItemAsync(TOKEN),SecureStore.deleteItemAsync(INFO)]);
    return;
  }
  const {token,...info}=session;
  await SecureStore.setItemAsync(INFO,JSON.stringify(info));
  try { await SecureStore.setItemAsync(TOKEN,token); }
  catch(error) { await SecureStore.deleteItemAsync(INFO).catch(()=>{}); throw error; }
}
const roomsKey=(user:string)=>`cleanplan:v1:rooms:${user}:${dayKey()}`;
export const cacheRooms=(user:string,rooms:Room[])=>storage.setItem(roomsKey(user),JSON.stringify(rooms));
export async function readRooms(user:string):Promise<Room[]> {
  try {
    const raw=await storage.getItem(roomsKey(user));
    return raw ? JSON.parse(raw) as Room[] : [];
  } catch {return [];}
}
