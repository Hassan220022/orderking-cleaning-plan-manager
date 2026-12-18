import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import type {Room} from './domain';
import AsyncStorage from '@react-native-async-storage/async-storage';
export const reminderKey=(id:string)=>`cleanplan:v1:reminders:${id}`;
const jobKey=(id:string)=>`cleanplan:v1:notificationIds:${id}`;
const channelId='cleaning-overdue';
if(Platform.OS!=='web') Notifications.setNotificationHandler({
  handleNotification:async()=>({shouldShowBanner:true,shouldShowList:true,shouldPlaySound:false,shouldSetBadge:false})
});
export async function requestReminders() {
  if(Platform.OS==='web') return false;
  if(Platform.OS==='android') await Notifications.setNotificationChannelAsync(channelId,{name:'Overdue rooms',importance:Notifications.AndroidImportance.DEFAULT});
  const existing=await Notifications.getPermissionsAsync();
  return existing.granted||(await Notifications.requestPermissionsAsync()).granted;
}
export async function cancelReminders(user:string) {
  if(Platform.OS==='web') return;
  let ids:string[]=[];
  try {ids=JSON.parse(await AsyncStorage.getItem(jobKey(user))??'[]') as string[];} catch {/* ignore invalid local preferences */}
  await Promise.allSettled(ids.map(id=>Notifications.cancelScheduledNotificationAsync(id)));
  await AsyncStorage.removeItem(jobKey(user));
}
export async function planReminders(user:string,rooms:Room[]) {
  if(Platform.OS==='web'||await AsyncStorage.getItem(reminderKey(user))!=='on') return;
  const permission=await Notifications.getPermissionsAsync();
  if(!permission.granted) return;
  await cancelReminders(user);
  const candidates=rooms.filter(r=>r.status==='due'&&Number.isFinite(Date.parse(r.window_end))&&Date.parse(r.window_end)>Date.now()+1000).slice(0,32);
  const ids=await Promise.allSettled(candidates.map(r=>Notifications.scheduleNotificationAsync({
    content:{title:'Cleaning window ended',body:`${r.name} may be overdue. Open Cleaning Plan to check.`,data:{roomId:r.id}},
    trigger:{type:Notifications.SchedulableTriggerInputTypes.DATE,date:new Date(r.window_end),channelId}
  })));
  await AsyncStorage.setItem(jobKey(user),JSON.stringify(ids.flatMap(r=>r.status==='fulfilled'?[r.value]:[])));
}
