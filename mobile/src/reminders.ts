import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { Room } from './domain';
import { reminderJobKey as jobKey, reminderCandidates, reminderKey } from './reminder-plan';

export { reminderKey };

const channelId = 'cleaning-overdue';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export async function requestReminders() {
  if (Platform.OS === 'web') return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(channelId, {
      name: 'Overdue rooms',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  const existing = await Notifications.getPermissionsAsync();
  return existing.granted || (await Notifications.requestPermissionsAsync()).granted;
}

export async function cancelReminders(user: string) {
  if (Platform.OS === 'web') return;
  let ids: string[] = [];
  try {
    ids = JSON.parse((await AsyncStorage.getItem(jobKey(user))) ?? '[]') as string[];
  } catch {
    // ignore invalid local preferences
  }
  await Promise.allSettled(ids.map((id) => Notifications.cancelScheduledNotificationAsync(id)));
  await AsyncStorage.removeItem(jobKey(user));
}

export async function planReminders(user: string, rooms: Room[], now = Date.now()) {
  if (Platform.OS === 'web' || (await AsyncStorage.getItem(reminderKey(user))) !== 'on') return;
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) return;
  await cancelReminders(user);
  const candidates = reminderCandidates(rooms, now);
  const ids = await Promise.allSettled(
    candidates.map((room) =>
      Notifications.scheduleNotificationAsync({
        content: {
          title: 'Cleaning window ended',
          body: `${room.name} may be overdue. Open Cleaning Plan to check.`,
          data: { roomId: room.id },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(room.window_end),
          channelId,
        },
      }),
    ),
  );
  await AsyncStorage.setItem(
    jobKey(user),
    JSON.stringify(ids.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))),
  );
}
